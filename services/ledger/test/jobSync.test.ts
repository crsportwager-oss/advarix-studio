/** Bringing a Generation up to date with its ledger job (Section 34: stuck jobs fail without charge). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { syncFromJob } from '../../../src/lib/models.js';

const now = new Date('2027-01-01T00:00:00Z');
describe('syncFromJob', () => {
  it('changes nothing when the state is the same', () => {
    expect(syncFromJob({ state: 'running' }, { state: 'running' }, now)).toBeNull();
    expect(syncFromJob({ state: 'running' }, null, now)).toBeNull();
  });
  it('explains a job the ledger stopped for taking too long, with no charge', () => {
    expect(syncFromJob({ state: 'running' }, { state: 'failed_technical', consumed_credits: 0, error_code: 'PROVIDER_TIMEOUT' }, now)).toEqual({
      state: 'failed_technical', charged_credits: 0, finished_at: now.toISOString(), error_code: 'PROVIDER_TIMEOUT',
      error_message: "This job took too long and was stopped. You weren't charged; try again.",
    });
  });
  it('gives a fallback message for other failures, and keeps a message already shown', () => {
    expect(syncFromJob({ state: 'queued' }, { state: 'failed_technical', consumed_credits: 0, error_code: 'SOMETHING' }, now)?.error_message).toMatch(/weren't charged/);
    expect(syncFromJob({ state: 'queued' }, { state: 'failed_policy', consumed_credits: 0, error_code: 'X' }, now)?.error_message).toMatch(/content rules/);
    expect(syncFromJob({ state: 'running', error_message: 'Earlier text' }, { state: 'failed_technical', consumed_credits: 0, error_code: 'PROVIDER_TIMEOUT' }, now)).not.toHaveProperty('error_message');
  });
  it('records the charge for a job that finished', () => {
    expect(syncFromJob({ state: 'running' }, { state: 'succeeded', consumed_credits: 40, error_code: null }, now)).toEqual({ state: 'succeeded', charged_credits: 40, finished_at: now.toISOString() });
    expect(syncFromJob({ state: 'reserved' }, { state: 'running', consumed_credits: 0 }, now)).toEqual({ state: 'running', charged_credits: 0 });
  });
});
