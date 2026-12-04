export interface InterviewType {
  key: string;
  label: string;
}

export const ALL_INTERVIEW_TYPES = "all";
export const UNRECORDED_INTERVIEW_TYPE: InterviewType = { key: "missing", label: "Type not recorded" };

const KNOWN_TYPES = new Map([
  ["technical", "Technical"],
  ["behavioral", "Behavioral"],
  ["system_design", "System design"],
]);
const TYPE_ORDER = [...KNOWN_TYPES.keys()];

/** Normalize historical values for display and comparison without changing stored data. */
export function normalizeInterviewType(value: unknown): InterviewType | null {
  if (typeof value !== "string") return null;
  const label = value.trim();
  if (!label) return null;

  const key = label.toLowerCase().replace(/[\s_-]+/g, "_");
  const knownLabel = KNOWN_TYPES.get(key);
  // Keep historical values distinct from known types and from filter controls.
  return knownLabel ? { key, label: knownLabel } : { key: `historical:${key}`, label };
}

export function interviewTypeRank(key: string) {
  const index = TYPE_ORDER.indexOf(key);
  return index >= 0 ? index : TYPE_ORDER.length + Number(key === UNRECORDED_INTERVIEW_TYPE.key);
}

export function matchesInterviewType(type: InterviewType | null, filter: string) {
  return filter === ALL_INTERVIEW_TYPES || type?.key === filter;
}

/** Pending reports have no type information and are excluded from type counts. */
export function interviewTypeOptions(rows: readonly { type: InterviewType | null }[]) {
  const counts = new Map<string, InterviewType & { count: number }>();
  for (const { type } of rows) {
    if (!type) continue;
    const option = counts.get(type.key) ?? { ...type, count: 0 };
    option.count += 1;
    counts.set(type.key, option);
  }
  return [...counts.values()].sort((a, b) => interviewTypeRank(a.key) - interviewTypeRank(b.key) || a.label.localeCompare(b.label));
}
