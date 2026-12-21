import { describe, expect, it } from "vitest";
import { routeConcierge } from "@/lib/ops/concierge-route";

describe("routeConcierge", () => {
  it.each([
    ["switch to work and retry the planner job", "personal", { kind: "lane", lane: "work", text: "retry the planner job" }],
    ["in the hub lane, approve the audit handoff", "work", { kind: "lane", lane: "hub", text: "approve the audit handoff" }],
    ["personal: start a job to fix the calendar", "work", { kind: "lane", lane: "personal", text: "start a job to fix the calendar" }],
    ["on work answer the question with yes", "hub", { kind: "lane", lane: "work", text: "answer the question with yes" }],
    ["approve it", "hub", { kind: "lane", lane: "hub", text: "approve it" }],
    ["retry the build", undefined, { kind: "lane", lane: "work", text: "retry the build" }],
    ["what's blocked", "work", { kind: "status", lanes: ["personal", "work", "hub"], costs: false }],
    ["What is running?", "work", { kind: "status", lanes: ["personal", "work", "hub"], costs: false }],
    ["anything need me", "hub", { kind: "status", lanes: ["personal", "work", "hub"], costs: false }],
    ["status", "hub", { kind: "status", lanes: ["personal", "work", "hub"], costs: false }],
    ["costs in personal", "work", { kind: "status", lanes: ["personal"], costs: true }],
    ["how much did the hub lane cost today", "work", { kind: "status", lanes: ["hub"], costs: true }],
    ["in work, what's running", "hub", { kind: "status", lanes: ["work"], costs: false }],
    ["retry the blocked job", "work", { kind: "lane", lane: "work", text: "retry the blocked job" }],
    ["what's open", "work", { kind: "status", lanes: ["personal", "work", "hub"], costs: false }],
    ["open a job to fix the build", "hub", { kind: "lane", lane: "hub", text: "open a job to fix the build" }],
    ["what is the status of the work lane projects", "hub", { kind: "status", lanes: ["work"], costs: false }],
    ["how are the work projects doing", "hub", { kind: "status", lanes: ["work"], costs: false }],
    ["which projects are active in personal", "hub", { kind: "status", lanes: ["personal"], costs: false }],
    ["list the hub jobs", "work", { kind: "status", lanes: ["hub"], costs: false }],
    ["start a project in work", "hub", { kind: "lane", lane: "hub", text: "start a project in work" }],
    ["retry the work job", "hub", { kind: "lane", lane: "hub", text: "retry the work job" }],
    ["switch to personal", "work", { kind: "switch", lane: "personal" }],
    ["Switch to the hub lane.", "work", { kind: "switch", lane: "hub" }],
  ] as const)("%s (last lane %s)", (text, last, want) => {
    expect(routeConcierge(text, last)).toEqual(want);
  });
});
