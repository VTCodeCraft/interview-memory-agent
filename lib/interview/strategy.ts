import type { Difficulty } from "@prisma/client";

export const ORGANIZATION_PROFILES = ["STARTUP", "MID_SCALE", "MNC"] as const;
export type OrganizationProfile = (typeof ORGANIZATION_PROFILES)[number];

export const ASSESSMENT_CATEGORIES = [
  "PRACTICAL_DEVELOPMENT",
  "DSA",
  "FUNDAMENTALS",
  "SYSTEM_DESIGN",
  "OWNERSHIP",
  "SECURITY_RELIABILITY",
] as const;
export type AssessmentCategory = (typeof ASSESSMENT_CATEGORIES)[number];

type RoleFamily = "FRONTEND" | "BACKEND" | "FULL_STACK" | "INFRASTRUCTURE" | "AI_ML" | "GENERAL";
type ExperienceBand = "FRESHER" | "EARLY_CAREER" | "INTERMEDIATE" | "EXPERIENCED" | "SENIOR";
type CategoryValues<T> = Readonly<Partial<Record<AssessmentCategory, T>>>;

interface DifficultyRange {
  min: Difficulty;
  max: Difficulty;
}

interface ExperienceCalibration {
  source: "CONFIRMED_MONTHS" | "LEGACY_RANGE" | "UNKNOWN";
  band: ExperienceBand | null;
  difficulty: DifficultyRange & { preferred: Difficulty };
  guidance: string;
}

interface CoverageRequirement {
  category: AssessmentCategory;
  minimum: number;
}

interface OrganizationPolicy {
  version: number;
  allowedCategories: readonly AssessmentCategory[];
  hardExclusions: readonly AssessmentCategory[];
  requiredCoverage: readonly CoverageRequirement[];
  baseWeights: Readonly<Record<AssessmentCategory, number>>;
  roleAdjustmentLimit: number;
  difficulty: DifficultyRange;
  remainderPriority: readonly AssessmentCategory[];
  questionOrder: readonly AssessmentCategory[];
}

export interface InterviewStrategyInput {
  organizationProfile: OrganizationProfile;
  role: string;
  questionBudget: number;
  professionalExperienceMonths?: number | null;
  legacyExperience?: string | null;
  /** Category signals extracted from context. Each source can adjust an eligible category once. */
  focus?: {
    jobDescription?: readonly AssessmentCategory[];
    resume?: readonly AssessmentCategory[];
    priorAssessment?: readonly AssessmentCategory[];
  };
}

export interface AssessmentSlot {
  sequence: number;
  category: AssessmentCategory;
  intent: string;
  required: boolean;
  difficulty: ExperienceCalibration["difficulty"];
}

export interface InterviewStrategy {
  organizationProfile: OrganizationProfile;
  policyVersion: number;
  role: string;
  roleFamily: RoleFamily;
  experience: ExperienceCalibration;
  normalizedWeights: CategoryValues<number>;
  slots: readonly AssessmentSlot[];
  deferredCoverage: readonly (CoverageRequirement & { reason: "QUESTION_BUDGET" })[];
}

const difficultyOrder = ["EASY", "MEDIUM", "HARD"] as const satisfies readonly Difficulty[];
const fullDifficultyRange: DifficultyRange = { min: "EASY", max: "HARD" };
const generalQuestionOrder: readonly AssessmentCategory[] = [
  "PRACTICAL_DEVELOPMENT", "FUNDAMENTALS", "DSA", "SYSTEM_DESIGN", "SECURITY_RELIABILITY", "OWNERSHIP",
];
const startupQuestionOrder: readonly AssessmentCategory[] = [
  "PRACTICAL_DEVELOPMENT", "FUNDAMENTALS", "OWNERSHIP", "SYSTEM_DESIGN", "SECURITY_RELIABILITY",
];

