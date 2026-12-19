# Resume-only interview practice

Use `POST /api/v1/interviews/sessions` with the existing authenticated candidate session:

```json
{
  "mode": "RESUME",
  "resumeId": "<owned-active-resume-uuid>",
  "targetQuestionCount": 6,
  "targetDurationSec": 1800
}
```

No company or role is required. Company practice remains backward compatible: omit `mode` (defaults to `COMPANY`) or set it explicitly, and supply `companySlug` and `roleNormalized`. Resume mode rejects company context and attached existing question sets.

The resume must be owned by the candidate, active, unexpired, clean, and fully analyzed. The plan uses only explicitly stated, verified project/technology/skill/experience evidence. Inferred and unverified claims cannot become candidate facts. If there is no supported evidence, creation fails with an actionable error rather than inventing a project. Every question stores its claim ID and evidence excerpt. The actual question count is capped by distinct supported questions.

Questions use deterministic interview templates, covering contribution, technology choices, design, testing, debugging and trade-offs. This is not Gemini question synthesis. Existing answer evaluation, adaptive follow-ups, session ownership, lifecycle, recovery and reporting are reused; their provider is shown separately. A `mock` provider means demonstration feedback, not a real AI assessment. Company interviews and coding exercises keep their existing path.

Session responses include `mode`; `company`, `companyId`, `role`, and `jobRoleId` are null for resume-only sessions. The additive migration `20261218160000_resume_only_interviews` permits these absent relations without changing existing records.

In the UI, use **Interview practice → Text and coding → My resume & projects**. The separately hosted **Local voice** option from the latest upstream changes uses its own local audio model and in-memory conversation; it is not the persisted text/coding interview report path.

Verification: contract and grounding unit tests live in `resumeQuestionPlan.unit.test.ts`; isolated API lifecycle, ownership, invalid-resume, coding and report tests live in `phase5.integration.test.ts`. The browser resume-only test requires explicit permission to sign in with the local demo account. Do not substitute successful API tests for an unrun browser test.
