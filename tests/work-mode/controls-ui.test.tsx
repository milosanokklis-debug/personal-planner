// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StatusChip, WmButton, WmInput, WmSelect, WmTextarea } from "@/components/work-mode/controls";
import { STATE_STATUS } from "@/components/work-mode/bits";
import type { JobState } from "@/lib/ops/job-state";

afterEach(cleanup);

describe("WmButton (step 1)", () => {
  it.each(["primary", "secondary", "ghost", "danger"] as const)("%s renders an enabled button with a focus-visible ring", (variant) => {
    render(<WmButton variant={variant}>Go</WmButton>);
    const b = screen.getByRole("button", { name: "Go" });
    expect(b).not.toHaveProperty("disabled", true);
    expect(b.getAttribute("type")).toBe("button");
    expect(b.hasAttribute("aria-busy")).toBe(false);
    expect(b.className).toContain("focus-visible:outline-wm-blue");
    expect(b.className).toContain("min-h-11");
  });

  it("disabled disables it", () => {
    render(<WmButton disabled>Go</WmButton>);
    expect(screen.getByRole("button", { name: "Go" })).toHaveProperty("disabled", true);
  });

  it("busy sets aria-busy, disables it and keeps its label", () => {
    render(<WmButton busy>Save</WmButton>);
    const b = screen.getByRole("button", { name: "Save" });
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b).toHaveProperty("disabled", true);
  });

  it("danger is drawn in red", () => {
    render(<WmButton variant="danger">Archive</WmButton>);
    expect(screen.getByRole("button", { name: "Archive" }).className).toContain("text-wm-red");
  });

  it("passes type=submit through", () => {
    render(<WmButton type="submit">Send</WmButton>);
    expect(screen.getByRole("button", { name: "Send" }).getAttribute("type")).toBe("submit");
  });
});

describe.each([
  ["WmInput", (p: { invalid?: boolean; disabled?: boolean }) => <WmInput aria-label="f" {...p} />],
  ["WmTextarea", (p: { invalid?: boolean; disabled?: boolean }) => <WmTextarea aria-label="f" {...p} />],
] as const)("%s (step 1)", (_, el) => {
  it("default: a text box with a focus-visible ring, not invalid", () => {
    render(el({}));
    const f = screen.getByRole("textbox", { name: "f" });
    expect(f.hasAttribute("aria-invalid")).toBe(false);
    expect(f.className).toContain("focus-visible:outline-wm-blue");
  });
  it("invalid sets aria-invalid and a red edge", () => {
    render(el({ invalid: true }));
    const f = screen.getByRole("textbox", { name: "f" });
    expect(f.getAttribute("aria-invalid")).toBe("true");
    expect(f.className).toContain("aria-invalid:border-wm-red");
  });
  it("disabled disables it", () => {
    render(el({ disabled: true }));
    expect(screen.getByRole("textbox", { name: "f" })).toHaveProperty("disabled", true);
  });
});

describe("WmSelect (step 1)", () => {
  const sel = (p: { invalid?: boolean; disabled?: boolean } = {}) => (
    <WmSelect aria-label="repo" {...p}><option>a</option></WmSelect>
  );
  it("default has a focus-visible ring and is valid", () => {
    render(sel());
    const s = screen.getByRole("combobox", { name: "repo" });
    expect(s.hasAttribute("aria-invalid")).toBe(false);
    expect(s.className).toContain("focus-visible:outline-wm-blue");
  });
  it("invalid and disabled", () => {
    render(sel({ invalid: true, disabled: true }));
    const s = screen.getByRole("combobox", { name: "repo" });
    expect(s.getAttribute("aria-invalid")).toBe("true");
    expect(s).toHaveProperty("disabled", true);
  });
});

describe("StatusChip (step 1)", () => {
  it.each(Object.keys(STATE_STATUS) as JobState[])("job state %s shows its text and a drawn mark", (state) => {
    const { container } = render(<StatusChip state={state} />);
    expect(container.textContent).toBe(state.replaceAll("_", " "));
    expect(container.querySelector("svg")).not.toBeNull();
  });
  it.each([
    ["needs_you", "Needs you"], ["running", "Running"], ["review", "In review"], ["idle", "Idle"], ["done", "Done"],
  ] as const)("project status %s shows %s", (status, text) => {
    const { container } = render(<StatusChip status={status} />);
    expect(container.textContent).toBe(text);
    expect(container.querySelector("svg")).not.toBeNull();
  });
  it("a label overrides the text", () => {
    const { container } = render(<StatusChip status="running" label="active" />);
    expect(container.textContent).toBe("active");
  });
});

it.each(["text", "number", "time"])("test_dbf884bb_wm_input_focus_ring: %s draws a solid outline and a wm border, not the ui/ ring", (type) => {
  const { container } = render(<WmInput type={type} aria-label="f" />);
  const classes = container.querySelector("input")!.className.split(" ");
  expect(classes).toEqual(expect.arrayContaining([
    "focus-visible:outline-solid", "focus-visible:border-wm-field-border", "aria-invalid:border-wm-red",
  ]));
  expect(classes).not.toContain("focus-visible:border-ring");
});
