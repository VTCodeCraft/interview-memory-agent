import type { Report } from "@/types";
import type { RowLabels } from "@/app/(app)/reports/_components/reports-list";
import { interviewTypeRank, normalizeInterviewType, UNRECORDED_INTERVIEW_TYPE, type InterviewType } from "../../../../lib/utils/interview-type";
import { reportCohort, type OrganizationFilterValue, type OrganizationProfile, type ResultCohort } from "../../../../lib/interview/results-cohort";
import { DEFAULT_VIEW, viewQuery } from "../../reports/_components/reports-list";

/**
 * View logic for /analytics. Everything comes from finished reports
 * (GET /api/interview/history): one report per interview, with an overall and
 * five category scores (0-100 from the AI evaluator, not validated: FDI-027).
 *
 * Deliberately absent, because nothing persists it: interview duration
 * (FDI-026), started or cancelled interviews (FDI-015), readiness and streaks
 * (the InterviewAnalytics row is never updated: FDI-018).
 */

export type CategoryKey = "technicalScore" | "communicationScore" | "confidenceScore" | "behavioralScore" | "problemSolvingScore";

export const CATEGORIES: { key: CategoryKey; label: string }[] = [
  { key: "technicalScore", label: "Technical" },
  { key: "communicationScore", label: "Communication" },
  { key: "confidenceScore", label: "Confidence" },
  { key: "behavioralScore", label: "Behavioral" },
  { key: "problemSolvingScore", label: "Problem solving" },
];

