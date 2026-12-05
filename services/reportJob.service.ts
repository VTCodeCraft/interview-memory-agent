import "server-only";

import { JobFailureReason, PipelineExecutionStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { evaluateInterview } from "@/services/interviewEvaluation.service";
import { persistInterviewMemory } from "@/services/memory.service";
import { abortPipeline, finalizeDeepgram, finalizeUsage } from "@/services/pipelineUsage.service";
import { saveReport } from "@/services/report.service";

const CLAIM_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_RETRIES = 10;

function runnableJobs(now: Date): Prisma.ReportGenerationJobWhereInput {
  return { OR: [
    { status: "PENDING", nextRetryAt: { lte: now } },
    { status: "PROCESSING", OR: [{ startedAt: null }, { startedAt: { lte: new Date(now.getTime() - CLAIM_TIMEOUT_MS) } }] },
  ] };
}

function failureReason(message: string): JobFailureReason {
  if (/429|rate limit/i.test(message)) return JobFailureReason.RATE_LIMITED;
  if (/500|502|503|504/i.test(message)) return JobFailureReason.SERVICE_UNAVAILABLE;
  if (/fetch failed|network|timeout/i.test(message)) return JobFailureReason.NETWORK_ERROR;
  return JobFailureReason.UNKNOWN;
}

export async function processReportJobs(interviewId?: string): Promise<{ processed: number; failed: number }> {
  const jobs = await prisma.reportGenerationJob.findMany({
    where: { ...runnableJobs(new Date()), interviewId },
    take: 5,
    orderBy: { createdAt: "asc" },
    include: { interview: { select: { userId: true, company: true, customCompanyName: true, role: true, interviewType: true, status: true } } },
  });
  let processed = 0;
  let failed = 0;

  for (const job of jobs) {
    const startedAt = new Date();
    const claim = await prisma.reportGenerationJob.updateMany({
      where: { id: job.id, status: job.status, startedAt: job.startedAt, retryCount: job.retryCount, ...runnableJobs(startedAt) },
      data: { status: "PROCESSING", startedAt },
    });
    if (!claim.count) continue;

    const ownedClaim = { id: job.id, status: "PROCESSING" as const, startedAt };
    try {
      if (job.interview.status === "CANCELLED" || job.interview.status === "FAILED") {
        const discarded = await prisma.reportGenerationJob.updateMany({
          where: ownedClaim,
          data: { status: "FAILED", lastError: "Interview ended without a report" },
        });
        failed += discarded.count;
        continue;
      }
      const existingReport = await prisma.report.findUnique({ where: { interviewId: job.interviewId }, select: { id: true } });
      if (!existingReport) await finalizeDeepgram(job.interviewId);
      const evaluation = existingReport ? null : await evaluateInterview({ interviewId: job.interviewId, userId: job.userId });

      // Commit the result only while this worker still owns the claim. A failed save rolls back completion.
      const outcome = await prisma.$transaction(async (tx) => {
        const completed = await tx.reportGenerationJob.updateMany({
          where: ownedClaim,
          data: { status: "COMPLETED", completedAt: new Date(), lastError: null, failureReason: null },
        });
        if (!completed.count) return null;

        const report = evaluation ? await saveReport(job.userId, job.interviewId, evaluation, tx) : null;
        return { report };
      });
      if (!outcome) continue;
      processed++;

      if (outcome.report && evaluation) {
        // Historical jobs can predate the atomic close. Leave terminal cancellations intact.
        if (job.interview.status === "READY" || job.interview.status === "ONGOING") {
          await prisma.interview.updateMany({
            where: { id: job.interviewId, status: { in: ["READY", "ONGOING"] } },
            data: { status: "COMPLETED", endedAt: new Date() },
          });
        }
        await persistInterviewMemory(
          { ...outcome.report, interview: job.interview },
          { historicalTrend: evaluation.historicalProgress?.overallTrend ?? null },
        ).catch((error: unknown) => console.error("[ReportJob] Memory persistence failed", error));
        await finalizeUsage(job.interviewId, {
          executionStatus: PipelineExecutionStatus.SUCCESS,
          completedBy: "SYSTEM",
          reportScore: outcome.report.evaluation.overallScore ?? undefined,
        });
      }
    } catch (error) {
      console.error(`[ReportJob] Processing failed for ${job.id}`, error);
      const message = error instanceof Error ? error.message : String(error);
      const retryCount = job.retryCount + 1;
      const exhausted = retryCount >= MAX_RETRIES;
      const recorded = await prisma.reportGenerationJob.updateMany({
        where: ownedClaim,
        data: {
          status: exhausted ? "FAILED" : "PENDING",
          retryCount,
          lastError: message,
          failureReason: failureReason(message),
          ...(exhausted ? {} : { nextRetryAt: new Date(Date.now() + 2 ** (retryCount - 1) * 60_000) }),
        },
      });
      if (!recorded.count) continue;
      failed++;
      if (exhausted) await abortPipeline({ interviewId: job.interviewId, reason: "REPORT_FAILED", completedBy: "ERROR_HANDLER" });
    }
  }

  return { processed, failed };
}
