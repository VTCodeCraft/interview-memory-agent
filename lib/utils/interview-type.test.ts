import { describe, expect, it } from "vitest";
import {
  ALL_INTERVIEW_TYPES,
  UNRECORDED_INTERVIEW_TYPE,
  interviewTypeOptions,
  matchesInterviewType,
  normalizeInterviewType,
} from "./interview-type";

describe("interview types", () => {
  it.each([
    ["Technical", "technical", "Technical"],
    [" TECHNICAL\t", "technical", "Technical"],
    ["Behavioral", "behavioral", "Behavioral"],
    ["  bEhAvIoRaL  ", "behavioral", "Behavioral"],
    ["System Design", "system_design", "System design"],
    ["system_design", "system_design", "System design"],
    ["system-design", "system_design", "System design"],
    ["SYSTEM DESIGN", "system_design", "System design"],
    ["system design", "system_design", "System design"],
    ["  System\t_-  Design  ", "system_design", "System design"],
  ])("normalizes %j to %s", (raw, key, label) => {
    expect(normalizeInterviewType(raw)).toEqual({ key, label });
  });

  it.each([null, undefined, "", " \n\t ", 5])("treats %j as unrecorded", (raw) => {
    expect(normalizeInterviewType(raw)).toBeNull();
  });

  it("preserves recorded historical labels and does not infer a known type", () => {
    expect(normalizeInterviewType(" Technical Screen ")).toEqual({ key: "historical:technical_screen", label: "Technical Screen" });
    expect(normalizeInterviewType("Coding-Exercise")).toEqual({ key: "historical:coding_exercise", label: "Coding-Exercise" });
    expect(normalizeInterviewType("tech-nical")?.key).toBe("historical:tech_nical");
    expect(normalizeInterviewType("all")?.key).not.toBe(ALL_INTERVIEW_TYPES);
    expect(normalizeInterviewType("missing")?.key).not.toBe(UNRECORDED_INTERVIEW_TYPE.key);
  });

  it("uses the same keys for the Dashboard and Reports filter options and matching", () => {
    const types = [
      normalizeInterviewType("System Design"),
      normalizeInterviewType(" system-design "),
      normalizeInterviewType("Coding Round"),
      normalizeInterviewType("coding_round"),
      UNRECORDED_INTERVIEW_TYPE,
      null, // The pending endpoint has no type field.
    ];
    expect(interviewTypeOptions(types.map((type) => ({ type })))).toEqual([
      { key: "system_design", label: "System design", count: 2 },
      { key: "historical:coding_round", label: "Coding Round", count: 2 },
      { ...UNRECORDED_INTERVIEW_TYPE, count: 1 },
    ]);
    expect(types.filter((type) => matchesInterviewType(type, "system_design"))).toHaveLength(2);
    expect(types.filter((type) => matchesInterviewType(type, UNRECORDED_INTERVIEW_TYPE.key))).toHaveLength(1);
    expect(types.filter((type) => matchesInterviewType(type, ALL_INTERVIEW_TYPES))).toHaveLength(types.length);
  });
});
