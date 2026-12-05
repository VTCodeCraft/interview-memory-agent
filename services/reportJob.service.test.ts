import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { hybridReadyFixture } from "../lib/interview/__fixtures__/hybrid-ready";

const { evaluateInterview, persistInterviewMemory } = vi.hoisted(() => ({ evaluateInterview: vi.fn(), persistInterviewMemory: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/prisma", () => import("../lib/db/prisma"));
vi.mock("@/services/interviewEvaluation.service", () => ({ evaluateInterview }));
vi.mock("@/services/memory.service", () => ({ persistInterviewMemory }));
vi.mock("@/services/pipelineUsage.service", () => ({ abortPipeline: vi.fn(), finalizeDeepgram: vi.fn(), finalizeUsage: vi.fn() }));
vi.mock("@/services/report.service", () => import("./report.service"));

const evaluation = {
  overallScore: 80, technicalScore: 80, communicationScore: 80, confidenceScore: 80, behavioralScore: 80,
  problemSolvingScore: 80, strengths: [], weaknesses: [], missingTopics: [], recommendations: [], questionFeedback: [],
};

it.runIf(process.env.RUN_LOCAL_REPORT_QUEUE_TEST === "true")("rolls back close atomically and fences expired worker claims in Docker", async () => {
  process.loadEnvFile(".env.local");
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port !== "55432" || url.pathname !== "/clutchly_owner_b") {
    throw new Error("The local Owner B Docker database is required for this test");
  }

  const { prisma } = await import("../lib/db/prisma");
  const { closeInterviewAndQueueReport, closeLockedInterview } = await import("./interviewClosure.service");
  const { processReportJobs } = await import("./reportJob.service");
  const { getInterviewReportView, getPendingReportInterview, listReports } = await import("./report.service");
  const key = randomUUID();
  const user = await prisma.user.create({ data: { clerkId: key, email: `${key}@example.test` } });

  async function createInterview() {
    return prisma.interview.create({ data: { userId: user.id, role: "Queue fixture", status: "READY" } });
  }

  try {
    const interview = await createInterview();
    const close = () => closeInterviewAndQueueReport({ interviewId: interview.id, userId: user.id });
    await expect(prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Interview" WHERE id = ${interview.id} FOR UPDATE`;
      await closeLockedInterview(tx, interview);
      throw new Error("rollback fixture");
    })).rejects.toThrow("rollback fixture");
    const rolledBack = await prisma.interview.findUnique({ where: { id: interview.id }, include: { reportGenerationJob: true } });
    expect(rolledBack).toMatchObject({ status: "READY", endedAt: null, reportGenerationJob: null });

    expect((await Promise.all([close(), close()])).map(({ status }) => status)).toEqual(["closed", "closed"]);
    const job = await prisma.reportGenerationJob.findUniqueOrThrow({ where: { interviewId: interview.id } });
    expect(job.status).toBe("PENDING");

    let release!: () => void;
    const firstEvaluation = new Promise<void>((resolve) => { release = resolve; });
    evaluateInterview.mockImplementationOnce(async () => { await firstEvaluation; return evaluation; });
    persistInterviewMemory.mockResolvedValue(undefined);
    const firstWorker = processReportJobs(interview.id);
    try {
      await vi.waitFor(() => expect(evaluateInterview).toHaveBeenCalledTimes(1));
      expect(await processReportJobs(interview.id)).toEqual({ processed: 0, failed: 0 });

      await prisma.reportGenerationJob.update({ where: { id: job.id }, data: { startedAt: new Date(Date.now() - 11 * 60_000) } });
      evaluateInterview.mockResolvedValueOnce({ ...evaluation, overallScore: 91 });
      expect(await processReportJobs(interview.id)).toEqual({ processed: 1, failed: 0 });
    } finally {
      release();
      await expect(firstWorker).resolves.toEqual({ processed: 0, failed: 0 });
    }
    expect(persistInterviewMemory).toHaveBeenCalledOnce();
    expect(await prisma.report.findUnique({ where: { interviewId: interview.id } })).toMatchObject({ overallScore: 91 });
    expect(await prisma.reportGenerationJob.findUnique({ where: { id: job.id } })).toMatchObject({ status: "COMPLETED" });

    const retrying = await createInterview();
    await closeInterviewAndQueueReport({ interviewId: retrying.id, userId: user.id });
    evaluateInterview.mockRejectedValueOnce(new Error("503 fixture outage"));
    expect(await processReportJobs(retrying.id)).toEqual({ processed: 0, failed: 1 });
    expect(await prisma.reportGenerationJob.findUnique({ where: { interviewId: retrying.id } })).toMatchObject({
      status: "PENDING", retryCount: 1, failureReason: "SERVICE_UNAVAILABLE",
    });
    expect(await processReportJobs(retrying.id)).toEqual({ processed: 0, failed: 0 });

    const hybrid = await createInterview();
    await prisma.interview.update({ where: { id: hybrid.id }, data: { questions: hybridReadyFixture() } });
    await closeInterviewAndQueueReport({ interviewId: hybrid.id, userId: user.id, clientId: "tab-a" });
    expect(await getPendingReportInterview(user.id)).toMatchObject({ interviewId: hybrid.id, organizationProfile: "STARTUP" });
    evaluateInterview.mockResolvedValueOnce({
      ...evaluation,
      overallScore: null, technicalScore: 0, behavioralScore: null, confidenceScore: null,
      assessment: { version: 2, turns: [
        { sequence: 1, category: "Development", skill: "Idempotency", question: "How did you handle duplicate requests?", status: "assessed", score: 0, feedback: "The answer did not cover duplicate requests." },
        { sequence: 2, category: "Ownership", skill: "Communicating incidents", question: null, status: "not_asked", score: null, feedback: null },
      ] },
    });
    persistInterviewMemory.mockRejectedValueOnce(new Error("Cognee fixture outage"));
    expect(await processReportJobs(hybrid.id)).toEqual({ processed: 1, failed: 0 });
    expect(persistInterviewMemory).toHaveBeenCalledTimes(2);
    expect(await prisma.reportGenerationJob.findUnique({ where: { interviewId: hybrid.id } })).toMatchObject({ status: "COMPLETED" });
    expect(await prisma.report.findUnique({ where: { interviewId: hybrid.id } })).toMatchObject({ overallScore: null, technicalScore: 0 });
    expect(await getInterviewReportView(user.id, hybrid.id)).toMatchObject({ state: "ready", report: {
      interviewContext: { organizationProfile: "STARTUP", strategyVersion: "pilot-v1", experienceBand: "intermediate" }, evaluation: {
      overallScore: null, technicalScore: 0, assessment: { version: 2 }, questionFeedback: [{ sequence: 1, score: 0 }],
    } } });
    expect(await getInterviewReportView("other-owner", hybrid.id)).toBeNull();
    const reports = await listReports(user.id);
    expect(reports.find((report) => report.interviewId === interview.id)?.evaluation).not.toHaveProperty("assessment");
    expect(reports.find((report) => report.interviewId === hybrid.id)?.evaluation.assessment?.turns[1].status).toBe("not_asked");
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
