// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentPicker, useAttachments } from "@/components/attachments/attachment-picker";
import { MAX_ATTACHMENT_BYTES, clientCheck } from "@/lib/attachments/shared";

class FakeXHR {
  static all: FakeXHR[] = [];
  upload = { onprogress: null };
  body: FormData | null = null;
  open() {}
  send(b: FormData) { this.body = b; FakeXHR.all.push(this); }
  abort() {}
}

beforeEach(() => {
  FakeXHR.all = [];
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness({ scope }: { scope: "console" | "concierge" }) {
  const att = useAttachments({ scope });
  return <AttachmentPicker attachments={att} tone="wm" />;
}
const file = (name: string, size: number) => {
  const f = new File(["x"], name);
  Object.defineProperty(f, "size", { value: size });
  return f;
};
const pick = (files: File[]) => fireEvent.change(screen.getByTestId("attachment-input"), { target: { files } });

describe("picker for any-type scopes", () => {
  it("console: a .zip and a .exe upload with scope console", () => {
    render(<Harness scope="console" />);
    pick([file("a.zip", 10), file("b.exe", 20)]);
    expect(FakeXHR.all.map((x) => [(x.body?.get("file") as File).name, x.body?.get("scope")])).toEqual([["a.zip", "console"], ["b.exe", "console"]]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("console: a file over 5 MB shows the size error and is not uploaded", () => {
    render(<Harness scope="console" />);
    pick([file("big.bin", MAX_ATTACHMENT_BYTES + 1)]);
    expect(screen.getByRole("alert").textContent).toBe('"big.bin" is too large (max 5 MB).');
    expect(FakeXHR.all).toHaveLength(0);
  });

  it("console: the file input has no accept filter; concierge keeps it", () => {
    const { unmount } = render(<Harness scope="console" />);
    expect(screen.getByTestId("attachment-input").hasAttribute("accept")).toBe(false);
    unmount();
    render(<Harness scope="concierge" />);
    expect(screen.getByTestId("attachment-input").getAttribute("accept")).toContain(".png");
  });

  it("concierge: a .zip is still refused", () => {
    render(<Harness scope="concierge" />);
    pick([file("a.zip", 10)]);
    expect(screen.getByRole("alert").textContent).toMatch(/^"a.zip" can't be attached/);
    expect(FakeXHR.all).toHaveLength(0);
  });

  it("clientCheck: any type for console, personal and project; allowlist without a scope or for concierge", () => {
    for (const s of ["console", "personal", "project"] as const) expect(clientCheck({ name: "x.exe", size: 1 }, s)).toBeNull();
    expect(clientCheck({ name: "x.exe", size: 1 }, "concierge")).toMatch(/can't be attached/);
    expect(clientCheck({ name: "x.exe", size: 1 })).toMatch(/can't be attached/);
    expect(clientCheck({ name: "x.exe", size: 0 }, "console")).toBe('"x.exe" is empty.');
  });
});
