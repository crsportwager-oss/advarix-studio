// The models Studio can run. Prices are not kept here: the credit ledger holds them (Section 15),
// and a model with no confirmed price there can't be estimated or run.
export const MODELS = [
  {
    id: "base44.generate-image",
    kind: "image",
    label: "Image",
    description: "Makes a PNG image from your description, optionally guided by up to 4 reference images.",
    unit: "image",
    maxCount: 4,
    maxReferences: 4,
    provider: "Base44 (Core.GenerateImage)",
    // Commercial-use terms for its outputs haven't been confirmed yet (docs/BLOCKERS.md), so outputs start with no licence.
    termsVerified: false,
  },
];

export const getModel = (id) => MODELS.find((m) => m.id === id) ?? null;

// Job states (Appendix B) in plain words.
export const JOB_STATES = {
  estimated: "Waiting for approval",
  reserved: "Approved",
  queued: "Queued",
  running: "Generating",
  succeeded: "Done",
  partially_succeeded: "Partly done",
  failed_technical: "Failed, not charged",
  failed_policy: "Refused, not charged",
  cancelled: "Cancelled",
  reconciled: "Stopped and refunded",
};
export const FINAL_STATES = new Set(["succeeded", "partially_succeeded", "failed_technical", "failed_policy", "cancelled", "reconciled"]);
