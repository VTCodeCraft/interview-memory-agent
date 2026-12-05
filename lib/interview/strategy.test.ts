import { describe, expect, it } from "vitest";
import {
  ASSESSMENT_CATEGORIES,
  matchesAssessmentSlot,
  ORGANIZATION_PROFILES,
  planInterviewStrategy,
  validateOrganizationPolicy,
  type InterviewStrategy,
  type InterviewStrategyInput,
} from "./strategy";

function plan(input: Partial<InterviewStrategyInput> = {}) {
  return planInterviewStrategy({ organizationProfile: "STARTUP", questionBudget: 8, role: "Software Engineer", ...input });
}

function categoryCounts({ slots }: InterviewStrategy) {
  return Object.fromEntries(ASSESSMENT_CATEGORIES.map((category) => [
    category, slots.filter((slot) => slot.category === category).length,
  ]));
}

describe("interview strategy", () => {
  it("reproduces the default eight-slot Startup example", () => {
    const strategy = plan();
    expect(categoryCounts(strategy)).toEqual({
      PRACTICAL_DEVELOPMENT: 4,
      DSA: 0,
      FUNDAMENTALS: 1,
      SYSTEM_DESIGN: 1,
      OWNERSHIP: 2,
      SECURITY_RELIABILITY: 0,
    });
    expect(strategy.slots.filter(({ required }) => required).map(({ category }) => category)).toEqual([
      "PRACTICAL_DEVELOPMENT", "OWNERSHIP",
    ]);
    expect(strategy.deferredCoverage).toEqual([]);
  });

  it("applies the Startup exclusion before all weight adjustments", () => {
    const strategy = plan({
      role: "Backend Engineer",
      questionBudget: 48,
      professionalExperienceMonths: 120,
      focus: { jobDescription: ["DSA"], resume: ["DSA"], priorAssessment: ["DSA"] },
    });
    expect(strategy.normalizedWeights).not.toHaveProperty("DSA");
    expect(strategy.slots.every(({ category }) => category !== "DSA")).toBe(true);
  });

  it("reserves both practical development and DSA for Mid-scale software roles", () => {
    const strategy = plan({ organizationProfile: "MID_SCALE", questionBudget: 2 });
    expect(strategy.slots.map(({ category, required }) => [category, required])).toEqual([
      ["PRACTICAL_DEVELOPMENT", true], ["DSA", true],
    ]);
  });

  it("prioritizes DSA for a one-slot MNC software interview and records deferred requirements", () => {
    const strategy = plan({ organizationProfile: "MNC", questionBudget: 1 });
    expect(strategy.slots).toMatchObject([{ sequence: 1, category: "DSA", required: true }]);
    expect(strategy.deferredCoverage).toEqual([
      { category: "FUNDAMENTALS", minimum: 1, reason: "QUESTION_BUDGET" },
      { category: "SYSTEM_DESIGN", minimum: 1, reason: "QUESTION_BUDGET" },
    ]);
  });

  it.each(["Platform Engineer", "Accessibility Specialist"])("uses role relevance for DSA for %s", (role) => {
    const input = { organizationProfile: "MNC", role, questionBudget: 1 } as const;
    expect(plan(input).slots[0].category).toBe("FUNDAMENTALS");
    expect(plan({ ...input, focus: { jobDescription: ["DSA"] } }).slots[0].category).toBe("DSA");
  });

  it.each([
    ["Front-end Developer", "FRONTEND", "rendering"],
    ["Senior Backend Engineer", "BACKEND", "api-implementation"],
    ["Full-Stack Engineer", "FULL_STACK", "end-to-end-feature"],
    ["Site Reliability Engineer", "INFRASTRUCTURE", "deployment-automation"],
    ["Machine Learning Engineer", "AI_ML", "model-evaluation"],
    ["Accessibility Specialist", "GENERAL", "project-implementation"],
  ])("selects a role-relevant opening for %s", (role, family, intent) => {
    const strategy = plan({ role });
    expect(strategy.role).toBe(role);
    expect(strategy.roleFamily).toBe(family);
    expect(strategy.slots[0].intent).toBe(intent);
  });

  it("breaks equal remainders by policy priority and then stable category key", () => {
    const mnc = categoryCounts(plan({ organizationProfile: "MNC", questionBudget: 7 }));
    expect(mnc).toMatchObject({ DSA: 3, FUNDAMENTALS: 2, SYSTEM_DESIGN: 2, PRACTICAL_DEVELOPMENT: 0 });

    const startup = categoryCounts(plan({ questionBudget: 12 }));
    expect(startup).toMatchObject({ FUNDAMENTALS: 2, SECURITY_RELIABILITY: 0 });
  });

  it.each(ORGANIZATION_PROFILES)("returns exact, reproducible counts and normalized eligible weights for %s", (organizationProfile) => {
    for (const questionBudget of [1, 2, 3, 8, 17, 73, 128]) {
      const input = { organizationProfile, questionBudget };
      const strategy = plan(input);
      expect(strategy).toEqual(plan(input));
      expect(strategy.slots).toHaveLength(questionBudget);
      expect(strategy.slots.map(({ sequence }) => sequence)).toEqual(Array.from({ length: questionBudget }, (_, index) => index + 1));
      expect(Object.values(strategy.normalizedWeights).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1);
    }
  });

  it("uses distinct role and category intents before cycling", () => {
    const strategy = plan({ role: "Backend Engineer", questionBudget: 50 });
    const practical = strategy.slots.filter(({ category }) => category === "PRACTICAL_DEVELOPMENT");
    expect(practical.slice(0, 4).map(({ intent }) => intent)).toEqual([
      "api-implementation", "data-persistence", "debugging", "project-implementation",
    ]);
    expect(new Set(practical.slice(0, 7).map(({ intent }) => intent)).size).toBe(7);
    expect(practical[7].intent).toBe(practical[0].intent);
  });

  it("counts each context source only once per category and applies bounded adjustments", () => {
    const single = plan({ focus: { resume: ["SYSTEM_DESIGN"] } });
    const repeated = plan({ focus: { resume: ["SYSTEM_DESIGN", "SYSTEM_DESIGN"] } });
    expect(repeated).toEqual(single);
    expect(single.normalizedWeights.SYSTEM_DESIGN).toBeCloseTo(13 / 103);
  });

  it.each([
    [0, "FRESHER", "EASY"],
    [1, "EARLY_CAREER", "EASY"],
    [23, "EARLY_CAREER", "EASY"],
    [24, "INTERMEDIATE", "MEDIUM"],
    [59, "INTERMEDIATE", "MEDIUM"],
    [60, "EXPERIENCED", "MEDIUM"],
    [95, "EXPERIENCED", "MEDIUM"],
    [96, "SENIOR", "HARD"],
  ])("calibrates %i confirmed months independently of a conflicting legacy range", (months, band, preferred) => {
    expect(plan({ professionalExperienceMonths: months, legacyExperience: "10+ Years" }).experience).toMatchObject({
      source: "CONFIRMED_MONTHS", band, difficulty: { preferred },
    });
  });

  it.each([
    [undefined, "UNKNOWN", null, "EASY"],
    ["Unrecognized", "UNKNOWN", null, "EASY"],
    ["0-2 Years", "LEGACY_RANGE", null, "EASY"],
    ["3-5 Years", "LEGACY_RANGE", null, "MEDIUM"],
    ["6-10 Years", "LEGACY_RANGE", null, "MEDIUM"],
    ["10+ Years", "LEGACY_RANGE", "SENIOR", "MEDIUM"],
  ])("uses conservative difficulty for unconfirmed experience %j", (legacyExperience, source, band, preferred) => {
    expect(plan({ professionalExperienceMonths: null, legacyExperience }).experience).toMatchObject({
      source, band, difficulty: { preferred, max: "MEDIUM" },
    });
  });

  it.each([-1, 1.5, Infinity, 2 ** 53])("rejects invalid confirmed months %s", (professionalExperienceMonths) => {
    expect(() => plan({ professionalExperienceMonths })).toThrow(RangeError);
  });

  it.each([0, -1, 1.5, Infinity, 2 ** 32])("rejects invalid question budgets %s", (questionBudget) => {
    expect(() => plan({ questionBudget })).toThrow(RangeError);
  });

  it("checks the category, intent, and bounds of prepared or live slot metadata", () => {
    const [slot] = plan({ professionalExperienceMonths: 0 }).slots;
    const proposal = { category: slot.category, intent: slot.intent, difficulty: "MEDIUM" } as const;
    expect(matchesAssessmentSlot(slot, proposal)).toBe(true);
    expect(matchesAssessmentSlot(slot, { ...proposal, category: "DSA" })).toBe(false);
    expect(matchesAssessmentSlot(slot, { ...proposal, intent: "edge-case-reasoning" })).toBe(false);
    expect(matchesAssessmentSlot(slot, { ...proposal, difficulty: "HARD" })).toBe(false);
  });
});

