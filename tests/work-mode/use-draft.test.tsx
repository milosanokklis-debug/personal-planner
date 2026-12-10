// @vitest-environment jsdom
import * as React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { useDraft } from "@/components/work-mode/use-draft";

let api: { value: string; set: (v: string) => void; clear: () => void };
function Probe({ k = "a", initial = "" }: { k?: string; initial?: string }) {
  const [value, set, clear] = useDraft(k, initial);
  React.useEffect(() => {
    api = { value, set: (v) => set(v), clear };
  });
  return <p>{value}</p>;
}
const fromOtherWindow = (key: string, newValue: string | null) => act(() => {
  window.dispatchEvent(new StorageEvent("storage", { key: `wm-draft:${key}`, newValue }));
});

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useDraft", () => {
  it("renders the initial value first (server markup too), then adopts the stored one", () => {
    localStorage.setItem("wm-draft:a", JSON.stringify("kept"));
    expect(renderToString(<Probe />)).toContain("<p></p>");
    render(<Probe />);
    expect(api.value).toBe("kept");
  });

  it("a prefill wins over a stored draft", () => {
    localStorage.setItem("wm-draft:a", JSON.stringify("kept"));
    render(<Probe initial="prefill" />);
    expect(api.value).toBe("prefill");
  });

  it("writes after a delay, flushes on unmount, and removes the key when blank", () => {
    const { unmount } = render(<Probe />);
    act(() => api.set("hello"));
    expect(localStorage.getItem("wm-draft:a")).toBeNull();
    act(() => void vi.advanceTimersByTime(300));
    expect(localStorage.getItem("wm-draft:a")).toBe('"hello"');
    act(() => api.set("bye"));
    unmount();
    expect(localStorage.getItem("wm-draft:a")).toBe('"bye"');
    render(<Probe />);
    act(() => api.set("  "));
    act(() => void vi.advanceTimersByTime(300));
    expect(localStorage.getItem("wm-draft:a")).toBeNull();
  });

  it("flushes on pagehide", () => {
    render(<Probe />);
    act(() => api.set("x"));
    fireEvent(window, new Event("pagehide"));
    expect(localStorage.getItem("wm-draft:a")).toBe('"x"');
  });

  it("follows a storage event for its own key only", () => {
    render(<Probe />);
    fromOtherWindow("a", JSON.stringify("from tab 2"));
    expect(api.value).toBe("from tab 2");
    fromOtherWindow("b", JSON.stringify("other"));
    expect(api.value).toBe("from tab 2");
  });

  it("two keys never overwrite each other", () => {
    render(<><Probe k="a" /><Probe k="b" /></>);
    act(() => api.set("b text"));
    act(() => void vi.advanceTimersByTime(300));
    expect(localStorage.getItem("wm-draft:a")).toBeNull();
    expect(localStorage.getItem("wm-draft:b")).toBe('"b text"');
  });

  it("clear() removes the key, and another window's clear empties the value", () => {
    render(<Probe />);
    act(() => api.set("x"));
    act(() => void vi.advanceTimersByTime(300));
    act(() => api.clear());
    expect(api.value).toBe("");
    expect(localStorage.getItem("wm-draft:a")).toBeNull();
    act(() => api.set("y"));
    fromOtherWindow("a", null);
    expect(api.value).toBe("");
    act(() => void vi.advanceTimersByTime(300));
    expect(localStorage.getItem("wm-draft:a")).toBeNull();
  });

  it("does not crash when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("blocked"); });
    render(<Probe />);
    act(() => api.set("still typing"));
    act(() => void vi.advanceTimersByTime(300));
    act(() => api.clear());
    expect(api.value).toBe("");
  });
});
