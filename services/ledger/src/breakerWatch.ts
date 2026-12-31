/**
 * Section 36: trips circuit breakers automatically on spikes, and records each automatic change so
 * platform admins are alerted and can see it on the admin page.
 *
 * - Provider failure spike: when enough jobs on one provider model finished recently and too many of
 *   them failed for technical reasons, its breaker opens. After a cool-down it moves to half-open
 *   (new jobs allowed again); it closes once jobs succeed, or opens again if they keep failing.
 * - Workspace spending spike: when a workspace's spending in the last hour is far above its usual
 *   hourly spending (and above a floor), its breaker opens and stays open until an admin closes it.
 *
 * An admin's own change to a breaker wins for a grace period: the watcher won't undo it straight away.
 * In-flight jobs always finish; an open breaker only blocks new reservations.
 */
import type { Db } from './db.js';
import { AdvarixError } from './errors.js';
import type { CostGateway } from './gateway.js';

export const WATCHER = 'system:breaker-watch';

export interface WatchConfig {
  /** Window for judging provider failures, in minutes. */
  providerWindowMinutes: number;
  /** Fewest finished jobs in the window before a provider can trip. */
  providerMinJobs: number;
  /** Share of finished jobs that failed for technical reasons, 0–1. */
  providerFailureRate: number;
  /** How long an automatically opened provider breaker stays open before half-open, in minutes. */
  providerCooldownMinutes: number;
  /** Successful jobs needed while half-open before closing. */
  providerRecoverJobs: number;
  /** A workspace's last-hour spending must be at least this many times its usual hour… */
  tenantSpikeMultiple: number;
  /** …and at least this many credits. 0 turns workspace spike tripping off. */
  tenantSpikeMinCredits: number;
  /** Days of history that make up "usual". */
  tenantBaselineDays: number;
  /** Minutes after an admin changes a breaker during which the watcher leaves it alone. */
  adminGraceMinutes: number;
}

export const WATCH_DEFAULTS: WatchConfig = {
  providerWindowMinutes: 15,
  providerMinJobs: 10,
  providerFailureRate: 0.5,
  providerCooldownMinutes: 30,
  providerRecoverJobs: 3,
  tenantSpikeMultiple: 10,
  tenantSpikeMinCredits: 10000,
  tenantBaselineDays: 7,
  adminGraceMinutes: 60,
};

const ENV_KEYS: Record<keyof WatchConfig, string> = {
  providerWindowMinutes: 'BREAKER_PROVIDER_WINDOW_MINUTES',
  providerMinJobs: 'BREAKER_PROVIDER_MIN_JOBS',
  providerFailureRate: 'BREAKER_PROVIDER_FAILURE_RATE',
  providerCooldownMinutes: 'BREAKER_PROVIDER_COOLDOWN_MINUTES',
  providerRecoverJobs: 'BREAKER_PROVIDER_RECOVER_JOBS',
  tenantSpikeMultiple: 'BREAKER_TENANT_SPIKE_MULTIPLE',
  tenantSpikeMinCredits: 'BREAKER_TENANT_SPIKE_MIN_CREDITS',
  tenantBaselineDays: 'BREAKER_TENANT_BASELINE_DAYS',
  adminGraceMinutes: 'BREAKER_ADMIN_GRACE_MINUTES',
};

/** Settings from the environment; a missing or unusable value keeps the default. */
export function watchConfig(env: Record<string, string | undefined> = process.env): WatchConfig {
  const out = { ...WATCH_DEFAULTS };
  for (const [k, name] of Object.entries(ENV_KEYS) as [keyof WatchConfig, string][]) {
    const raw = env[name];
    if (raw == null || raw.trim() === '') continue;
    const v = Number(raw);
    const ok = k === 'providerFailureRate' ? v > 0 && v <= 1 : Number.isFinite(v) && v >= (k === 'tenantSpikeMinCredits' ? 0 : 1);
    if (ok) out[k] = k === 'providerFailureRate' ? v : Math.floor(v);
  }
  return out;
}

export interface WatchResult { opened: string[]; halfOpened: string[]; closed: string[] }

interface BreakerRow { scope: string; scope_id: string; state: string; changed_by: string; changed_at: Date }

const minutes = (n: number) => n * 60_000;