const policies: Readonly<Record<OrganizationProfile, OrganizationPolicy>> = {
  STARTUP: {
    version: 1,
    allowedCategories: startupQuestionOrder,
    hardExclusions: ["DSA"],
    requiredCoverage: [
      { category: "PRACTICAL_DEVELOPMENT", minimum: 1 },
      { category: "OWNERSHIP", minimum: 1 },
    ],
    baseWeights: { PRACTICAL_DEVELOPMENT: 50, DSA: 0, FUNDAMENTALS: 15, SYSTEM_DESIGN: 10, OWNERSHIP: 20, SECURITY_RELIABILITY: 5 },
    roleAdjustmentLimit: 10,
    difficulty: fullDifficultyRange,
    remainderPriority: ["PRACTICAL_DEVELOPMENT", "OWNERSHIP"],
    questionOrder: startupQuestionOrder,
  },
  MID_SCALE: {
    version: 1,
    allowedCategories: ASSESSMENT_CATEGORIES,
    hardExclusions: [],
    requiredCoverage: [
      { category: "PRACTICAL_DEVELOPMENT", minimum: 1 },
      { category: "DSA", minimum: 1 },
    ],
    baseWeights: { PRACTICAL_DEVELOPMENT: 30, DSA: 25, FUNDAMENTALS: 15, SYSTEM_DESIGN: 10, OWNERSHIP: 15, SECURITY_RELIABILITY: 5 },
    roleAdjustmentLimit: 10,
    difficulty: fullDifficultyRange,
    remainderPriority: ["PRACTICAL_DEVELOPMENT", "DSA"],
    questionOrder: generalQuestionOrder,
  },
  MNC: {
    version: 1,
    allowedCategories: ASSESSMENT_CATEGORIES,
    hardExclusions: [],
    requiredCoverage: [
      { category: "DSA", minimum: 1 },
      { category: "FUNDAMENTALS", minimum: 1 },
      { category: "SYSTEM_DESIGN", minimum: 1 },
    ],
    baseWeights: { PRACTICAL_DEVELOPMENT: 15, DSA: 40, FUNDAMENTALS: 15, SYSTEM_DESIGN: 15, OWNERSHIP: 5, SECURITY_RELIABILITY: 10 },
    roleAdjustmentLimit: 10,
    difficulty: fullDifficultyRange,
    remainderPriority: ["DSA", "FUNDAMENTALS", "SYSTEM_DESIGN"],
    questionOrder: generalQuestionOrder,
  },
};

const bandDifficulty: Readonly<Record<ExperienceBand, ExperienceCalibration["difficulty"]>> = {
  FRESHER: { min: "EASY", preferred: "EASY", max: "MEDIUM" },
  EARLY_CAREER: { min: "EASY", preferred: "EASY", max: "MEDIUM" },
  INTERMEDIATE: { min: "EASY", preferred: "MEDIUM", max: "MEDIUM" },
  EXPERIENCED: { min: "MEDIUM", preferred: "MEDIUM", max: "HARD" },
  SENIOR: { min: "MEDIUM", preferred: "HARD", max: "HARD" },
};

const bandGuidance: Readonly<Record<ExperienceBand, string>> = {
  FRESHER: "Use fundamentals, academic or personal projects, and hypothetical scenarios.",
  EARLY_CAREER: "Use practical examples of implementing, testing, and debugging a feature or API.",
  INTERMEDIATE: "Probe production decisions, performance, maintenance, security, and outcomes.",
  EXPERIENCED: "Probe production trade-offs, reliability, maintenance, security, and business impact.",
  SENIOR: "Probe architecture, reliability, cost, and leadership at a scale supported by the candidate's experience.",
};
const unconfirmedGuidance = "Start with a concrete example relevant to the role and calibrate within the difficulty limits.";

