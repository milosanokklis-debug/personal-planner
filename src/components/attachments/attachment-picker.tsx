"use client";

import * as React from "react";
import { FileText, Paperclip, X } from "lucide-react";
import {
  ACCEPT, type Attachment, type AttachmentScope, MAX_ATTACHMENTS_PER_MESSAGE, anyType, clientCheck, humanSize, sanitizeName,
} from "@/lib/attachments/shared";
import { cn } from "@/lib/utils";

/**
 * The attachment control shared by the concierge chat and the Work mode threads: an attach button, drag-and-drop and
 * paste over the composer, and one chip per file with its upload progress. Each file is checked in the browser (type
 * for the concierge only, 5 MB, empty) and uploaded at once; the message then carries only the ids.
 */
export type Item = { key: string; name: string; size: number; status: "uploading" | "done" | "error"; progress: number; id?: string; error?: string };
export type Tone = "app" | "wm";

const TONES: Record<Tone, { chip: string; meta: string; error: string; bar: string; track: string; button: string; icon: string; drop: string }> = {
  app: {
    chip: "border-border bg-surface",
    meta: "text-muted",
    error: "text-danger",
    bar: "bg-accent",
    track: "bg-border",
    button: "border-border text-muted hover:text-current focus-visible:outline-accent",
    icon: "text-muted hover:text-current focus-visible:outline-accent",
    drop: "ring-2 ring-accent/60",
  },
  wm: {
    chip: "border-wm-border bg-wm-card-2 text-wm-text",
    meta: "text-wm-subtle",
    error: "text-wm-red",
    bar: "bg-wm-blue",
    track: "bg-wm-border",
    button: "border-wm-border text-wm-muted hover:text-wm-text focus-visible:outline-wm-blue",
    icon: "text-wm-muted hover:text-wm-text focus-visible:outline-wm-blue",
    drop: "ring-2 ring-wm-blue/60",
  },
};

export type Attachments = ReturnType<typeof useAttachments>;

