import { describe, expect, it } from "vitest";
import { hybridReadyFixture } from "./__fixtures__/hybrid-ready";
import { chooseHybridConversationQuestion, chooseHybridQuestion, getHybridVoiceSnapshot, hasSubstantiveHybridAnswer, readHybridVoicePlan } from "./hybrid-voice";
import { HYBRID_CONVERSATION_MIN_MS } from "./voice-clock";

const proposal = {
  afterSequence: 1,
  question: "How did you handle two deliveries arriving at the same time?",
  referenceId: null,
};
const transcript = "We stored an event ID with each payment before charging it.";

function fixturePlan() {
  const plan = readHybridVoicePlan(hybridReadyFixture());
  if (!plan) throw new Error("Invalid hybrid READY fixture");
  return plan;
}

describe("hybrid voice proposals", () => {
  it("returns only the next allowed slot and its bounded evidence", () => {
    expect(getHybridVoiceSnapshot(fixturePlan(), 1)).toEqual({
      version: 1,
      totalQuestions: 4,
      stage: "assessment",
      nextSlot: {
        afterSequence: 1, category: "Development", difficulty: "MEDIUM", skill: "Idempotent webhook processing",
        evidence: [{ id: "resume-webhooks", excerpt: "Migrated Acme billing from polling to webhooks." }],
      },
    });
  });

  it("derives turn metadata and preserves the exact approved spoken and display text", () => {
    expect(chooseHybridQuestion({ plan: fixturePlan(), sequence: 1, answerStatus: "answered", proposal, transcript })).toMatchObject({
      sequence: 2, category: "Development", difficulty: "MEDIUM", skill: "Idempotent webhook processing",
      displayQuestion: proposal.question, ttsTranscript: proposal.question, origin: "adaptive", basedOnAnswerSequence: 1,
    });
  });

  it.each([
    { ...proposal, afterSequence: 2 },
    { ...proposal, referenceId: "jd-delivery" },
    { ...proposal, question: "How should we monitor it? What would you change?" },
    { ...proposal, question: "How would you implement binary search for this problem?" },
    { ...proposal, question: hybridReadyFixture().questions[0].displayQuestion.toUpperCase() },
    { ...proposal, category: "Ownership" },
    undefined,
  ])("uses the prepared slot for an invalid, duplicate or missing proposal %#", (invalid) => {
    expect(chooseHybridQuestion({ plan: fixturePlan(), sequence: 1, answerStatus: "answered", proposal: invalid, transcript })).toMatchObject({
      origin: "backup", displayQuestion: hybridReadyFixture().voicePlan.slots[0].backup.text, referenceId: "resume-webhooks",
    });
  });

  it.each(["skipped", "no_response"] as const)("uses the backup for a %s answer", (answerStatus) => {
    expect(chooseHybridQuestion({ plan: fixturePlan(), sequence: 1, answerStatus, proposal, transcript })?.origin).toBe("backup");
  });

  it("rejects broken plans without changing the behavior of the legacy question format", () => {
    const fixture = hybridReadyFixture();
    expect(readHybridVoicePlan(fixture.questions)).toBeNull();
    fixture.voicePlan.slots[0].backup.referenceId = "jd-delivery";
    expect(readHybridVoicePlan(fixture)).toBeNull();
  });

  it.each(["Uh, I don’t know.", "Hmm, not sure. Sorry.", "Um. Hmm."])("uses a concrete backup for %s", (lowSignal) => {
    expect(chooseHybridQuestion({ plan: fixturePlan(), sequence: 1, answerStatus: "answered", proposal, transcript: lowSignal })?.origin).toBe("backup");
  });

  it.each(["Redis.", "A unique constraint.", "I don't know the exact latency, but we reduced timeouts."])("keeps concise or qualified evidence from %s", (answer) => {
    expect(hasSubstantiveHybridAnswer(answer)).toBe(true);
  });

  it("opens one unscored exchange only after substantive coverage and with time left", () => {
    const plan = fixturePlan();
    for (let sequence = 1; sequence <= 3; sequence++) {
      const next = chooseHybridQuestion({ plan, sequence, answerStatus: "answered", transcript });
      if (!next) throw new Error("Missing assessed question in fixture");
      plan.questions.push(next);
    }
    const answers = [1, 2, 3, 4].map((sequence) => ({ sequence, status: "answered" as const, transcript }));
    const input = { plan, sequence: 4, answers, remainingMs: HYBRID_CONVERSATION_MIN_MS };
    const conversation = chooseHybridConversationQuestion(input);
    expect(conversation).toMatchObject({ sequence: 5, origin: "conversation", scored: false });
    expect(getHybridVoiceSnapshot(plan, 5)).toMatchObject({ stage: "conversation", totalQuestions: 4, nextSlot: null });
    expect(chooseHybridConversationQuestion({ ...input, remainingMs: input.remainingMs - 1 })).toBeNull();
    expect(chooseHybridConversationQuestion({ ...input, answers: answers.slice(1) })).toBeNull();
    expect(chooseHybridConversationQuestion({ ...input, answers: [...answers.slice(0, -1), { ...answers[3], transcript: "Not sure." }] })).toBeNull();
    expect(chooseHybridConversationQuestion({ ...input, sequence: 5 })).toBeNull();
  });
});
