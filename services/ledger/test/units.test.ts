import { describe, expect, it } from 'vitest';
import { AdvarixError, toAdvarixError } from '../src/errors.js';
import { PERMISSION_MATRIX, roleAllows } from '../src/permissions.js';
import { belowMarginTarget, grossMargin, priceFloor } from '../src/pricing.js';
import { TRANSITIONS, canTransition, type JobState } from '../src/stateMachine.js';

describe('Appendix B — job state machine', () => {
  it('allows exactly the listed transitions', () => {
    expect(canTransition('estimated', 'reserved')).toBe(true);
    expect(canTransition('estimated', 'running')).toBe(false);
    expect(canTransition('succeeded', 'failed_technical')).toBe(false);
    expect(TRANSITIONS.reconciled).toEqual([]);
  });

  it('every settled state can only move to reconciled', () => {
    for (const s of ['succeeded', 'partially_succeeded', 'failed_technical', 'failed_policy', 'cancelled'] as JobState[]) {
      expect(TRANSITIONS[s]).toEqual(['reconciled']);
    }
  });
});

describe('Section 39 — spending permissions', () => {
  it('only owner, admin and editor can spend', () => {
    expect(PERMISSION_MATRIX['job.reserve']).toEqual(['owner', 'admin', 'editor']);
    expect(roleAllows('reviewer', 'job.reserve')).toBe(false);
    expect(roleAllows('viewer', 'job.reserve')).toBe(false);
  });

  it('only owner, admin and billing can read the spending audit', () => {
    expect(PERMISSION_MATRIX['audit.view']).toEqual(['owner', 'admin', 'billing']);
    for (const role of ['editor', 'reviewer', 'viewer'] as const) expect(roleAllows(role, 'audit.view')).toBe(false);
  });

  it('only owner, admin and billing can approve overruns', () => {
    expect(roleAllows('billing', 'overrun.approve')).toBe(true);
    expect(roleAllows('editor', 'overrun.approve')).toBe(false);
    expect(roleAllows('reviewer', 'overrun.approve')).toBe(false);
  });
});

describe('Section 15 / Appendix D — pricing method', () => {
  it('computes the price floor from direct cost and margin target', () => {
    expect(priceFloor(0.003, 0.7)).toBeCloseTo(0.01, 10);
    expect(grossMargin(0.01, 0.003)).toBeCloseTo(0.7, 10);
  });

  it('flags routes that sell below their margin target', () => {
    expect(belowMarginTarget(0.009, 0.003, 0.7)).toBe(true);
    expect(belowMarginTarget(0.012, 0.003, 0.7)).toBe(false);
    // The default target is 60% (subscription engine v2.1, Section 18).
    expect(belowMarginTarget(0.0074, 0.003)).toBe(true);
    expect(belowMarginTarget(0.0075, 0.003)).toBe(false);
  });

  it('rejects impossible margin targets', () => {
    expect(() => priceFloor(1, 1)).toThrow(RangeError);
    expect(() => priceFloor(-1, 0.5)).toThrow(RangeError);
  });
});

describe('Appendix F — error format', () => {
  it('always says whether the user was charged', () => {
    const body = new AdvarixError('INSUFFICIENT_CREDITS', 'This job needs 120 credits. Your balance is 80.').toBody('req_1');
    expect(body).toEqual({
      error: { code: 'INSUFFICIENT_CREDITS', message: 'This job needs 120 credits. Your balance is 80.', charged: false, retryable: false, correlation_id: 'req_1', details: {} },
    });
  });

  it('hides internal error details', () => {
    const e = toAdvarixError(new Error('connection string postgres://secret@host'));
    expect(e.code).toBe('INTERNAL_ERROR');
    expect(e.message).not.toContain('secret');
    expect(e.retryable).toBe(true);
  });
});
