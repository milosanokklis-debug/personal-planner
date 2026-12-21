import { json } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { agentTarget, consoleAttachments } from "@/lib/attachments/store";
import { confirmAgentUpload, consoleAttachmentCaller, machineCaller, uploadAgentImage } from "@/lib/ops/job-attachments";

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

/** ?lane=: an agent's image for its own lane's console (opsctl console attach); service token only. */
export async function POST(req: Request) {
  const db = getDb();
  const c = await machineCaller(req, db, true);
  return c instanceof Response ? c : uploadAgentImage(req, db, c.userId, agentTarget(c.lane!));
}

/** {ids}: confirms the console's images once the hub has the message that names them. */
export async function PUT(req: Request) {
  const db = getDb();
  const c = await machineCaller(req, db, true);
  return c instanceof Response ? c : confirmAgentUpload(req, db, c.userId, agentTarget(c.lane!));
}
