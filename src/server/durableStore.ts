import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  PaymentLedgerRecord,
  PendingPaidOrderSync,
  WalletAccount,
  WalletTxn,
} from '../utils/canteenLogic.ts';
import type { SaptienPaySessionPublic } from '../utils/saptienPayLogic.ts';

/**
 * Durable server-side state snapshot persisted across process restarts and
 * optionally shared across multiple instances via Upstash/Redis REST API.
 */
export interface DurableServerSnapshot {
  version: 2;
  saptienPaySessions: Record<string, SaptienPaySessionPublic>;
  saptienPaySessionOwners: Record<string, string | null>;
  liveUpiUtrToOrderId: Record<string, string>;
  liveUpiUtrRecordedAtMs?: Record<string, number>;
  paymentLedger: Record<string, PaymentLedgerRecord>;
  paymentOrderOwners: Record<string, string>;
  wallets: Record<string, WalletAccount>;
  walletTxns: Record<string, WalletTxn>;
  walletRefundByOrderId: Record<string, WalletRefundRecord>;
  consumedPaymentIds?: Record<string, string>;
  pendingOrderSyncs?: Record<string, PendingPaidOrderSync>;
  rateLimitBuckets: Record<string, number[]>;
  updatedAtIso: string;
}

const MAX_SAPTIEN_PAY_SESSIONS = 500;
const MAX_UTR_ENTRIES = 10000;
const UTR_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_RATE_LIMIT_KEYS = 5000;
const MAX_LEDGER_ENTRIES = 5000;
const MAX_WALLET_TXNS = 10000;
const DEFAULT_REDIS_KEY = 'saptien:server_state:v2';

export interface WalletRefundRecord {
  refundId: string;
  txnId: string;
  amount: number;
  processedAtIso: string;
  uid: string;
}

function createEmptySnapshot(): DurableServerSnapshot {
  return {
    version: 2,
    saptienPaySessions: {},
    saptienPaySessionOwners: {},
    liveUpiUtrToOrderId: {},
    liveUpiUtrRecordedAtMs: {},
    paymentLedger: {},
    paymentOrderOwners: {},
    wallets: {},
    walletTxns: {},
    walletRefundByOrderId: {},
    consumedPaymentIds: {},
    pendingOrderSyncs: {},
    rateLimitBuckets: {},
    updatedAtIso: new Date().toISOString(),
  };
}

function getBackendMode(): 'memory' | 'redis_rest' | 'file' {
  const forced = (process.env.SAPTIEN_STORE_BACKEND || '').trim().toLowerCase();
  if (forced === 'memory') return 'memory';
  if (forced === 'redis') return 'redis_rest';
  if (
    forced !== 'file' &&
    (process.env.REDIS_REST_URL || '').trim() &&
    (process.env.REDIS_REST_TOKEN || '').trim()
  ) {
    return 'redis_rest';
  }
  return 'file';
}

function getStateFilePath(): string {
  const configured = (process.env.SAPTIEN_STATE_FILE || '').trim();
  return configured
    ? path.resolve(process.cwd(), configured)
    : path.resolve(process.cwd(), '.saptien-server-state.json');
}

