# Owner B implementation plan

Owner B owns the interview from `READY` through voice, completion, evaluation, reports, analytics, and memory updates. Owner A owns everything that prepares a candidate and writes `READY`. The product design and acceptance criteria remain in [plan.md](../plan.md#8-two-feature-owners-and-the-merge-plan).

## Branches and integration

- Owner B bases work on `origin/Development`. Develop each slice on a branch cut from its current tip. Publish reviewed, verified work only to `origin/Development`.
- Owner A’s work lands on `upstream/Development`. Treat it as read-only from Owner B’s workstream. Both owners merge the branches after both features pass their own acceptance checks and agree on the integration changes.
- Keep comprehensive enrollment gated until the combined setup, runtime, and report flow passes. Coordinate shared schema edits before implementing each migration. Apply production migrations only under the existing separate approval.

## B0. Isolate evaluation and establish the baseline

1. Extract the current evaluator from `services/interview.service.ts` into the Owner B evaluation service. Point the report worker and existing evaluation entry points to the new module. Preserve the existing creation service, evaluator behavior, prompts, score interpretation, and data shape.
2. Test that legacy bare arrays and current question envelopes both pair transcripts to the exact stored question by sequence. Verify an interview must belong to the requested user before evaluation can start.
3. Run typecheck, targeted lint and Vitest. Confirm existing callers use the extracted service. Publish this slice on `origin/Development`. There is no schema change or rollout toggle in this slice.

## B1. Own the voice-ready handoff and session clock

1. Agree with Owner A on a shared `READY` fixture for legacy and comprehensive interviews. The comprehensive fixture captures the opening, plan/version, allowed categories, remaining coverage, backup question references and interview limits. Keep it synthetic. B can build and verify against the fixture while A builds the producer.
2. Add version-aware live snapshot and voice-ready handling. Record the first valid voice start and authoritative deadline once. Resume from the persisted pending question and deadline after refresh or takeover. Preserve legacy `startedAt` semantics and version dispatch.
3. Verify ownership and active-client checks, duplicate ready callbacks, elapsed deadlines, interrupted connections and legacy resume behavior. Keep the new path gated. Finalize storage details only after the shared contract and additive schema are reviewed.

## B2. Run hybrid turns end to end

1. Wire live GPT-4o question proposals through a server-validated turn contract. Save approved question text and sequence before audio. Keep Deepgram transport and current models for this pilot so timing and question behavior can be compared independently.
2. Add prepared fallback for low-signal answers, explicit skip, or a failed proposal. Reserve required topic coverage. Allow optional open conversation only after that coverage and with enough time to close. Persist answer status and keep optional conversation unscored for the pilot.
3. Make submit, takeover, end and report queue transitions safe on retries. Verify interrupted audio, repeat/skip, stale model proposals, duplicate turn submits, quiet candidates, autoplay recovery, and deadline behavior. Exercise the same fixtures on new and legacy paths.

## B3. Deliver evaluation, memory and results

1. Add version-aware worker dispatch and validation for scores, assessed skills, insufficient evidence, and skipped turns. Preserve old report jobs and score meanings. Finish compatible readers before enabling V2 report writes.
2. Save only assessed weaknesses and supported findings to Cognee. Verify report completion when Cognee fails, normal memory reset behavior, and handoff of new memory context to A’s next interview preparation.
3. Ship Dashboard activity, Reports, Analytics and Memory views with organization filters, compatible legacy URLs, comparable score cohorts, explicit unassessed labels and existing report 404 behavior.

## B4. Verify integration and release readiness

1. In staging, open a newly prepared Owner A interview as a real signed-in user. Cover voice start, dynamic turns, fallback, takeover, completion, the worker, report, memory and the next interview. Test a legacy session and a legacy queued report through the same build.
2. Measure answer-end to audio latency, early cutoffs, fallback frequency, coverage, transcript/report alignment and billed session cost. Record which results came from mocks, real devices and live providers.
3. Exercise rollback with active interviews and report jobs. Run the full test suite and production build. Review both feature branches together before merging or enabling enrollment.
