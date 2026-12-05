import type { Report } from "@/types";
import type { PendingReport } from "@/app/(app)/interviews/_components/dashboard-data";
import { ALL_INTERVIEW_TYPES, interviewTypeOptions, matchesInterviewType, normalizeInterviewType, UNRECORDED_INTERVIEW_TYPE, type InterviewType } from "../../../../lib/utils/interview-type";
import { ALL_ORGANIZATIONS, comparableScores, matchesOrganization, parseOrganizationFilter, reportCohort, type OrganizationFilterValue, type OrganizationProfile, type ResultCohort } from "../../../../lib/interview/results-cohort";

/**
 * View logic for /reports, derived from the two existing endpoints:
 * finished reports (GET /api/interview/history) and the one report still being
 * generated, if any (GET /api/interview/pending-report).
 */

export type RowStatus = "ready" | "processing";

export interface ReportRow {
  key: string;
  interviewId: string;
  title: string;
  /** Null while processing, when the endpoint provides no type information. */
  type: InterviewType | null;
  level: string | null;
  status: RowStatus;
  /** When the interview ended (or, while processing, when it was created). */
  date: string;
  /** Overall score as stored (0-100 from the evaluator); null while processing. */
  score: number | null;
  assessmentVersion?: number;
  organizationProfile?: OrganizationProfile;
  cohort?: ResultCohort;
}

export interface RowLabels {
  level: (value: string | null | undefined) => string | null;
  company: (company: string | null | undefined, custom: string | null | undefined) => string | null;
}

/** Finished reports plus the report still being generated, unless it already finished. */
export function toRows(reports: Report[], pending: PendingReport | null, labels: RowLabels): ReportRow[] {
  const rows: ReportRow[] = reports.map((report) => {
    const context = report.interviewContext;
    return {
      key: report.id,
      interviewId: report.interviewId,
      title: [context?.role || "Interview", labels.company(context?.company, context?.customCompanyName)].filter(Boolean).join(" · "),
      type: normalizeInterviewType(context?.interviewType) ?? UNRECORDED_INTERVIEW_TYPE,
      level: labels.level(context?.difficulty),
      status: "ready",
      date: context?.endedAt ?? report.createdAt,
      score: Number.isFinite(report.evaluation?.overallScore) ? report.evaluation.overallScore : null,
      assessmentVersion: report.evaluation.assessment?.version ?? report.evaluation.assessmentVersion,
      ...(context?.organizationProfile && { organizationProfile: context.organizationProfile }),
      cohort: reportCohort(report),
    };
  });
  if (pending && !reports.some((report) => report.interviewId === pending.interviewId)) {
    rows.push({
      key: `pending-${pending.interviewId}`,
      interviewId: pending.interviewId,
      title: [pending.role || "Interview", pending.company].filter(Boolean).join(" · "),
      type: null,
      level: null,
      status: "processing",
      date: pending.createdAt,
      score: null,
      ...(pending.organizationProfile && { organizationProfile: pending.organizationProfile }),
    });
  }
  return rows;
}

/* ── Scores ─────────────────────────────────────────────────────────────── */

/** Whole number for display; the evaluator is asked for 0-100 but nothing validates it. */
export function displayScore(score: number) {
  return Math.round(score);
}

/** Meter fill in percent, kept inside the track whatever was stored. */
export function meterWidth(score: number) {
  return Math.min(100, Math.max(0, score));
}

export interface ReportSummary {
  count: number;
  average: number;
  highest: number;
  cohortLabel: string;
}

/**
 * Totals over finished reports. The count matches the list; the average and
 * highest use the reports that have a score. Null until two are scored, when
 * a summary adds anything.
 */
export function summarize(rows: ReportRow[]): ReportSummary | null {
  const finished = rows.filter((row) => row.status === "ready");
  const comparable = comparableScores(finished);
  if (!comparable || comparable.scores.length < 2) return null;
  const { cohort, scores } = comparable;
  return {
    count: finished.length,
    average: displayScore(scores.reduce((sum, score) => sum + score, 0) / scores.length),
    highest: displayScore(Math.max(...scores)),
    cohortLabel: cohort.label,
  };
}

/* ── View state (kept in the URL so it survives opening a report) ───────── */

/** Rows rendered at first and added by each "Show more". */
export const PAGE_SIZE = 20;

export const SORTS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "score-high", label: "Highest score" },
  { value: "score-low", label: "Lowest score" },
] as const;

export type SortKey = (typeof SORTS)[number]["value"];

export interface ReportsView {
  q: string;
  type: string;
  level: string;
  sort: SortKey;
  organization?: OrganizationFilterValue;
  cohort?: string;
}

export const DEFAULT_VIEW: ReportsView = { q: "", type: ALL_INTERVIEW_TYPES, level: "all", sort: "newest" };

const SORT_KEYS = SORTS.map((sort) => sort.value) as string[];