function pruneMapSize<K, V>(map: Map<K, V>, maxEntries: number) {
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function sanitizeSnapshot(raw: unknown): DurableServerSnapshot {
  const base = createEmptySnapshot();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Durable server state snapshot must be an object.');
  }
  const obj = raw as Partial<DurableServerSnapshot>;
  if (obj.version !== 2) {
    throw new Error('Unsupported durable server state snapshot version.');
  }
  const requiredMaps = [
    'saptienPaySessions',
    'saptienPaySessionOwners',
    'liveUpiUtrToOrderId',
    'paymentLedger',
    'paymentOrderOwners',
    'wallets',
    'walletTxns',
    'walletRefundByOrderId',
    'rateLimitBuckets',
  ] as const;
  for (const key of requiredMaps) {
    const value = obj[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`Durable server state snapshot is missing a valid ${key} map.`);
    }
  }
  if (obj.saptienPaySessions && typeof obj.saptienPaySessions === 'object') {
    base.saptienPaySessions = { ...obj.saptienPaySessions };
  }
  if (obj.saptienPaySessionOwners && typeof obj.saptienPaySessionOwners === 'object') {
    base.saptienPaySessionOwners = { ...obj.saptienPaySessionOwners };
  }
  if (obj.liveUpiUtrToOrderId && typeof obj.liveUpiUtrToOrderId === 'object') {
    base.liveUpiUtrToOrderId = { ...obj.liveUpiUtrToOrderId };
  }
  if (obj.liveUpiUtrRecordedAtMs && typeof obj.liveUpiUtrRecordedAtMs === 'object') {
    base.liveUpiUtrRecordedAtMs = { ...obj.liveUpiUtrRecordedAtMs };
  }
  if (obj.paymentLedger && typeof obj.paymentLedger === 'object') {
    base.paymentLedger = { ...obj.paymentLedger };
  }
  if (obj.paymentOrderOwners && typeof obj.paymentOrderOwners === 'object') {
    base.paymentOrderOwners = { ...obj.paymentOrderOwners };
  }
  if (obj.wallets && typeof obj.wallets === 'object') {
    base.wallets = { ...obj.wallets };
  }
  if (obj.walletTxns && typeof obj.walletTxns === 'object') {
    base.walletTxns = { ...obj.walletTxns };
  }
  if (obj.walletRefundByOrderId && typeof obj.walletRefundByOrderId === 'object') {
    base.walletRefundByOrderId = { ...obj.walletRefundByOrderId };
  }
  if (obj.consumedPaymentIds && typeof obj.consumedPaymentIds === 'object') {
    base.consumedPaymentIds = { ...obj.consumedPaymentIds };
  }
  if (obj.pendingOrderSyncs && typeof obj.pendingOrderSyncs === 'object') {
    base.pendingOrderSyncs = { ...obj.pendingOrderSyncs };
  }
  if (obj.rateLimitBuckets && typeof obj.rateLimitBuckets === 'object') {
    base.rateLimitBuckets = { ...obj.rateLimitBuckets };
  }
  base.updatedAtIso =
    typeof obj.updatedAtIso === 'string' ? obj.updatedAtIso : new Date().toISOString();
  return base;
}

export class DurableServerStore {
  public paymentLedger = new Map<string, PaymentLedgerRecord>();
  public paymentOrderOwners = new Map<string, string>();
  public saptienPaySessions = new Map<string, SaptienPaySessionPublic>();
  public saptienPaySessionOwners = new Map<string, string | null>();
  public liveUpiUtrToOrderId = new Map<string, string>();
  public liveUpiUtrRecordedAtMs = new Map<string, number>();
  public wallets = new Map<string, WalletAccount>();
  public walletTxns = new Map<string, WalletTxn>();
  public walletRefundByOrderId = new Map<string, WalletRefundRecord>();
  public consumedPaymentIds = new Map<string, string>();
  public pendingOrderSyncs = new Map<string, PendingPaidOrderSync>();
  public rateLimitBuckets = new Map<string, number[]>();

  private loadedFromDisk = false;
  private lastDiskMeta = '';
  private lastDiskHash = '';
  private opChain: Promise<void> = Promise.resolve();

  public getActiveBackend(): 'memory' | 'redis_rest' | 'file' {
    return getBackendMode();
  }

  /**
   * Serialize async disk/Redis operations inside this process so concurrent
   * requests never interleave reads/writes or clobber each other's temp files.
   */
  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opChain.then(fn, fn);
    this.opChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public recordLiveUpiUtr(utr: string, orderId: string, nowMs: number = Date.now()) {
    this.liveUpiUtrToOrderId.set(utr, orderId);
    this.liveUpiUtrRecordedAtMs.set(utr, nowMs);
  }

  public pruneUtrs(nowMs: number = Date.now()) {
    const cutoff = nowMs - UTR_RETENTION_MS;
    for (const [utr, ts] of Array.from(this.liveUpiUtrRecordedAtMs.entries())) {
      if (!Number.isFinite(ts) || ts < cutoff) {
        this.liveUpiUtrRecordedAtMs.delete(utr);
        this.liveUpiUtrToOrderId.delete(utr);
      }
    }
    // Keep legacy UTR entries lacking timestamps bounded by MAX_UTR_ENTRIES
    pruneMapSize(this.liveUpiUtrToOrderId, MAX_UTR_ENTRIES);
    for (const utr of Array.from(this.liveUpiUtrRecordedAtMs.keys())) {
      if (!this.liveUpiUtrToOrderId.has(utr)) {
        this.liveUpiUtrRecordedAtMs.delete(utr);
      }
    }
  }

  public getOrCreateWallet(uid: string): WalletAccount {
    const existing = this.wallets.get(uid);
    if (existing) return existing;
    const fresh: WalletAccount = {
      uid,
      balance: 0,
      currency: 'INR',
      updatedAtMs: Date.now(),
    };
    this.wallets.set(uid, fresh);
    return fresh;
  }