/** `imagesOnly`: job references, so the browser refuses other files and the file dialog offers images (camera on a phone). */
export function useAttachments({ scope, project = null, onChange, imagesOnly = false }: { scope: AttachmentScope; project?: string | null; onChange?: (ids: string[]) => void; imagesOnly?: boolean }) {
  const [items, setItems] = React.useState<Item[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const xhrs = React.useRef(new Map<string, XMLHttpRequest>());
  const patch = (key: string, p: Partial<Item>) => setItems((list) => list.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const upload = (key: string, file: File) => {
    const xhr = new XMLHttpRequest();
    xhrs.current.set(key, xhr);
    const fail = (msg: string) => {
      xhrs.current.delete(key);
      patch(key, { status: "error", error: msg });
    };
    xhr.upload.onprogress = (e) => e.lengthComputable && patch(key, { progress: e.loaded / e.total });
    xhr.onload = () => {
      let b: Partial<Attachment> & { error?: string } = {};
      try {
        b = JSON.parse(xhr.responseText);
      } catch {
        // not JSON
      }
      if (xhr.status !== 200 || !b.id) return fail(b.error ?? `Upload failed (${xhr.status})`);
      xhrs.current.delete(key);
      patch(key, { status: "done", progress: 1, id: b.id, name: b.name ?? sanitizeName(file.name) });
    };
    xhr.onerror = () => fail("Upload failed. Check your connection and try again.");
    xhr.open("POST", "/api/attachments");
    const fd = new FormData();
    fd.set("file", file);
    fd.set("scope", scope);
    if (project) fd.set("project", project);
    xhr.send(fd);
  };

  const add = (files: Iterable<File>) => {
    const errors: string[] = [];
    const room = MAX_ATTACHMENTS_PER_MESSAGE - items.length;
    const fresh: [Item, File][] = [];
    for (const file of files) {
      const bad = clientCheck(file, scope, imagesOnly);
      if (bad) errors.push(bad);
      else if (fresh.length >= room) {
        errors.push(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`);
        break;
      } else fresh.push([{ key: crypto.randomUUID(), name: sanitizeName(file.name), size: file.size, status: "uploading", progress: 0 }, file]);
    }
    setError(errors.length ? errors.join(" ") : null);
    if (!fresh.length) return;
    setItems((list) => [...list, ...fresh.map(([i]) => i)]);
    for (const [i, f] of fresh) upload(i.key, f);
  };

  const drop = React.useCallback((item: Item) => {
    xhrs.current.get(item.key)?.abort();
    xhrs.current.delete(item.key);
    if (item.id) void fetch(`/api/attachments/${item.id}`, { method: "DELETE" }).catch(() => undefined);
  }, []);

  const remove = (key: string) => {
    const item = items.find((x) => x.key === key);
    if (item) drop(item);
    setItems((list) => list.filter((x) => x.key !== key));
    setError(null);
  };

  /** After a send: the files now belong to the message, so forget them without deleting. */
  const clear = () => {
    setItems([]);
    setError(null);
  };

  // Switching thread (scope or project) drops what was attached for the old one.
  const itemsRef = React.useRef(items);
  React.useEffect(() => {
    itemsRef.current = items;
  });
  const scopeKey = `${scope}:${project ?? ""}`;
  const firstScope = React.useRef(scopeKey);
  React.useEffect(() => {
    if (firstScope.current === scopeKey) return;
    firstScope.current = scopeKey;
    itemsRef.current.forEach(drop);
    setItems([]);
    setError(null);
  }, [scopeKey, drop]);

  const ids = items.filter((x) => x.status === "done" && x.id).map((x) => x.id!);
  const idsKey = ids.join(",");
  const onChangeRef = React.useRef(onChange);
  React.useEffect(() => {
    onChangeRef.current = onChange;
  });
  const firstIds = React.useRef(true);
  React.useEffect(() => {
    if (firstIds.current) {
      firstIds.current = false;
      return;
    }
    onChangeRef.current?.(idsKey ? idsKey.split(",") : []);
  }, [idsKey]);

  return {
    scope,
    imagesOnly,
    items,
    ids,
    busy: items.some((x) => x.status === "uploading"),
    error,
    add,
    remove,
    clear,
  };
}

/** Wraps the composer: files dropped on it or pasted into it are attached. */
export function AttachmentDropZone({ attachments, disabled, tone = "app", className, children }: { attachments: Attachments; disabled?: boolean; tone?: Tone; className?: string; children: React.ReactNode }) {
  const [over, setOver] = React.useState(false);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  return (
    <div
      className={cn("relative rounded-md", over && TONES[tone].drop, className)}
      onDragEnter={(e) => { if (!disabled && hasFiles(e)) { e.preventDefault(); setOver(true); } }}
      onDragOver={(e) => { if (!disabled && hasFiles(e)) e.preventDefault(); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => {
        setOver(false);
        if (disabled || !e.dataTransfer?.files.length) return;
        e.preventDefault();
        attachments.add(Array.from(e.dataTransfer.files));
      }}
      onPaste={(e) => {
        const files = Array.from(e.clipboardData?.files ?? []);
        // Office apps put text and a picture of it on the clipboard: then paste the text as usual.
        if (disabled || !files.length || Array.from(e.clipboardData.types ?? []).includes("text/plain")) return;
        e.preventDefault();
        attachments.add(files);
      }}
    >
      {children}
      {over ? <p aria-hidden="true" className={cn("pointer-events-none absolute inset-x-0 top-1 text-center text-xs", TONES[tone].meta)}>Drop files to attach</p> : null}
    </div>
  );
}

/** The attach button (opens the file dialog). */
function AttachButton({ attachments, disabled, tone = "app" }: { attachments: Attachments; disabled?: boolean; tone?: Tone }) {
  const input = React.useRef<HTMLInputElement>(null);
  const full = attachments.items.length >= MAX_ATTACHMENTS_PER_MESSAGE;
  return (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={disabled || full}
        aria-label="Attach files"
        title={full ? `Up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message` : "Attach files (max 5 MB each)"}
        className={cn("grid size-8 shrink-0 place-items-center rounded-full border transition-colors focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50", TONES[tone].button)}
      >
        <Paperclip className="size-4" aria-hidden="true" />
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept={attachments.imagesOnly ? "image/*" : anyType(attachments.scope) ? undefined : ACCEPT}
        hidden
        data-testid="attachment-input"
        onChange={(e) => {
          attachments.add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </>
  );
}

/**
 * The attachment control: the attach button, one chip per file (name, size, progress or error, remove) and the error
 * line. State comes from useAttachments({scope, project, onChange}) in the composer, which also reads `ids` and `busy`.
 */
export function AttachmentPicker({ attachments, disabled, tone = "app" }: { attachments: Attachments; disabled?: boolean; tone?: Tone }) {
  const t = TONES[tone];
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <AttachButton attachments={attachments} disabled={disabled} tone={tone} />
        {attachments.items.length ? (
          <ul aria-label="Attachments" className="flex flex-wrap gap-1.5">
            {attachments.items.map((a) => (
              <li key={a.key} className={cn("relative flex max-w-56 items-center gap-2 overflow-hidden rounded-md border py-1 pl-2 pr-1 text-xs", t.chip)}>
                <FileText className={cn("size-3.5 shrink-0", t.meta)} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate" title={a.name}>{a.name}</span>
                  <span className={cn("block text-2xs", a.status === "error" ? t.error : t.meta)}>
                    {a.status === "error" ? a.error : a.status === "uploading" ? `${humanSize(a.size)} · ${Math.round(a.progress * 100)}%` : humanSize(a.size)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => attachments.remove(a.key)}
                  aria-label={`Remove ${a.name}`}
                  className={cn("grid size-6 shrink-0 place-items-center rounded transition-colors focus-visible:outline-2", t.icon)}
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
                {a.status === "uploading" ? (
                  <span role="progressbar" aria-label={`Uploading ${a.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(a.progress * 100)} className={cn("absolute inset-x-0 bottom-0 h-0.5", t.track)}>
                    <span className={cn("block h-full transition-[width] duration-150", t.bar)} style={{ width: `${Math.round(a.progress * 100)}%` }} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {attachments.error ? <p role="alert" className={cn("text-xs", t.error)}>{attachments.error}</p> : null}
    </div>
  );
}

/** A sent message's attachments, as download links. */
export function AttachmentLinks({ items, tone = "app", className }: { items?: Attachment[]; tone?: Tone; className?: string }) {
  if (!items?.length) return null;
  const t = TONES[tone];
  return (
    <ul aria-label="Attached files" className={cn("flex flex-wrap justify-end gap-1.5", className)}>
      {items.map((a) => (
        <li key={a.id}>
          <a href={`/api/attachments/${a.id}`} download={a.name} className={cn("inline-flex max-w-56 items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:underline", t.chip)}>
            <FileText className={cn("size-3.5 shrink-0", t.meta)} aria-hidden="true" />
            <span className="truncate">{a.name}</span>
            <span className={cn("shrink-0 text-2xs", t.meta)}>{humanSize(a.size)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
