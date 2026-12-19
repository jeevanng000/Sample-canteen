import fs from 'node:fs';
import path from 'node:path';
import type { CashfreePaymentRecord } from '../utils/canteenLogic.ts';
import type { SaptienPaySessionPublic } from '../utils/saptienPayLogic.ts';

/**
 * Durable server-side state snapshot persisted across process restarts and
 * optionally shared across multiple instances via Upstash/Redis REST API.
 */
export interface DurableServerSnapshot {
  version: 1;
  saptienPaySessions: Record<string, SaptienPaySessionPublic>;
  saptienPaySessionOwners: Record<string, string | null>;
  liveUpiUtrToOrderId: Record<string, string>;
  cashfreeLedger: Record<string, CashfreePaymentRecord>;
  cashfreeOrderOwners: Record<string, string>;
  rateLimitBuckets: Record<string, number[]>;
  updatedAtIso: string;
}

const MAX_SAPTIEN_PAY_SESSIONS = 500;
const MAX_RATE_LIMIT_KEYS = 5000;
const MAX_LEDGER_ENTRIES = 5000;
const DEFAULT_REDIS_KEY = 'saptien:server_state:v1';

function createEmptySnapshot(): DurableServerSnapshot {
  return {
    version: 1,
    saptienPaySessions: {},
    saptienPaySessionOwners: {},
    liveUpiUtrToOrderId: {},
    cashfreeLedger: {},
    cashfreeOrderOwners: {},
    rateLimitBuckets: {},
    updatedAtIso: new Date().toISOString(),
  };
}

