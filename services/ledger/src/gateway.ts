import { randomBytes } from 'node:crypto';
/**
 * Hard cost gateway and credit ledger.
 * Sections 11 (cost gateway), 13 (budgets), 14 (ledger), 15 (price snapshots), 34 (reconciliation), 36 (circuit breakers).
 *
 * Rules this module guarantees:
 * - Every billable job passes reserve() before it can run.
 * - Reservations are atomic under concurrency (row locks inside one transaction).
 * - Every ledger write has a unique idempotency key, so retries never double charge.
 * - The ledger is append-only (also enforced by a database trigger).
 * - Lock order is always: job → credit account → budget usage rows (by id), to avoid deadlocks.
 */
import { randomUUID } from 'node:crypto';
import { AdvarixError } from './errors.js';
import { withTx, type Db, type Tx } from './db.js';
import { roleAllows, type Action, type Role } from './permissions.js';
import { creditsForCost, DEFAULT_ALLOWANCE, floorCredits, PLANNING_MARGIN, roundingFor } from './pricing.js';
import { assertTransition, type JobState } from './stateMachine.js';

export type Channel = 'ui' | 'api' | 'agent' | 'workflow';
export type LotKind = 'promotional' | 'subscription' | 'purchased';
export const LOT_KINDS: LotKind[] = ['promotional', 'subscription', 'purchased'];
export type LedgerType = 'grant' | 'purchase' | 'reserve' | 'consume' | 'release' | 'expire' | 'restore' | 'refund' | 'adjust';

export interface Job {
  id: string;
  tenant_id: string;
  project_id: string;
  user_id: string;
  team_id: string | null;
  channel: Channel;
  provider_model_id: string;
  idempotency_key: string;
  state: JobState;
  unit: string;
  units_worst_case: number;
  units_expected: number;
  approved_credits_per_unit: number;
  estimated_credits: number;
  worst_case_credits: number;
  reserved_credits: number;
  consumed_credits: number;
  restored_credits: number;
  overrun_approved_credits: number;
  absorbed_credits: number;
  attempt: number;
  correlation_id: string;
  error_code: string | null;
  /** The provider's cost per unit when the job was estimated, in micro-dollars (null before migration 005 if unpriced). */
  cost_micros_per_unit: number | null;
  units_used: number;
  /** What the provider charged Studio for this job, delivered or not (Sections 27, 28). */
  provider_cost_micros: number;
  failure_kind: FailureKind | null;
}

export const FAILURE_KINDS = ['provider_error', 'timeout', 'empty_output', 'corrupt_output', 'incomplete_render', 'policy_blocked', 'other'] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

/** How a failed job is reported: why, and how many units the provider charged for anyway. */
export interface FailureInput {
  errorCode: string;
  detail?: string;
  actorId?: string;
  failureKind?: FailureKind;
  providerChargedUnits?: number;
}

export interface UsageTotals {
  delivered: number; failed_technical: number; failed_policy: number; cancelled: number; units: number;
  credits: number; restored: number; absorbed: number; cost_micros: number; failed_cost_micros: number;
}

export interface Profitability {
  since: string; until: string; as_of: string;
  models: Array<UsageTotals & { provider_model_id: string; unit: string }>;
  tenants: Array<UsageTotals & { tenant_id: string }>;
  projects: Array<UsageTotals & { tenant_id: string; project_id: string }>;
  failures: Array<{ failure_kind: string; jobs: number; cost_micros: number }>;
  liabilities: { purchased: number; subscription: number; promotional: number; reserved: number };
}

export interface Balance {
  tenant_id: string;
  available: number;
  reserved: number;
}

export interface EstimateInput {
  tenantId: string;
  /** The workspace's plan, for models limited to some plans (Section 21 subscription eligibility). */
  planId?: string | null;
  projectId: string;
  userId: string;
  teamId?: string;
  channel?: Channel;
  providerModelId: string;
  unitsWorstCase: number;
  unitsExpected: number;
  idempotencyKey: string;
  correlationId?: string;
  /** Seconds after reservation before the job counts as stuck (Section 34). */
  deadlineSeconds?: number;
}

const NUMERIC_JOB_FIELDS = [
  'units_worst_case', 'units_expected', 'approved_credits_per_unit', 'estimated_credits', 'worst_case_credits',
  'reserved_credits', 'consumed_credits', 'restored_credits', 'overrun_approved_credits', 'absorbed_credits', 'attempt',
  'units_used', 'provider_cost_micros',
] as const;

const DAY_MS = 24 * 3600 * 1000;

export interface RegistryInput {
  providerModelId: string; unit: string; directCostMicrosPerUnit: number; lowestCreditPriceMicros: number;
  /** Omit to use the standard formula: cost x (1 + allowance) x 1,000, rounded up. */
  creditsPerUnit?: number;
  provider?: string | null; modelName?: string | null; modelVersion?: string | null; accessRoute?: string | null;
  options?: Record<string, unknown>; allowance?: number; marginTarget?: number | null; minCredits?: number;
  extras?: Record<string, unknown>; commercialUse?: boolean | null; planIds?: string[] | null; status?: 'active' | 'inactive';
  sourceUrl?: string | null; verifiedAt?: string | Date | null; retiresAt?: string | Date | null; replacementModelId?: string | null;
  note?: string | null; effectiveFrom?: string | Date; actorId?: string; rollbackOf?: number;
}

export interface RegistryEntry {
  id: number; provider_model_id: string; unit: string; credits_per_unit: number; direct_cost_micros_per_unit: number; effective_from: string;
  provider: string | null; model_name: string | null; model_version: string | null; access_route: string | null; currency: string;
  options: Record<string, unknown>; allowance: number; margin_target: number | null; min_credits: number; extras: Record<string, unknown>;
  commercial_use: boolean | null; plan_ids: string[] | null; status: 'active' | 'inactive'; source_url: string | null;
  verified_at: string | null; retires_at: string | null; replacement_model_id: string | null; note: string | null;
}

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

function toRegistryEntry(row: Record<string, any>): RegistryEntry {
  return {
    id: Number(row.id), provider_model_id: row.provider_model_id, unit: row.unit, credits_per_unit: Number(row.credits_per_unit),
    direct_cost_micros_per_unit: Number(row.direct_cost_micros_per_unit), effective_from: iso(row.effective_from)!,
    provider: row.provider ?? null, model_name: row.model_name ?? null, model_version: row.model_version ?? null, access_route: row.access_route ?? null,
    currency: row.currency ?? 'USD', options: row.options ?? {}, allowance: Number(row.allowance ?? DEFAULT_ALLOWANCE),
    margin_target: row.margin_target == null ? null : Number(row.margin_target), min_credits: Number(row.min_credits ?? 0), extras: row.extras ?? {},
    commercial_use: row.commercial_use ?? null, plan_ids: row.plan_ids ?? null, status: row.status ?? 'active', source_url: row.source_url ?? null,
    verified_at: iso(row.verified_at), retires_at: iso(row.retires_at), replacement_model_id: row.replacement_model_id ?? null, note: row.note ?? null,
  };
}

function toJob(row: Record<string, unknown>): Job {
  const job = { ...row } as Record<string, unknown>;
  for (const f of NUMERIC_JOB_FIELDS) job[f] = Number(job[f] ?? 0);
  job.cost_micros_per_unit = job.cost_micros_per_unit == null ? null : Number(job.cost_micros_per_unit);
  return job as unknown as Job;
}

function assertPositiveInt(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new AdvarixError('VALIDATION_FAILED', `${name} must be a whole number greater than zero.`, { details: { field: name } });
  }
}

function assertNonNegativeInt(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AdvarixError('VALIDATION_FAILED', `${name} must be a whole number of zero or more.`, { details: { field: name } });
  }
}