const roleRules: readonly {
  family: Exclude<RoleFamily, "GENERAL">;
  title: RegExp;
  dsaRelevant: boolean;
  adjustments: CategoryValues<number>;
  intents: CategoryValues<readonly string[]>;
}[] = [
  {
    family: "FULL_STACK", title: /\bfull[\s-]*stack\b/i, dsaRelevant: true,
    adjustments: { PRACTICAL_DEVELOPMENT: 5, SYSTEM_DESIGN: 3 },
    intents: { PRACTICAL_DEVELOPMENT: ["end-to-end-feature", "client-server-integration"], SYSTEM_DESIGN: ["frontend-backend-boundaries"] },
  },
  {
    family: "FRONTEND", title: /\bfront[\s-]*end\b/i, dsaRelevant: true,
    adjustments: { PRACTICAL_DEVELOPMENT: 6, FUNDAMENTALS: 4 },
    intents: {
      PRACTICAL_DEVELOPMENT: ["rendering", "accessibility", "browser-performance", "api-integration"],
      FUNDAMENTALS: ["state-management", "browser-execution"],
    },
  },
  {
    family: "BACKEND", title: /\bback[\s-]*end\b/i, dsaRelevant: true,
    adjustments: { PRACTICAL_DEVELOPMENT: 5, SYSTEM_DESIGN: 4, SECURITY_RELIABILITY: 3 },
    intents: {
      PRACTICAL_DEVELOPMENT: ["api-implementation", "data-persistence", "debugging"],
      FUNDAMENTALS: ["concurrency", "data-modeling"],
      SYSTEM_DESIGN: ["caching", "distributed-event-processing"],
      SECURITY_RELIABILITY: ["authorization", "service-resilience"],
    },
  },
  {
    family: "INFRASTRUCTURE", title: /\b(?:infrastructure|platform|dev[\s-]*ops|sre|site reliability|cloud)\b/i, dsaRelevant: false,
    adjustments: { SYSTEM_DESIGN: 8, SECURITY_RELIABILITY: 10 },
    intents: {
      PRACTICAL_DEVELOPMENT: ["deployment-automation", "infrastructure-as-code"],
      FUNDAMENTALS: ["networking", "operating-systems"],
      SECURITY_RELIABILITY: ["observability", "incident-response"],
    },
  },
  {
    family: "AI_ML", title: /\b(?:ai|ml|llm|mlops|machine learning|data science|data scientist)\b/i, dsaRelevant: true,
    adjustments: { PRACTICAL_DEVELOPMENT: 5, SYSTEM_DESIGN: 5 },
    intents: {
      PRACTICAL_DEVELOPMENT: ["model-evaluation", "model-integration"],
      SYSTEM_DESIGN: ["data-pipelines", "model-serving", "latency-and-cost"],
    },
  },
];
const generalSoftwareRole = /\b(?:software(?: development)?|web|application)\s+(?:engineer|developer)\b|\bsde\b|^(?:engineer|developer)$/i;

const defaultIntents: Readonly<Record<AssessmentCategory, readonly string[]>> = {
  PRACTICAL_DEVELOPMENT: ["project-implementation", "debugging", "testing", "deployment", "implementation-trade-offs"],
  DSA: ["algorithm-choice", "data-structure-choice", "edge-case-reasoning", "complexity-analysis", "correctness", "optimization"],
  FUNDAMENTALS: ["language-concepts", "data-modeling", "concurrency", "networking"],
  SYSTEM_DESIGN: ["component-design", "scaling", "consistency", "failure-handling"],
  OWNERSHIP: ["prioritization", "collaboration", "delivery", "business-impact", "leadership"],
  SECURITY_RELIABILITY: ["authentication", "input-validation", "safe-data-handling", "resilient-operation"],
};

export function validateOrganizationPolicy(policy: OrganizationPolicy): void {
  const allowed = new Set(policy.allowedCategories);
  const exclusions = new Set(policy.hardExclusions);
  const ordered = new Set(policy.questionOrder);
  const required = new Set(policy.requiredCoverage.map(({ category }) => category));
  const priorities = new Set(policy.remainderPriority);
  const hasDuplicateCategories = allowed.size !== policy.allowedCategories.length ||
    exclusions.size !== policy.hardExclusions.length || required.size !== policy.requiredCoverage.length ||
    priorities.size !== policy.remainderPriority.length || ordered.size !== policy.questionOrder.length;
  const invalidAllowedCategory = [...allowed].some((category) =>
    !ASSESSMENT_CATEGORIES.includes(category) || exclusions.has(category) || !ordered.has(category),
  );
  const invalidRequirement = policy.requiredCoverage.some(({ category, minimum }) =>
    !allowed.has(category) || !Number.isSafeInteger(minimum) || minimum < 1,
  );
  if (!Number.isSafeInteger(policy.version) || policy.version < 1 || !allowed.size || hasDuplicateCategories ||
      invalidAllowedCategory || invalidRequirement || ordered.size !== allowed.size ||
      [...exclusions].some((category) => !ASSESSMENT_CATEGORIES.includes(category)) ||
      [...priorities].some((category) => !allowed.has(category))) {
    throw new Error("Invalid interview strategy categories or coverage requirements");
  }

  const { min, max } = policy.difficulty;
  const validDifficulty = difficultyOrder.includes(min) && difficultyOrder.includes(max) &&
    difficultyOrder.indexOf(min) <= difficultyOrder.indexOf(max);
  const validAdjustmentLimit = Number.isSafeInteger(policy.roleAdjustmentLimit) &&
    policy.roleAdjustmentLimit >= 0 && policy.roleAdjustmentLimit <= 100;
  const invalidWeight = ASSESSMENT_CATEGORIES.some((category) => {
    const weight = policy.baseWeights[category];
    return !Number.isSafeInteger(weight) || weight < 0 || weight > 100 || (!allowed.has(category) && weight !== 0);
  });
  if (!validDifficulty || !validAdjustmentLimit || invalidWeight || ![...allowed].some((category) => policy.baseWeights[category] > 0)) {
    throw new Error("Invalid interview strategy weights or difficulty bounds");
  }
}

