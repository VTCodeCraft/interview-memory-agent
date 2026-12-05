import type { AnalyticsSummary, Report } from "@/types";
import { comparableScores, reportCohort } from "../lib/interview/results-cohort";

export function summarizeAnalytics(reports: Report[]): AnalyticsSummary {
  const scores = comparableScores(reports.map((report) => ({ score: report.evaluation.overallScore, cohort: reportCohort(report) })))?.scores ?? [];
  return {
    interviewCount: reports.length,
    averageScore: scores.length >= 2 ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
    strongestTopics: [],
    weakestTopics: [],
  };
}
