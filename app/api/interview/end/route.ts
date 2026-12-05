import { after, NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { closeInterviewAndQueueReport } from "@/services/interviewClosure.service";
import { processReportJobs } from "@/services/reportJob.service";
import { getReport } from "@/services/report.service";

const bodySchema = z.object({
  interviewId: z.string().min(1),
  clientId: z.string().min(1).max(128).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const { userId: clerkId } = await auth();
    if (!clerkId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid interview or client ID" }, { status: 400 });

    const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true } });
    if (!user) return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });

    const result = await closeInterviewAndQueueReport({ ...parsed.data, userId: user.id });
    if (result.status !== "closed") {
      const errors = {
        not_found: { status: 404, message: "Interview not found", code: "INTERVIEW_NOT_FOUND" },
        client_mismatch: { status: 409, message: "This tab can no longer finish the interview", code: "VOICE_CLIENT_MISMATCH" },
        not_ready: { status: 409, message: "This interview cannot be finished", code: "INTERVIEW_NOT_RESUMABLE" },
      };
      const error = errors[result.status];
      return NextResponse.json({ success: false, error: error.message, code: error.code }, { status: error.status });
    }

    if (result.reportId) {
      const report = await getReport(result.reportId);
      return NextResponse.json({ success: true, data: report });
    }

    const { interviewId } = parsed.data;
    after(async () => { await processReportJobs(interviewId); });
    return NextResponse.json({
      success: true,
      queued: true,
      message: "Your interview report is currently being generated. It will appear on your dashboard when it's ready.",
    });
  } catch (error) {
    console.error("[INTERVIEW_END_ERROR]", error);
    return NextResponse.json({ success: false, error: "Failed to queue the interview report" }, { status: 500 });
  }
}