  private hydrateFromSnapshot(snap: DurableServerSnapshot) {
    this.saptienPaySessions = new Map(Object.entries(snap.saptienPaySessions));
    this.saptienPaySessionOwners = new Map(Object.entries(snap.saptienPaySessionOwners));
    this.liveUpiUtrToOrderId = new Map(Object.entries(snap.liveUpiUtrToOrderId));
    this.liveUpiUtrRecordedAtMs = new Map(
      Object.entries(snap.liveUpiUtrRecordedAtMs || {}).map(([k, v]) => [k, Number(v) || 0])
    );
    this.paymentLedger = new Map(Object.entries(snap.paymentLedger));
    this.paymentOrderOwners = new Map(Object.entries(snap.paymentOrderOwners));
    this.wallets = new Map(Object.entries(snap.wallets));
    this.walletTxns = new Map(Object.entries(snap.walletTxns));
    this.walletRefundByOrderId = new Map(Object.entries(snap.walletRefundByOrderId));
    this.consumedPaymentIds = new Map(Object.entries(snap.consumedPaymentIds || {}));
    this.pendingOrderSyncs = new Map(Object.entries(snap.pendingOrderSyncs || {}));
    this.rateLimitBuckets = new Map(Object.entries(snap.rateLimitBuckets));
  }

  private toSnapshot(): DurableServerSnapshot {
    const nowCutoff = Date.now() - 120_000;
    const prunedBuckets: Record<string, number[]> = {};
    for (const [k, list] of this.rateLimitBuckets.entries()) {
      const fresh = Array.isArray(list) ? list.filter((ts) => ts > nowCutoff) : [];
      if (fresh.length > 0) prunedBuckets[k] = fresh;
    }

    return {
      version: 2,
      saptienPaySessions: Object.fromEntries(this.saptienPaySessions),
      saptienPaySessionOwners: Object.fromEntries(this.saptienPaySessionOwners),
      liveUpiUtrToOrderId: Object.fromEntries(this.liveUpiUtrToOrderId),
      liveUpiUtrRecordedAtMs: Object.fromEntries(this.liveUpiUtrRecordedAtMs),
      paymentLedger: Object.fromEntries(this.paymentLedger),
      paymentOrderOwners: Object.fromEntries(this.paymentOrderOwners),
      wallets: Object.fromEntries(this.wallets),
      walletTxns: Object.fromEntries(this.walletTxns),
      walletRefundByOrderId: Object.fromEntries(this.walletRefundByOrderId),
      consumedPaymentIds: Object.fromEntries(this.consumedPaymentIds),
      pendingOrderSyncs: Object.fromEntries(this.pendingOrderSyncs),
      rateLimitBuckets: prunedBuckets,
      updatedAtIso: new Date().toISOString(),
    };
  }

