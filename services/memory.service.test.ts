import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import type { Evaluation } from "../types/report";
import { validateMemory } from "../lib/cognee/validator";
import { buildMemory } from "./memory-builder.service";

const { auth, request } = vi.hoisted(() => ({ auth: vi.fn(), request: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@clerk/nextjs/server", () => ({ auth }));
vi.mock("@/lib/db/prisma", () => import("../lib/db/prisma"));
vi.mock("@/lib/ai/pricing", () => import("../lib/ai/pricing"));
vi.mock("@/lib/utils/api", () => import("../lib/utils/api"));
vi.mock("@/lib/cognee/logger", () => import("../lib/cognee/logger"));
vi.mock("@/lib/cognee/validator", () => import("../lib/cognee/validator"));
vi.mock("@/lib/cognee/client", () => ({ getCogneeClient: () => ({ userId: "shared-fixture", initialize: vi.fn(), request }) }));
vi.mock("@/services/pipelineUsage.service", () => import("./pipelineUsage.service"));
vi.mock("@/services/cognee.service", () => import("./cognee.service"));
vi.mock("@/services/memory.service", () => import("./memory.service"));
vi.mock("@/services/memory-builder.service", () => import("./memory-builder.service"));

const evaluation = {
  overallScore: 85, technicalScore: 66, communicationScore: null, confidenceScore: null,
  behavioralScore: null, problemSolvingScore: null, strengths: ["Unsupported strength"],
  weaknesses: ["Unasked weakness"], missingTopics: ["Caching"], recommendations: ["Unverified recommendation"], questionFeedback: [],
  assessment: { version: 2, turns: [
    { sequence: 1, category: "Development", skill: "Idempotency", question: "Private interview question", status: "assessed", score: 55, feedback: "Explained retries; practice guarding against duplicate deliveries." },
    { sequence: 2, category: "Ownership", skill: "Escalation", question: null, status: "not_asked", score: null, feedback: null },
  ] },
} satisfies Omit<Evaluation, "id" | "interviewId" | "createdAt">;

it("builds hybrid memory only from validated assessed turns and preserves a neutral observation", () => {
  const memory = buildMemory({ userId: "owner", interviewId: "interview", evaluation }, { historicalTrend: "incompatible trend" });
  expect(memory).toMatchObject({
    assessmentVersion: 2, strengths: [], missingTopics: [], recommendations: [], summary: null,
    scores: { overall: null, technical: null },
    assessedFindings: [{ sequence: 1, skill: "Idempotency", kind: "practice" }],
  });
  expect(JSON.stringify(memory)).not.toMatch(/Private interview question|Unasked weakness|Escalation|incompatible trend/);
  const neutral = buildMemory({ userId: "owner", interviewId: "interview", evaluation: {
    ...evaluation, assessment: { version: 2, turns: [{ ...evaluation.assessment.turns[0], score: 70, status: "assessed", question: "Test question", feedback: "Explained evidence." }] },
  } });
  expect(neutral.weaknesses).toEqual([]);
  expect(validateMemory(neutral)).toEqual({ valid: true });
  const unassessed = buildMemory({ userId: "owner", interviewId: "interview", evaluation: {
    ...evaluation, assessment: { version: 2, turns: [evaluation.assessment.turns[1]] },
  } });
  expect(validateMemory(unassessed).valid).toBe(false);
});

it.runIf(process.env.RUN_LOCAL_MEMORY_TEST === "true")("publishes owned findings, fences a reset and keeps reports with local Docker", async () => {
  process.loadEnvFile(".env.local");
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port !== "55432" || url.pathname !== "/clutchly_owner_b") {
    throw new Error("The local Owner B Docker database is required for this test");
  }

  const { prisma } = await import("../lib/db/prisma");
  const { saveReport, listReports } = await import("./report.service");
  const { persistInterviewMemory } = await import("./memory.service");
  const { recallCandidateMemory } = await import("./cognee.service");
  const { DELETE } = await import("../app/api/cognee/forget/route");
  const key = randomUUID();
  const user = await prisma.user.create({ data: { clerkId: key, email: `${key}@example.test` } });

  async function createReport(endedAt: Date) {
    const interview = await prisma.interview.create({ data: { userId: user.id, role: "Backend Engineer", status: "COMPLETED", endedAt } });
    await prisma.interviewPipelineUsage.create({ data: { interviewId: interview.id, userId: user.id } });
    return saveReport(user.id, interview.id, evaluation);
  }

  const resetRequest = (userId: string) => new NextRequest("http://localhost/api/cognee/forget", {
    method: "DELETE", body: JSON.stringify({ userId }),
  });
  auth.mockResolvedValue({ userId: user.clerkId });
  const calls: string[] = [];
  const written: unknown[] = [];
  let holdWrite: Promise<void> | undefined;
  let recallUnavailable = false;
  request.mockImplementation(async (path: string, options: { body?: unknown; formData?: FormData }) => {
    calls.push(path);
    if (path === "/api/v1/remember") {
      expect(options.formData?.get("datasetName")).toBe(user.id);
      const file = options.formData?.get("data");
      if (!file || typeof file === "string") throw new Error("Missing serialized memory");
      written.push(JSON.parse(await file.text()));
      await holdWrite;
      return { id: "memory-fixture" };
    }
    if (path === "/api/v1/forget") expect(options.body).toEqual({ dataset: user.id, everything: false });
    if (path === "/api/v1/recall") {
      expect(options.body).toMatchObject({ datasets: [user.id] });
      if (recallUnavailable) throw new Error("Cognee recall fixture outage");
      return [];
    }
    return {};
  });

  try {
    const first = await createReport(new Date(Date.now() - 60_000));
    await persistInterviewMemory(first);
    const before = await recallCandidateMemory({ userId: user.id }, first.interviewId);
    expect(before.assessedFindings).toMatchObject([{ interviewId: first.interviewId, role: "Backend Engineer", sequence: 1, skill: "Idempotency", kind: "practice" }]);
    expect(before.formatted).toContain("practice guarding against duplicate deliveries");
    expect(written[0]).toMatchObject({ userId: user.id, assessmentVersion: 2, scores: { overall: null } });

    expect((await DELETE(resetRequest("another-owner"))).status).toBe(403);
    expect(calls).not.toContain("/api/v1/forget");

    const second = await createReport(new Date(Date.now() - 1000));
    let release!: () => void;
    holdWrite = new Promise<void>((resolve) => { release = resolve; });
    const writing = persistInterviewMemory(second);
    let resetting: Promise<Response> | undefined;
    try {
      await vi.waitFor(() => expect(written).toHaveLength(2));
      resetting = DELETE(resetRequest(user.id));
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(calls).not.toContain("/api/v1/forget");
    } finally {
      release();
      await writing;
    }
    expect((await resetting)?.status).toBe(200);
    expect(calls.slice(-3)).toEqual(["/api/v1/remember", "/api/v1/improve", "/api/v1/forget"]);
    const resetAt = (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).cogneeMemoryResetAt;
    expect(resetAt).toBeInstanceOf(Date);
    const afterResetCallCount = calls.length;
    await persistInterviewMemory(first);
    expect((await recallCandidateMemory({ userId: user.id })).assessedFindings).toEqual([]);
    expect(calls).toHaveLength(afterResetCallCount);
    expect(await listReports(user.id, resetAt)).toEqual([]);
    expect(await listReports(user.id)).toHaveLength(2);

    const third = await createReport(new Date(resetAt!.getTime() + 1));
    await persistInterviewMemory(third);
    const after = await recallCandidateMemory({ userId: user.id }, third.interviewId);
    expect(after.assessedFindings.map(({ interviewId }) => interviewId)).toEqual([third.interviewId]);
    expect(await listReports(user.id, resetAt)).toMatchObject([{ interviewId: third.interviewId }]);
    recallUnavailable = true;
    const fallback = await recallCandidateMemory({ userId: user.id }, third.interviewId);
    expect(fallback.assessedFindings).toEqual(after.assessedFindings);
    expect(fallback.formatted).toContain("practice guarding against duplicate deliveries");
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
