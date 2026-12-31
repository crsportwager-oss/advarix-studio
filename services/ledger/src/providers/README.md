# Provider adapters

This folder and the app's `src/lib/providers/` are the **only** places allowed to call AI provider APIs, SDKs or Base44's AI calls (Section 11: "No agent has direct provider credentials").

Rules for every adapter added here:

1. It is called only after `CostGateway.reserve()` has succeeded for the job.
2. It reports the result back through `complete`, `completePartial`, `failTechnical` or `failPolicy`, passing the provider's event ID so duplicate callbacks are ignored.
3. It reads its API key from server-side secrets only.
4. Its provider terms (pricing, limits, commercial use, data retention) are recorded in `docs/PROVIDERS.md` before it is merged (Section 9).

The test `test/providerIsolation.test.ts` fails the build if provider SDKs or API hosts appear anywhere else in the repository.