Object.values(policies).forEach(validateOrganizationPolicy);

function calibrateExperience({ professionalExperienceMonths: months, legacyExperience }: InterviewStrategyInput): ExperienceCalibration {
  if (months != null) {
    if (!Number.isSafeInteger(months) || months < 0) {
      throw new RangeError("Confirmed professional experience must be a nonnegative whole number of months");
    }

    let band: ExperienceBand = "SENIOR";
    if (months === 0) band = "FRESHER";
    else if (months < 24) band = "EARLY_CAREER";
    else if (months < 60) band = "INTERMEDIATE";
    else if (months < 96) band = "EXPERIENCED";
    return { source: "CONFIRMED_MONTHS", band, difficulty: bandDifficulty[band], guidance: bandGuidance[band] };
  }

  const legacyRange = legacyExperience?.trim().toLowerCase().replace(/\s*[-–—]\s*/g, "-");
  const unconfirmed = { band: null, difficulty: bandDifficulty.EARLY_CAREER, guidance: unconfirmedGuidance };
  switch (legacyRange) {
    case "0-2 years":
      return { ...unconfirmed, source: "LEGACY_RANGE" };
    case "3-5 years":
    case "6-10 years":
      return { ...unconfirmed, source: "LEGACY_RANGE", difficulty: bandDifficulty.INTERMEDIATE };
    case "10+ years":
      return { ...unconfirmed, source: "LEGACY_RANGE", band: "SENIOR", difficulty: bandDifficulty.INTERMEDIATE };
    default:
      return { ...unconfirmed, source: "UNKNOWN" };
  }
}

function boundDifficulty(difficulty: ExperienceCalibration["difficulty"], range: DifficultyRange): ExperienceCalibration["difficulty"] {
  const min = difficultyOrder.indexOf(range.min);
  const max = difficultyOrder.indexOf(range.max);
  const clamp = (value: Difficulty) => difficultyOrder[Math.min(max, Math.max(min, difficultyOrder.indexOf(value)))];
  return { min: clamp(difficulty.min), preferred: clamp(difficulty.preferred), max: clamp(difficulty.max) };
}

function experienceAdjustment(experience: ExperienceCalibration, category: AssessmentCategory): number {
  if (experience.source !== "CONFIRMED_MONTHS") return 0;
  if (experience.band === "FRESHER" && category === "FUNDAMENTALS") return 6;
  if (experience.band === "SENIOR" && (category === "SYSTEM_DESIGN" || category === "OWNERSHIP")) return 5;
  return 0;
}