export async function watchBreakers(db: Db, gw: CostGateway, opts: { config?: WatchConfig; now?: Date } = {}): Promise<WatchResult> {
  const cfg = opts.config ?? WATCH_DEFAULTS;
  const now = opts.now ?? new Date();
  const result: WatchResult = { opened: [], halfOpened: [], closed: [] };
  const rows = (await db.query<BreakerRow>('SELECT scope, scope_id, state, changed_by, changed_at FROM circuit_breakers')).rows;
  const breakers = new Map(rows.map((r) => [`${r.scope}:${r.scope_id}`, r]));
  // An admin changed it recently: leave it alone.
  const adminHolds = (b?: BreakerRow) => Boolean(b && !b.changed_by.startsWith('system:') && now.getTime() - b.changed_at.getTime() < minutes(cfg.adminGraceMinutes));

  const change = async (scope: 'provider_model' | 'tenant', scopeId: string, state: 'open' | 'half_open' | 'closed', reason: string, detail: Record<string, unknown>) => {
    await gw.setBreaker({ scope, scopeId, state, reason, actorId: WATCHER, actorType: 'system', at: now });
    await db.query('INSERT INTO breaker_trips (scope, scope_id, state, reason, detail, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [scope, scopeId, state, reason, JSON.stringify(detail), now]);
    (state === 'open' ? result.opened : state === 'half_open' ? result.halfOpened : result.closed).push(`${scope}:${scopeId}`);
  };

  // Provider models: finished jobs in the window (or since the breaker went half-open).
  const since = new Date(now.getTime() - minutes(cfg.providerWindowMinutes));
  const finished = (await db.query<{ model: string; total: string; failed: string }>(
    `SELECT provider_model_id AS model, count(*) AS total, count(*) FILTER (WHERE state = 'failed_technical') AS failed
       FROM jobs
      WHERE state IN ('succeeded', 'partially_succeeded', 'failed_technical') AND updated_at > $1 AND updated_at <= $2
      GROUP BY provider_model_id`,
    [since, now],
  )).rows.map((r) => ({ model: r.model, total: Number(r.total), failed: Number(r.failed) }));
  for (const f of finished) {
    const b = breakers.get(`provider_model:${f.model}`);
    if (adminHolds(b) || b?.state === 'open' || b?.state === 'half_open') continue;
    if (f.total >= cfg.providerMinJobs && f.failed / f.total >= cfg.providerFailureRate) {
      await change('provider_model', f.model, 'open', `Failure spike: ${f.failed} of ${f.total} jobs failed in ${cfg.providerWindowMinutes} minutes`, { failed: f.failed, total: f.total, window_minutes: cfg.providerWindowMinutes });
    }
  }
  for (const b of rows) {
    if (b.scope !== 'provider_model' || b.changed_by !== WATCHER) continue;
    if (b.state === 'open' && now.getTime() - b.changed_at.getTime() >= minutes(cfg.providerCooldownMinutes)) {
      await change('provider_model', b.scope_id, 'half_open', `Cool-down of ${cfg.providerCooldownMinutes} minutes over: trying new jobs again`, {});
    } else if (b.state === 'half_open') {
      const r = (await db.query<{ ok: string; failed: string }>(
        `SELECT count(*) FILTER (WHERE state IN ('succeeded', 'partially_succeeded')) AS ok, count(*) FILTER (WHERE state = 'failed_technical') AS failed
           FROM jobs WHERE provider_model_id = $1 AND updated_at > $2 AND updated_at <= $3`,
        [b.scope_id, b.changed_at, now],
      )).rows[0]!;
      const ok = Number(r.ok);
      const failed = Number(r.failed);
      const total = ok + failed;
      if (total >= cfg.providerRecoverJobs && failed / total >= cfg.providerFailureRate) {
        await change('provider_model', b.scope_id, 'open', `Still failing after the cool-down: ${failed} of ${total} jobs failed`, { failed, total });
      } else if (ok >= cfg.providerRecoverJobs) {
        await change('provider_model', b.scope_id, 'closed', `Recovered: ${ok} jobs succeeded after the cool-down`, { succeeded: ok, failed });
      }
    }
  }

  // Workspaces: credits reserved or spent on jobs started in the last hour, against the usual hour.
  if (cfg.tenantSpikeMinCredits > 0) {
    const hourAgo = new Date(now.getTime() - minutes(60));
    const baselineFrom = new Date(now.getTime() - cfg.tenantBaselineDays * 24 * minutes(60));
    const spend = (await db.query<{ tenant: string; recent: string; before: string }>(
      `SELECT tenant_id AS tenant,
              sum(GREATEST(reserved_credits, consumed_credits)) FILTER (WHERE created_at > $1) AS recent,
              coalesce(sum(GREATEST(reserved_credits, consumed_credits)) FILTER (WHERE created_at <= $1), 0) AS before
         FROM jobs WHERE created_at > $2 AND created_at <= $3
        GROUP BY tenant_id
       HAVING sum(GREATEST(reserved_credits, consumed_credits)) FILTER (WHERE created_at > $1) >= $4`,
      [hourAgo, baselineFrom, now, cfg.tenantSpikeMinCredits],
    )).rows;
    const hours = cfg.tenantBaselineDays * 24 - 1;
    for (const s of spend) {
      const recent = Number(s.recent);
      const usual = Number(s.before) / hours;
      const b = breakers.get(`tenant:${s.tenant}`);
      if (adminHolds(b) || b?.state === 'open') continue;
      if (recent >= cfg.tenantSpikeMultiple * usual) {
        await change('tenant', s.tenant, 'open', `Spending spike: ${recent} credits in the last hour, against about ${Math.round(usual)} in a usual hour`, { recent_credits: recent, usual_hour_credits: Math.round(usual) });
      }
    }
  }
  return result;
}

export interface BreakerView { scope: string; scopeId: string; state: string; reason: string | null; changedBy: string; changedAt: string; automatic: boolean }
export interface TripView { id: number; scope: string; scopeId: string; state: string; reason: string; detail: Record<string, unknown>; createdAt: string }

/** Every breaker that isn't plainly closed by default, and the latest automatic changes. */
export async function listBreakers(db: Db, limit = 50): Promise<{ breakers: BreakerView[]; trips: TripView[] }> {
  const b = await db.query<BreakerRow & { tripped_reason: string | null }>('SELECT scope, scope_id, state, tripped_reason, changed_by, changed_at FROM circuit_breakers ORDER BY (state = \'closed\'), changed_at DESC LIMIT 200');
  const t = await db.query('SELECT id, scope, scope_id, state, reason, detail, created_at FROM breaker_trips ORDER BY id DESC LIMIT $1', [Math.min(Math.max(1, limit), 200)]);
  return {
    breakers: b.rows.map((r) => ({ scope: r.scope, scopeId: r.scope_id, state: r.state, reason: r.tripped_reason, changedBy: r.changed_by.startsWith('system:') ? 'automatic' : 'admin', changedAt: r.changed_at.toISOString(), automatic: r.changed_by.startsWith('system:') })),
    trips: t.rows.map((r) => ({ id: Number(r.id), scope: r.scope, scopeId: r.scope_id, state: r.state, reason: r.reason, detail: r.detail, createdAt: r.created_at.toISOString() })),
  };
}

/**
 * Automatic openings nobody has been told about yet, marked as told in the same statement so two
 * callers never both send them. The app emails platform admins about them.
 */
export async function claimBreakerAlerts(db: Db, limit = 20): Promise<TripView[]> {
  const r = await db.query(
    `UPDATE breaker_trips SET notified_at = now()
      WHERE id IN (SELECT id FROM breaker_trips WHERE notified_at IS NULL AND state = 'open' ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING id, scope, scope_id, state, reason, detail, created_at`,
    [Math.min(Math.max(1, limit), 100)],
  );
  // Recoveries and half-opens don't need an alert; mark them so the list stays short.
  await db.query(`UPDATE breaker_trips SET notified_at = now() WHERE notified_at IS NULL AND state <> 'open'`);
  return r.rows.map((x) => ({ id: Number(x.id), scope: x.scope, scopeId: x.scope_id, state: x.state, reason: x.reason, detail: x.detail, createdAt: x.created_at.toISOString() })).sort((a, b) => a.id - b.id);
}

/** An admin opens or closes a breaker from the app. */
export async function adminSetBreaker(gw: CostGateway, p: { scope: unknown; scopeId: unknown; state: unknown; reason: unknown; actorId: unknown }): Promise<{ ok: true }> {
  const scopes = ['platform', 'provider_model', 'tenant'] as const;
  const states = ['open', 'closed'] as const;
  const scope = scopes.find((s) => s === p.scope);
  const state = states.find((s) => s === p.state);
  const scopeId = typeof p.scopeId === 'string' ? p.scopeId.trim() : '';
  const reason = typeof p.reason === 'string' ? p.reason.trim().slice(0, 300) : '';
  const actorId = typeof p.actorId === 'string' ? p.actorId.trim() : '';
  if (!scope || !state || !scopeId || scopeId.length > 200 || !reason || !actorId) throw new AdvarixError('VALIDATION_FAILED', 'Choose what to pause, open or closed, and give a reason.');
  if (scope === 'platform' && scopeId !== 'all') throw new AdvarixError('VALIDATION_FAILED', 'The platform breaker is called "all".');
  await gw.setBreaker({ scope, scopeId, state, reason, actorId: `admin:${actorId}`, actorType: 'admin' });
  return { ok: true };
}

