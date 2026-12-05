# Owner B implementation plan

Owner B owns the interview from `READY` through voice, completion, evaluation, reports, analytics, and memory updates. Owner A owns everything that prepares a candidate and writes `READY`. The product design and acceptance criteria remain in [plan.md](../plan.md#8-two-feature-owners-and-the-merge-plan).

## Branches and integration

- Owner B bases work on `origin/Development`. Develop each slice on a branch cut from its current tip. Publish reviewed, verified work only to `origin/Development`.
- Owner A’s work lands on `upstream/Development`. Treat it as read-only from Owner B’s workstream. Both owners merge the branches after both features pass their own acceptance checks and agree on the integration changes.
- Keep comprehensive enrollment gated until the combined setup, runtime, and report flow passes. Apply Owner B migrations to the local Docker clone while both owners develop. Review the combined schema when the branches merge and apply the shared Neon migration after that review and before deploying the generated Prisma client.

## B0. Isolate evaluation and establish the baseline

1. Extract the current evaluator from `services/interview.service.ts` into the Owner B evaluation service. Point the report worker and existing evaluation entry points to the new module. Preserve the existing creation service, evaluator behavior, prompts, score interpretation, and data shape.
2. Test that legacy bare arrays and current question envelopes both pair transcripts to the exact stored question by sequence. Verify an interview must belong to the requested user before evaluation can start.
3. Run typecheck, targeted lint and Vitest. Confirm existing callers use the extracted service. Publish this slice on `origin/Development`. There is no schema change or rollout toggle in this slice.

## B1. Own the voice-ready handoff and session clock

### B1.1. Sequence-based recovery

Resume orders stored questions by sequence and selects the first sequence without a saved answer. Live advancement uses the same rule after saving an answer. If all answers were saved before reload, the live room uses the existing report handoff without opening another Deepgram socket. Tests cover synthetic legacy arrays, current envelopes, stale/duplicate answer entries, ownership and the end-of-list marker.

### B1.2. Comprehensive handoff and persisted clock

1. The local pilot uses synthetic `READY` interviews and `ENABLE_VOICE_SESSION_CLOCK=true` in `.env.local`. After Deepgram accepts its settings, the microphone starts and browser audio is usable, the room reports readiness. The server checks the interview owner and active tab, locks the row, then writes `voiceStartedAt` and `voiceDeadlineAt` once. The pilot budget is 15 minutes.
2. Reload and takeover keep the original deadline. The existing `startedAt` still records the first saved answer. The pilot records the deadline and includes it in the resume response. Timer display and expiry handling land in B2. Failed clock registration leaves the current legacy interview flow running and a new connection can retry.
3. Run `npx vitest run app/api/interview/voice/ready/route.test.ts` with `RUN_LOCAL_VOICE_CLOCK_TEST=true` to verify concurrent ready requests, ownership, terminal status and takeover against Owner B's Docker clone. The fixture uses synthetic records and mocked Clerk authentication. The normal Vitest suite exercises the mocked audio startup and resume snapshot.

Before integration, agree on a synthetic comprehensive `READY` fixture with Owner A. It needs an owned interview ID, strategy version, opening question, coverage and difficulty constraints, backup references and duration limit. Replace the pilot budget with that duration when integrating the new format. Confirm how an in-flight answer is handled at expiry before enforcing the deadline.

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