  public syncIn(): Promise<void> {
    return this.runExclusive(async () => {
      const mode = getBackendMode();
      if (mode === 'memory') return;

      if (mode === 'redis_rest') {
        const url = (process.env.REDIS_REST_URL || '').trim().replace(/\/$/, '');
        const token = (process.env.REDIS_REST_TOKEN || '').trim();
        const redisKey = (process.env.REDIS_STATE_KEY || DEFAULT_REDIS_KEY).trim();
        if (!url || !token) {
          throw new Error(
            'Redis store backend selected, but REDIS_REST_URL or REDIS_REST_TOKEN is missing.'
          );
        }
        const resp = await fetch(`${url}/get/${encodeURIComponent(redisKey)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!resp.ok) {
          throw new Error(`Redis REST read failed (HTTP ${resp.status}). Refusing local fallback to prevent split-brain.`);
        }
        const payload = (await resp.json().catch(() => {
          throw new Error('Redis REST read returned invalid JSON.');
        })) as { result?: string | null };
        if (
          !payload ||
          typeof payload !== 'object' ||
          (payload.result !== null && typeof payload.result !== 'string')
        ) {
          throw new Error('Redis REST read returned an invalid state payload.');
        }
        if (payload.result) {
          try {
            this.hydrateFromSnapshot(sanitizeSnapshot(JSON.parse(payload.result)));
          } catch (err) {
            throw new Error('Redis REST returned an invalid durable state snapshot.', { cause: err });
          }
        }
        return;
      }

      const filePath = getStateFilePath();
      let raw: string;
      try {
        raw = fs.readFileSync(filePath, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          this.loadedFromDisk = true;
          this.lastDiskMeta = '';
          this.lastDiskHash = '';
          return;
        }
        throw new Error('Could not read durable server state file.', { cause: err });
      }

      const stat = fs.statSync(filePath);
      const meta = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
      // Read & compare SHA-256 hash when loaded so same-millisecond updates
      // from another process are never silently skipped.
      const hash = sha256Hex(raw);
      if (!this.loadedFromDisk || meta !== this.lastDiskMeta || hash !== this.lastDiskHash) {
        try {
          const parsed = JSON.parse(raw);
          this.hydrateFromSnapshot(sanitizeSnapshot(parsed));
        } catch (err) {
          throw new Error('Durable server state file contains an invalid snapshot.', { cause: err });
        }
        this.lastDiskMeta = meta;
        this.lastDiskHash = hash;
        this.loadedFromDisk = true;
      }
    });
  }

  public persist(): Promise<void> {
    return this.runExclusive(async () => {
      pruneMapSize(this.saptienPaySessions, MAX_SAPTIEN_PAY_SESSIONS);
      for (const key of Array.from(this.saptienPaySessionOwners.keys())) {
        if (!this.saptienPaySessions.has(key)) {
          this.saptienPaySessionOwners.delete(key);
        }
      }
      this.pruneUtrs();
      pruneMapSize(this.paymentLedger, MAX_LEDGER_ENTRIES);
      pruneMapSize(this.paymentOrderOwners, MAX_LEDGER_ENTRIES);
      pruneMapSize(this.walletTxns, MAX_WALLET_TXNS);
      pruneMapSize(this.walletRefundByOrderId, MAX_LEDGER_ENTRIES);
      pruneMapSize(this.consumedPaymentIds, MAX_WALLET_TXNS);
      pruneMapSize(this.pendingOrderSyncs, 500);
      pruneMapSize(this.rateLimitBuckets, MAX_RATE_LIMIT_KEYS);

      const mode = getBackendMode();
      if (mode === 'memory') return;

      const snapJson = JSON.stringify(this.toSnapshot());

      if (mode === 'redis_rest') {
        const url = (process.env.REDIS_REST_URL || '').trim().replace(/\/$/, '');
        const token = (process.env.REDIS_REST_TOKEN || '').trim();
        const redisKey = (process.env.REDIS_STATE_KEY || DEFAULT_REDIS_KEY).trim();
        if (!url || !token) {
          throw new Error(
            'Redis store backend selected, but REDIS_REST_URL or REDIS_REST_TOKEN is missing.'
          );
        }
        // Fail loudly rather than silently writing a local file that causes split-brain
        // across multi-instance deployments.
        const resp = await fetch(`${url}/set/${encodeURIComponent(redisKey)}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'text/plain; charset=utf-8',
          },
          body: snapJson,
        });
        if (!resp.ok) {
          console.error(`Redis REST persist failed with HTTP ${resp.status}; refusing local disk fallback.`);
          throw new Error(`Redis REST persist failed (HTTP ${resp.status}).`);
        }
        return;
      }

      const filePath = getStateFilePath();
      const dir = path.dirname(filePath);
      const uniqueSuffix = `${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}`;
      const tmpPath = `${filePath}.tmp.${uniqueSuffix}`;
      try {
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(tmpPath, snapJson, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmpPath, filePath);
        const stat = fs.statSync(filePath);
        this.lastDiskMeta = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
        this.lastDiskHash = sha256Hex(snapJson);
        this.loadedFromDisk = true;
      } catch (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore temp cleanup failure
        }
        throw err;
      }
    });
  }

  public clearAll(options?: { deleteFile?: boolean }) {
    this.paymentLedger.clear();
    this.paymentOrderOwners.clear();
    this.saptienPaySessions.clear();
    this.saptienPaySessionOwners.clear();
    this.liveUpiUtrToOrderId.clear();
    this.liveUpiUtrRecordedAtMs.clear();
    this.wallets.clear();
    this.walletTxns.clear();
    this.walletRefundByOrderId.clear();
    this.consumedPaymentIds.clear();
    this.pendingOrderSyncs.clear();
    this.rateLimitBuckets.clear();
    this.loadedFromDisk = false;
    this.lastDiskMeta = '';
    this.lastDiskHash = '';

    if (options?.deleteFile) {
      try {
        const filePath = getStateFilePath();
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore cleanup errors in tests
      }
    }
  }
}

export const durableServerStore = new DurableServerStore();
