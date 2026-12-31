/**
 * Job state machine (Appendix B). Any transition not listed here is rejected.
 */
import { AdvarixError } from './errors.js';

export type JobState =
  | 'estimated'
  | 'reserved'
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'partially_succeeded'
  | 'failed_technical'
  | 'failed_policy'
  | 'cancelled'
  | 'reconciled';

const SETTLED: JobState[] = ['succeeded', 'partially_succeeded', 'failed_technical', 'failed_policy', 'cancelled'];

export const TRANSITIONS: Record<JobState, readonly JobState[]> = {
  estimated: ['reserved', 'cancelled'],
  reserved: ['queued', 'cancelled', 'failed_technical'],
  queued: ['running', 'cancelled', 'failed_technical'],
  running: ['succeeded', 'partially_succeeded', 'failed_technical', 'failed_policy', 'cancelled'],
  succeeded: ['reconciled'],
  partially_succeeded: ['reconciled'],
  failed_technical: ['reconciled'],
  failed_policy: ['reconciled'],
  cancelled: ['reconciled'],
  reconciled: [],
};

export function canTransition(from: JobState, to: JobState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: JobState, to: JobState): void {
  if (!canTransition(from, to)) {
    throw new AdvarixError('INVALID_STATE_TRANSITION', `A job that is ${from} cannot become ${to}.`, {
      details: { from, to },
    });
  }
}

export function isSettled(state: JobState): boolean {
  return SETTLED.includes(state);
}
