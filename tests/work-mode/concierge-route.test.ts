import { describe, expect, it } from "vitest";
import { isDetach, routeConcierge } from "@/lib/ops/concierge-route";

const ALL = ["personal", "work", "hub"];

describe("routeConcierge", () => {
  it.each([
    ["connect me to the work console", "work"],
    ["talk to hub", "hub"],
    ["Connect to personal.", "personal"],
    ["switch to personal", "personal"],
    ["Switch to the hub lane.", "hub"],
  ])("connects: %s", (text, lane) => {
    expect(routeConcierge(text)).toEqual({ kind: "connect", lane });
  });

  it.each(["back to concierge", "back to the concierge.", "concierge, take over", "  Back to the Concierge! ", "Concierge take over"])("detaches: %s", (text) => {
    expect(routeConcierge(text)).toEqual({ kind: "detach" });
    expect(isDetach(text)).toBe(true);
  });

  it.each([
    ["what's blocked", ALL, false],
    ["What is running?", ALL, false],
    ["anything need me", ALL, false],
    ["status", ALL, false],
    ["what's open", ALL, false],
    ["costs in personal", ["personal"], true],
    ["how much did the hub lane cost today", ["hub"], true],
    ["in work, what's running", ["work"], false],
    ["what is the status of the work lane projects", ["work"], false],
    ["how are the work projects doing", ["work"], false],
    ["which projects are active in personal", ["personal"], false],
    ["list the hub jobs", ["hub"], false],
  ])("test_538c0f4c_status_question: %s", (text, lanes, costs) => {
    expect(routeConcierge(text)).toEqual({ kind: "status", lanes, costs });
  });

  it.each([
    "switch to work and retry the planner job",
    "in the hub lane, approve the audit handoff",
    "personal: start a job to fix the calendar",
    "approve it",
    "retry the blocked job",
    "open a job to fix the build",
    "start a project in work",
    "retry the work job",
    "connect me to the work console and retry the build",
    "talk to hub about the audit",
    "tell the hub console to go back to the concierge plan",
    "bring the button back to concierge",
  ])("goes to the Concierge: %s", (text) => {
    expect(routeConcierge(text)).toEqual({ kind: "concierge" });
    expect(isDetach(text)).toBe(false);
  });
});
