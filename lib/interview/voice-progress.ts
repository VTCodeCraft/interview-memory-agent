export interface StoredVoiceQuestion {
  sequence: number;
  category: string;
  difficulty: string;
  displayQuestion: string;
  ttsTranscript: string;
  expectedDiscussion: string | null;
}

function hasQuestionSequence(value: unknown): value is Record<string, unknown> & { sequence: number } {
  return typeof value === "object" && value !== null && "sequence" in value &&
    typeof value.sequence === "number" && Number.isSafeInteger(value.sequence) && value.sequence > 0;
}

/** Legacy interviews can store a bare question array or a question envelope. */
export function readStoredVoiceQuestions(raw: unknown): StoredVoiceQuestion[] {
  const questions = raw && typeof raw === "object" && "questions" in raw ? raw.questions : raw;
  if (!Array.isArray(questions)) return [];

  return questions.filter(hasQuestionSequence).map((question) => ({
    sequence: question.sequence,
    category: typeof question.category === "string" ? question.category : "technical",
    difficulty: typeof question.difficulty === "string" ? question.difficulty : "medium",
    displayQuestion: typeof question.displayQuestion === "string" ? question.displayQuestion : "",
    ttsTranscript: typeof question.ttsTranscript === "string" ? question.ttsTranscript : "",
    expectedDiscussion: typeof question.expectedDiscussion === "string" ? question.expectedDiscussion : null,
  })).sort((a, b) => a.sequence - b.sequence);
}

export function readStoredAnswerSequences(raw: unknown): number[] {
  if (!raw || typeof raw !== "object" || !("answers" in raw) || !Array.isArray(raw.answers)) return [];
  return raw.answers.filter(hasQuestionSequence).map((answer) => answer.sequence);
}

/** Questions are in spoken order. An index equal to their count means no question is pending. */
export function pendingVoiceQuestionIndex(questions: readonly { sequence: number }[], answeredSequences: readonly number[]) {
  const answered = new Set(answeredSequences);
  const index = questions.findIndex((question) => !answered.has(question.sequence));
  return index === -1 ? questions.length : index;
}
