import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateInterview } from "./interviewEvaluation.service";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  geminiComplete: vi.fn(),
  buildEvaluationPrompt: vi.fn(),
  recallHistoricalMemory: vi.fn(),
  markReportGenerationStart: vi.fn(),
  markReportGenerationSuccess: vi.fn(),
}));

vi.mock("@/lib/db/prisma", () => ({ prisma: { interview: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/ai", () => ({ parseJSON: JSON.parse }));
vi.mock("@/lib/ai/gemini", () => ({ geminiCompleteWithUsage: mocks.geminiComplete }));
vi.mock("@/lib/ai/prompts", () => ({
  buildEvaluationPrompt: mocks.buildEvaluationPrompt,
  evaluationSystemPrompt: "Evaluation system prompt",
}));
vi.mock("@/lib/ai/evaluationPromptBuilder", () => ({ buildHistoricalContextBlock: () => "" }));
vi.mock("@/services/cognee.service", () => ({
  EMPTY_HISTORICAL_CONTEXT: { count: 0 },
  recallHistoricalMemory: mocks.recallHistoricalMemory,
}));
vi.mock("@/lib/utils/company", () => ({
  resolveCompanyName: () => null,
  replaceCompanyPlaceholder: (text: string) => text,
}));
vi.mock("@/lib/cognee/logger", () => ({
  startTimer: () => 0,
  elapsed: () => 0,
  debug: vi.fn(),
  logEvaluationStart: vi.fn(),
  logEvaluationComplete: vi.fn(),
}));
vi.mock("@/lib/utils", () => ({ uid: () => "eval-fixture" }));
vi.mock("@/services/pipelineUsage.service", () => ({
  markReportGenerationStart: mocks.markReportGenerationStart,
  markReportGenerationSuccess: mocks.markReportGenerationSuccess,
  markReportGenerationFailed: vi.fn(),
  classifyFailureReason: vi.fn(),
}));
vi.mock("@/lib/ai/pricing", () => ({ sanitizeError: vi.fn() }));

const questions = [
  { sequence: 1, category: "Backend", difficulty: "MEDIUM", displayQuestion: "How did you handle duplicate events?", ttsTranscript: "Explain your approach to duplicate events.", expectedDiscussion: null },
  { sequence: 2, category: "Testing", difficulty: "MEDIUM", displayQuestion: "How did you test concurrent requests?", ttsTranscript: "Walk through your concurrency test.", expectedDiscussion: null },
  { sequence: 3, category: "Reliability", difficulty: "MEDIUM", displayQuestion: "How did you monitor failures?", ttsTranscript: "Describe your monitoring approach.", expectedDiscussion: null },
];
const answers = [
  { sequence: 2, transcript: "I used parallel requests against a test database.", duration: 22, confidence: null },
  { sequence: 1, transcript: "I recorded each event ID before processing it.", duration: 18, confidence: null },
];
const scores = {
  overallScore: 78,
  technicalScore: 80,
  communicationScore: 77,
  confidenceScore: 75,
  behavioralScore: 70,
  problemSolvingScore: 81,
  strengths: [],
  weaknesses: [],
  missingTopics: [],
  recommendations: [],
  questionFeedback: [],
};

describe("interview evaluation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.buildEvaluationPrompt.mockReturnValue("Candidate evaluation prompt");
    mocks.geminiComplete.mockResolvedValue({
      text: JSON.stringify(scores), model: "gemini-fixture", inputTokens: 30, outputTokens: 10, totalTokens: 40,
    });
  });

  it.each([
    ["legacy question array", questions],
    ["question envelope", { questions, activeClientId: "client-fixture" }],
  ])("pairs stored question text with the answer sequence for a %s", async (_format, storedQuestions) => {
    mocks.findFirst.mockResolvedValue({
      id: "interview-fixture",
      role: "Backend Engineer",
      questions: storedQuestions,
      answer: { answers: { answers } },
    });

    const result = await evaluateInterview({ interviewId: "interview-fixture", userId: "candidate-fixture", skipHistory: true });

    expect(mocks.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "interview-fixture", userId: "candidate-fixture" },
    }));
    expect(mocks.buildEvaluationPrompt).toHaveBeenCalledWith(expect.objectContaining({
      qa: [
        { question: questions[0], answer: answers[1] },
        { question: questions[1], answer: answers[0] },
        { question: questions[2], answer: undefined },
      ],
    }));
    expect(mocks.geminiComplete).toHaveBeenCalledWith("Evaluation system prompt", "Candidate evaluation prompt", { json: true });
    expect(mocks.recallHistoricalMemory).not.toHaveBeenCalled();
    expect(mocks.markReportGenerationSuccess).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ ...scores, id: "eval-fixture", interviewId: "interview-fixture" });
  });

  it("stops before calling Gemini if the owned interview is missing", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await expect(evaluateInterview({ interviewId: "interview-fixture", userId: "other-user" })).rejects.toThrow("INTERVIEW_NOT_FOUND");

    expect(mocks.geminiComplete).not.toHaveBeenCalled();
    expect(mocks.markReportGenerationStart).not.toHaveBeenCalled();
  });
});