/** Resolves assessment slots from versioned policies without accessing application state. */
export function planInterviewStrategy(input: InterviewStrategyInput): InterviewStrategy {
  const { organizationProfile, questionBudget, focus } = input;
  if (!ORGANIZATION_PROFILES.includes(organizationProfile)) throw new Error("Unknown organization profile");
  if (!Number.isInteger(questionBudget) || questionBudget < 1 || questionBudget > 0xffffffff) {
    throw new RangeError("Question budget must be a positive integer within the array length limit");
  }

  const role = input.role.trim();
  if (!role) throw new Error("Target role is required");

  const policy = policies[organizationProfile];
  const roleRule = roleRules.find(({ title }) => title.test(role));
  const roleFamily = roleRule?.family ?? "GENERAL";
  const jobDescriptionFocus = new Set(focus?.jobDescription);
  const resumeFocus = new Set(focus?.resume);
  const priorAssessmentFocus = new Set(focus?.priorAssessment);
  const dsaRelevant = (roleRule?.dsaRelevant ?? generalSoftwareRole.test(role)) || jobDescriptionFocus.has("DSA");
  const eligible = new Set(policy.allowedCategories.filter((category) =>
    !policy.hardExclusions.includes(category) && (category !== "DSA" || dsaRelevant),
  ));
  const calibrated = calibrateExperience(input);
  const experience = { ...calibrated, difficulty: boundDifficulty(calibrated.difficulty, policy.difficulty) };

  const weighted = [...eligible].map((category) => {
    const roleDelta = Math.min(policy.roleAdjustmentLimit, Math.max(-policy.roleAdjustmentLimit, roleRule?.adjustments[category] ?? 0));
    const contextDelta = Number(jobDescriptionFocus.has(category)) * 4 +
      Number(resumeFocus.has(category)) * 3 + Number(priorAssessmentFocus.has(category)) * 2;
    const weight = Math.max(0, policy.baseWeights[category] + roleDelta + experienceAdjustment(experience, category) + contextDelta);
    return { category, weight };
  });
  const totalWeight = weighted.reduce((total, { weight }) => total + weight, 0);
  if (totalWeight === 0) throw new Error("Interview strategy has no positive eligible weights");

  const requiredSlots = new Map<AssessmentCategory, number>();
  const deferredCoverage: InterviewStrategy["deferredCoverage"][number][] = [];
  let remaining = questionBudget;
  for (const { category, minimum } of policy.requiredCoverage) {
    if (!eligible.has(category)) continue;
    const reserved = Math.min(remaining, minimum);
    requiredSlots.set(category, reserved);
    remaining -= reserved;
    if (reserved < minimum) deferredCoverage.push({ category, minimum: minimum - reserved, reason: "QUESTION_BUDGET" });
  }

  // All weights share a denominator, so integer remainders preserve exact ties.
  const shares = weighted.map(({ category, weight }) => {
    const numerator = remaining * weight;
    return { category, count: Math.floor(numerator / totalWeight), remainder: numerator % totalWeight };
  });
  const extra = remaining - shares.reduce((total, { count }) => total + count, 0);
  const priority = new Map(policy.remainderPriority.map((category, index) => [category, index]));
  shares.sort((a, b) => {
    const priorityDifference = (priority.get(a.category) ?? priority.size) - (priority.get(b.category) ?? priority.size);
    const keyOrder = Number(a.category > b.category) - Number(a.category < b.category);
    return b.remainder - a.remainder || priorityDifference || keyOrder;
  });
  const counts = new Map(shares.map(({ category, count }, index) =>
    [category, (requiredSlots.get(category) ?? 0) + count + Number(index < extra)],
  ));

  const orderedCategories = policy.questionOrder.map((category) => ({
    category,
    count: counts.get(category) ?? 0,
    requiredCount: requiredSlots.get(category) ?? 0,
    intents: [...new Set([...(roleRule?.intents[category] ?? []), ...defaultIntents[category]])],
  }));
  const slots: AssessmentSlot[] = [];
  // Interleave categories and use each intent once per category before cycling.
  const rounds = Math.max(...orderedCategories.map(({ count }) => count));
  for (let round = 0; round < rounds; round++) {
    for (const { category, count, requiredCount, intents } of orderedCategories) {
      if (round >= count) continue;
      slots.push({
        sequence: slots.length + 1,
        category,
        intent: intents[round % intents.length],
        required: round < requiredCount,
        difficulty: experience.difficulty,
      });
    }
  }

  return {
    organizationProfile,
    policyVersion: policy.version,
    role,
    roleFamily,
    experience,
    normalizedWeights: Object.fromEntries(weighted.map(({ category, weight }) => [category, weight / totalWeight])),
    slots,
    deferredCoverage,
  };
}

/** Checks committed slot metadata. Question wording requires separate content validation. */
export function matchesAssessmentSlot(
  slot: AssessmentSlot,
  proposal: Pick<AssessmentSlot, "category" | "intent"> & { difficulty: Difficulty },
): boolean {
  const depth = difficultyOrder.indexOf(proposal.difficulty);
  return proposal.category === slot.category && proposal.intent === slot.intent &&
    depth >= difficultyOrder.indexOf(slot.difficulty.min) && depth <= difficultyOrder.indexOf(slot.difficulty.max);
}
