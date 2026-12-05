import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { InterviewStatus, type Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { hasHybridVoicePlan } from "@/lib/interview/hybrid-voice";
import { abortPipeline } from "@/services/pipelineUsage.service";

const bodySchema = z.object({
  interviewId: z.string().min(1),
  clientId: z.string().min(1).max(128).optional(),
});

const cancellable = new Set<InterviewStatus>(["PENDING", "GENERATING", "READY", "ONGOING"]);

export async function POST(request: NextRequest) {
  try {
    const { userId: clerkId } = await auth();
    if (!clerkId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid interview or client ID" }, { status: 400 });

    const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true } });
    if (!user) return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });

    const { interviewId, clientId } = parsed.data;
    const result = await prisma.$transaction(async (tx) => {
      const [interview] = await tx.$queryRaw<Array<{
        status: InterviewStatus;
        questions: Prisma.JsonValue;
        activeClientId: string | null;
      }>>`
        SELECT "status", "questions", "questions"->>'activeClientId' AS "activeClientId"
        FROM "Interview" WHERE "id" = ${interviewId} AND "userId" = ${user.id}
        FOR UPDATE
      `;
      if (!interview || !cancellable.has(interview.status)) return "unchanged";
      if (hasHybridVoicePlan(interview.questions) && (!clientId || clientId !== interview.activeClientId)) {
        return "client_mismatch";
      }

      await tx.interview.update({
        where: { id: interviewId },
        data: { status: "CANCELLED", endedAt: new Date() },
      });
      return "cancelled";
    });

    if (result === "client_mismatch") {
      return NextResponse.json({ success: false, error: "This tab can no longer cancel the interview" }, { status: 409 });
    }
    if (result === "cancelled") {
      await abortPipeline({ interviewId, reason: "USER_CANCELLED", completedBy: "USER" });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[INTERVIEW_CANCEL_ERROR]", error);
    return NextResponse.json({ success: false, error: "Failed to cancel interview" }, { status: 500 });
  }
}
