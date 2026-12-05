import { NextRequest, NextResponse } from "next/server";
import { processReportJobs } from "@/services/reportJob.service";

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { processed, failed } = await processReportJobs();
    const message = processed || failed ? `Processed ${processed} jobs. Failed ${failed} jobs.` : "No pending jobs.";
    return NextResponse.json({ success: true, message });
  } catch (error) {
    console.error("[REPORT_CRON_ERROR]", error);
    return NextResponse.json({ success: false, error: "Failed to process report jobs" }, { status: 500 });
  }
}
