// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentDropZone, AttachmentPicker, useAttachments } from "@/components/attachments/attachment-picker";
import { MAX_ATTACHMENT_BYTES } from "@/lib/attachments/shared";

class FakeXHR {
  static all: FakeXHR[] = [];
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  status = 0;
  responseText = "";
  url = "";
  body: FormData | null = null;
  aborted = false;
  open(_m: string, url: string) { this.url = url; }
  send(b: FormData) { this.body = b; FakeXHR.all.push(this); }
  abort() { this.aborted = true; }
  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
}

let fetchCalls: [string, RequestInit | undefined][] = [];
beforeEach(() => {
  FakeXHR.all = [];
  fetchCalls = [];
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
  vi.stubGlobal("fetch", async (u: string, i?: RequestInit) => {
    fetchCalls.push([u, i]);
    return new Response("{}");
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const onChange = vi.fn();
function Harness({ project }: { project?: string }) {
  const att = useAttachments({ scope: project ? "project" : "concierge", project, onChange });
  return (
    <AttachmentDropZone attachments={att}>
      <textarea aria-label="msg" />
      <AttachmentPicker attachments={att} />
      <span data-testid="busy">{String(att.busy)}</span>
    </AttachmentDropZone>
  );
}
const file = (name: string, size: number, type = "image/png") => {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};
const pick = (files: File[]) => fireEvent.change(screen.getByTestId("attachment-input"), { target: { files } });

describe("AttachmentPicker", () => {
  it("an oversized or disallowed file shows an error naming it and is never uploaded", () => {
    render(<Harness />);
    pick([file("huge.png", MAX_ATTACHMENT_BYTES + 1)]);
    expect(screen.getByRole("alert").textContent).toBe('"huge.png" is too large (max 5 MB).');
    pick([file("page.svg", 10, "image/svg+xml")]);
    expect(screen.getByRole("alert").textContent).toMatch(/^"page.svg" can't be attached/);
    expect(FakeXHR.all).toHaveLength(0);
    expect(fetchCalls).toHaveLength(0);
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
  });

  it("a valid file uploads with progress, becomes a chip with name and size, and remove deletes it", async () => {
    render(<Harness project="owner/repo" />);
    pick([file("shot.png", 300 * 1024)]);
    expect(FakeXHR.all).toHaveLength(1);
    const x = FakeXHR.all[0];
    expect(x.url).toBe("/api/attachments");
    expect(x.body?.get("scope")).toBe("project");
    expect(x.body?.get("project")).toBe("owner/repo");
    expect(screen.getByTestId("busy").textContent).toBe("true");
    act(() => x.upload.onprogress?.({ lengthComputable: true, loaded: 45, total: 100 }));
    expect(screen.getByRole("progressbar", { name: "Uploading shot.png" }).getAttribute("aria-valuenow")).toBe("45");
    expect(screen.getByText("300 KB · 45%")).toBeTruthy();
    act(() => x.respond(200, { id: "a".repeat(32), name: "shot.png", size: 300 * 1024, mime: "image/png" }));
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText("shot.png")).toBeTruthy();
    expect(screen.getByText("300 KB")).toBeTruthy();
    expect(screen.getByTestId("busy").textContent).toBe("false");
    expect(onChange).toHaveBeenLastCalledWith(["a".repeat(32)]);
    const remove = screen.getByRole("button", { name: "Remove shot.png" });
    remove.focus();
    fireEvent.click(remove);
    expect(screen.queryByText("shot.png")).toBeNull();
    expect(fetchCalls[0]).toEqual([`/api/attachments/${"a".repeat(32)}`, { method: "DELETE" }]);
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("removing a file still uploading aborts it; a server error shows on the chip", () => {
    render(<Harness />);
    pick([file("a.png", 10), file("b.png", 10)]);
    fireEvent.click(screen.getByRole("button", { name: "Remove a.png" }));
    expect(FakeXHR.all[0].aborted).toBe(true);
    act(() => FakeXHR.all[1].respond(415, { error: "That file's contents don't match a .png file." }));
    expect(screen.getByText("That file's contents don't match a .png file.")).toBeTruthy();
    expect(fetchCalls).toHaveLength(0);
  });

  it("paste and drop add files", () => {
    render(<Harness />);
    fireEvent.paste(screen.getByLabelText("msg"), { clipboardData: { files: [file("pasted.png", 10)], types: ["Files"] } });
    fireEvent.drop(screen.getByLabelText("msg"), { dataTransfer: { files: [file("dropped.pdf", 10, "application/pdf")], types: ["Files"] } });
    expect(FakeXHR.all.map((x) => (x.body?.get("file") as File).name)).toEqual(["pasted.png", "dropped.pdf"]);
    expect(screen.getByText("pasted.png")).toBeTruthy();
    expect(screen.getByText("dropped.pdf")).toBeTruthy();
  });

  it("a paste with text (an Office clipboard) pastes the text, not a file", () => {
    render(<Harness />);
    fireEvent.paste(screen.getByLabelText("msg"), { clipboardData: { files: [file("cells.png", 10)], types: ["text/plain", "Files"] } });
    expect(FakeXHR.all).toHaveLength(0);
  });

  it("caps a message at 10 files", () => {
    render(<Harness />);
    pick(Array.from({ length: 12 }, (_, i) => file(`f${i}.png`, 10)));
    expect(FakeXHR.all).toHaveLength(10);
    expect(screen.getByRole("alert").textContent).toBe("You can attach up to 10 files per message.");
  });
});

describe("images only (job references)", () => {
  function Images() {
    const att = useAttachments({ scope: "console", imagesOnly: true });
    return (
      <AttachmentDropZone attachments={att}>
        <textarea aria-label="msg" />
        <AttachmentPicker attachments={att} />
      </AttachmentDropZone>
    );
  }

  it("refuses a non-image in the browser with the images-only message, and the file input takes image/* (phone camera and gallery)", () => {
    render(<Images />);
    expect(screen.getByTestId("attachment-input").getAttribute("accept")).toBe("image/*");
    pick([file("spec.pdf", 10, "application/pdf")]);
    expect(screen.getByRole("alert").textContent).toMatch(/^"spec.pdf" can't be attached\. Only images \(PNG, JPG, GIF, WebP\)/);
    expect(FakeXHR.all).toHaveLength(0);
    pick([file("photo.jpg", 10, "image/jpeg")]);
    expect(FakeXHR.all).toHaveLength(1);
    expect(FakeXHR.all[0].body?.get("scope")).toBe("console");
  });
});
