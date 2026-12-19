import { json } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { consoleAttachments } from "@/lib/attachments/store";
import { consoleAttachmentCaller } from "@/lib/ops/job-attachments";

/**
 * ?lane=<lane>&seq=<seq>: the files of that console owner message, [{id, name, mime, size, sha256}] (the opsctl console); 404 when it has
 * none, so a caller cannot tell another lane's message from an empty one.
 */
export async function GET(req: Request) {
  const db = getDb();
  const c = await consoleAttachmentCaller(req, db);
  if (c instanceof Response) return c;
  const files = consoleAttachments(db, c.userId, c.messageId);
  return files.length ? Response.json(files, { headers: { "cache-control": "private, no-store" } }) : json({ error: "not found" }, 404);
}
