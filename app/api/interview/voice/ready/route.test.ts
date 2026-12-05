import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";

const auth = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("@clerk/nextjs/server", () => ({ auth }));
vi.mock("@/lib/db/prisma", () => import("../../../../../lib/db/prisma"));
vi.mock("@/lib/interview/voice-clock", () => import("../../../../../lib/interview/voice-clock"));
vi.mock("@/lib/utils/api", () => import("../../../../../lib/utils/api"));
vi.mock("@/services/voiceInterview.service", () => import("../../../../../services/voiceInterview.service"));
vi.mock("@/services/answer.service", () => ({ saveInterviewAnswer: vi.fn() }));
vi.mock("@/services/pipelineUsage.service", () => ({ accumulateDeepgramAudio: vi.fn() }));

it.runIf(process.env.RUN_LOCAL_VOICE_CLOCK_TEST === "true")(
  "locks the first clock on Docker and preserves it across a tab takeover",
  async () => {
    process.loadEnvFile(".env.local");
    const url = new URL(process.env.DATABASE_URL ?? "");
    if (url.hostname !== "127.0.0.1" || url.port !== "55432" || url.pathname !== "/clutchly_owner_b") {
      throw new Error("The local Owner B Docker database is required for this test");
    }

    const { prisma } = await import("../../../../../lib/db/prisma");
    const { POST } = await import("./route");
    const users: string[] = [];
    vi.stubEnv("ENABLE_VOICE_SESSION_CLOCK", "true");

    async function createFixtureUser() {
      const key = randomUUID();
      const user = await prisma.user.create({ data: { clerkId: key, email: `${key}@example.test` } });
      users.push(user.id);
      return user;
    }

    try {
      const owner = await createFixtureUser();
      const otherUser = await createFixtureUser();
      const interview = await prisma.interview.create({
        data: { userId: owner.id, role: "Clock fixture", status: "READY", questions: { questions: [], activeClientId: "tab-a" } },
      });
      const post = (clientId: string) => POST(new Request("http://localhost/api/interview/voice/ready", {
        method: "POST",
        body: JSON.stringify({ interviewId: interview.id, clientId }),
      }));

      auth.mockResolvedValue({ userId: null });
      expect((await post("tab-a")).status).toBe(401);
      auth.mockResolvedValue({ userId: otherUser.clerkId });
      expect((await post("tab-a")).status).toBe(404);
      auth.mockResolvedValue({ userId: owner.clerkId });
      expect((await post("tab-b")).status).toBe(403);

      const first = await Promise.all([post("tab-a"), post("tab-a")]);
      expect(first.map(({ status }) => status)).toEqual([200, 200]);
      const [{ data: initial }, { data: duplicate }] = await Promise.all(first.map((response) => response.json()));
      expect(duplicate).toMatchObject({ startedAt: initial.startedAt, deadlineAt: initial.deadlineAt });
      expect(Date.parse(initial.deadlineAt) - Date.parse(initial.startedAt)).toBe(900_000);

      await prisma.interview.update({
        where: { id: interview.id },
        data: { questions: { questions: [], activeClientId: "tab-b" }, status: "ONGOING" },
      });
      expect((await post("tab-a")).status).toBe(403);
      const resumed = await post("tab-b");
      expect(resumed.status).toBe(200);
      expect((await resumed.json()).data).toMatchObject({ startedAt: initial.startedAt, deadlineAt: initial.deadlineAt });

      const expiredDeadline = new Date("2026-01-01T12:15:00Z");
      await prisma.interview.update({
        where: { id: interview.id },
        data: { voiceStartedAt: new Date("2026-01-01T12:00:00Z"), voiceDeadlineAt: expiredDeadline },
      });
      expect((await (await post("tab-b")).json()).data.deadlineAt).toBe(expiredDeadline.toISOString());

      const completed = await prisma.interview.update({ where: { id: interview.id }, data: { status: "COMPLETED" } });
      expect(completed.startedAt).toBeNull();
      expect((await post("tab-b")).status).toBe(409);
    } finally {
      vi.unstubAllEnvs();
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.$disconnect();
    }
  },
);