function getBackendMode(): 'memory' | 'redis_rest' | 'file' {
  const forced = (process.env.SAPTIEN_STORE_BACKEND || '').trim().toLowerCase();
  if (forced === 'memory') return 'memory';
  if (
    forced === 'redis' ||
    ((process.env.REDIS_REST_URL || '').trim() && (process.env.REDIS_REST_TOKEN || '').trim())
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

function sanitizeSnapshot(raw: unknown): DurableServerSnapshot {
  const base = createEmptySnapshot();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<DurableServerSnapshot>;
  if (obj.saptienPaySessions && typeof obj.saptienPaySessions === 'object') {
    base.saptienPaySessions = { ...obj.saptienPaySessions };
  }
  if (obj.saptienPaySessionOwners && typeof obj.saptienPaySessionOwners === 'object') {
    base.saptienPaySessionOwners = { ...obj.saptienPaySessionOwners };
  }
  if (obj.liveUpiUtrToOrderId && typeof obj.liveUpiUtrToOrderId === 'object') {
    base.liveUpiUtrToOrderId = { ...obj.liveUpiUtrToOrderId };
  }
  if (obj.cashfreeLedger && typeof obj.cashfreeLedger === 'object') {
    base.cashfreeLedger = { ...obj.cashfreeLedger };
  }
  if (obj.cashfreeOrderOwners && typeof obj.cashfreeOrderOwners === 'object') {
    base.cashfreeOrderOwners = { ...obj.cashfreeOrderOwners };
  }
  if (obj.rateLimitBuckets && typeof obj.rateLimitBuckets === 'object') {
    base.rateLimitBuckets = { ...obj.rateLimitBuckets };
  }
  base.updatedAtIso =
    typeof obj.updatedAtIso === 'string' ? obj.updatedAtIso : new Date().toISOString();
  return base;
}

export class DurableServerStore {
  public cashfreeLedger = new Map<string, CashfreePaymentRecord>();
  public cashfreeOrderOwners = new Map<string, string>();
  public saptienPaySessions = new Map<string, SaptienPaySessionPublic>();
  public saptienPaySessionOwners = new Map<string, string | null>();
  public liveUpiUtrToOrderId = new Map<string, string>();
  public rateLimitBuckets = new Map<string, number[]>();

  private loadedFromDisk = false;
  private lastDiskMtimeMs = 0;
  private redisLoaded = false;

  public getActiveBackend(): 'memory' | 'redis_rest' | 'file' {
    return getBackendMode();
  }

  private hydrateFromSnapshot(snap: DurableServerSnapshot) {
    this.saptienPaySessions = new Map(Object.entries(snap.saptienPaySessions));
    this.saptienPaySessionOwners = new Map(Object.entries(snap.saptienPaySessionOwners));
    this.liveUpiUtrToOrderId = new Map(Object.entries(snap.liveUpiUtrToOrderId));
    this.cashfreeLedger = new Map(Object.entries(snap.cashfreeLedger));
    this.cashfreeOrderOwners = new Map(Object.entries(snap.cashfreeOrderOwners));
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
      version: 1,
      saptienPaySessions: Object.fromEntries(this.saptienPaySessions),
      saptienPaySessionOwners: Object.fromEntries(this.saptienPaySessionOwners),
      liveUpiUtrToOrderId: Object.fromEntries(this.liveUpiUtrToOrderId),
      cashfreeLedger: Object.fromEntries(this.cashfreeLedger),
      cashfreeOrderOwners: Object.fromEntries(this.cashfreeOrderOwners),
      rateLimitBuckets: prunedBuckets,
      updatedAtIso: new Date().toISOString(),
    };
  }

  /**
   * Synchronize in-memory view from the configured durable store before handling
   * a request. On file backend, re-reads only when mtime changed (fast + restart-safe).
   */
  public async syncIn(): Promise<void> {
    const mode = getBackendMode();
    if (mode === 'memory') return;

    if (mode === 'redis_rest') {
      const url = (process.env.REDIS_REST_URL || '').trim().replace(/\/$/, '');
      const token = (process.env.REDIS_REST_TOKEN || '').trim();
      const redisKey = (process.env.REDIS_STATE_KEY || DEFAULT_REDIS_KEY).trim();
      if (url && token) {
        try {
          const resp = await fetch(`${url}/get/${encodeURIComponent(redisKey)}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (resp.ok) {
            const payload = (await resp.json().catch(() => ({}))) as { result?: string | null };
            if (payload.result) {
              this.hydrateFromSnapshot(sanitizeSnapshot(JSON.parse(payload.result)));
            }
            this.redisLoaded = true;
            return;
          }
        } catch (err) {
          if (!this.redisLoaded) {
            console.warn('Redis REST store unreachable; falling back to local durable file:', err);
          }
        }
      }
    }

    const filePath = getStateFilePath();
    try {
      if (!fs.existsSync(filePath)) {
        this.loadedFromDisk = true;
        return;
      }
      const stat = fs.statSync(filePath);
      if (!this.loadedFromDisk || stat.mtimeMs > this.lastDiskMtimeMs) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        this.hydrateFromSnapshot(sanitizeSnapshot(parsed));
        this.lastDiskMtimeMs = stat.mtimeMs;
        this.loadedFromDisk = true;
      }
    } catch {
      this.loadedFromDisk = true;
    }
  }

  /**
   * Persist state durably using atomic temp-file rename (local/single-instance)
   * and/or Upstash/Redis REST API (multi-instance).
   */
  public async persist(): Promise<void> {
    pruneMapSize(this.saptienPaySessions, MAX_SAPTIEN_PAY_SESSIONS);
    for (const key of Array.from(this.saptienPaySessionOwners.keys())) {
      if (!this.saptienPaySessions.has(key)) {
        this.saptienPaySessionOwners.delete(key);
      }
    }
    pruneMapSize(this.cashfreeLedger, MAX_LEDGER_ENTRIES);
    pruneMapSize(this.cashfreeOrderOwners, MAX_LEDGER_ENTRIES);
    pruneMapSize(this.rateLimitBuckets, MAX_RATE_LIMIT_KEYS);

    const mode = getBackendMode();
    if (mode === 'memory') return;

    const snapJson = JSON.stringify(this.toSnapshot());

    if (mode === 'redis_rest') {
      const url = (process.env.REDIS_REST_URL || '').trim().replace(/\/$/, '');
      const token = (process.env.REDIS_REST_TOKEN || '').trim();
      const redisKey = (process.env.REDIS_STATE_KEY || DEFAULT_REDIS_KEY).trim();
      if (url && token) {
        try {
          const resp = await fetch(`${url}/set/${encodeURIComponent(redisKey)}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'text/plain; charset=utf-8',
            },
            body: snapJson,
          });
          if (resp.ok) return;
        } catch (err) {
          console.warn('Redis REST persist failed; writing local fallback file:', err);
        }
      }
    }

    const filePath = getStateFilePath();
    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${filePath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpPath, snapJson, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, filePath);
      this.lastDiskMtimeMs = fs.statSync(filePath).mtimeMs;
    } catch (err) {
      console.warn('Could not persist durable server state file:', err);
    }
  }

  public clearAll(options?: { deleteFile?: boolean }) {
    this.cashfreeLedger.clear();
    this.cashfreeOrderOwners.clear();
    this.saptienPaySessions.clear();
    this.saptienPaySessionOwners.clear();
    this.liveUpiUtrToOrderId.clear();
    this.rateLimitBuckets.clear();
    this.loadedFromDisk = false;
    this.lastDiskMtimeMs = 0;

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