/** Read canonical keys and continue to accept old URLs that contain display labels. */
export function parseView(params: { get(name: string): string | null }): ReportsView {
  const sort = params.get("sort");
  const legacyType = params.get("type");
  const organization = parseOrganizationFilter(params.get("org"));
  const cohort = params.get("cohort");
  return {
    q: (params.get("q") ?? "").slice(0, 100),
    type: params.get("typeKey") || (legacyType !== ALL_INTERVIEW_TYPES ? normalizeInterviewType(legacyType)?.key : null) || ALL_INTERVIEW_TYPES,
    level: params.get("level") || "all",
    sort: sort && SORT_KEYS.includes(sort) ? (sort as SortKey) : "newest",
    ...(organization !== ALL_ORGANIZATIONS && { organization }),
    ...(cohort && /^[a-zA-Z0-9_-]{1,96}$/.test(cohort) && { cohort }),
  };
}

/** Query string for a view, leaving defaults out so the plain URL stays /reports. */
export function viewQuery(view: ReportsView) {
  const params = new URLSearchParams();
  if (view.q.trim()) params.set("q", view.q);
  if (view.type !== ALL_INTERVIEW_TYPES) params.set("typeKey", view.type);
  if (view.level !== "all") params.set("level", view.level);
  if (view.organization && view.organization !== ALL_ORGANIZATIONS) params.set("org", view.organization);
  if (view.cohort) params.set("cohort", view.cohort);
  if (view.sort !== "newest") params.set("sort", view.sort);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/* ── Filtering and sorting ──────────────────────────────────────────────── */

const LEVEL_ORDER = ["Junior", "Mid-Level", "Senior+"];

/** Distinct values with counts, in a stable order. */
export function levelCounts(rows: ReportRow[]) {
  const counts = new Map<string, number>();
  for (const { level } of rows) {
    if (level) counts.set(level, (counts.get(level) ?? 0) + 1);
  }
  const rank = (value: string) => (LEVEL_ORDER.includes(value) ? LEVEL_ORDER.indexOf(value) : LEVEL_ORDER.length);
  return [...counts.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Show the search box once there's enough to search. */
export const SEARCH_MIN_ROWS = 6;

/** Which toolbar controls the data supports; the toolbar renders exactly these. */
export function availableControls(rows: ReportRow[], selectedType: string = ALL_INTERVIEW_TYPES) {
  const types = interviewTypeOptions(rows);
  // Keep the type control visible while a link has selected the only type.
  const type = types.length > 1 || types.some((option) => option.key === selectedType);
  return {
    toolbar: rows.length > 1 || type,
    search: rows.length >= SEARCH_MIN_ROWS,
    type,
    level: levelCounts(rows).length > 1,
  };
}

/**
 * The view actually applied. A value from the URL only counts when its
 * control is on screen and the value exists in the data; otherwise an old
 * link (or a report since removed) could hide rows with no visible way to
 * see why or undo it.
 */
export function effectiveView(view: ReportsView, rows: ReportRow[]): ReportsView {
  const controls = availableControls(rows, view.type);
  return {
    q: controls.search ? view.q : "",
    type: rows.some((row) => row.type?.key === view.type) ? view.type : ALL_INTERVIEW_TYPES,
    level: controls.level && rows.some((row) => row.level === view.level) ? view.level : "all",
    sort: rows.length > 1 ? view.sort : "newest",
    ...(view.organization && view.organization !== ALL_ORGANIZATIONS && { organization: view.organization }),
    ...(view.cohort && rows.some((row) => row.interviewId === view.cohort && row.cohort) && { cohort: view.cohort }),
  };
}

export function isFiltering(view: ReportsView) {
  return view.q.trim() !== "" || view.type !== ALL_INTERVIEW_TYPES || view.level !== "all" ||
    (view.organization ?? ALL_ORGANIZATIONS) !== ALL_ORGANIZATIONS || Boolean(view.cohort);
}

export function filterRows(rows: ReportRow[], view: ReportsView) {
  const words = view.q.toLowerCase().split(/\s+/).filter(Boolean);
  const cohort = view.cohort ? rows.find((row) => row.interviewId === view.cohort)?.cohort : undefined;
  return rows.filter((row) => {
    if (!matchesInterviewType(row.type, view.type)) return false;
    if (view.level !== "all" && row.level !== view.level) return false;
    if (!matchesOrganization(row.organizationProfile, view.organization)) return false;
    if (cohort && row.cohort?.key !== cohort.key) return false;
    const text = row.title.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

const time = (iso: string) => {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
};

/** Sorted copy. Rows without a score (still processing) go last in score sorts. */
export function sortRows(rows: ReportRow[], sort: SortKey) {
  const byNewest = (a: ReportRow, b: ReportRow) => time(b.date) - time(a.date);
  return [...rows].sort((a, b) => {
    switch (sort) {
      case "oldest":
        return -byNewest(a, b);
      case "score-high":
      case "score-low": {
        if (a.score === null || b.score === null) {
          return (a.score === null ? 1 : 0) - (b.score === null ? 1 : 0) || byNewest(a, b);
        }
        const difference = sort === "score-high" ? b.score - a.score : a.score - b.score;
        return difference || byNewest(a, b);
      }
      default:
        return byNewest(a, b);
    }
  });
}
