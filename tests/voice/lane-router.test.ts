import { describe, expect, it } from "vitest";
import { DEFAULT_LANE, describeLane, parseLane, type VoiceLane } from "@/components/voice/lane-router";

const cases: [string, string, VoiceLane, VoiceLane, string, boolean][] = [
  ["switch to work", "personal", "personal", "work", "", true],
  ["Switch to Work", "personal", "personal", "work", "", true],
  ["work: fix the bug", "personal", "personal", "work", "fix the bug", false],
  ["on personal", "work", "work", "personal", "", true],
  ["hub, status", "personal", "personal", "hub", "status", false],
  ["switch to work and do X", "personal", "personal", "work", "do X", false],
  ["switch to hub, Do X", "personal", "personal", "hub", "Do X", false],
  ["on work do the thing", "personal", "personal", "work", "do the thing", false],
  ["hub:", "work", "work", "hub", "", true],
  ["walk the dog", "personal", "personal", "personal", "walk the dog", false],
  ["personnel report", "work", "work", "work", "personnel report", false],
  ["work on the report", "hub", "hub", "hub", "work on the report", false],
  ["work do the thing", "personal", "personal", "personal", "work do the thing", false],
  ["on personnel", "hub", "hub", "hub", "on personnel", false],
  ["hubby", "work", "work", "work", "hubby", false],
  ["network: x", "work", "work", "work", "network: x", false],
  ["working on it", "personal", "personal", "personal", "working on it", false],
  ["switch to working", "personal", "personal", "personal", "switch to working", false],
  ["buy milk", "hub", "hub", "hub", "buy milk", false],
  ["", "work", "work", "work", "", false],
  ["   ", "hub", "hub", "hub", "", false],
];

describe("parseLane", () => {
  it.each(cases)("%s (current %s)", (utterance, current, _c, lane, text, switchedOnly) => {
    expect(parseLane(utterance, current as VoiceLane)).toEqual({ lane, text, switchedOnly });
  });

  it.each(["Which lane", "what lane?", "which lane am I on"])("%s is local", (u) => {
    expect(parseLane(u, "hub")).toEqual({ lane: "hub", text: "", switchedOnly: false, local: "which-lane" });
  });

  it("does not treat which lane inside a sentence as local", () => {
    expect(parseLane("which lane should I take", "hub").local).toBeUndefined();
  });

  it("describes lanes", () => {
    expect(DEFAULT_LANE).toBe("personal");
    expect(describeLane("work")).toBe("Work console");
  });
});
