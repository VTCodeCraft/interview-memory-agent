import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveAnswerAndAdvance } from "../../../../services/voiceInterview.service";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  findUser: vi.fn(),
  findInterview: vi.fn(),
  saveAnswer: vi.fn(),
  accumulateAudio: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    user: { findUnique: mocks.findUser },
    interview: { findFirst: mocks.findInterview },
  },
}));
vi.mock("@/services/answer.service", () => ({ saveInterviewAnswer: mocks.saveAnswer }));
vi.mock("@/services/pipelineUsage.service", () => ({ accumulateDeepgramAudio: mocks.accumulateAudio }));

const interviewId = "interview-fixture";
const userId = "candidate-fixture";
const question = (sequence: number) => ({
  sequence,
  category: "Technical",
  difficulty: "MEDIUM",
  displayQuestion: `Question ${sequence}`,
  ttsTranscript: `Spoken question ${sequence}`,
  expectedDiscussion: null,
});
const preparedQuestions = [question(35), question(60), question(10), question(20)];
const ready = {
  id: interviewId,
  status: "READY",
  role: "Backend Engineer",
  company: null,
  difficulty: "MEDIUM",
  interviewType: "Technical",
  createdAt: new Date("2026-11-30T12:00:00Z"),
  startedAt: null,
  voiceStartedAt: null,
  voiceDeadlineAt: null,
  questions: preparedQuestions,
  answer: null,
};

function resume() {
  return GET(new NextRequest(`http://localhost/api/interview/${interviewId}`), {
    params: Promise.resolve({ id: interviewId }),
  });
}

describe("voice interview recovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("ENABLE_VOICE_SESSION_CLOCK", "false");
    mocks.auth.mockResolvedValue({ userId: "clerk-fixture" });
    mocks.findUser.mockResolvedValue({ id: userId });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("opens a legacy READY interview at its first question in spoken order", async () => {
    mocks.findInterview.mockResolvedValue(ready);
    const response = await resume();
    const { data } = await response.json();

    expect(response.status).toBe(200);
    expect(data).toMatchObject({ currentQuestionIndex: 0, startedAt: null });
    expect(data).not.toHaveProperty("voiceClock");
    expect(data.questions.map((entry: { sequence: number }) => entry.sequence)).toEqual([10, 20, 35, 60]);
    expect(data.questions[0].prompt).toBe("Question 10");
  });

  it("returns the persisted clock on reload without changing first-answer timing", async () => {
    vi.stubEnv("ENABLE_VOICE_SESSION_CLOCK", "true");
    mocks.findInterview.mockResolvedValueOnce(ready).mockResolvedValueOnce({
      ...ready,
      voiceStartedAt: new Date("2026-11-30T12:00:00Z"),
      voiceDeadlineAt: new Date("2026-11-30T12:15:00Z"),
    });

    expect((await (await resume()).json()).data.voiceClock).toBeNull();
    const { data } = await (await resume()).json();

    expect(data.startedAt).toBeNull();
    expect(data.voiceClock).toEqual({
      startedAt: "2026-11-30T12:00:00.000Z",
      deadlineAt: "2026-11-30T12:15:00.000Z",
      serverNow: expect.any(String),
    });
  });

  it("resumes at the first unanswered sequence after reload or takeover", async () => {
    mocks.findInterview.mockResolvedValue({
      ...ready,
      status: "ONGOING",
      startedAt: new Date("2026-11-30T12:01:00Z"),
      questions: { questions: preparedQuestions, activeClientId: "replacement-tab" },
      answer: { answers: { answers: [{ sequence: 35 }, { sequence: 10 }, { sequence: 10 }, { sequence: 99 }, null] } },
    });

    const { data } = await (await resume()).json();

    expect(data.currentQuestionIndex).toBe(1);
    expect(data.questions[data.currentQuestionIndex].sequence).toBe(20);
    expect(data.startedAt).toBe("2026-11-30T12:01:00.000Z");
    expect(data).not.toHaveProperty("activeClientId");
  });

  it("continues after a recovered answer without replaying a later answered question", async () => {
    mocks.findInterview.mockResolvedValue({ questions: { questions: preparedQuestions } });
    mocks.saveAnswer.mockResolvedValue({ answers: [10, 20, 35].map((sequence) => ({ sequence })) });

    const result = await saveAnswerAndAdvance({ interviewId, userId, sequence: 20, transcript: "Recovered answer" });

    expect(mocks.saveAnswer).toHaveBeenCalledWith({ interviewId, userId, sequence: 20, transcript: "Recovered answer", duration: 0 });
    expect(result).toMatchObject({ done: false, index: 3, nextQuestion: { sequence: 60, displayQuestion: "Question 60" } });
  });

  it("returns the existing end-of-list index when every question is answered", async () => {
    mocks.findInterview.mockResolvedValue({
      ...ready,
      status: "ONGOING",
      answer: { answers: { answers: preparedQuestions.map(({ sequence }) => ({ sequence })) } },
    });

    const { data } = await (await resume()).json();
    expect(data.currentQuestionIndex).toBe(data.questions.length);
  });

  it("still hides a missing or foreign interview and rejects a completed interview", async () => {
    mocks.findInterview.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...ready, status: "COMPLETED" });

    expect((await resume()).status).toBe(404);
    expect(mocks.findInterview).toHaveBeenCalledWith(expect.objectContaining({ where: { id: interviewId, userId } }));
    const response = await resume();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "INTERVIEW_NOT_RESUMABLE" });
  });
});
