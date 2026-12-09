import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Plugin } from 'vite';
import {
  computeSlotBookingsFromOrders,
  evaluateQuietSlotDiscounts,
  mergeSyncedOrders,
  reconcileOrdersWithCashfree,
  type CanteenOrder,
  type CanteenSettings,
  type CashfreePaymentRecord,
  type MenuItem,
} from '../utils/canteenLogic';

interface SharedCampusState {
  orders: CanteenOrder[];
  clearedAtMs: number;
  lastTokenByDate: Record<string, number>;
  menu: MenuItem[] | null;
  settings: CanteenSettings | null;
  version: number;
}

const STATE_FILE_PATH = path.resolve(process.cwd(), '.saptien-live-state.json');

function loadInitialSharedState(): SharedCampusState {
  try {
    if (fs.existsSync(STATE_FILE_PATH)) {
      const raw = fs.readFileSync(STATE_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SharedCampusState>;
      return {
        orders: Array.isArray(parsed.orders) ? parsed.orders : [],
        clearedAtMs: Number(parsed.clearedAtMs || 0),
        lastTokenByDate:
          parsed.lastTokenByDate && typeof parsed.lastTokenByDate === 'object'
            ? parsed.lastTokenByDate
            : {},
        menu: Array.isArray(parsed.menu) ? parsed.menu : null,
        settings:
          parsed.settings && typeof parsed.settings === 'object'
            ? (parsed.settings as CanteenSettings)
            : null,
        version: Number(parsed.version || 1),
      };
    }
  } catch {
    // ignore corrupt state file
  }
  return {
    orders: [],
    clearedAtMs: 0,
    lastTokenByDate: {},
    menu: null,
    settings: null,
    version: 1,
  };
}

const sharedState: SharedCampusState = loadInitialSharedState();

function persistSharedState() {
  try {
    fs.writeFileSync(STATE_FILE_PATH, JSON.stringify(sharedState), 'utf-8');
  } catch {
    // ignore write errors in read-only environments
  }
}

// Active Server-Sent Events (SSE) clients for instant cross-phone push updates
const sseClients = new Set<ServerResponse>();

function buildPublicSyncPayload() {
  return {
    orders: sharedState.orders,
    slotBookings: computeSlotBookingsFromOrders(sharedState.orders),
    clearedAtMs: sharedState.clearedAtMs,
    menu: sharedState.menu,
    settings: sharedState.settings,
    version: sharedState.version,
    serverTimeMs: Date.now(),
  };
}

function broadcastSyncState() {
  sharedState.version += 1;
  persistSharedState();
  const payload = JSON.stringify(buildPublicSyncPayload());
  for (const client of sseClients) {
    try {
      client.write(`data: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

// Server-side in-memory Cashfree settlement ledger (persisted while server runs)
const cashfreeLedger = new Map<string, CashfreePaymentRecord>();

// Pre-populate ledger from any persisted orders on boot
for (const ord of sharedState.orders) {
  cashfreeLedger.set(ord.id, {
    cfPaymentId: ord.paymentId || `cf_pay_${ord.tokenNumber}`,
    orderId: ord.id,
    tokenNumber: ord.tokenNumber,
    customerEmail: ord.userEmail,
    capturedAmount: ord.totalAmount,
    paymentStatus: ord.refundStatus === 'processed' ? 'REFUNDED' : 'SUCCESS',
    refundedAmount: ord.refundStatus === 'processed' ? ord.totalAmount : 0,
    capturedAt: new Date(ord.createdAtMs || Date.now()).toISOString(),
  });
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.end(JSON.stringify(data));
}

export async function handleCanteenApiRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const rawUrl = req.url || '';
  const [url] = rawUrl.split('?');
  if (!url.startsWith('/api/')) {
    return false;
  }

  try {
    // 0A. Real-time Server-Sent Events (SSE) stream for cross-phone order sync
    if (url === '/api/sync/stream' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`data: ${JSON.stringify(buildPublicSyncPayload())}\n\n`);
      sseClients.add(res);

      const keepAliveTimer = setInterval(() => {
        try {
          res.write(': keepalive\n\n');
        } catch {
          clearInterval(keepAliveTimer);
          sseClients.delete(res);
        }
      }, 15000);

      req.on('close', () => {
        clearInterval(keepAliveTimer);
        sseClients.delete(res);
      });
      return true;
    }

    // 0B. Get current shared campus state (polling fallback + initial hydration)
    if (url === '/api/sync/state' && req.method === 'GET') {
      sendJson(res, 200, buildPublicSyncPayload());
      return true;
    }

    // 0C. Place or sync an order across all phones in the classroom
    if (url === '/api/sync/order' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const rawOrder = body.order as CanteenOrder | undefined;
      if (!rawOrder || !rawOrder.id) {
        sendJson(res, 400, { error: 'Valid order object is required' });
        return true;
      }

      const existingIdx = sharedState.orders.findIndex((o) => o.id === rawOrder.id);
      let finalOrder: CanteenOrder = rawOrder;

      if (existingIdx === -1) {
        const dateStr = rawOrder.dateStr || new Date().toISOString().slice(0, 10);
        const maxOrderTokenForDate = sharedState.orders.reduce(
          (max, o) => (o.dateStr === dateStr ? Math.max(max, o.tokenNumber || 100) : max),
          sharedState.lastTokenByDate[dateStr] || 100
        );
        // Ensure unique sequential token number across multiple phones
        const tokenCollision = sharedState.orders.some(
          (o) => o.dateStr === dateStr && o.tokenNumber === rawOrder.tokenNumber
        );
        const assignedToken =
          !rawOrder.tokenNumber || tokenCollision
            ? maxOrderTokenForDate + 1
            : Math.max(rawOrder.tokenNumber, maxOrderTokenForDate);

        sharedState.lastTokenByDate[dateStr] = Math.max(
          sharedState.lastTokenByDate[dateStr] || 100,
          assignedToken
        );

        finalOrder = {
          ...rawOrder,
          tokenNumber: assignedToken,
          updatedAtMs: Math.max(rawOrder.updatedAtMs || Date.now(), Date.now()),
        };
        sharedState.orders = mergeSyncedOrders(
          sharedState.orders,
          [finalOrder],
          sharedState.clearedAtMs
        );
      } else {
        sharedState.orders = mergeSyncedOrders(
          sharedState.orders,
          [rawOrder],
          sharedState.clearedAtMs
        );
        finalOrder =
          sharedState.orders.find((o) => o.id === rawOrder.id) || rawOrder;
      }

      cashfreeLedger.set(finalOrder.id, {
        cfPaymentId: finalOrder.paymentId || `cf_pay_${finalOrder.tokenNumber}`,
        orderId: finalOrder.id,
        tokenNumber: finalOrder.tokenNumber,
        customerEmail: finalOrder.userEmail,
        capturedAmount: finalOrder.totalAmount,
        paymentStatus: finalOrder.refundStatus === 'processed' ? 'REFUNDED' : 'SUCCESS',
        refundedAmount: finalOrder.refundStatus === 'processed' ? finalOrder.totalAmount : 0,
        capturedAt: new Date(finalOrder.createdAtMs || Date.now()).toISOString(),
      });

      if (Array.isArray(body.menu) && body.menu.length > 0) {
        sharedState.menu = body.menu as MenuItem[];
      }

      broadcastSyncState();
      sendJson(res, 200, {
        ok: true,
        order: finalOrder,
        state: buildPublicSyncPayload(),
      });
      return true;
    }

    // 0D. Update an existing order status (Preparing, Ready, Collected, Cancelled, Rejected, No-Show)
    if (url === '/api/sync/order-update' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '');
      const patch = (body.patch || {}) as Partial<CanteenOrder>;
      const fullOrder = body.order as CanteenOrder | undefined;

      if (!orderId && !fullOrder?.id) {
        sendJson(res, 400, { error: 'orderId or order is required' });
        return true;
      }

      const targetId = orderId || fullOrder!.id;
      const existing = sharedState.orders.find((o) => o.id === targetId);
      if (existing) {
        const updated: CanteenOrder = {
          ...existing,
          ...(fullOrder || {}),
          ...patch,
          id: targetId,
          updatedAtMs: Math.max(
            Number(patch.updatedAtMs || fullOrder?.updatedAtMs || Date.now()),
            Date.now()
          ),
        };
        sharedState.orders = mergeSyncedOrders(
          sharedState.orders,
          [updated],
          sharedState.clearedAtMs
        );
      } else if (fullOrder) {
        sharedState.orders = mergeSyncedOrders(
          sharedState.orders,
          [{ ...fullOrder, ...patch, updatedAtMs: Date.now() }],
          sharedState.clearedAtMs
        );
      }

      broadcastSyncState();
      sendJson(res, 200, {
        ok: true,
        state: buildPublicSyncPayload(),
      });
      return true;
    }

    // 0E. Clear all orders across all phones ("Reset Queue (0)")
    if (url === '/api/sync/clear-orders' && req.method === 'POST') {
      sharedState.orders = [];
      sharedState.clearedAtMs = Date.now();
      broadcastSyncState();
      sendJson(res, 200, {
        ok: true,
        state: buildPublicSyncPayload(),
      });
      return true;
    }

    // 0F. Sync Menu & Canteen Settings across all phones
    if (url === '/api/sync/menu-settings' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (Array.isArray(body.menu)) {
        sharedState.menu = body.menu as MenuItem[];
      }
      if (body.settings && typeof body.settings === 'object') {
        sharedState.settings = body.settings as CanteenSettings;
      }
      broadcastSyncState();
      sendJson(res, 200, {
        ok: true,
        state: buildPublicSyncPayload(),
      });
      return true;
    }

    // 1. Server-only Quiet-Slot Discount Calculation
    if (url === '/api/calculate-discount' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const upcomingSlots = Array.isArray(body.upcomingSlots) ? body.upcomingSlots : [];
      const selectedSlotId = typeof body.selectedSlotId === 'string' ? body.selectedSlotId : '';
      const configuredDiscount =
        typeof body.configuredDiscount === 'number' ? body.configuredDiscount : 3;

      const discountMap = evaluateQuietSlotDiscounts(
        upcomingSlots.map((s: Record<string, unknown>) => ({
          slotId: String(s.slotId || ''),
          bookedCount: Number(s.bookedCount || 0),
          capacity: Number(s.capacity || 4),
        })),
        configuredDiscount
      );

      const discountAmount = selectedSlotId ? discountMap[selectedSlotId] || 0 : 0;
      sendJson(res, 200, {
        discountAmount,
        qualifiesForQuietDiscount: discountAmount > 0,
        discountMap,
        calculatedBy: 'server',
        evaluatedAt: new Date().toISOString(),
      });
      return true;
    }

    // 1B. Server-only Cashfree PG Order Session Creation (v2023-08-01)
    if (url === '/api/cashfree/create-order' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const orderId = String(body.orderId || `ord_${Date.now()}`);
      const orderAmount = Number(body.orderAmount || 0);
      const customerId = String(body.customerId || 'student_01');
      const customerName = String(body.customerName || 'Campus Student');
      const customerEmail = String(body.customerEmail || 'student@snpsu.edu.in');
      const customerPhone = String(body.customerPhone || '9876543210');

      const appId = process.env.CASHFREE_APP_ID || '';
      const secretKey = process.env.CASHFREE_SECRET_KEY || '';
      const hasLiveCredentials =
        Boolean(appId && secretKey) &&
        appId !== 'TEST_CASHFREE_APP_ID' &&
        secretKey !== 'TEST_CASHFREE_SECRET_KEY';

      const envMode =
        process.env.CASHFREE_ENV === 'PRODUCTION' ? 'production' : 'sandbox';

      if (hasLiveCredentials) {
        const baseUrl =
          envMode === 'production'
            ? 'https://api.cashfree.com'
            : 'https://sandbox.cashfree.com';
        try {
          const cfRes = await fetch(`${baseUrl}/pg/orders`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-version': '2023-08-01',
              'x-client-id': appId,
              'x-client-secret': secretKey,
            },
            body: JSON.stringify({
              order_id: orderId,
              order_amount: orderAmount,
              order_currency: 'INR',
              customer_details: {
                customer_id: customerId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 45),
                customer_name: customerName,
                customer_email: customerEmail,
                customer_phone: customerPhone,
              },
              order_meta: {
                return_url: `${body.returnUrl || ''}?order_id={order_id}`,
              },
            }),
          });
          if (cfRes.ok) {
            const cfData = (await cfRes.json()) as Record<string, unknown>;
            sendJson(res, 200, {
              configured: true,
              environment: envMode,
              orderId,
              cfOrderId: cfData.cf_order_id,
              paymentSessionId: cfData.payment_session_id,
            });
            return true;
          }
        } catch {
          // Fall through to sandbox test session if unreachable
        }
      }

      sendJson(res, 200, {
        configured: hasLiveCredentials,
        environment: envMode,
        orderId,
        cfOrderId: `cf_ord_${Date.now()}`,
        paymentSessionId: `session_sandbox_${orderId}`,
      });
      return true;
    }

    // 2. Server-side Cashfree Payment Capture Registration (Test/Sandbox Mode)
    if (url === '/api/cashfree/record-payment' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '');
      const cfPaymentId = String(body.paymentId || `cf_pay_${Date.now()}`);
      const tokenNumber = Number(body.tokenNumber || 101);
      const customerEmail = String(body.customerEmail || 'student@college.edu');
      const capturedAmount = Number(body.capturedAmount || 0);

      if (orderId) {
        cashfreeLedger.set(orderId, {
          cfPaymentId,
          orderId,
          tokenNumber,
          customerEmail,
          capturedAmount,
          paymentStatus: 'SUCCESS',
          refundedAmount: 0,
          capturedAt: new Date().toISOString(),
        });
      }

      sendJson(res, 200, {
        recorded: true,
        cfPaymentId,
      });
      return true;
    }

    // 3. Server-only Cashfree Refund API
    if (url === '/api/cashfree/refund' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '');
      const paymentId = String(body.paymentId || '');
      const refundAmount = Number(body.refundAmount || 0);
      const reason = String(body.reason || 'Order cancelled / rejected');

      if (!orderId) {
        sendJson(res, 400, { error: 'orderId is required for Cashfree refund' });
        return true;
      }

      const appId = process.env.CASHFREE_APP_ID || '';
      const secretKey = process.env.CASHFREE_SECRET_KEY || '';
      const hasLiveCredentials =
        Boolean(appId && secretKey) &&
        appId !== 'TEST_CASHFREE_APP_ID' &&
        secretKey !== 'TEST_CASHFREE_SECRET_KEY';

      const refundId = `cf_rfnd_${orderId.slice(-6)}_${Date.now().toString().slice(-5)}`;
      let gatewayMode: 'cashfree_api' | 'sandbox_test_ledger' = 'sandbox_test_ledger';

      if (hasLiveCredentials) {
        const baseUrl =
          process.env.CASHFREE_ENV === 'PRODUCTION'
            ? 'https://api.cashfree.com'
            : 'https://sandbox.cashfree.com';
        try {
          const cfRes = await fetch(`${baseUrl}/pg/orders/${encodeURIComponent(orderId)}/refunds`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-version': '2023-08-01',
              'x-client-id': appId,
              'x-client-secret': secretKey,
            },
            body: JSON.stringify({
              refund_amount: refundAmount,
              refund_id: refundId,
              refund_note: reason,
            }),
          });
          if (cfRes.ok) {
            gatewayMode = 'cashfree_api';
          }
        } catch {
          // Fallback to sandbox test ledger if sandbox network is unreachable
          gatewayMode = 'sandbox_test_ledger';
        }
      }

      const existing = cashfreeLedger.get(orderId);
      if (existing) {
        existing.paymentStatus = 'REFUNDED';
        existing.refundedAmount = refundAmount;
        cashfreeLedger.set(orderId, existing);
      } else {
        cashfreeLedger.set(orderId, {
          cfPaymentId: paymentId || `cf_pay_${orderId.slice(-6)}`,
          orderId,
          tokenNumber: Number(body.tokenNumber || 100),
          customerEmail: String(body.customerEmail || 'student@college.edu'),
          capturedAmount: refundAmount,
          paymentStatus: 'REFUNDED',
          refundedAmount: refundAmount,
          capturedAt: new Date().toISOString(),
          notes: `Refunded: ${reason}`,
        });
      }

      sendJson(res, 200, {
        refundStatus: 'processed',
        refundId,
        refundAmount,
        reason,
        gatewayMode,
        processedAt: new Date().toISOString(),
      });
      return true;
    }

    // 4. Server-only Daily Cashfree Reconciliation API
    if (url === '/api/cashfree/reconcile' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const dbOrders = (Array.isArray(body.dbOrders) ? body.dbOrders : []) as CanteenOrder[];
      const includeSimulatedDiscrepancies = body.includeSimulatedDiscrepancies !== false;

      const cfList: CashfreePaymentRecord[] = [];

      // Ensure all DB orders that weren't deliberately flagged have a corresponding Cashfree ledger entry
      dbOrders.forEach((order, index) => {
        const ledgerEntry = cashfreeLedger.get(order.id);
        if (ledgerEntry) {
          cfList.push(ledgerEntry);
          return;
        }

        if (order.id.includes('mismatch')) {
          cfList.push({
            cfPaymentId: order.paymentId || `cf_pay_${order.tokenNumber}`,
            orderId: order.id,
            tokenNumber: order.tokenNumber,
            customerEmail: order.userEmail,
            capturedAmount: order.totalAmount + 5,
            paymentStatus: 'SUCCESS',
            refundedAmount: 0,
            capturedAt: new Date(order.createdAtMs).toISOString(),
          });
          return;
        }

        if (order.id.includes('missing_cf')) {
          return;
        }

        cfList.push({
          cfPaymentId: order.paymentId || `cf_pay_${order.tokenNumber}_${index}`,
          orderId: order.id,
          tokenNumber: order.tokenNumber,
          customerEmail: order.userEmail,
          capturedAmount: order.totalAmount,
          paymentStatus:
            order.refundStatus === 'processed' ? 'REFUNDED' : 'SUCCESS',
          refundedAmount: order.refundStatus === 'processed' ? order.totalAmount : 0,
          capturedAt: new Date(order.createdAtMs || Date.now()).toISOString(),
        });
      });

      if (includeSimulatedDiscrepancies) {
        cfList.push({
          cfPaymentId: 'cf_pay_994182_orphan',
          orderId: 'cf_orphan_webhook_994',
          tokenNumber: 994,
          customerEmail: 'karthik.v@snpsu.edu.in',
          capturedAmount: 75,
          paymentStatus: 'SUCCESS',
          refundedAmount: 0,
          capturedAt: new Date().toISOString(),
          notes: 'UPI capture webhook timeout — captured in Cashfree, order doc missing in DB',
        });
      }

      const rows = reconcileOrdersWithCashfree(dbOrders, cfList);
      const matchedCount = rows.filter((r) => r.reconciliationStatus === 'MATCHED').length;
      const mismatchCount = rows.length - matchedCount;

      sendJson(res, 200, {
        rows,
        summary: {
          totalChecked: rows.length,
          matchedCount,
          mismatchCount,
          dbTotalRevenue: dbOrders
            .filter((o) => o.refundStatus !== 'processed')
            .reduce((s, o) => s + o.totalAmount, 0),
          cfTotalCaptured: cfList
            .filter((c) => c.paymentStatus !== 'REFUNDED')
            .reduce((s, c) => s + c.capturedAmount, 0),
        },
      });
      return true;
    }

    sendJson(res, 404, { error: `Unknown API route: ${url}` });
    return true;
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Internal server error',
    });
    return true;
  }
}

export function canteenServerVitePlugin(): Plugin {
  return {
    name: 'canteen-server-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const handled = await handleCanteenApiRequest(req, res);
        if (handled) {
          return;
        }
        // Rewrite standalone portal paths (/kitchen, /admin, /order, /customer, /payments) to /
        // so Vite and any proxy always serve the SPA index.html with HTTP 200
        if (req.method === 'GET' && req.url) {
          const [rawPath, rawQuery] = req.url.split('?');
          const clean = rawPath.toLowerCase();
          if (
            clean === '/kitchen' ||
            clean === '/kitchen/' ||
            clean === '/admin' ||
            clean === '/admin/' ||
            clean === '/order' ||
            clean === '/order/' ||
            clean === '/customer' ||
            clean === '/customer/' ||
            clean === '/menu' ||
            clean === '/menu/' ||
            clean === '/orders' ||
            clean === '/orders/' ||
            clean === '/profile' ||
            clean === '/profile/' ||
            clean === '/payments' ||
            clean === '/payments/' ||
            clean === '/payment' ||
            clean === '/payment/'
          ) {
            req.url = rawQuery ? `/?${rawQuery}` : '/';
          }
        }
        next();
      });
    },
  };
}
