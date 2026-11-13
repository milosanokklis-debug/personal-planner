import { createHash } from "node:crypto";
import type { Db } from "@/lib/db";
import type { DocAgent } from "./extract";
import { extractDocument } from "./extract";
import { csvToText, readXlsx, sheetToText } from "./sheet";
import { addDocument, updateDocument } from "./store";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export class UploadError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "UploadError";
  }
}

export interface UploadResult {
  documentId: string;
  extractionId?: string;
  unchanged?: boolean;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Parse an uploaded .csv or .xlsx, extract items from its text and keep only the hash. File bytes are never stored. */
export async function handleUpload(
  db: Db,
  userId: string,
  file: { name: string; bytes: Uint8Array },
  opts: { agent: DocAgent; now: Date },
): Promise<UploadResult> {
  const name = file.name;
  const ext = /\.(csv|xlsx)$/i.exec(name)?.[1].toLowerCase();
  if (!ext) throw new UploadError("Only .csv and .xlsx files can be uploaded.");
  if (file.bytes.length === 0) throw new UploadError("That file is empty.");
  if (file.bytes.length > MAX_UPLOAD_BYTES) throw new UploadError("That file is too large (max 5 MB).");
  const buf = Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);

  let text: string;
  if (ext === "xlsx") {
    if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new UploadError("That file is not a valid .xlsx workbook.");
    const r = readXlsx(buf);
    if (!r.ok) throw new UploadError(r.error.length > 5 ? r.error : "Could not read that workbook.");
    text = sheetToText(r.sheets);
  } else {
    text = csvToText(buf.toString("utf8"), name.replace(/\.csv$/i, ""));
  }
  if (!text.trim()) throw new UploadError("That file has no readable content.");

  const contentHash = sha(text);
  const doc = addDocument(db, userId, { kind: "upload", fileId: `upload:${sha(name).slice(0, 16)}`, title: name });
  if (doc.content_hash === contentHash) return { documentId: doc.id, unchanged: true };

  const r = await extractDocument(db, userId, doc.id, text, { agent: opts.agent, now: opts.now, modifiedTime: null, contentHash });
  if (!r.ok) {
    console.error("upload extraction failed:", r.error);
    throw new UploadError("Could not read that file. Please try again later.", 502);
  }
  updateDocument(db, userId, doc.id, { content_hash: contentHash });
  return { documentId: doc.id, extractionId: r.extractionId };
}
