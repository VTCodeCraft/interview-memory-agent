import { prisma } from "@/lib/db/prisma";
import { parseJSON } from "@/lib/ai";
import { geminiCompleteWithUsage } from "@/lib/ai/gemini";
import {
  buildEvaluationPrompt,
  evaluationSystemPrompt,
} from "@/lib/ai/prompts";
import { buildHistoricalContextBlock } from "@/lib/ai/evaluationPromptBuilder";
import { recallHistoricalMemory, EMPTY_HISTORICAL_CONTEXT } from "@/services/cognee.service";
import { resolveCompanyName, replaceCompanyPlaceholder } from "@/lib/utils/company";
import {
  startTimer,
  elapsed,
  debug,
  logEvaluationStart,
  logEvaluationComplete,
} from "@/lib/cognee/logger";
import { uid } from "@/lib/utils";
import type { Evaluation } from "@/types";
import {
  markReportGenerationStart,
  markReportGenerationSuccess,
  markReportGenerationFailed,
  classifyFailureReason,
} from "@/services/pipelineUsage.service";
import { sanitizeError } from "@/lib/ai/pricing";

/** Evaluate answered questions and return a structured evaluation. */
export async function evaluateInterview(params: {
  interviewId: string;
  userId: string;
  /**
   * Skip the Cognee historical-memory recall and evaluate purely from this
   * interview's answers. Keeps report generation fast + independent of Cognee;
   * memory is written separately (persistInterviewMemory) after the report is
   * saved.
   */
  skipHistory?: boolean;
}): Promise<Evaluation> {
  const { interviewId, userId, skipHistory } = params;

  const interview = await prisma.interview.findFirst({
    where: { id: interviewId, userId },
    select: {
      id: true,
      role: true,
      interviewType: true,
      company: true,
      customCompanyName: true,
      questions: true,
      answer: {
        select: { answers: true },
      },
    },
  });

  if (!interview) {
    throw new Error("INTERVIEW_NOT_FOUND");
  }

  // ── Phase 6: Recall historical memory before evaluation ──────────────────
  // Skipped during report generation — we only send this interview's answers to
  // Gemini. Cognee is written afterwards, not read here.
  const historicalMemory = skipHistory
    ? EMPTY_HISTORICAL_CONTEXT
    : await recallHistoricalMemory({
        userId,
        role: interview.role,
        interviewType: interview.interviewType ?? undefined,
      });

  const historicalContextBlock = buildHistoricalContextBlock(historicalMemory);

  if (historicalMemory.count > 0) {
    debug("Historical context ready for evaluation", {
      count: historicalMemory.count,
      hasPreviousScores: historicalMemory.previousScores.overall !== null,
      recurringWeaknesses: historicalMemory.trends.recurringWeaknesses,
    });
  }
  // ────────────────────────────────────────────────────────────────────────

  const questions = normalizeStoredQuestions(interview.questions);
  const answers = normalizeStoredAnswers(interview.answer?.answers);
  const qa = questions.map((question) => ({
    question,
    answer: answers.find((answer) => answer.sequence === question.sequence),
  }));

  const evalTimer = startTimer();
  logEvaluationStart({ interviewId, hasHistory: historicalMemory.count > 0 });

  const company = resolveCompanyName(interview);
  const reportStartedAt = Date.now();

  // Track report generation stage (best-effort)
  await markReportGenerationStart(interviewId);

  let raw: string;
  let reportUsage: { model: string; inputTokens: number; outputTokens: number; totalTokens: number };

  try {
    const result = await geminiCompleteWithUsage(
      evaluationSystemPrompt,
      buildEvaluationPrompt({
        role: interview.role,
        qa,
        company,
        historicalContextBlock,
      }),
      { json: true },
    );
    raw = result.text;
    reportUsage = {
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      totalTokens: result.totalTokens,
    };
  } catch (err) {
    await markReportGenerationFailed(
      interviewId,
      Date.now() - reportStartedAt,
      classifyFailureReason(err),
      sanitizeError(err),
    );
    throw err;
  }

  // Issue #5: defensive final pass — never let a "[Company Name]" placeholder
  // survive into the evaluation the candidate sees.
  const sanitizedRaw = replaceCompanyPlaceholder(raw, company);
  const parsed = parseJSON<Omit<Evaluation, "id" | "interviewId" | "createdAt">>(
    sanitizedRaw,
  );

  logEvaluationComplete({
    interviewId,
    hasHistoricalProgress: Boolean(parsed.historicalProgress),
    durationMs: elapsed(evalTimer),
  });

  await markReportGenerationSuccess(
    interviewId,
    reportUsage,
    Buffer.byteLength(sanitizedRaw, "utf8"),
    Date.now() - reportStartedAt,
  );

  if (parsed.historicalProgress) {
    debug("Historical comparison generated", {
      improvedAreas: parsed.historicalProgress.improvedAreas,
      stableStrengths: parsed.historicalProgress.stableStrengths,
      overallTrend: parsed.historicalProgress.overallTrend,
    });
  }

  return {
    id: uid("eval"),
    interviewId,
    createdAt: new Date().toISOString(),
    ...parsed,
  };
}

type StoredInterviewQuestion = {
  sequence: number;
  category: string;
  difficulty: string;
  displayQuestion: string;
  ttsTranscript: string;
  expectedDiscussion: string | null;
};

type StoredInterviewAnswer = {
  sequence: number;
  transcript: string;
  duration: number;
  confidence: number | null;
};

type StoredQuestionsBlob = {
  questions: StoredInterviewQuestion[];
};

type StoredAnswersBlob = {
  answers: StoredInterviewAnswer[];
};

function normalizeStoredQuestions(raw: unknown): StoredInterviewQuestion[] {
  if (!raw) return [];

  if (Array.isArray(raw)) {
    return raw as StoredInterviewQuestion[];
  }

  if (typeof raw === "object" && raw !== null && "questions" in raw) {
    const questions = (raw as StoredQuestionsBlob).questions;
    return Array.isArray(questions) ? questions : [];
  }

  return [];
}

function normalizeStoredAnswers(raw: unknown): StoredInterviewAnswer[] {
  if (!raw || typeof raw !== "object" || !("answers" in raw)) {
    return [];
  }

  const answers = (raw as StoredAnswersBlob).answers;
  return Array.isArray(answers) ? answers : [];
}
