import { prisma } from "@/lib/db/prisma";
import { Difficulty, InterviewStatus } from "@prisma/client";
import { ActiveInterviewError } from "@/lib/errors/ActiveInterviewError";
import { getLimits, getUsageWindowBounds } from "@/lib/config/limits";

export interface CreateInterviewParams {
  userId: string;
  company?: string;
  companyType?: string;
  customCompanyName?: string;
  role?: string;
  interviewType?: string;
  difficulty?: Difficulty;
  jobDescription?: string;
  forceNew?: boolean;
}

export async function createInterviewSession(params: CreateInterviewParams) {
  const {
    userId,
    company,
    companyType,
    customCompanyName,
    role,
    interviewType,
    difficulty,
    jobDescription,
    forceNew = false,
  } = params;

  const userProfile = await prisma.userProfile.findUnique({
    where: { userId },
  });

  if (!userProfile) {
    throw new Error("PROFILE_NOT_FOUND");
  }

  const latestResume = await prisma.resume.findFirst({
    where: { userId },
    orderBy: { uploadedAt: "desc" },
  });

  if (!latestResume) {
    throw new Error("RESUME_NOT_FOUND");
  }

  return prisma.$transaction(async (tx) => {
    // ── STEP 1: Acquire a row-level lock on this user ─────────────────────
    // SELECT ... FOR UPDATE serialises concurrent transactions for the same
    // userId. Request B blocks here until Request A commits or rolls back.
    // After A commits (having created an interview), B re-reads and finds
    // an active interview → throws ActiveInterviewError. No duplicate rows.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;

    // ── STEP 2: Reject if an active interview already exists ──────────────
    const ACTIVE_STATUSES = [
      InterviewStatus.PENDING,
      InterviewStatus.GENERATING,
      InterviewStatus.READY,
      InterviewStatus.ONGOING,
    ] as const;

    const activeInterview = await tx.interview.findFirst({
      where: { userId, status: { in: [...ACTIVE_STATUSES] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true },
    });

    if (activeInterview) {
      throw new ActiveInterviewError(activeInterview.id, activeInterview.status);
    }

    // ── STEP 3: Check the usage limit ────────────────────────────────────
    // Window (day/week/month) + max count come from env-driven config.
    const { MAX_INTERVIEWS } = getLimits();
    const { start: windowStart, end: windowEnd } = getUsageWindowBounds();

    const count = await tx.interview.count({
      where: {
        userId,
        createdAt: { gte: windowStart, lte: windowEnd },
        status: { in: [InterviewStatus.READY, InterviewStatus.ONGOING, InterviewStatus.COMPLETED, InterviewStatus.CANCELLED] }
      }
    });

    // Carry forward interviews used under a same-email account deleted in THIS
    // window. Blocks "use quota → delete account → re-signup → fresh quota"
    // abuse. (A past window resets naturally, so only the current one counts.)
    const currentUser = await tx.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });

    let priorUsed = 0;
    if (currentUser?.email) {
      const priorAgg = await tx.accountDeletionLog.aggregate({
        where: {
          email: currentUser.email,
          deletedAt: { gte: windowStart, lte: windowEnd },
        },
        _sum: { usedCount: true },
      });
      priorUsed = priorAgg._sum.usedCount ?? 0;
    }

    if (count + priorUsed >= MAX_INTERVIEWS) {
      throw new Error("INTERVIEW_LIMIT_REACHED");
    }

    let jobDescriptionId: string | undefined;

    if (jobDescription) {
      const companyName =
        company === "Other" && customCompanyName?.trim()
          ? customCompanyName.trim()
          : company ?? "";

      const createdJd = await tx.jobDescription.create({
        data: {
          userId,
          company: companyName,
          title: role ?? "",
          rawText: jobDescription,
          parsedSkills: [],
        },
      });
      jobDescriptionId = createdJd.id;
    }

    if (!role || !interviewType || !difficulty || !company) {
      throw new Error("INTERVIEW_CONFIG_INCOMPLETE");
    }

    // Always create a fresh interview — stale ones were aborted above.
    return tx.interview.create({
      data: {
        userId,
        resumeId: latestResume.id,
        ...(jobDescriptionId ? { jobDescriptionId } : {}),
        company: company === "Other" ? "Other" : company,
        companyType: company === "Other" ? companyType?.trim() || null : null,
        customCompanyName:
          company === "Other" ? customCompanyName?.trim() || null : null,
        role,
        interviewType,
        difficulty,
        status: "GENERATING",
      },
    });
  });
}