describe("organization policy validation", () => {
  const policy = {
    version: 1,
    allowedCategories: ["PRACTICAL_DEVELOPMENT"],
    hardExclusions: ["DSA"],
    requiredCoverage: [{ category: "PRACTICAL_DEVELOPMENT", minimum: 1 }],
    baseWeights: { PRACTICAL_DEVELOPMENT: 100, DSA: 0, FUNDAMENTALS: 0, SYSTEM_DESIGN: 0, OWNERSHIP: 0, SECURITY_RELIABILITY: 0 },
    roleAdjustmentLimit: 10,
    difficulty: { min: "EASY", max: "HARD" },
    remainderPriority: ["PRACTICAL_DEVELOPMENT"],
    questionOrder: ["PRACTICAL_DEVELOPMENT"],
  } as const;

  it("accepts a valid policy", () => {
    expect(() => validateOrganizationPolicy(policy)).not.toThrow();
  });

  it("rejects contradictory categories, all-zero or excluded weights, duplicate requirements, and inverted difficulty", () => {
    expect(() => validateOrganizationPolicy({ ...policy, allowedCategories: ["PRACTICAL_DEVELOPMENT", "DSA"] })).toThrow();
    expect(() => validateOrganizationPolicy({ ...policy, baseWeights: { ...policy.baseWeights, PRACTICAL_DEVELOPMENT: 0 } })).toThrow();
    expect(() => validateOrganizationPolicy({ ...policy, baseWeights: { ...policy.baseWeights, DSA: 1 } })).toThrow();
    expect(() => validateOrganizationPolicy({ ...policy, requiredCoverage: [...policy.requiredCoverage, ...policy.requiredCoverage] })).toThrow();
    expect(() => validateOrganizationPolicy({ ...policy, difficulty: { min: "HARD", max: "EASY" } })).toThrow();
  });
});