export interface AnalyticsRow {
  interviewId: string;
  /** When the interview ended, or when the report was created. */
  date: string;
  type: InterviewType;
  level: string | null;
  title: string;
  overall: number | null;
  categories: Record<CategoryKey, number | null>;
  assessmentVersion?: number;
  organizationProfile?: OrganizationProfile;
  cohort?: ResultCohort;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const time = (iso: string) => {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
};

export function toAnalyticsRows(reports: Report[], labels: RowLabels): AnalyticsRow[] {
  return reports.map((report) => {
    const context = report.interviewContext;
    const evaluation = report.evaluation;
    const categories = Object.fromEntries(
      CATEGORIES.map(({ key }) => [key, finite(evaluation?.[key]) ? evaluation[key] : null]),
    ) as Record<CategoryKey, number | null>;
    return {
      interviewId: report.interviewId,
      date: context?.endedAt ?? report.createdAt,
      type: normalizeInterviewType(context?.interviewType) ?? UNRECORDED_INTERVIEW_TYPE,
      level: labels.level(context?.difficulty),
      title: [context?.role || "Interview", labels.company(context?.company, context?.customCompanyName)].filter(Boolean).join(" · "),
      overall: finite(evaluation?.overallScore) ? evaluation.overallScore : null,
      categories,
      assessmentVersion: evaluation?.assessment?.version ?? evaluation?.assessmentVersion,
      ...(context?.organizationProfile && { organizationProfile: context.organizationProfile }),
      cohort: reportCohort(report),
    };
  });
}

/* ── Grouping by interview type ─────────────────────────────────────────── */

export interface TypeGroup {
  type: InterviewType;
  /** Oldest first. */
  rows: AnalyticsRow[];
  /** Distinct levels present, so mixed levels can be pointed out. */
  levels: string[];
  first: string;
  last: string;
  cohort?: ResultCohort;
}

function makeGroup(type: InterviewType, rows: AnalyticsRow[], cohort?: ResultCohort): TypeGroup {
  const sorted = [...rows].sort((a, b) => time(a.date) - time(b.date));
  return {
    type, rows: sorted,
    levels: [...new Set(sorted.map((row) => row.level).filter((level): level is string => Boolean(level)))],
    first: sorted[0].date,
    last: sorted[sorted.length - 1].date,
    ...(cohort && { cohort }),
  };
}

/** One group per interview type; scores are never mixed across types. */
export function groupByType(rows: AnalyticsRow[]): TypeGroup[] {
  const groups = new Map<string, AnalyticsRow[]>();
  for (const row of rows) {
    if (row.assessmentVersion !== undefined) continue;
    const group = groups.get(row.type.key) ?? [];
    group.push(row);
    groups.set(row.type.key, group);
  }

  return [...groups.values()]
    .map((list) => makeGroup(list[0].type, list, list[0].cohort))
    // Recorded types first (most interviews first); "Type not recorded" always last.
    .sort((a, b) =>
      Number(a.type.key === UNRECORDED_INTERVIEW_TYPE.key) - Number(b.type.key === UNRECORDED_INTERVIEW_TYPE.key) ||
      b.rows.length - a.rows.length || interviewTypeRank(a.type.key) - interviewTypeRank(b.type.key),
    );
}

export function groupHybridCohorts(rows: AnalyticsRow[]): TypeGroup[] {
  const groups = new Map<string, { cohort: ResultCohort; rows: AnalyticsRow[] }>();
  for (const row of rows) {
    if (row.cohort?.kind !== "hybrid") continue;
    const group = groups.get(row.cohort.key) ?? { cohort: row.cohort, rows: [] };
    group.rows.push(row);
    groups.set(row.cohort.key, group);
  }
  return [...groups.values()].map(({ cohort, rows }) => makeGroup({ key: cohort.key, label: cohort.label }, rows, cohort))
    .sort((a, b) => b.rows.length - a.rows.length || a.type.label.localeCompare(b.type.label));
}

export function groupReportsQuery(group: TypeGroup, organization: OrganizationFilterValue) {
  const anchor = group.rows[0];
  return viewQuery({
    ...DEFAULT_VIEW,
    ...(group.cohort?.kind === "hybrid" ? { organization: anchor.organizationProfile } : { type: group.type.key, organization }),
    cohort: group.cohort ? anchor.interviewId : undefined,
  });
}

/* ── Statistics within one type ─────────────────────────────────────────── */

export interface ScoreStats {
  /** Interviews with an overall score (the sample size). */
  count: number;
  /** Interviews in the group without one. */
  unscored: number;
  latest: number;
  /** Only from two scored interviews; null below that. */
  average: number | null;
  best: number | null;
  /** Latest minus first, in points. */
  change: number | null;
}

export function scoreStats(rows: AnalyticsRow[]): ScoreStats | null {
  const scored = rows.filter((row) => row.overall !== null).sort((a, b) => time(a.date) - time(b.date));
  if (scored.length === 0) return null;
  const scores = scored.map((row) => row.overall as number);
  const enough = scores.length >= 2;
  return {
    count: scores.length,
    unscored: rows.length - scores.length,
    latest: scores[scores.length - 1],
    average: enough ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
    best: enough ? Math.max(...scores) : null,
    change: enough ? scores[scores.length - 1] - scores[0] : null,
  };
}

/** Average of each category over the interviews that have it, with its own sample size. */
export function categoryAverages(rows: AnalyticsRow[]) {
  return CATEGORIES.flatMap(({ key, label }) => {
    const values = rows.map((row) => row.categories[key]).filter((value): value is number => value !== null);
    return values.length > 0 ? [{ key, label, average: values.reduce((sum, value) => sum + value, 0) / values.length, count: values.length }] : [];
  });
}

/* ── Weekly activity (calendar weeks in the viewer's time zone) ────────── */

/** Monday 00:00 local time of the week containing `date`. */
export function weekStart(date: Date) {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const sinceMonday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - sinceMonday);
  return start;
}

/** Finished interviews per calendar week (Monday to Sunday), oldest week first, ending with the current week. */
export function weeklyCounts(dates: string[], today: Date, weeks = 8) {
  const current = weekStart(today);
  const buckets = Array.from({ length: weeks }, (_, index) => {
    const start = new Date(current);
    start.setDate(current.getDate() - 7 * (weeks - 1 - index));
    return { start, count: 0 };
  });
  for (const iso of dates) {
    const value = Date.parse(iso);
    if (Number.isNaN(value)) continue;
    const key = weekStart(new Date(value)).getTime();
    const bucket = buckets.find((week) => week.start.getTime() === key);
    if (bucket) bucket.count += 1;
  }
  return buckets;
}
