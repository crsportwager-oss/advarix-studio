# Privacy policy: review notes (Phase 4)

The live privacy policy (`/privacy`) is the owner's text, kept unchanged (owner's decision). These notes compare it with what the app does, as checked in the code on 2027-01-01, for the owner and counsel to settle in the next version. Start that version in Admin > Legal review ("New draft from this version") and send it to counsel with these notes.

| # | Policy says | What the code shows | Suggested action |
|---|---|---|---|
| 1 | Hosting by "Amazon Web Services" | The app and its database, files and email run on **Base44**. Whether Base44 uses AWS isn't stated in this repository | Name Base44 as the hosting provider, and its sub-processors if Base44 publishes them |
| 2 | AI providers work "under contracts that do not let them use your data to train their own models" | Providers used: Base44 image generation, Runway (video), ElevenLabs (voice), OpenAI (content safety checks, if `OPENAI_MODERATION_KEY` is set). Their training terms aren't recorded here | Confirm each provider's API terms before keeping this sentence, and name the providers |
| 3 | Cookies "measure how the service is used" | True: **Base44's built-in analytics** is on unless switched off or set to consent-based in the Base44 dashboard. It sends page names and visit length with a visit ID in local storage | Decide the Base44 analytics setting (Cookie Policy draft), then make the privacy policy match; mention analytics consent if used |
| 4 | "Logging of staff access" | Studio logs staff **changes** (prices, plans, legal documents, staff roles) in an admin audit log. It doesn't log every time staff view data | Say "logging of administrative changes", or add access logging first |
| 5 | Backups "deleted on a rolling basis within 90 days" | Ledger backups are set up by the owner on the database host; Base44's own backup retention isn't stated here | Confirm both retention periods |
| 6 | Not mentioned | Workspace deletion has a 7-day undo; account deletion removes comments and names; unused credits are lost on workspace deletion | Optional: add to "How long we keep information" |
| 7 | Not mentioned | Payment: Stripe through Base44; Studio stores purchase records, not card numbers | Optional: name Stripe under service providers |
| 8 | Not mentioned | New with the legal framework: records of which Terms and Privacy versions each person accepted, and refund requests with any files attached (Phases 1 and 6) | Add once those are live |

Nothing in these notes is legal advice.
