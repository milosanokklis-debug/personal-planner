/** Attachment rules shared by the browser and the server (no Node imports). */

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
export const MAX_NAME = 120;

export type AttachmentScope = "concierge" | "personal" | "project" | "console";
/** Only the concierge keeps the type allowlist; Work mode scopes take any file type. */
export const anyType = (scope: AttachmentScope) => scope !== "concierge";
/** `caption`: only an agent's image has one (saveAgentImage). */
export type Attachment = { id: string; name: string; size: number; mime: string; caption?: string | null };

/** Allowed extensions and the Content-Type each is stored and served with. */
export const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
export const ACCEPT = Object.keys(MIME_BY_EXT).map((e) => `.${e}`).join(",");
export const TYPE_ERROR = "Only images (PNG, JPG, GIF, WebP), PDF, TXT, MD, CSV, JSON, XLSX and DOCX files can be attached.";
export const IMAGE_EXTS = Object.keys(MIME_BY_EXT).filter((e) => MIME_BY_EXT[e].startsWith("image/"));
export const IMAGE_ONLY_ERROR = "Only images (PNG, JPG, GIF, WebP) can be attached to a job.";
/** What an agent may attach to its reply, by the bytes: the extension each is stored with. */
export const AGENT_IMAGE_EXTS = ["png", "jpg", "webp"];
export const AGENT_TYPE_ERROR = "Only PNG, JPEG and WebP images can be attached.";
export const MAX_CAPTION = 300;
/** Agent images per console lane or job in 24 hours. */
export const MAX_AGENT_IMAGES_PER_DAY = 100;
export const SIZE_ERROR = "That file is too large (max 5 MB).";

const ID = /^[a-f0-9]{32}$/;
export const isAttachmentId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

/** Lowercased extension of a file name, or "". */
export const extOf = (name: string) => /\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1].toLowerCase() ?? "";

/** Control, zero-width and bidi characters. */
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;

/** A safe display/download name: no path parts, control or bidi characters, reserved characters or "..". */
export function sanitizeName(raw: string): string {
  let n = String(raw ?? "").normalize("NFC");
  n = n.split(/[\\/]/).pop() ?? "";
  n = n.replace(UNPRINTABLE, "");
  n = n.replace(/[<>:"|?*]/g, "").replace(/\.{2,}/g, ".").replace(/\s+/g, " ").trim();
  n = n.replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
  const chars = Array.from(n);
  if (chars.length > MAX_NAME) {
    const ext = extOf(n);
    const tail = ext ? `.${ext}` : "";
    n = chars.slice(0, MAX_NAME - tail.length).join("").trimEnd() + tail;
  }
  return n || "file";
}

/** An agent image's caption as one line of plain text, or null when nothing is left. */
export const cleanCaption = (raw: string): string | null => raw.replace(/\s+/g, " ").replace(UNPRINTABLE, "").trim() || null;

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

/** The browser-side check before uploading: null when fine, else the message to show. `imagesOnly`: job references. */
export function clientCheck(file: { name: string; size: number }, scope: AttachmentScope = "concierge", imagesOnly = false): string | null {
  const name = sanitizeName(file.name);
  if (imagesOnly && !IMAGE_EXTS.includes(extOf(name))) return `"${name}" can't be attached. ${IMAGE_ONLY_ERROR}`;
  if (!anyType(scope) && !MIME_BY_EXT[extOf(name)]) return `"${name}" can't be attached. ${TYPE_ERROR}`;
  if (file.size === 0) return `"${name}" is empty.`;
  if (file.size > MAX_ATTACHMENT_BYTES) return `"${name}" is too large (max 5 MB).`;
  return null;
}

/** Ids from a request body: undefined → [], else a list of up to 10 distinct attachment ids. */
export function validateAttachmentIds(v: unknown): { ok: true; ids: string[] } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, ids: [] };
  if (!Array.isArray(v) || !v.every(isAttachmentId)) return { ok: false, error: "attachments must be a list of attachment ids" };
  const ids = [...new Set(v as string[])];
  if (ids.length > MAX_ATTACHMENTS_PER_MESSAGE) return { ok: false, error: `at most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message` };
  return { ok: true, ids };
}

const IMAGE_LINES = /(?:(?:^|\n)\[image:[a-f0-9]{32}\])+\s*$/;
/** A hub text whose last lines are `[image:<id>]` (opsctl console attach, opsctl job attach): the text without them, and the ids. */
export function splitImages(text: string): { text: string; ids: string[] } {
  const lines = IMAGE_LINES.exec(text);
  if (!lines) return { text, ids: [] };
  return { text: text.slice(0, lines.index), ids: Array.from(lines[0].matchAll(/[a-f0-9]{32}/g), (m) => m[0]).slice(0, MAX_ATTACHMENTS_PER_MESSAGE) };
}

/** RFC 6266/5987 Content-Disposition: always a download, with an ASCII fallback and the UTF-8 name. */
export function disposition(name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\%;]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
