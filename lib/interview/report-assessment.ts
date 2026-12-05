import { z } from "zod";

const turnFields = {
  sequence: z.number().int().positive(),
  category: z.string().trim().min(1),
  skill: z.string().trim().min(1),
};

export const assessmentScore = z.number().finite().min(0).max(100);

const assessmentSchema = z.object({
  version: z.literal(2),
  turns: z.array(z.discriminatedUnion("status", [
    z.object({ ...turnFields, question: z.string().min(1), status: z.literal("assessed"), score: assessmentScore, feedback: z.string().min(1) }),
    z.object({ ...turnFields, question: z.null(), status: z.literal("not_asked"), score: z.null(), feedback: z.null() }),
    z.object({ ...turnFields, question: z.string().min(1), status: z.enum(["insufficient_evidence", "skipped", "no_response", "time_limit"]), score: z.null(), feedback: z.null() }),
  ])).min(1).max(20),
});

export type ReportAssessment = z.infer<typeof assessmentSchema>;
export type AssessmentTurn = ReportAssessment["turns"][number];

export function assessedFindingKind(score: number): "strength" | "practice" | "observation" {
  return score >= 80 ? "strength" : score < 60 ? "practice" : "observation";
}

export function readReportAssessment(value: unknown): ReportAssessment | undefined {
  const result = assessmentSchema.safeParse(value);
  return result.success ? result.data : undefined;
}
