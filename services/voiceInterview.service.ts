import "server-only";

import { prisma } from "@/lib/db/prisma";
import { saveInterviewAnswer } from "@/services/answer.service";
import { accumulateDeepgramAudio } from "@/services/pipelineUsage.service";
import { VOICE_SESSION_DURATION_MS, voiceClockSnapshot, type VoiceSessionClock } from "../lib/interview/voice-clock";
import { pendingVoiceQuestionIndex, readStoredVoiceQuestions, type StoredVoiceQuestion } from "../lib/interview/voice-progress";


/**
 * Voice Agent interview progression. The Deepgram Voice Agent only conducts the
 * conversation; the backend remains the source of truth for question order,
 * transcript storage, and completion. This service saves the transcript for the
 * just-completed question, then returns the next Gemini-generated question (or a
 * `done` flag) so the client can inject it into the same live agent session.
 */

/** Question shape returned to the client for the voice session. */
export interface VoiceQuestion {
  sequence: number;
  /**
   * Generated conversational phrasing. Not spoken: the agent speaks
   * displayQuestion so speech matches the question card (spokenQuestionText).
   */
  ttsTranscript: string;
  /** Human-readable question text (for the transcript UI). */
  displayQuestion: string;
  category: string;
  difficulty: string;
}

export interface AdvanceTurnResult {
  /** True when there are no unanswered questions left. */
  done: boolean;
  /** Zero-based index of `nextQuestion` (or the total when done). */
  index: number;
  totalQuestions: number;
  /** Next question to speak, or null when the interview is complete. */
  nextQuestion: VoiceQuestion | null;
}

export interface SaveAnswerAndAdvanceInput {
  interviewId: string;
  userId: string;
  /** Sequence (1-based) of the question that was just answered. */
  sequence: number;
  transcript: string;
  durationSec?: number;
}

type StartVoiceClockResult =
  | { status: "ready"; clock: VoiceSessionClock }
  | { status: "not_found" | "not_ready" | "client_mismatch" };

/** A reconnect returns the existing clock. Only the active tab can start it. */
export async function startVoiceInterviewClock(input: { interviewId: string; userId: string; clientId: string }): Promise<StartVoiceClockResult> {
  return prisma.$transaction(async (tx) => {
    const [interview] = await tx.$queryRaw<Array<{
      status: string;
      activeClientId: string | null;
      voiceStartedAt: Date | null;
      voiceDeadlineAt: Date | null;
    }>>`
      SELECT "status", "questions"->>'activeClientId' AS "activeClientId", "voiceStartedAt", "voiceDeadlineAt"
      FROM "Interview"
      WHERE "id" = ${input.interviewId} AND "userId" = ${input.userId}
      FOR UPDATE
    `;
    if (!interview) return { status: "not_found" };
    if (interview.status !== "READY" && interview.status !== "ONGOING") return { status: "not_ready" };
    if (interview.activeClientId !== input.clientId) return { status: "client_mismatch" };

    const now = new Date();
    const existing = voiceClockSnapshot(interview, now);
    if (existing) return { status: "ready", clock: existing };

    const deadline = new Date(now.getTime() + VOICE_SESSION_DURATION_MS);
    // Write only the voice clock. Preserve first-answer startedAt and questions.
    await tx.interview.update({
      where: { id: input.interviewId },
      data: { voiceStartedAt: now, voiceDeadlineAt: deadline },
    });
    return {
      status: "ready",
      clock: { startedAt: now.toISOString(), deadlineAt: deadline.toISOString(), serverNow: now.toISOString() },
    };
  });
}

function toVoiceQuestion(q: StoredVoiceQuestion): VoiceQuestion {
  return {
    sequence: q.sequence,
    ttsTranscript: q.ttsTranscript.trim() || q.displayQuestion,
    displayQuestion: q.displayQuestion,
    category: q.category,
    difficulty: q.difficulty,
  };
}

/** Load the ordered questions for an interview owned by `userId`. */
export async function getInterviewQuestions(
  interviewId: string,
  userId: string
): Promise<VoiceQuestion[]> {
  const interview = await prisma.interview.findFirst({
    where: { id: interviewId, userId },
    select: { id: true, questions: true },
  });

  if (!interview) {
    throw new Error("INTERVIEW_NOT_FOUND");
  }

  return readStoredVoiceQuestions(interview.questions).map(toVoiceQuestion);
}

/**
 * Persist the transcript for the answered question, then resolve the next one.
 * Reuses `saveInterviewAnswer` (which upserts `Answer.answers` and flips the
 * interview to ONGOING) so voice and V1 share identical storage semantics.
 */
export async function saveAnswerAndAdvance(
  input: SaveAnswerAndAdvanceInput
): Promise<AdvanceTurnResult> {
  console.log(`[VoiceService] saveAnswerAndAdvance called for interview=${input.interviewId}, sequence=${input.sequence}`);
  
  const questions = await getInterviewQuestions(input.interviewId, input.userId);
  const totalQuestions = questions.length;
  console.log(`[VoiceService] Found ${totalQuestions} questions for interview. Input sequence: ${input.sequence}`);

  const { answers } = await saveInterviewAnswer({
    interviewId: input.interviewId,
    userId: input.userId,
    sequence: input.sequence,
    transcript: input.transcript,
    duration: Math.round(input.durationSec ?? 0),
  });

  // Accumulate audio seconds for Deepgram cost tracking (best-effort)
  if (input.durationSec && input.durationSec > 0) {
    await accumulateDeepgramAudio(input.interviewId, input.durationSec);
  }


  const nextIndex = pendingVoiceQuestionIndex(questions, answers.map((answer) => answer.sequence));
  const nextQuestion = questions[nextIndex] ?? null;

  console.log(`[VoiceService] Next question selected: ${nextQuestion ? `sequence ${nextQuestion.sequence}` : 'null (Done)'}`);

  return {
    done: nextQuestion === null,
    index: nextIndex,
    totalQuestions,
    nextQuestion,
  };
}