function periodStart(period: 'daily' | 'monthly' | 'lifetime', now: Date): string {
  if (period === 'lifetime') return '1970-01-01';
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  if (period === 'monthly') return `${y}-${m}-01`;
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export class CostGateway {
  constructor(readonly db: Db, private readonly clock: () => Date = () => new Date()) {}

  // ───────────────────────── permissions and audit ─────────────────────────

  private async requireRole(q: Tx | Db, tenantId: string, userId: string, action: Action): Promise<Role> {
    const r = await q.query(
      `SELECT role FROM memberships WHERE tenant_id = $1 AND user_id = $2 AND status = 'active'`,
      [tenantId, userId],
    );
    const role = r.rows[0]?.role as Role | undefined;
    if (!role) {
      throw new AdvarixError('FORBIDDEN', 'You do not have access to this workspace.', { details: { action } });
    }
    if (!roleAllows(role, action)) {
      throw new AdvarixError('FORBIDDEN', `Your role (${role}) is not allowed to do this.`, { details: { action, role } });
    }
    return role;
  }

  private async audit(
    q: Tx | Db,
    e: { tenantId: string | null; actorId: string; actorType?: string; action: string; targetType: string; targetId: string; outcome: 'allowed' | 'denied' | 'done'; detail?: Record<string, unknown>; correlationId: string },
  ): Promise<void> {
    // An erased (closed) workspace never gets a person's identifier back in its log, even from a refused call.
    await q.query(
      `INSERT INTO audit_events (tenant_id, actor_id, actor_type, action, target_type, target_id, outcome, detail, correlation_id)
       SELECT $1, CASE WHEN $2 LIKE '%@%' AND EXISTS (SELECT 1 FROM tenants WHERE id = $1 AND status = 'closed') THEN 'erased' ELSE $2 END,
              $3,$4,$5,$6,$7,$8,$9`,
      [e.tenantId, e.actorId, e.actorType ?? 'user', e.action, e.targetType, e.targetId, e.outcome, JSON.stringify(e.detail ?? {}), e.correlationId],
    );
  }

  /** Run a transaction; if it is denied, record the denial in the audit log after rolling back. */
  private async guarded<T>(
    ctx: { tenantId: string | null; actorId: string; action: string; targetType: string; targetId: string; correlationId: string },
    fn: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    try {
      return await withTx(this.db, fn);
    } catch (err) {
      if (err instanceof AdvarixError) {
        await this.audit(this.db, { ...ctx, outcome: 'denied', detail: { code: err.code, message: err.message } }).catch(() => undefined);
      }
      throw err;
    }
  }

  // ───────────────────────── ledger primitives ─────────────────────────

  private async lockAccount(tx: Tx, tenantId: string): Promise<Balance> {
    const r = await tx.query('SELECT tenant_id, available, reserved FROM credit_accounts WHERE tenant_id = $1 FOR UPDATE', [tenantId]);
    if (!r.rowCount) throw new AdvarixError('NOT_FOUND', 'This workspace has no credit account.');
    return { tenant_id: tenantId, available: Number(r.rows[0].available), reserved: Number(r.rows[0].reserved) };
  }

  private async lockJob(tx: Tx, jobId: string): Promise<Job> {
    const r = await tx.query('SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
    if (!r.rowCount) throw new AdvarixError('NOT_FOUND', 'Job not found.');
    return toJob(r.rows[0]);
  }

  /**
   * Append one ledger entry and move credits between the available and reserved buckets.
   * The account row must already be locked by the caller.
   */
  private async post(
    tx: Tx,
    p: { tenantId: string; type: LedgerType; amount: number; key: string; reason: string; actorId: string; correlationId: string; jobId?: string; paymentEventId?: string; direction?: 1 | -1; lotKind?: LotKind; expiresAt?: Date | null; lotId?: number },
  ): Promise<Balance> {
    assertNonNegativeInt('amount', p.amount);
    const acct = await this.lockAccount(tx, p.tenantId);
    let { available, reserved } = acct;
    const a = p.amount;
    switch (p.type) {
      case 'grant':
      case 'purchase':
      case 'restore':
        available += a;
        break;
      case 'reserve':
        available -= a;
        reserved += a;
        break;
      case 'consume':
        reserved -= a;
        break;
      case 'release':
        reserved -= a;
        available += a;
        break;
      case 'refund':
      case 'expire':
        available -= a;
        break;
      case 'adjust':
        available += (p.direction ?? 1) * a;
        break;
    }
    if (available < 0) {
      throw new AdvarixError('INSUFFICIENT_CREDITS', 'Not enough credits.', { details: { available: acct.available, needed: a } });
    }
    if (reserved < 0) throw new AdvarixError('INTERNAL_ERROR', 'Reserved credits would go below zero.');
    const reason = p.type === 'adjust' ? `${(p.direction ?? 1) > 0 ? 'credit' : 'debit'}:${p.reason}` : p.reason;
    await tx.query(
      `INSERT INTO ledger_entries (tenant_id, type, amount, available_after, reserved_after, job_id, payment_event_id, reason_code, idempotency_key, actor_id, correlation_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [p.tenantId, p.type, a, available, reserved, p.jobId ?? null, p.paymentEventId ?? null, reason, p.key, p.actorId, p.correlationId],
    );
    await tx.query(
      'UPDATE credit_accounts SET available = $2, reserved = $3, version = version + 1, updated_at = now() WHERE tenant_id = $1',
      [p.tenantId, available, reserved],
    );
    await this.moveLots(tx, p);
    return { tenant_id: p.tenantId, available, reserved };
  }

  /**
   * Keep the credit lots in step with one ledger entry (Section 25). Runs inside post(), after the
   * account row is locked, so lots are only ever changed under that lock.
   */
  private async moveLots(
    tx: Tx,
    p: { tenantId: string; type: LedgerType; amount: number; key: string; jobId?: string; paymentEventId?: string; direction?: 1 | -1; lotKind?: LotKind; expiresAt?: Date | null; lotId?: number },
  ): Promise<void> {
    const a = p.amount;
    if (a === 0) return;
    const addLot = (kind: LotKind, amount: number, expiresAt: Date | null = null) => tx.query(
      `INSERT INTO credit_lots (tenant_id, kind, initial, remaining, expires_at, payment_event_id, source_key) VALUES ($1,$2,$3,$3,$4,$5,$6)`,
      [p.tenantId, kind, amount, expiresAt, p.paymentEventId ?? null, p.key],
    );
    const holds = async () => p.jobId
      ? (await tx.query('SELECT * FROM job_credit_holds WHERE job_id = $1 ORDER BY seq', [p.jobId])).rows.map((h) => ({
        seq: Number(h.seq), lot: Number(h.lot_id), held: Number(h.held), consumed: Number(h.consumed), released: Number(h.released), restored: Number(h.restored),
      }))
      : [];
    const giveBack = (lot: number, amount: number) => tx.query('UPDATE credit_lots SET remaining = remaining + $2 WHERE id = $1', [lot, amount]);
    switch (p.type) {
      case 'grant':
        await addLot(p.lotKind ?? 'promotional', a, p.expiresAt ?? null);
        return;
      case 'purchase':
        // A paid plan month is subscription credit with its month's end as expiry; a credit pack never expires.
        if (p.lotKind === 'subscription') await addLot('subscription', a, p.expiresAt ?? null);
        else await addLot('purchased', a, null);
        return;
      case 'adjust':
        if ((p.direction ?? 1) > 0) await addLot(p.lotKind ?? 'purchased', a, p.expiresAt ?? null);
        else await this.drainLots(tx, p.tenantId, a);
        return;
      case 'refund':
        if (p.lotId) await this.takeFromLot(tx, p.lotId, a);
        else await this.drainLots(tx, p.tenantId, a);
        return;
      case 'expire':
        if (!p.lotId) throw new AdvarixError('INTERNAL_ERROR', 'An expiry must name its credit lot.');
        await this.takeFromLot(tx, p.lotId, a);
        return;
      case 'reserve': {
        if (!p.jobId) throw new AdvarixError('INTERNAL_ERROR', 'A reservation must name its job.');
        const taken = await this.drainLots(tx, p.tenantId, a);
        let seq = Number((await tx.query('SELECT COALESCE(MAX(seq), 0) AS s FROM job_credit_holds WHERE job_id = $1', [p.jobId])).rows[0].s);
        for (const t of taken) {
          seq += 1;
          await tx.query('INSERT INTO job_credit_holds (job_id, lot_id, seq, held) VALUES ($1,$2,$3,$4)', [p.jobId, t.lot, seq, t.amount]);
        }
        return;
      }
      case 'consume': {
        // Spend the earliest-drawn credits first (they expire soonest).
        let left = a;
        for (const h of await holds()) {
          const take = Math.min(left, h.held - h.consumed - h.released);
          if (take <= 0) continue;
          await tx.query('UPDATE job_credit_holds SET consumed = consumed + $3 WHERE job_id = $1 AND seq = $2', [p.jobId, h.seq, take]);
          left -= take;
          if (!left) break;
        }
        return; // Reservations made before lots existed have no holds; their credits are simply spent.
      }
      case 'release': {
        // Give back the latest-drawn credits first, to the lots they came from.
        let left = a;
        for (const h of (await holds()).reverse()) {
          const give = Math.min(left, h.held - h.consumed - h.released);
          if (give <= 0) continue;
          await tx.query('UPDATE job_credit_holds SET released = released + $3 WHERE job_id = $1 AND seq = $2', [p.jobId, h.seq, give]);
          await giveBack(h.lot, give);
          left -= give;
          if (!left) break;
        }
        if (left > 0) await addLot('purchased', left, null);
        return;
      }
      case 'restore': {
        let left = a;
        for (const h of (await holds()).reverse()) {
          const give = Math.min(left, h.consumed - h.restored);
          if (give <= 0) continue;
          await tx.query('UPDATE job_credit_holds SET restored = restored + $3 WHERE job_id = $1 AND seq = $2', [p.jobId, h.seq, give]);
          await giveBack(h.lot, give);
          left -= give;
          if (!left) break;
        }
        // A restored credit whose lot has since expired comes back and is expired again by the next sweep.
        if (left > 0) await addLot('purchased', left, null);
        return;
      }
    }
  }

  /** Take `amount` from a tenant's spendable lots in spending order. Returns where it came from. */
  private async drainLots(tx: Tx, tenantId: string, amount: number): Promise<Array<{ lot: number; amount: number }>> {
    const r = await tx.query(
      `SELECT id, remaining FROM credit_lots
       WHERE tenant_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > $2)
       ORDER BY expires_at ASC NULLS LAST,
                CASE kind WHEN 'promotional' THEN 0 WHEN 'subscription' THEN 1 ELSE 2 END, id
       FOR UPDATE`,
      [tenantId, this.clock()],
    );
    const taken: Array<{ lot: number; amount: number }> = [];
    let left = amount;
    for (const row of r.rows) {
      const take = Math.min(left, Number(row.remaining));
      await this.takeFromLot(tx, Number(row.id), take);
      taken.push({ lot: Number(row.id), amount: take });
      left -= take;
      if (!left) break;
    }
    if (left > 0) {
      throw new AdvarixError('INSUFFICIENT_CREDITS', 'Not enough credits that are still valid.', { details: { needed: amount, missing: left } });
    }
    return taken;
  }

  private async takeFromLot(tx: Tx, lotId: number, amount: number): Promise<void> {
    const r = await tx.query('UPDATE credit_lots SET remaining = remaining - $2 WHERE id = $1 AND remaining >= $2', [lotId, amount]);
    if (!r.rowCount) throw new AdvarixError('INTERNAL_ERROR', 'A credit lot would go below zero.');
  }

  /** Expire a tenant's lots whose date has passed. Runs inside the caller's transaction with the account locked. */
  private async expireDueLots(tx: Tx, tenantId: string, correlationId: string): Promise<number> {
    const due = await tx.query(
      'SELECT id, remaining, kind FROM credit_lots WHERE tenant_id = $1 AND remaining > 0 AND expires_at <= $2 ORDER BY id FOR UPDATE',
      [tenantId, this.clock()],
    );
    let total = 0;
    for (const lot of due.rows) {
      const amount = Number(lot.remaining);
      const n = Number((await tx.query('SELECT count(*) AS n FROM ledger_entries WHERE idempotency_key LIKE $1', [`expire:lot:${lot.id}:%`])).rows[0].n);
      await this.post(tx, {
        tenantId, type: 'expire', amount, key: `expire:lot:${lot.id}:${n + 1}`, reason: `${lot.kind}_credits_expired`,
        actorId: 'system:expiry', correlationId, lotId: Number(lot.id),
      });
      total += amount;
    }
    return total;
  }

  /** Expire one workspace's due lots now, in its own transaction. Returns the credits expired. */
  async expireTenantCredits(tenantId: string): Promise<number> {
    const due = await this.db.query('SELECT 1 FROM credit_lots WHERE tenant_id = $1 AND remaining > 0 AND expires_at <= $2 LIMIT 1', [tenantId, this.clock()]);
    if (!due.rowCount) return 0;
    return withTx(this.db, async (tx) => {
      await this.lockAccount(tx, tenantId);
      return this.expireDueLots(tx, tenantId, randomUUID());
    });
  }

  /**
   * Expire every lot whose date has passed (the background run calls this). Returns how many workspaces
   * and credits were affected. Each workspace is its own transaction.
   */
  async expireCredits(): Promise<{ tenants: number; credits: number }> {
    const r = await this.db.query(
      'SELECT DISTINCT tenant_id FROM credit_lots WHERE remaining > 0 AND expires_at <= $1 LIMIT 500',
      [this.clock()],
    );
    let credits = 0;
    for (const row of r.rows) {
      credits += await withTx(this.db, async (tx) => {
        await this.lockAccount(tx, row.tenant_id);
        return this.expireDueLots(tx, row.tenant_id, randomUUID());
      });
    }
    return { tenants: r.rowCount ?? 0, credits };
  }

  /** The workspace's credits by type and expiry date, soonest first, for the billing dashboard. */
  async listLots(p: { tenantId: string; actorId: string }): Promise<Array<{ kind: LotKind; remaining: number; expires_at: string | null }>> {
    await this.requireRole(this.db, p.tenantId, p.actorId, 'credits.view');
    const r = await this.db.query(
      `SELECT kind, remaining, expires_at FROM credit_lots WHERE tenant_id = $1 AND remaining > 0
       ORDER BY expires_at ASC NULLS LAST, CASE kind WHEN 'promotional' THEN 0 WHEN 'subscription' THEN 1 ELSE 2 END, id`,
      [p.tenantId],
    );
    return r.rows.map((x) => ({ kind: x.kind, remaining: Number(x.remaining), expires_at: x.expires_at ? new Date(x.expires_at).toISOString() : null }));
  }

  /** Credits charged per project since a date, net of restores (Section 24: project expenses). */
  async projectSpend(p: { tenantId: string; actorId: string; since: string | Date }): Promise<Array<{ project_id: string; credits: number; jobs: number }>> {
    await this.requireRole(this.db, p.tenantId, p.actorId, 'credits.view');
    const since = new Date(p.since);
    if (Number.isNaN(since.getTime())) throw new AdvarixError('VALIDATION_FAILED', 'since must be a date.');
    const r = await this.db.query(
      `SELECT project_id, COALESCE(sum(consumed_credits - restored_credits), 0) AS credits, count(*) FILTER (WHERE consumed_credits > 0) AS jobs
         FROM jobs WHERE tenant_id = $1 AND created_at >= $2 GROUP BY project_id
       HAVING sum(consumed_credits - restored_credits) > 0 ORDER BY credits DESC LIMIT 50`,
      [p.tenantId, since],
    );
    return r.rows.map((x) => ({ project_id: x.project_id, credits: Number(x.credits), jobs: Number(x.jobs) }));
  }

  /**
   * Platform-wide costs and credit use for jobs settled in [since, until) (Section 28), for staff reports.
   * Credits are net of restores; provider cost includes what failed jobs cost Studio. Also the credits
   * customers hold now (a liability: work Studio owes), by kind.
   */
  async profitability(p: { since: string | Date; until?: string | Date }): Promise<Profitability> {
    const since = new Date(p.since);
    const until = p.until ? new Date(p.until) : this.clock();
    if (Number.isNaN(since.getTime()) || Number.isNaN(until.getTime()) || since >= until) {
      throw new AdvarixError('VALIDATION_FAILED', 'since must be a date before until.');
    }
    const cols = `count(*) FILTER (WHERE state IN ('succeeded', 'partially_succeeded')) AS delivered,
        count(*) FILTER (WHERE state = 'failed_technical') AS failed_technical,
        count(*) FILTER (WHERE state = 'failed_policy') AS failed_policy,
        count(*) FILTER (WHERE state = 'cancelled') AS cancelled,
        COALESCE(sum(units_used), 0) AS units,
        COALESCE(sum(consumed_credits - restored_credits), 0) AS credits,
        COALESCE(sum(restored_credits), 0) AS restored,
        COALESCE(sum(absorbed_credits), 0) AS absorbed,
        COALESCE(sum(provider_cost_micros), 0) AS cost_micros,
        COALESCE(sum(provider_cost_micros) FILTER (WHERE state IN ('failed_technical', 'failed_policy')), 0) AS failed_cost_micros`;
    const where = `state IN ('succeeded', 'partially_succeeded', 'failed_technical', 'failed_policy', 'cancelled') AND updated_at >= $1 AND updated_at < $2`;
    const num = (row: Record<string, unknown>) => ({
      delivered: Number(row.delivered), failed_technical: Number(row.failed_technical), failed_policy: Number(row.failed_policy),
      cancelled: Number(row.cancelled), units: Number(row.units), credits: Number(row.credits), restored: Number(row.restored),
      absorbed: Number(row.absorbed), cost_micros: Number(row.cost_micros), failed_cost_micros: Number(row.failed_cost_micros),
    });
    const [models, tenants, projects, failures, lots, reserved] = await Promise.all([
      this.db.query(`SELECT provider_model_id, unit, ${cols} FROM jobs WHERE ${where} GROUP BY provider_model_id, unit ORDER BY provider_model_id`, [since, until]),
      this.db.query(`SELECT tenant_id, ${cols} FROM jobs WHERE ${where} GROUP BY tenant_id ORDER BY sum(provider_cost_micros) DESC, tenant_id LIMIT 500`, [since, until]),
      this.db.query(`SELECT tenant_id, project_id, ${cols} FROM jobs WHERE ${where} GROUP BY tenant_id, project_id ORDER BY sum(provider_cost_micros) DESC, project_id LIMIT 50`, [since, until]),
      this.db.query(
        `SELECT failure_kind, count(*) AS jobs, COALESCE(sum(provider_cost_micros), 0) AS cost_micros FROM jobs
          WHERE state IN ('failed_technical', 'failed_policy') AND updated_at >= $1 AND updated_at < $2 GROUP BY failure_kind ORDER BY failure_kind`,
        [since, until],
      ),
      this.db.query(
        `SELECT kind, COALESCE(sum(remaining), 0) AS credits FROM credit_lots WHERE remaining > 0 AND (expires_at IS NULL OR expires_at > $1) GROUP BY kind`,
        [this.clock()],
      ),
      this.db.query('SELECT COALESCE(sum(reserved), 0) AS credits FROM credit_accounts'),
    ]);
    const liabilities = { purchased: 0, subscription: 0, promotional: 0, reserved: Number(reserved.rows[0].credits) };
    for (const r of lots.rows) liabilities[r.kind as 'purchased' | 'subscription' | 'promotional'] = Number(r.credits);
    return {
      since: since.toISOString(), until: until.toISOString(), as_of: this.clock().toISOString(),
      models: models.rows.map((r) => ({ provider_model_id: r.provider_model_id, unit: r.unit, ...num(r) })),
      tenants: tenants.rows.map((r) => ({ tenant_id: r.tenant_id, ...num(r) })),
      projects: projects.rows.map((r) => ({ tenant_id: r.tenant_id, project_id: r.project_id, ...num(r) })),
      failures: failures.rows.map((r) => ({ failure_kind: r.failure_kind ?? 'other', jobs: Number(r.jobs), cost_micros: Number(r.cost_micros) })),
      liabilities,
    };
  }

  /** Accounts whose lots or holds don't add up to the stored balance (should always be empty). */
  async verifyLots(): Promise<Array<{ tenant_id: string; available: number; lots: number; reserved: number; held: number }>> {
    const r = await this.db.query(
      `SELECT a.tenant_id, a.available, a.reserved,
              COALESCE((SELECT sum(remaining) FROM credit_lots l WHERE l.tenant_id = a.tenant_id), 0) AS lots,
              COALESCE((SELECT sum(h.held - h.consumed - h.released) FROM job_credit_holds h JOIN jobs j ON j.id = h.job_id WHERE j.tenant_id = a.tenant_id), 0) AS held
       FROM credit_accounts a`,
    );
    return r.rows
      .map((x) => ({ tenant_id: x.tenant_id, available: Number(x.available), lots: Number(x.lots), reserved: Number(x.reserved), held: Number(x.held) }))
      .filter((x) => x.available !== x.lots || x.reserved !== x.held);
  }

  private async ledgerKeyExists(q: Tx | Db, key: string): Promise<boolean> {
    const r = await q.query('SELECT 1 FROM ledger_entries WHERE idempotency_key = $1', [key]);
    return (r.rowCount ?? 0) > 0;
  }

  private async setState(tx: Tx, job: Job, to: JobState, actorId: string, reason: string, extra: Record<string, unknown> = {}): Promise<Job> {
    assertTransition(job.state, to);
    const sets = ['state = $2', 'updated_at = now()'];
    const vals: unknown[] = [job.id, to];
    for (const [k, v] of Object.entries(extra)) {
      vals.push(v);
      sets.push(`${k} = $${vals.length}`);
    }
    const r = await tx.query(`UPDATE jobs SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, vals);
    await tx.query(
      `INSERT INTO job_transitions (job_id, from_state, to_state, actor_id, reason, correlation_id) VALUES ($1,$2,$3,$4,$5,$6)`,
      [job.id, job.state, to, actorId, reason, job.correlation_id],
    );
    return toJob(r.rows[0]);
  }

  // ───────────────────────── budgets ─────────────────────────

  /** Lock and check every budget that applies to this job; throws BUDGET_LIMIT_REACHED if any would be exceeded. */
  private async holdBudgets(tx: Tx, job: Job, amount: number): Promise<void> {
    const limits = await tx.query(
      `SELECT id, scope, scope_id, period, limit_credits FROM budget_limits
        WHERE tenant_id = $1 AND active
          AND ((scope = 'tenant' AND scope_id = $1)
            OR (scope = 'project' AND scope_id = $2)
            OR (scope = 'user' AND scope_id = $3)
            OR (scope = 'team' AND scope_id = $4))
        ORDER BY id`,
      [job.tenant_id, job.project_id, job.user_id, job.team_id ?? ''],
    );
    const now = this.clock();
    // An overrun on a later day must count against the same period as the job's original hold.
    const existing = await tx.query('SELECT limit_id, period_start FROM job_budget_holds WHERE job_id = $1', [job.id]);
    const heldPeriod = new Map<string, string>(
      existing.rows.map((h) => [String(h.limit_id), String(h.period_start)]),
    );
    for (const lim of limits.rows) {
      const start = heldPeriod.get(String(lim.id)) ?? periodStart(lim.period, now);
      await tx.query('INSERT INTO budget_usage (limit_id, period_start) VALUES ($1,$2) ON CONFLICT DO NOTHING', [lim.id, start]);
      const u = await tx.query(
        'SELECT spent_credits, reserved_credits FROM budget_usage WHERE limit_id = $1 AND period_start = $2 FOR UPDATE',
        [lim.id, start],
      );
      const used = Number(u.rows[0].spent_credits) + Number(u.rows[0].reserved_credits);
      const limit = Number(lim.limit_credits);
      if (used + amount > limit) {
        throw new AdvarixError(
          'BUDGET_LIMIT_REACHED',
          `This would go over the ${lim.period === 'lifetime' ? 'total' : lim.period} ${lim.scope === 'tenant' ? 'workspace' : lim.scope} spending limit of ${limit} credits (${Math.max(0, limit - used)} left). Nothing was charged.`,
          { details: { scope: lim.scope, scope_id: lim.scope_id, period: lim.period, limit, used, needed: amount } },
        );
      }
      await tx.query(
        'UPDATE budget_usage SET reserved_credits = reserved_credits + $3 WHERE limit_id = $1 AND period_start = $2',
        [lim.id, start, amount],
      );
      await tx.query(
        'INSERT INTO job_budget_holds (job_id, limit_id, period_start) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [job.id, lim.id, start],
      );
    }
  }

  /** Move a job's budget holds: consumed credits become spent, released credits are freed, restored credits come back. */
  private async settleBudgets(tx: Tx, jobId: string, change: { consume?: number; release?: number; restore?: number }): Promise<void> {
    const consume = change.consume ?? 0;
    const release = change.release ?? 0;
    const restore = change.restore ?? 0;
    await tx.query(
      `UPDATE budget_usage u
          SET reserved_credits = u.reserved_credits - $2 - $3,
              spent_credits = u.spent_credits + $2 - $4
         FROM job_budget_holds h
        WHERE h.job_id = $1 AND u.limit_id = h.limit_id AND u.period_start = h.period_start`,
      [jobId, consume, release, restore],
    );
  }

  // ───────────────────────── circuit breakers ─────────────────────────

  private async assertBreakersClosed(q: Tx | Db, job: Job): Promise<void> {
    const r = await q.query(
      `SELECT scope, scope_id, tripped_reason FROM circuit_breakers
        WHERE state = 'open' AND ((scope = 'platform' AND scope_id = 'all')
           OR (scope = 'provider_model' AND scope_id = $1)
           OR (scope = 'tenant' AND scope_id = $2))
        LIMIT 1`,
      [job.provider_model_id, job.tenant_id],
    );
    if (r.rowCount) {
      const b = r.rows[0];
      throw new AdvarixError('CIRCUIT_OPEN', 'This service is paused for safety right now. You were not charged. Please try again later.', {
        details: { scope: b.scope, scope_id: b.scope_id, reason: b.tripped_reason },
      });
    }
  }

  async setBreaker(p: { scope: 'platform' | 'provider_model' | 'tenant' | 'workflow'; scopeId: string; state: 'closed' | 'open' | 'half_open'; reason: string; actorId: string; actorType?: 'admin' | 'system'; at?: Date }): Promise<void> {
    const correlationId = randomUUID();
    await withTx(this.db, async (tx) => {
      await tx.query(
        `INSERT INTO circuit_breakers (scope, scope_id, state, tripped_reason, changed_by, changed_at) VALUES ($1,$2,$3,$4,$5,coalesce($6, now()))
         ON CONFLICT (scope, scope_id) DO UPDATE SET state = EXCLUDED.state, tripped_reason = EXCLUDED.tripped_reason,
           changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at`,
        [p.scope, p.scopeId, p.state, p.reason, p.actorId, p.at ?? null],
      );
      await this.audit(tx, {
        tenantId: p.scope === 'tenant' ? p.scopeId : null, actorId: p.actorId, actorType: p.actorType ?? 'admin', action: `breaker.${p.state}`,
        targetType: 'circuit_breaker', targetId: `${p.scope}:${p.scopeId}`, outcome: 'done', detail: { reason: p.reason }, correlationId,
      });
    });
  }

  // ───────────────────────── public API ─────────────────────────

  async getBalance(tenantId: string, actorId: string): Promise<Balance> {
    try {
      await this.requireRole(this.db, tenantId, actorId, 'credits.view');
    } catch (err) {
      if (err instanceof AdvarixError) {
        await this.audit(this.db, {
          tenantId, actorId, action: 'credits.view', targetType: 'credit_account', targetId: tenantId, outcome: 'denied',
          detail: { code: err.code }, correlationId: randomUUID(),
        }).catch(() => undefined);
      }
      throw err;
    }
    // A balance never shows credits whose date has passed; a failure here just leaves them to the next sweep.
    await this.expireTenantCredits(tenantId).catch(() => 0);
    const r = await this.db.query('SELECT tenant_id, available, reserved FROM credit_accounts WHERE tenant_id = $1', [tenantId]);
    if (!r.rowCount) throw new AdvarixError('NOT_FOUND', 'This workspace has no credit account.');
    return { tenant_id: tenantId, available: Number(r.rows[0].available), reserved: Number(r.rows[0].reserved) };
  }

  async getJob(jobId: string): Promise<Job> {
    const r = await this.db.query('SELECT * FROM jobs WHERE id = $1', [jobId]);
    if (!r.rowCount) throw new AdvarixError('NOT_FOUND', 'Job not found.');
    return toJob(r.rows[0]);
  }

  /**
   * Register a workspace (or update its name) and make sure it has a credit account. Idempotent.
   * Called by the Base44 app's server code, which has already checked the caller owns the workspace.
   */
  async upsertTenant(p: { tenantId: string; name: string }): Promise<Balance> {
    if (!p.tenantId?.trim() || !p.name?.trim()) throw new AdvarixError('VALIDATION_FAILED', 'tenantId and name are required.');
    return withTx(this.db, async (tx) => {
      const closed = await tx.query(`SELECT 1 FROM tenants WHERE id = $1 AND status = 'closed'`, [p.tenantId]);
      if (closed.rowCount) throw new AdvarixError('FORBIDDEN', 'This workspace has been closed.');
      await tx.query(
        `INSERT INTO tenants (id, name) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
        [p.tenantId, p.name.slice(0, 200)],
      );
      await tx.query('INSERT INTO credit_accounts (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING', [p.tenantId]);
      return this.lockAccount(tx, p.tenantId);
    });
  }

  /** Replace one identifier with a pseudonym in every person column, in one workspace or all of them. Caller has set advarix.erasure. */
  private async replaceIdentity(tx: Tx, value: string, alias: string, tenantId: string | null): Promise<number> {
    const r = await tx.query(
      `WITH m AS (UPDATE memberships SET user_id = $3 WHERE ($1::text IS NULL OR tenant_id = $1) AND user_id = $2 RETURNING 1),
            j AS (UPDATE jobs SET user_id = $3 WHERE ($1::text IS NULL OR tenant_id = $1) AND user_id = $2 RETURNING 1),
            l AS (UPDATE ledger_entries SET actor_id = $3 WHERE ($1::text IS NULL OR tenant_id = $1) AND actor_id = $2 RETURNING 1),
            a AS (UPDATE audit_events SET actor_id = $3 WHERE ($1::text IS NULL OR tenant_id = $1) AND actor_id = $2 RETURNING 1),
            t AS (UPDATE job_transitions SET actor_id = $3 WHERE actor_id = $2 AND ($1::text IS NULL OR job_id IN (SELECT id FROM jobs WHERE tenant_id = $1)) RETURNING 1),
            o1 AS (UPDATE overrun_approvals SET requested_by = $3 WHERE requested_by = $2 AND ($1::text IS NULL OR job_id IN (SELECT id FROM jobs WHERE tenant_id = $1)) RETURNING 1),
            o2 AS (UPDATE overrun_approvals SET approved_by = $3 WHERE approved_by = $2 AND ($1::text IS NULL OR job_id IN (SELECT id FROM jobs WHERE tenant_id = $1)) RETURNING 1)
       SELECT (SELECT count(*) FROM m) + (SELECT count(*) FROM j) + (SELECT count(*) FROM l) + (SELECT count(*) FROM a)
            + (SELECT count(*) FROM t) + (SELECT count(*) FROM o1) + (SELECT count(*) FROM o2) AS n`,
      [tenantId, value, alias],
    );
    return Number(r.rows[0]?.n ?? 0);
  }

  /**
   * Erase one person (their account was deleted; owner decision 2026-12-31) from every workspace's records,
   * keeping all money records: their identifier becomes one random pseudonym everywhere, their memberships
   * are revoked, and emails of theirs inside audit details are removed. Refuses while one of their jobs is
   * still holding credits. Idempotent.
   */
  async erasePerson(p: { userId: string; correlationId?: string }): Promise<{ replaced: number }> {
    const userId = p.userId?.trim().toLowerCase();
    if (!userId || !userId.includes('@')) throw new AdvarixError('VALIDATION_FAILED', 'userId must be the email the app uses as the member id.');
    return withTx(this.db, async (tx) => {
      const busy = await tx.query(`SELECT 1 FROM jobs WHERE user_id = $1 AND state IN ('reserved', 'queued', 'running') LIMIT 1`, [userId]);
      if (busy.rowCount) throw new AdvarixError('INVALID_STATE_TRANSITION', 'One of their jobs is still running; try again once it finishes.');
      await tx.query("SET LOCAL advarix.erasure = 'on'");
      const tenants = (await tx.query<{ tenant_id: string }>('SELECT DISTINCT tenant_id FROM memberships WHERE user_id = $1', [userId])).rows.map((r) => r.tenant_id);
      await tx.query(`UPDATE memberships SET status = 'revoked' WHERE user_id = $1`, [userId]);
      let replaced = await this.replaceIdentity(tx, userId, `erased-${randomBytes(8).toString('hex')}`, null);
      const escaped = userId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const d = await tx.query(
        `UPDATE audit_events SET detail = regexp_replace(detail::text, $1, 'erased', 'gi')::jsonb WHERE detail::text ILIKE '%' || $2 || '%'`,
        [escaped, userId],
      );
      replaced += d.rowCount ?? 0;
      await tx.query("SET LOCAL advarix.erasure = 'off'");
      for (const tenantId of tenants) {
        await this.audit(tx, { tenantId, actorId: 'system', actorType: 'system', action: 'person.erase', targetType: 'member', targetId: 'erased', outcome: 'done', detail: {}, correlationId: p.correlationId ?? 'erase_person' });
      }
      return { replaced };
    });
  }

  /**
   * Erase a deleted workspace's people while keeping its money records (owner decision 2026-12-31).
   * Closes the tenant, removes its name, revokes every membership, and replaces each email-like
   * identifier in its rows with a random pseudonym (consistent within the workspace, so history still
   * lines up, but not derivable from the email). Balances, amounts and the order of entries are untouched.
   * Refuses while a job is still holding credits. Idempotent: a second call finds nothing left to replace.
   */
  async eraseTenant(p: { tenantId: string; correlationId?: string }): Promise<{ erased: boolean; replaced: number }> {
    if (!p.tenantId?.trim()) throw new AdvarixError('VALIDATION_FAILED', 'tenantId is required.');
    return withTx(this.db, async (tx) => {
      const t = await tx.query<{ id: string }>('SELECT id FROM tenants WHERE id = $1 FOR UPDATE', [p.tenantId]);
      if (!t.rowCount) return { erased: false, replaced: 0 }; // never reached the ledger: nothing to erase
      const busy = await tx.query(`SELECT 1 FROM jobs WHERE tenant_id = $1 AND state IN ('reserved', 'queued', 'running') LIMIT 1`, [p.tenantId]);
      if (busy.rowCount) throw new AdvarixError('INVALID_STATE_TRANSITION', 'A job is still running in this workspace; try again once it finishes.');
      await tx.query("SET LOCAL advarix.erasure = 'on'");
      // Every identifier that looks like an email, anywhere in this workspace's rows.
      const ids = await tx.query<{ v: string }>(
        `SELECT DISTINCT v FROM (
           SELECT user_id AS v FROM memberships WHERE tenant_id = $1
           UNION SELECT user_id FROM jobs WHERE tenant_id = $1
           UNION SELECT actor_id FROM ledger_entries WHERE tenant_id = $1
           UNION SELECT actor_id FROM audit_events WHERE tenant_id = $1
           UNION SELECT jt.actor_id FROM job_transitions jt JOIN jobs j ON j.id = jt.job_id WHERE j.tenant_id = $1
           UNION SELECT o.requested_by FROM overrun_approvals o JOIN jobs j ON j.id = o.job_id WHERE j.tenant_id = $1
           UNION SELECT o.approved_by FROM overrun_approvals o JOIN jobs j ON j.id = o.job_id WHERE j.tenant_id = $1
         ) x WHERE v LIKE '%@%'`,
        [p.tenantId],
      );
      let replaced = 0;
      for (const { v } of ids.rows) replaced += await this.replaceIdentity(tx, v, `erased-${randomBytes(8).toString('hex')}`, p.tenantId);
      // Emails written inside audit details (for example an invited address).
      const d = await tx.query(
        `UPDATE audit_events SET detail = regexp_replace(detail::text, '[^"\\s@]+@[^"\\s@]+', 'erased', 'g')::jsonb
         WHERE tenant_id = $1 AND detail::text LIKE '%@%'`,
        [p.tenantId],
      );
      replaced += d.rowCount ?? 0;
      await tx.query(`UPDATE memberships SET status = 'revoked' WHERE tenant_id = $1`, [p.tenantId]);
      await tx.query(`UPDATE tenants SET name = 'Erased workspace', status = 'closed', erased_at = COALESCE(erased_at, now()) WHERE id = $1`, [p.tenantId]);
      await tx.query("SET LOCAL advarix.erasure = 'off'");
      await this.audit(tx, { tenantId: p.tenantId, actorId: 'system', actorType: 'system', action: 'tenant.erase', targetType: 'tenant', targetId: p.tenantId, outcome: 'done', detail: { replaced }, correlationId: p.correlationId ?? `erase_${p.tenantId}` });
      return { erased: true, replaced };
    });
  }

  /** Mirror a member's role from the Base44 app, so the ledger can enforce spending permissions itself. Idempotent. */
  async upsertMembership(p: { tenantId: string; userId: string; role: Role; teamId?: string | null; status?: 'active' | 'revoked' }): Promise<void> {
    const roles: Role[] = ['owner', 'admin', 'editor', 'reviewer', 'viewer', 'billing'];
    if (!roles.includes(p.role)) throw new AdvarixError('VALIDATION_FAILED', 'Unknown role.');
    if (!p.userId?.trim()) throw new AdvarixError('VALIDATION_FAILED', 'userId is required.');
    const closed = await this.db.query(`SELECT 1 FROM tenants WHERE id = $1 AND status = 'closed'`, [p.tenantId]);
    if (closed.rowCount) throw new AdvarixError('FORBIDDEN', 'This workspace has been closed.');
    await this.db.query(
      `INSERT INTO memberships (tenant_id, user_id, role, team_id, status) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = EXCLUDED.role, team_id = EXCLUDED.team_id, status = EXCLUDED.status`,
      [p.tenantId, p.userId, p.role, p.teamId ?? null, p.status ?? 'active'],
    );
  }

  /** A workspace's credit history, newest first, for the user-facing ledger (Section 14). */
  /**
   * Set a model's price from a date (Section 15). Operator-only: run from the command line, never exposed over HTTP.
   * Refused when it would sell below the margin floor: credits_per_unit × lowest price paid per credit must cover
   * direct cost ÷ (1 − margin target). Approved jobs keep their own price snapshot (C16).
   */
  async setPrice(p: RegistryInput): Promise<{ id: number; creditsPerUnit: number; floorCreditsPerUnit: number }> {
    if (!p.providerModelId?.trim() || !p.unit?.trim()) throw new AdvarixError('VALIDATION_FAILED', 'providerModelId and unit are required.');
    assertNonNegativeInt('directCostMicrosPerUnit', p.directCostMicrosPerUnit);
    assertPositiveInt('lowestCreditPriceMicros', p.lowestCreditPriceMicros);
    const allowance = p.allowance ?? DEFAULT_ALLOWANCE;
    if (!(allowance >= 0 && allowance <= 5)) throw new AdvarixError('VALIDATION_FAILED', 'allowance must be between 0 and 5 (0.2 is 20%).');
    const margin = p.marginTarget ?? PLANNING_MARGIN;
    if (!(margin > 0 && margin < 1)) throw new AdvarixError('VALIDATION_FAILED', 'marginTarget must be between 0 and 1 (0.6 is 60%).');
    // No credits given: use the standard charge formula (Section 12, v2.1).
    const creditsPerUnit = p.creditsPerUnit ?? creditsForCost(p.directCostMicrosPerUnit, allowance, roundingFor(p.unit));
    assertPositiveInt('creditsPerUnit', creditsPerUnit);
    assertNonNegativeInt('minCredits', p.minCredits ?? 0);
    const status = p.status ?? 'active';
    if (!['active', 'inactive'].includes(status)) throw new AdvarixError('VALIDATION_FAILED', 'status must be active or inactive.');
    for (const [k, v] of [['verifiedAt', p.verifiedAt], ['retiresAt', p.retiresAt], ['effectiveFrom', p.effectiveFrom]] as const) {
      if (v != null && Number.isNaN(new Date(v).getTime())) throw new AdvarixError('VALIDATION_FAILED', `${k} must be a date.`);
    }
    if (p.sourceUrl != null && !/^https:\/\/\S+$/.test(p.sourceUrl)) throw new AdvarixError('VALIDATION_FAILED', 'sourceUrl must be an https address.');
    const floorCreditsPerUnit = floorCredits(p.directCostMicrosPerUnit, p.lowestCreditPriceMicros, margin);
    // A disabled entry can carry any price: nobody can be charged it.
    if (status === 'active' && creditsPerUnit < floorCreditsPerUnit) {
      throw new AdvarixError('VALIDATION_FAILED', `This price is below the margin floor. Charge at least ${floorCreditsPerUnit} credits per ${p.unit}.`, {
        details: { floor_credits_per_unit: floorCreditsPerUnit, credits_per_unit: creditsPerUnit },
      });
    }
    return withTx(this.db, async (tx) => {
      const r = await tx.query(
        `INSERT INTO cost_config (provider_model_id, unit, credits_per_unit, direct_cost_micros_per_unit, effective_from,
           provider, model_name, model_version, access_route, options, allowance, margin_target, min_credits, extras,
           commercial_use, plan_ids, status, source_url, verified_at, retires_at, replacement_model_id, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
        [p.providerModelId, p.unit, creditsPerUnit, p.directCostMicrosPerUnit, p.effectiveFrom ? new Date(p.effectiveFrom) : this.clock(),
          p.provider ?? null, p.modelName ?? null, p.modelVersion ?? null, p.accessRoute ?? null, JSON.stringify(p.options ?? {}),
          allowance, p.marginTarget ?? null, p.minCredits ?? 0, JSON.stringify(p.extras ?? {}), p.commercialUse ?? null,
          p.planIds?.length ? p.planIds : null, status, p.sourceUrl ?? null, p.verifiedAt ? new Date(p.verifiedAt) : null,
          p.retiresAt ? new Date(p.retiresAt) : null, p.replacementModelId ?? null, p.note ?? null],
      );
      const id = Number(r.rows[0].id);
      await this.audit(tx, {
        tenantId: null, actorId: p.actorId ?? 'system:operator', actorType: p.actorId ? 'admin' : 'system', action: 'price.set',
        targetType: 'provider_model', targetId: p.providerModelId, outcome: 'done',
        detail: { entry: id, credits_per_unit: creditsPerUnit, direct_cost_micros: p.directCostMicrosPerUnit, status, rollback_of: p.rollbackOf ?? null },
        correlationId: randomUUID(),
      });
      return { id, creditsPerUnit, floorCreditsPerUnit };
    });
  }

  /** The current registry entry for every model (Section 21): what's in effect now, including inactive ones. */
  async listRegistry(): Promise<RegistryEntry[]> {
    const r = await this.db.query(
      `SELECT DISTINCT ON (provider_model_id) * FROM cost_config WHERE effective_from <= $1
        ORDER BY provider_model_id, effective_from DESC, id DESC`,
      [this.clock()],
    );
    return r.rows.map(toRegistryEntry);
  }

  /** Price changes set to start later, soonest first (Section 23: scheduled pricing changes). */
  async listScheduled(): Promise<RegistryEntry[]> {
    const r = await this.db.query('SELECT * FROM cost_config WHERE effective_from > $1 ORDER BY effective_from ASC, id ASC LIMIT 200', [this.clock()]);
    return r.rows.map(toRegistryEntry);
  }

  /** Every past and scheduled entry for one model, newest first (Section 21 history, Section 23 review). */
  async priceHistory(p: { providerModelId: string; limit?: number }): Promise<RegistryEntry[]> {
    const r = await this.db.query(
      'SELECT * FROM cost_config WHERE provider_model_id = $1 ORDER BY effective_from DESC, id DESC LIMIT $2',
      [p.providerModelId, Math.min(Math.max(p.limit ?? 50, 1), 200)],
    );
    return r.rows.map(toRegistryEntry);
  }

  /**
   * Roll a model back to an earlier entry (Section 23): the old entry is copied as a new one, so the
   * history keeps both. Jobs already approved keep their price. The margin floor is checked again.
   */
  async rollbackPrice(p: { entryId: number; lowestCreditPriceMicros: number; actorId: string; effectiveFrom?: string | Date }): Promise<{ id: number; creditsPerUnit: number; floorCreditsPerUnit: number }> {
    const r = await this.db.query('SELECT * FROM cost_config WHERE id = $1', [p.entryId]);
    if (!r.rowCount) throw new AdvarixError('NOT_FOUND', 'That price entry does not exist.');
    const e = toRegistryEntry(r.rows[0]);
    return this.setPrice({
      providerModelId: e.provider_model_id, unit: e.unit, creditsPerUnit: e.credits_per_unit, directCostMicrosPerUnit: e.direct_cost_micros_per_unit,
      lowestCreditPriceMicros: p.lowestCreditPriceMicros, provider: e.provider, modelName: e.model_name, modelVersion: e.model_version,
      accessRoute: e.access_route, options: e.options, allowance: e.allowance, marginTarget: e.margin_target, minCredits: e.min_credits,
      extras: e.extras, commercialUse: e.commercial_use, planIds: e.plan_ids, status: e.status, sourceUrl: e.source_url,
      verifiedAt: e.verified_at, retiresAt: e.retires_at, replacementModelId: e.replacement_model_id, note: e.note,
      actorId: p.actorId, rollbackOf: e.id, effectiveFrom: p.effectiveFrom,
    });
  }

  /**
   * Registry warnings (Section 21, v2.1): an active model retiring within 60 days, or whose price
   * hasn't been verified for 30 days (or never).
   */
  async registryAlerts(): Promise<Array<{ provider_model_id: string; kind: 'retiring' | 'retired' | 'unverified'; date: string | null; replacement_model_id: string | null }>> {
    const now = this.clock().getTime();
    const out: Array<{ provider_model_id: string; kind: 'retiring' | 'retired' | 'unverified'; date: string | null; replacement_model_id: string | null }> = [];
    for (const e of await this.listRegistry()) {
      if (e.status !== 'active') continue;
      const retires = e.retires_at ? Date.parse(e.retires_at) : null;
      if (retires !== null && retires <= now) out.push({ provider_model_id: e.provider_model_id, kind: 'retired', date: e.retires_at, replacement_model_id: e.replacement_model_id });
      else if (retires !== null && retires - now <= 60 * DAY_MS) out.push({ provider_model_id: e.provider_model_id, kind: 'retiring', date: e.retires_at, replacement_model_id: e.replacement_model_id });
      if (!e.verified_at || now - Date.parse(e.verified_at) > 30 * DAY_MS) out.push({ provider_model_id: e.provider_model_id, kind: 'unverified', date: e.verified_at, replacement_model_id: null });
    }
    return out;
  }

  /**
   * Set or remove a spending limit (Section 13). Trusted call: the app has already checked the member may
   * change it. null switches the limit off. Idempotent. Every change is written to the audit log.
   * A new limit starts with the credits its scope already spent this period, so it can't be dodged by
   * adding it late in the day or month. (Jobs still running when it's added are not counted against it.)
   */
  async upsertBudgetLimit(p: { tenantId: string; scope: 'tenant' | 'team' | 'project' | 'user'; scopeId: string; period: 'daily' | 'monthly' | 'lifetime'; limitCredits: number | null; actorId?: string; correlationId?: string }): Promise<{ ok: true }> {
    if (!['tenant', 'team', 'project', 'user'].includes(p.scope) || !['daily', 'monthly', 'lifetime'].includes(p.period) || !p.scopeId?.trim()) {
      throw new AdvarixError('VALIDATION_FAILED', 'A valid scope, scopeId and period are required.');
    }
    if (p.scope === 'tenant' && p.scopeId !== p.tenantId) throw new AdvarixError('VALIDATION_FAILED', 'A workspace limit must use the workspace id.');
    if (p.limitCredits !== null) assertNonNegativeInt('limitCredits', p.limitCredits);
    const audit = { tenantId: p.tenantId, actorId: p.actorId ?? 'system:app', action: p.limitCredits === null ? 'budget.remove' : 'budget.set', targetType: 'budget', targetId: `${p.scope}:${p.scopeId}:${p.period}`, outcome: 'done' as const, detail: { limit_credits: p.limitCredits }, correlationId: p.correlationId ?? randomUUID() };
    await withTx(this.db, async (tx) => {
      if (p.limitCredits === null) {
        const r = await tx.query('UPDATE budget_limits SET active = false WHERE tenant_id = $1 AND scope = $2 AND scope_id = $3 AND period = $4 AND active', [p.tenantId, p.scope, p.scopeId, p.period]);
        if (r.rowCount) await this.audit(tx, audit);
        return;
      }
      const r = await tx.query(
        `INSERT INTO budget_limits (tenant_id, scope, scope_id, period, limit_credits) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (tenant_id, scope, scope_id, period) DO UPDATE SET limit_credits = EXCLUDED.limit_credits, active = true
         RETURNING id`,
        [p.tenantId, p.scope, p.scopeId, p.period, p.limitCredits],
      );
      const start = periodStart(p.period, this.clock());
      const col = { tenant: 'tenant_id', team: 'team_id', project: 'project_id', user: 'user_id' }[p.scope];
      await tx.query(
        `INSERT INTO budget_usage (limit_id, period_start, spent_credits)
         SELECT $1, $2::date, COALESCE(SUM(consumed_credits - restored_credits), 0) FROM jobs
          WHERE tenant_id = $3 AND ${col} = $4 AND created_at >= ($2::date)::timestamp AT TIME ZONE 'UTC'
            AND NOT EXISTS (SELECT 1 FROM job_budget_holds h WHERE h.job_id = jobs.id AND h.limit_id = $1)
         ON CONFLICT DO NOTHING`,
        [r.rows[0].id, start, p.tenantId, p.scopeId],
      );
      await this.audit(tx, audit);
    });
    return { ok: true };
  }

  /** A workspace's active limits, each with what's spent and reserved in the current period. */
  async listBudgets(p: { tenantId: string }): Promise<{ limits: Array<{ scope: string; scope_id: string; period: string; limit_credits: number; spent_credits: number; reserved_credits: number; period_start: string }> }> {
    if (!p.tenantId) throw new AdvarixError('VALIDATION_FAILED', 'tenantId is required.');
    const r = await this.db.query('SELECT id, scope, scope_id, period, limit_credits FROM budget_limits WHERE tenant_id = $1 AND active ORDER BY scope, scope_id, period', [p.tenantId]);
    const now = this.clock();
    const limits = [];
    for (const row of r.rows) {
      const start = periodStart(row.period, now);
      const u = await this.db.query('SELECT spent_credits, reserved_credits FROM budget_usage WHERE limit_id = $1 AND period_start = $2', [row.id, start]);
      limits.push({
        scope: row.scope, scope_id: row.scope_id, period: row.period, limit_credits: Number(row.limit_credits),
        spent_credits: Number(u.rows[0]?.spent_credits ?? 0), reserved_credits: Number(u.rows[0]?.reserved_credits ?? 0), period_start: start,
      });
    }
    return { limits };
  }

  /**
   * Would selling credits at this price keep every priced model above its margin floor (Appendix D)?
   * Returns the models that would fall below it; an empty list means the price is safe.
   */
  async checkCreditPrice(p: { creditPriceMicros: number; marginTarget?: number }): Promise<{ belowFloor: Array<{ provider_model_id: string; credits_per_unit: number; floor_credits_per_unit: number }> }> {
    if (!(p.creditPriceMicros > 0) || !Number.isFinite(p.creditPriceMicros)) throw new AdvarixError('VALIDATION_FAILED', 'creditPriceMicros must be a positive number.');
    const r = await this.db.query(
      `SELECT DISTINCT ON (provider_model_id) provider_model_id, credits_per_unit, direct_cost_micros_per_unit, status
         FROM cost_config WHERE effective_from <= $1 ORDER BY provider_model_id, effective_from DESC, id DESC`,
      [this.clock()],
    );
    const belowFloor = [];
    for (const row of r.rows.filter((x) => x.status === 'active')) {
      const floor = floorCredits(Number(row.direct_cost_micros_per_unit), p.creditPriceMicros, p.marginTarget ?? PLANNING_MARGIN);
      const perUnit = Number(row.credits_per_unit);
      if (perUnit < floor) {
        belowFloor.push({ provider_model_id: row.provider_model_id, credits_per_unit: perUnit, floor_credits_per_unit: floor });
      }
    }
    return { belowFloor };
  }

  /** Current customer prices (credits per unit) for the given models. Our direct cost is never returned. */
  async listPrices(p: { providerModelIds: string[] }): Promise<Array<{ provider_model_id: string; unit: string; credits_per_unit: number }>> {
    const ids = (p.providerModelIds ?? []).slice(0, 50);
    if (!ids.length) return [];
    const r = await this.db.query(
      `SELECT DISTINCT ON (provider_model_id) provider_model_id, unit, credits_per_unit, status, retires_at
         FROM cost_config WHERE provider_model_id = ANY($1) AND effective_from <= $2
        ORDER BY provider_model_id, effective_from DESC, id DESC`,
      [ids, this.clock()],
    );
    // A switched-off or retired model has no price to show, so the app offers it as unavailable.
    return r.rows.filter((row) => row.status === 'active' && !(row.retires_at && new Date(row.retires_at) <= this.clock())).map((row) => ({ provider_model_id: row.provider_model_id, unit: row.unit, credits_per_unit: Number(row.credits_per_unit) }));
  }

  /** One job, only if it belongs to the workspace and the caller may view credits there. */
  async getTenantJob(p: { tenantId: string; actorId: string; jobId: string }): Promise<Job> {
    await this.requireRole(this.db, p.tenantId, p.actorId, 'credits.view');
    const job = await this.getJob(p.jobId);
    if (job.tenant_id !== p.tenantId) throw new AdvarixError('NOT_FOUND', 'Job not found.');
    return job;
  }

  /** Recent jobs in a workspace, optionally for one project. */
  async listJobs(p: { tenantId: string; actorId: string; projectId?: string; limit?: number }): Promise<Job[]> {
    await this.requireRole(this.db, p.tenantId, p.actorId, 'credits.view');
    const limit = Math.min(Math.max(Number(p.limit ?? 50), 1), 200);
    const r = await this.db.query(
      `SELECT * FROM jobs WHERE tenant_id = $1 AND ($2::text IS NULL OR project_id = $2) ORDER BY created_at DESC LIMIT $3`,
      [p.tenantId, p.projectId ?? null, limit],
    );
    return r.rows.map(toJob);
  }

  async listEntries(p: { tenantId: string; actorId: string; limit?: number }): Promise<Array<Record<string, unknown>>> {
    await this.requireRole(this.db, p.tenantId, p.actorId, 'credits.view');
    const limit = Math.min(Math.max(Number(p.limit ?? 50), 1), 200);
    const r = await this.db.query(
      `SELECT e.id, e.type, e.amount, e.available_after, e.reserved_after, e.job_id, e.reason_code, e.created_at,
              j.provider_model_id, j.project_id, j.state AS job_state
         FROM ledger_entries e LEFT JOIN jobs j ON j.id = e.job_id
        WHERE e.tenant_id = $1 ORDER BY e.id DESC LIMIT $2`,
      [p.tenantId, limit],
    );
    return r.rows.map((row) => ({ ...row, id: Number(row.id), amount: Number(row.amount), available_after: Number(row.available_after), reserved_after: Number(row.reserved_after) }));
  }

  /**
   * A workspace's spending audit trail (newest first), for owners, admins and billing members.
   * Pages backwards with beforeId. Denied attempts are included: they matter most in an audit.
   */
  async listAudit(p: { tenantId: string; actorId: string; limit?: number; beforeId?: number | null }): Promise<{ events: Array<Record<string, unknown>>; nextBeforeId: number | null }> {
    await this.requireRole(this.db, p.tenantId, p.actorId, 'audit.view');
    const limit = Math.min(Math.max(Math.trunc(Number(p.limit ?? 50)) || 50, 1), 200);
    const before = p.beforeId != null && Number.isSafeInteger(Number(p.beforeId)) ? Number(p.beforeId) : null;
    const r = await this.db.query(
      `SELECT id, actor_id, actor_type, action, target_type, target_id, outcome, detail, created_at
         FROM audit_events
        WHERE tenant_id = $1 AND ($2::bigint IS NULL OR id < $2)
        ORDER BY id DESC LIMIT $3`,
      [p.tenantId, before, limit + 1],
    );
    const rows = r.rows.slice(0, limit).map((row) => ({ ...row, id: Number(row.id) }));
    return { events: rows, nextBeforeId: r.rows.length > limit ? rows[rows.length - 1]!.id : null };
  }

  /** Grant credits (admin or system). Idempotent on key. */
  async grant(p: { tenantId: string; credits: number; reason: string; key: string; actorId: string; kind?: LotKind; expiresAt?: string | Date | null }): Promise<Balance & { duplicate: boolean }> {
    assertPositiveInt('credits', p.credits);
    const kind = p.kind ?? 'promotional';
    if (!LOT_KINDS.includes(kind)) throw new AdvarixError('VALIDATION_FAILED', 'kind must be promotional, subscription or purchased.');
    const expiresAt = p.expiresAt ? new Date(p.expiresAt) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new AdvarixError('VALIDATION_FAILED', 'expiresAt must be a date.');
    // Purchased credits never expire unless a legal review allows it (Section 25, v2.1).
    if (kind === 'purchased' && expiresAt) throw new AdvarixError('VALIDATION_FAILED', 'Purchased credits do not expire.');
    // `duplicate` says the key was used before, including by a request at the same moment for another
    // account, so callers can tell a new grant from a repeat.
    try {
      return await withTx(this.db, async (tx) => {
        if (await this.ledgerKeyExists(tx, p.key)) return { ...(await this.lockAccount(tx, p.tenantId)), duplicate: true };
        return { ...(await this.post(tx, { tenantId: p.tenantId, type: 'grant', amount: p.credits, key: p.key, reason: p.reason, actorId: p.actorId, correlationId: randomUUID(), lotKind: kind, expiresAt })), duplicate: false };
      });
    } catch (error) {
      if ((error as { code?: string })?.code !== '23505') throw error;
      return { ...(await withTx(this.db, (tx) => this.lockAccount(tx, p.tenantId))), duplicate: true };
    }
  }

  /**
   * Add purchased credits from a verified payment webhook. A repeated event is ignored (C8).
   * The caller must verify the webhook signature before calling this.
   */
  async creditFromPayment(p: { provider: string; eventId: string; type: string; tenantId: string; credits: number; payloadHash: string; kind?: 'subscription' | 'purchased'; expiresAt?: string | Date | null }): Promise<{ duplicate: boolean; balance: Balance }> {
    assertPositiveInt('credits', p.credits);
    const kind = p.kind ?? 'purchased';
    if (!['subscription', 'purchased'].includes(kind)) throw new AdvarixError('VALIDATION_FAILED', 'kind must be subscription or purchased.');
    const expiresAt = kind === 'subscription' && p.expiresAt ? new Date(p.expiresAt) : null;
    if (kind === 'purchased' && p.expiresAt) throw new AdvarixError('VALIDATION_FAILED', 'Purchased credits do not expire.');
    if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new AdvarixError('VALIDATION_FAILED', 'expiresAt must be a date.');
    return withTx(this.db, async (tx) => {
      const ins = await tx.query(
        `INSERT INTO payment_events (provider, event_id, type, tenant_id, payload_hash) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT DO NOTHING RETURNING event_id`,
        [p.provider, p.eventId, p.type, p.tenantId, p.payloadHash],
      );
      if (!ins.rowCount) return { duplicate: true, balance: await this.lockAccount(tx, p.tenantId) };
      const balance = await this.post(tx, {
        tenantId: p.tenantId, type: 'purchase', amount: p.credits, key: `payment:${p.provider}:${p.eventId}`,
        reason: p.type, actorId: 'system:payments', correlationId: randomUUID(), paymentEventId: p.eventId, lotKind: kind, expiresAt,
      });
      return { duplicate: false, balance };
    });
  }

  /**
   * A payment was refunded or disputed (pricing v2.1, Section 26): take back the credits it added that
   * haven't been used. Credits already spent stay spent. Safe to repeat.
   */
  /** How many of a payment's credits were added and are still unspent. Read-only: used to suggest refunds. */
  async paymentUsage(p: { provider: string; eventId: string }): Promise<{ found: boolean; initial: number; remaining: number; used: number }> {
    if (!p.provider?.trim() || !p.eventId?.trim()) throw new AdvarixError('VALIDATION_FAILED', 'provider and eventId are required.');
    const r = await this.db.query(
      'SELECT count(*) AS n, COALESCE(sum(initial), 0) AS initial, COALESCE(sum(remaining), 0) AS remaining FROM credit_lots WHERE source_key = $1',
      [`payment:${p.provider}:${p.eventId}`],
    );
    const initial = Number(r.rows[0].initial);
    const remaining = Number(r.rows[0].remaining);
    return { found: Number(r.rows[0].n) > 0, initial, remaining, used: initial - remaining };
  }

  async reversePayment(p: { provider: string; eventId: string; reason?: string }): Promise<{ reversed: number; used: number; found: boolean }> {
    if (!p.provider?.trim() || !p.eventId?.trim()) throw new AdvarixError('VALIDATION_FAILED', 'provider and eventId are required.');
    const sourceKey = `payment:${p.provider}:${p.eventId}`;
    const found = await this.db.query('SELECT tenant_id FROM credit_lots WHERE source_key = $1 LIMIT 1', [sourceKey]);
    if (!found.rowCount) return { reversed: 0, used: 0, found: false };
    const tenantId = found.rows[0].tenant_id as string;
    return withTx(this.db, async (tx) => {
      await this.lockAccount(tx, tenantId);
      const lots = await tx.query('SELECT id, initial, remaining FROM credit_lots WHERE source_key = $1 ORDER BY id FOR UPDATE', [sourceKey]);
      let reversed = 0;
      let initial = 0;
      for (const lot of lots.rows) {
        initial += Number(lot.initial);
        const amount = Number(lot.remaining);
        const key = `reverse:${sourceKey}:lot:${lot.id}`;
        if (amount <= 0 || (await this.ledgerKeyExists(tx, key))) continue;
        await this.post(tx, {
          tenantId, type: 'refund', amount, key, reason: (p.reason ?? 'payment_refunded').slice(0, 60), actorId: 'system:payments',
          correlationId: randomUUID(), paymentEventId: p.eventId, lotId: Number(lot.id),
        });
        reversed += amount;
      }
      const already = Number((await tx.query(
        `SELECT COALESCE(sum(amount), 0) AS n FROM ledger_entries WHERE idempotency_key LIKE $1`, [`reverse:${sourceKey}:lot:%`],
      )).rows[0].n);
      return { reversed, used: initial - already, found: true };
    });
  }

  /** Step 1: create a cost estimate. Nothing is charged. Idempotent on (tenant, idempotency key). */
  async estimate(input: EstimateInput): Promise<Job> {
    assertPositiveInt('unitsWorstCase', input.unitsWorstCase);
    assertPositiveInt('unitsExpected', input.unitsExpected);
    if (input.unitsExpected > input.unitsWorstCase) {
      throw new AdvarixError('VALIDATION_FAILED', 'The expected amount cannot be more than the worst case.');
    }
    if (!input.idempotencyKey) throw new AdvarixError('VALIDATION_FAILED', 'An idempotency key is required.');
    const correlationId = input.correlationId ?? randomUUID();
    return this.guarded(
      { tenantId: input.tenantId, actorId: input.userId, action: 'job.estimate', targetType: 'job', targetId: input.idempotencyKey, correlationId },
      async (tx) => {
        await this.requireRole(tx, input.tenantId, input.userId, 'job.estimate');
        // A job counts against the member's team limits; the team comes from the synced membership unless given.
        const team = input.teamId ?? (await tx.query('SELECT team_id FROM memberships WHERE tenant_id = $1 AND user_id = $2', [input.tenantId, input.userId])).rows[0]?.team_id ?? null;
        const existing = await tx.query('SELECT * FROM jobs WHERE tenant_id = $1 AND idempotency_key = $2', [input.tenantId, input.idempotencyKey]);
        if (existing.rowCount) {
          const job = toJob(existing.rows[0]);
          if (job.provider_model_id !== input.providerModelId || job.units_worst_case !== input.unitsWorstCase || job.project_id !== input.projectId) {
            throw new AdvarixError('IDEMPOTENCY_CONFLICT', 'This idempotency key was already used for a different request.');
          }
          return job;
        }
        // Restrict uncertain charges: no configured price means no estimate.
        const price = await tx.query(
          `SELECT unit, credits_per_unit, direct_cost_micros_per_unit, status, plan_ids, min_credits, retires_at FROM cost_config WHERE provider_model_id = $1 AND effective_from <= $2
            ORDER BY effective_from DESC, id DESC LIMIT 1`,
          [input.providerModelId, this.clock()],
        );
        if (!price.rowCount) {
          throw new AdvarixError('PROVIDER_UNAVAILABLE', 'This model has no confirmed price yet, so it cannot be used.', {
            details: { provider_model_id: input.providerModelId },
          });
        }
        const entry = price.rows[0];
        if (entry.status !== 'active' || (entry.retires_at && new Date(entry.retires_at) <= this.clock())) {
          throw new AdvarixError('PROVIDER_UNAVAILABLE', 'This model is switched off, so it cannot be used.', { details: { provider_model_id: input.providerModelId } });
        }
        if (entry.plan_ids?.length && !(input.planId && entry.plan_ids.includes(input.planId))) {
          throw new AdvarixError('FORBIDDEN', "This model isn't included in your plan.", { details: { provider_model_id: input.providerModelId } });
        }
        const perUnit = Number(entry.credits_per_unit);
        const minimum = Number(entry.min_credits ?? 0);
        const id = `job_${randomUUID()}`;
        const deadline = new Date(this.clock().getTime() + (input.deadlineSeconds ?? 3600) * 1000);
        const r = await tx.query(
          `INSERT INTO jobs (id, tenant_id, project_id, user_id, team_id, channel, provider_model_id, idempotency_key, state, unit,
             units_worst_case, units_expected, approved_credits_per_unit, estimated_credits, worst_case_credits, deadline_at, correlation_id, cost_micros_per_unit)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'estimated',$9,$10,$11,$12,$13,$14,$15,$16,$17)
           ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
           RETURNING *`,
          [id, input.tenantId, input.projectId, input.userId, team, input.channel ?? 'ui', input.providerModelId,
            input.idempotencyKey, price.rows[0].unit, input.unitsWorstCase, input.unitsExpected, perUnit,
            Math.max(perUnit * input.unitsExpected, minimum), Math.max(perUnit * input.unitsWorstCase, minimum), deadline, correlationId,
            Number(entry.direct_cost_micros_per_unit)],
        );
        if (!r.rowCount) {
          // A concurrent request with the same key won the race; return its job.
          const again = await tx.query('SELECT * FROM jobs WHERE tenant_id = $1 AND idempotency_key = $2', [input.tenantId, input.idempotencyKey]);
          return toJob(again.rows[0]);
        }
        await tx.query(
          `INSERT INTO job_transitions (job_id, from_state, to_state, actor_id, reason, correlation_id) VALUES ($1,NULL,'estimated',$2,'estimate',$3)`,
          [id, input.userId, correlationId],
        );
        return toJob(r.rows[0]);
      },
    );
  }

  /**
   * Step 2: authorize and reserve the worst-case cost (Section 11).
   * Checks role, circuit breakers, balance and every budget, then reserves atomically.
   * Calling it again for an already-reserved job returns the job without charging again.
   */
  async reserve(jobId: string, actorId: string): Promise<Job> {
    const pre = await this.getJob(jobId);
    // Expire due credits in their own transaction first, so a refused reservation doesn't undo the expiry.
    await this.expireTenantCredits(pre.tenant_id);
    return this.guarded(
      { tenantId: pre.tenant_id, actorId, action: 'job.reserve', targetType: 'job', targetId: jobId, correlationId: pre.correlation_id },
      async (tx) => {
        const job = await this.lockJob(tx, jobId);
        await this.requireRole(tx, job.tenant_id, actorId, 'job.reserve');
        if (job.state !== 'estimated') {
          if (job.reserved_credits > 0 || job.state !== 'cancelled') return job; // idempotent repeat
          assertTransition(job.state, 'reserved');
        }
        await this.assertBreakersClosed(tx, job);
        await this.lockAccount(tx, job.tenant_id);
        await this.expireDueLots(tx, job.tenant_id, job.correlation_id);
        const acct = await this.lockAccount(tx, job.tenant_id);
        if (acct.available < job.worst_case_credits) {
          throw new AdvarixError(
            'INSUFFICIENT_CREDITS',
            `This job needs up to ${job.worst_case_credits} credits. Your balance is ${acct.available}.`,
            { details: { needed: job.worst_case_credits, available: acct.available } },
          );
        }
        await this.holdBudgets(tx, job, job.worst_case_credits);
        await this.post(tx, {
          tenantId: job.tenant_id, type: 'reserve', amount: job.worst_case_credits, key: `reserve:${job.id}`,
          reason: 'job_reserve', actorId, correlationId: job.correlation_id, jobId: job.id,
        });
        // The deadline counts from approval, not from the estimate, which may have sat unapproved for a while.
        await tx.query('UPDATE jobs SET deadline_at = $2::timestamptz + (deadline_at - created_at) WHERE id = $1 AND deadline_at IS NOT NULL', [job.id, this.clock()]);
        const updated = await this.setState(tx, job, 'reserved', actorId, 'authorized', { reserved_credits: job.worst_case_credits });
        await this.audit(tx, {
          tenantId: job.tenant_id, actorId, action: 'job.reserve', targetType: 'job', targetId: job.id, outcome: 'allowed',
          detail: { credits: job.worst_case_credits, channel: job.channel }, correlationId: job.correlation_id,
        });
        return updated;
      },
    );
  }

  /**
   * Move a reserved job to the queue. With exclusive, only the first caller succeeds and any other gets
   * INVALID_STATE_TRANSITION, so two workers (or two clicks on Approve) never both call the provider.
   */
  async markQueued(jobId: string, actorId = 'system:queue', opts: { exclusive?: boolean } = {}): Promise<Job> {
    return withTx(this.db, async (tx) => {
      const job = await this.lockJob(tx, jobId);
      if (opts.exclusive && job.state !== 'reserved') {
        throw new AdvarixError('INVALID_STATE_TRANSITION', 'This job has already been started.', { details: { state: job.state } });
      }
      if (job.state === 'queued') return job;
      return this.setState(tx, job, 'queued', actorId, 'queued');
    });
  }

  async markRunning(jobId: string, actorId = 'system:worker'): Promise<Job> {
    return withTx(this.db, async (tx) => {
      const job = await this.lockJob(tx, jobId);
      if (job.state === 'running') return job; // a resumed worker picking the job up again (C15)
      return this.setState(tx, job, 'running', actorId, 'worker_started', { attempt: job.attempt + 1 });
    });
  }

  /** Record a provider callback once. Returns false if this callback was already processed (C7). */
  private async firstCallback(tx: Tx, job: Job, providerEventId?: string): Promise<boolean> {
    if (!providerEventId) return true;
    const r = await tx.query(
      `INSERT INTO provider_callbacks (provider_model_id, provider_event_id, job_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING job_id`,
      [job.provider_model_id, providerEventId, job.id],
    );
    return (r.rowCount ?? 0) > 0;
  }

  /**
   * Settle a finished job: charge what was used at the approved price, release the rest.
   * If the cost would exceed what is reserved, nothing is charged and an overrun approval is required (C4).
   */
  async complete(jobId: string, p: { unitsUsed: number; providerEventId?: string; actorId?: string }): Promise<Job> {
    assertPositiveInt('unitsUsed', p.unitsUsed);
    const actorId = p.actorId ?? 'system:worker';
    return withTx(this.db, async (tx) => {
      const job = await this.lockJob(tx, jobId);
      if (!(await this.firstCallback(tx, job, p.providerEventId))) return job;
      if (job.state === 'succeeded') return job;
      assertTransition(job.state, 'succeeded');
      const used = p.unitsUsed * job.approved_credits_per_unit;
      // Never charge more than the customer approved (Section 22, v2.1): Studio absorbs the excess and logs it.
      const charge = Math.min(used, job.reserved_credits);
      const absorbed = used - charge;
      if (absorbed > 0) {
        await this.audit(tx, {
          tenantId: job.tenant_id, actorId, actorType: 'system', action: 'job.cost_absorbed', targetType: 'job', targetId: job.id,
          outcome: 'done', detail: { used, approved: job.reserved_credits, absorbed }, correlationId: job.correlation_id,
        });
      }
      return this.settle(tx, job, 'succeeded', charge, actorId, 'completed', { ...(absorbed > 0 ? { absorbed_credits: absorbed } : {}), ...this.costs(job, p.unitsUsed) });
    });
  }

  /** Some outputs succeeded and some failed: charge only for the successful part (Section 16 batches). */
  async completePartial(jobId: string, p: { unitsSucceeded: number; providerEventId?: string; actorId?: string; failedChargedUnits?: number }): Promise<Job> {
    assertNonNegativeInt('unitsSucceeded', p.unitsSucceeded);
    assertNonNegativeInt('failedChargedUnits', p.failedChargedUnits ?? 0);
    const actorId = p.actorId ?? 'system:worker';
    return withTx(this.db, async (tx) => {
      const job = await this.lockJob(tx, jobId);
      if (!(await this.firstCallback(tx, job, p.providerEventId))) return job;
      if (job.state === 'partially_succeeded') return job;
      assertTransition(job.state, 'partially_succeeded');
      const charge = Math.min(p.unitsSucceeded * job.approved_credits_per_unit, job.reserved_credits);
      // Outputs the provider charged for but that couldn't be used are Studio's cost, not the customer's.
      return this.settle(tx, job, 'partially_succeeded', charge, actorId, 'partial_success', this.costs(job, p.unitsSucceeded, p.failedChargedUnits ?? 0));
    });
  }

  /** Technical failure (timeout, provider error, corrupt output, our bug): nothing is charged (C5, C6). */
  async failTechnical(jobId: string, p: FailureInput): Promise<Job> {
    const actorId = p.actorId ?? 'system:worker';
    const extra = this.failureExtra(p, p.errorCode === 'PROVIDER_TIMEOUT' ? 'timeout' : 'provider_error');
    return withTx(this.db, async (tx) => {
      const job = await this.lockJob(tx, jobId);
      if (job.state === 'failed_technical') return job;
      assertTransition(job.state, 'failed_technical');
      return this.settle(tx, job, 'failed_technical', 0, actorId, 'technical_failure', { error_code: p.errorCode, error_detail: p.detail ?? null, ...extra, ...this.costs(job, 0, p.providerChargedUnits ?? 0) });
    });
  }

  /** Moderation or provider policy refusal. Default plan rule: nothing is charged. */
  async failPolicy(jobId: string, p: FailureInput): Promise<Job> {
    const actorId = p.actorId ?? 'system:moderation';
    const extra = this.failureExtra({ ...p, failureKind: 'policy_blocked' }, 'policy_blocked');
    return withTx(this.db, async (tx) => {
      const job = await this.lockJob(tx, jobId);
      if (job.state === 'failed_policy') return job;
      assertTransition(job.state, 'failed_policy');
      // Blocked requests are never charged to the customer; anything the provider charged is Studio's cost.
      return this.settle(tx, job, 'failed_policy', 0, actorId, 'policy_failure', { error_code: p.errorCode, error_detail: p.detail ?? null, ...extra, ...this.costs(job, 0, p.providerChargedUnits ?? 0) });
    });
  }

  /**
   * Cancel a job. Before it runs: everything is released (C10).
   * While running: only what the provider already charged is kept, the rest is released (C11).
   */
  async cancel(jobId: string, p: { actorId: string; providerChargedUnits?: number }): Promise<Job> {
    const pre = await this.getJob(jobId);
    return this.guarded(
      { tenantId: pre.tenant_id, actorId: p.actorId, action: 'job.cancel', targetType: 'job', targetId: jobId, correlationId: pre.correlation_id },
      async (tx) => {
        const job = await this.lockJob(tx, jobId);
        if (!p.actorId.startsWith('system:')) await this.requireRole(tx, job.tenant_id, p.actorId, 'job.cancel');
        if (job.state === 'cancelled') return job;
        assertTransition(job.state, 'cancelled');
        const units = job.state === 'running' ? p.providerChargedUnits ?? 0 : 0;
        assertNonNegativeInt('providerChargedUnits', units);
        const charge = Math.min(units * job.approved_credits_per_unit, job.reserved_credits);
        return this.settle(tx, job, 'cancelled', charge, p.actorId, 'cancelled_by_user', this.costs(job, units));
      },
    );
  }

  /** units_used and provider cost for a settled job: delivered units, plus units the provider charged for that weren't delivered. */
  private costs(job: Job, delivered: number, chargedNotDelivered = 0): { units_used: number; provider_cost_micros: number } {
    return { units_used: delivered, provider_cost_micros: (delivered + chargedNotDelivered) * (job.cost_micros_per_unit ?? 0) };
  }

  private failureExtra(p: FailureInput, fallback: FailureKind): { failure_kind: FailureKind } {
    const kind = p.failureKind ?? fallback;
    if (!FAILURE_KINDS.includes(kind)) throw new AdvarixError('VALIDATION_FAILED', `failureKind must be one of ${FAILURE_KINDS.join(', ')}.`);
    assertNonNegativeInt('providerChargedUnits', p.providerChargedUnits ?? 0);
    return { failure_kind: kind };
  }

  /** Consume `charge`, release the rest of the reservation, update budgets and state, all in the caller's transaction. */
  private async settle(tx: Tx, job: Job, to: JobState, charge: number, actorId: string, reason: string, extra: Record<string, unknown> = {}): Promise<Job> {
    const release = job.reserved_credits - charge;
    if (charge > 0) {
      await this.post(tx, {
        tenantId: job.tenant_id, type: 'consume', amount: charge, key: `consume:${job.id}`, reason, actorId,
        correlationId: job.correlation_id, jobId: job.id,
      });
    }
    if (release > 0) {
      await this.post(tx, {
        tenantId: job.tenant_id, type: 'release', amount: release, key: `release:${job.id}`, reason, actorId,
        correlationId: job.correlation_id, jobId: job.id,
      });
    }
    if (job.reserved_credits > 0) await this.settleBudgets(tx, job.id, { consume: charge, release });
    const updated = await this.setState(tx, job, to, actorId, reason, { consumed_credits: charge, ...extra });
    await this.audit(tx, {
      tenantId: job.tenant_id, actorId, actorType: actorId.startsWith('system:') ? 'system' : 'user', action: `job.${to}`,
      targetType: 'job', targetId: job.id, outcome: 'done', detail: { charged: charge, released: release }, correlationId: job.correlation_id,
    });
    return updated;
  }

  /**
   * Restore credits for a verified technical failure found after a job was settled (Section 14).
   * Allowed once per job; a second attempt is rejected (C9).
   */
  async restore(jobId: string, p: { reasonCode: string; actorId: string }): Promise<Job> {
    const pre = await this.getJob(jobId);
    return this.guarded(
      { tenantId: pre.tenant_id, actorId: p.actorId, action: 'credits.restore', targetType: 'job', targetId: jobId, correlationId: pre.correlation_id },
      async (tx) => {
        const job = await this.lockJob(tx, jobId);
        const key = `restore:${job.id}`;
        if (job.restored_credits > 0 || (await this.ledgerKeyExists(tx, key))) {
          throw new AdvarixError('IDEMPOTENCY_CONFLICT', 'Credits for this job were already restored.', { details: { restored: job.restored_credits } });
        }
        if (job.consumed_credits <= 0) {
          throw new AdvarixError('VALIDATION_FAILED', 'This job was not charged, so there is nothing to restore.');
        }
        await this.post(tx, {
          tenantId: job.tenant_id, type: 'restore', amount: job.consumed_credits, key, reason: p.reasonCode, actorId: p.actorId,
          correlationId: job.correlation_id, jobId: job.id,
        });
        await this.settleBudgets(tx, job.id, { restore: job.consumed_credits });
        const r = await tx.query('UPDATE jobs SET restored_credits = $2, updated_at = now() WHERE id = $1 RETURNING *', [job.id, job.consumed_credits]);
        await this.audit(tx, {
          tenantId: job.tenant_id, actorId: p.actorId, action: 'credits.restore', targetType: 'job', targetId: job.id, outcome: 'done',
          detail: { credits: job.consumed_credits, reason: p.reasonCode }, correlationId: job.correlation_id,
        });
        return toJob(r.rows[0]);
      },
    );
  }

  /**
   * Approve extra spend for a job that needs more than was reserved (Section 13).
   * Only owner, admin and billing roles may approve (C13). The extra amount is reserved immediately.
   */
  async approveOverrun(jobId: string, p: { amount: number; reason: string; requestedBy: string; approverId: string }): Promise<Job> {
    assertPositiveInt('amount', p.amount);
    if (!p.reason?.trim()) throw new AdvarixError('VALIDATION_FAILED', 'A reason is required for an overrun approval.');
    const pre = await this.getJob(jobId);
    return this.guarded(
      { tenantId: pre.tenant_id, actorId: p.approverId, action: 'overrun.approve', targetType: 'job', targetId: jobId, correlationId: pre.correlation_id },
      async (tx) => {
        const job = await this.lockJob(tx, jobId);
        await this.requireRole(tx, job.tenant_id, p.approverId, 'overrun.approve');
        if (!['reserved', 'queued', 'running'].includes(job.state)) {
          throw new AdvarixError('INVALID_STATE_TRANSITION', `Overruns can only be approved for active jobs (this one is ${job.state}).`);
        }
        await this.assertBreakersClosed(tx, job);
        const acct = await this.lockAccount(tx, job.tenant_id);
        if (acct.available < p.amount) {
          throw new AdvarixError('INSUFFICIENT_CREDITS', `The overrun needs ${p.amount} credits. Your balance is ${acct.available}.`, {
            details: { needed: p.amount, available: acct.available },
          });
        }
        await this.holdBudgets(tx, job, p.amount);
        const ins = await tx.query(
          `INSERT INTO overrun_approvals (job_id, amount, reason, requested_by, approved_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [job.id, p.amount, p.reason, p.requestedBy, p.approverId],
        );
        await this.post(tx, {
          tenantId: job.tenant_id, type: 'reserve', amount: p.amount, key: `overrun:${job.id}:${ins.rows[0].id}`, reason: 'overrun_approved',
          actorId: p.approverId, correlationId: job.correlation_id, jobId: job.id,
        });
        const r = await tx.query(
          `UPDATE jobs SET reserved_credits = reserved_credits + $2, overrun_approved_credits = overrun_approved_credits + $2, updated_at = now()
            WHERE id = $1 RETURNING *`,
          [job.id, p.amount],
        );
        await this.audit(tx, {
          tenantId: job.tenant_id, actorId: p.approverId, action: 'overrun.approve', targetType: 'job', targetId: job.id, outcome: 'allowed',
          detail: { amount: p.amount, reason: p.reason, requested_by: p.requestedBy }, correlationId: job.correlation_id,
        });
        return toJob(r.rows[0]);
      },
    );
  }

  /** Find jobs stuck in queued or running past their deadline and fail them without charge (Section 34). */
  async reconcileStuckJobs(): Promise<string[]> {
    const r = await this.db.query(
      `SELECT id FROM jobs WHERE state IN ('reserved', 'queued', 'running') AND deadline_at < $1 ORDER BY deadline_at LIMIT 500`,
      [this.clock()],
    );
    const failed: string[] = [];
    for (const row of r.rows) {
      try {
        await this.failTechnical(row.id, { errorCode: 'PROVIDER_TIMEOUT', detail: 'Job passed its deadline', actorId: 'system:reconciler' });
        failed.push(row.id);
      } catch (err) {
        if (!(err instanceof AdvarixError && err.code === 'INVALID_STATE_TRANSITION')) throw err;
      }
    }
    return failed;
  }

  /**
   * Rebuild every balance from the ledger and compare it with the stored account (C18).
   * Returns the tenants whose stored balance does not match. An empty list means the books balance.
   */
  async verifyLedger(): Promise<Array<{ tenant_id: string; stored: Balance; replayed: Balance }>> {
    const entries = await this.db.query('SELECT tenant_id, type, amount, reason_code FROM ledger_entries ORDER BY id');
    const replay = new Map<string, { available: number; reserved: number }>();
    for (const e of entries.rows) {
      const b = replay.get(e.tenant_id) ?? { available: 0, reserved: 0 };
      const a = Number(e.amount);
      switch (e.type as LedgerType) {
        case 'grant': case 'purchase': case 'restore': b.available += a; break;
        case 'reserve': b.available -= a; b.reserved += a; break;
        case 'consume': b.reserved -= a; break;
        case 'release': b.reserved -= a; b.available += a; break;
        case 'refund': case 'expire': b.available -= a; break;
        case 'adjust': b.available += String(e.reason_code).startsWith('debit:') ? -a : a; break;
      }
      replay.set(e.tenant_id, b);
    }
    const accounts = await this.db.query('SELECT tenant_id, available, reserved FROM credit_accounts');
    const mismatches: Array<{ tenant_id: string; stored: Balance; replayed: Balance }> = [];
    for (const acct of accounts.rows) {
      const stored = { tenant_id: acct.tenant_id, available: Number(acct.available), reserved: Number(acct.reserved) };
      const rb = replay.get(acct.tenant_id) ?? { available: 0, reserved: 0 };
      if (rb.available !== stored.available || rb.reserved !== stored.reserved) {
        mismatches.push({ tenant_id: acct.tenant_id, stored, replayed: { tenant_id: acct.tenant_id, ...rb } });
      }
    }
    return mismatches;
  }
}
