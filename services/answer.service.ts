import "server-only";

import { InterviewStatus, type Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { hasHybridVoicePlan, type HybridAnswerStatus } from "../lib/interview/hybrid-voice";

type StoredAnswer = {
  sequence: number;
  transcript: string;
  duration: number;
  status?: HybridAnswerStatus;
};

type StoredAnswersBlob = {
  answers: StoredAnswer[];
};

export interface SaveInterviewAnswerInput {
  interviewId: string;
  userId: string;
  sequence: number;
  transcript: string;
  duration: number;
}

export interface SaveInterviewAnswerResult {
  interviewId: string;
  sequence: number;
  answers: StoredAnswer[];
}

function normalizeAnswers(raw: unknown): StoredAnswer[] {
  if (!raw || typeof raw !== "object" || !("answers" in raw)) {
    return [];
  }

  const answers = (raw as StoredAnswersBlob).answers;
  if (!Array.isArray(answers)) {
    return [];
  }

  return answers
    .filter((answer): answer is StoredAnswer => Boolean(answer) && typeof answer.sequence === "number")
    .map((answer) => ({
      sequence: answer.sequence,
      transcript: String(answer.transcript ?? ""),
      duration: Number(answer.duration ?? 0),
      ...(answer.status && { status: answer.status }),
    }))
    .sort((left, right) => left.sequence - right.sequence);
}

function upsertAnswerEntry(
  answers: StoredAnswer[],
  nextAnswer: StoredAnswer
): StoredAnswer[] {
  const index = answers.findIndex(
    (answer) => answer.sequence === nextAnswer.sequence
  );

  if (index >= 0) {
    answers[index] = nextAnswer;
  } else {
    answers.push(nextAnswer);
  }

  return answers.sort((left, right) => left.sequence - right.sequence);
}

export async function readLockedInterviewAnswers(tx: Prisma.TransactionClient, interviewId: string) {
  const existing = await tx.answer.findUnique({ where: { interviewId }, select: { answers: true } });
  return normalizeAnswers(existing?.answers);
}

export async function saveLockedInterviewAnswer(
  tx: Prisma.TransactionClient,
  input: SaveInterviewAnswerInput,
  interview: { status: string; startedAt: Date | null },
  answers: StoredAnswer[],
  status?: HybridAnswerStatus,
) {
  const { interviewId, userId, sequence, transcript, duration } = input;
  const nextAnswers = upsertAnswerEntry(answers, { sequence, transcript, duration, ...(status && { status }) });
  await tx.answer.upsert({
    where: { interviewId },
    create: { interviewId, userId, answers: { answers: nextAnswers } },
    update: { userId, answers: { answers: nextAnswers } },
  });
  await tx.interview.update({
    where: { id: interviewId },
    data: {
      status: interview.status === InterviewStatus.COMPLETED ? InterviewStatus.COMPLETED : InterviewStatus.ONGOING,
      startedAt: interview.startedAt ?? (status === "time_limit" ? null : new Date()),
    },
  });
  return { interviewId, sequence, answers: nextAnswers };
}

export async function saveInterviewAnswer(
  input: SaveInterviewAnswerInput
): Promise<SaveInterviewAnswerResult> {
  return prisma.$transaction(async (tx) => {
    // 1. Serialize concurrent requests by taking a row-level lock on the Interview.
    // This strictly prevents the read-modify-write race condition for answers.
    const lockedInterview = await tx.$queryRaw<
      { id: string; status: string; startedAt: Date | null; questions: Prisma.JsonValue }[]
    >`SELECT id, status, "startedAt", "questions" FROM "Interview" WHERE id = ${input.interviewId} AND "userId" = ${input.userId} FOR UPDATE`;

    if (!lockedInterview || lockedInterview.length === 0) {
      throw new Error("INTERVIEW_NOT_FOUND");
    }

    const interview = lockedInterview[0];
    if (hasHybridVoicePlan(interview.questions)) throw new Error("HYBRID_VOICE_VERSION_REQUIRED");

    const answers = await readLockedInterviewAnswers(tx, input.interviewId);
    return saveLockedInterviewAnswer(tx, input, interview, answers);
  });

}

export async function getInterviewAnswers(interviewId: string, userId: string) {
  return prisma.answer.findFirst({
    where: { interviewId, userId },
    select: { answers: true },
  });
}
