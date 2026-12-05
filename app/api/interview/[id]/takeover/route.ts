import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/db/prisma";

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const params = await props.params;
    const { userId: clerkId } = await auth();
    if (!clerkId) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { clientId } = await request.json();
    if (typeof clientId !== "string" || !clientId.trim() || clientId.length > 128) {
      return NextResponse.json({ success: false, error: "clientId is required" }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { clerkId },
      select: { id: true },
    });
    if (!user) {
      return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
    }

    // Update the claim on the latest row so a concurrent answer cannot lose its committed question.
    const updated = await prisma.$executeRaw`
      UPDATE "Interview"
      SET "questions" = jsonb_set(
        CASE jsonb_typeof("questions")
          WHEN 'object' THEN "questions"
          WHEN 'array' THEN jsonb_build_object('questions', "questions")
          ELSE '{}'::jsonb
        END,
        '{activeClientId}', to_jsonb(${clientId}::text)
      ), "updatedAt" = ${new Date()}
      WHERE "id" = ${params.id} AND "userId" = ${user.id}
        AND "status" IN ('PENDING', 'GENERATING', 'READY', 'ONGOING')
    `;

    if (!updated) {
      return NextResponse.json(
        { success: false, error: "Interview not found or not active" },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, data: { interviewId: params.id } });
  } catch (error) {
    console.error("[INTERVIEW_TAKEOVER_ERROR]", error);
    return NextResponse.json(
      { success: false, error: "Failed to take over interview" },
      { status: 500 }
    );
  }
}
