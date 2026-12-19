import { json } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { fileResponse, getConsoleAttachment } from "@/lib/attachments/store";
import { consoleAttachmentCaller } from "@/lib/ops/job-attachments";

type Ctx = { params: Promise<{ id: string }> };

/** ?lane=<lane>&seq=<seq>: one file of that console message, as a download; 404 unless the file belongs to it. */
export async function GET(req: Request, { params }: Ctx) {
  const db = getDb();
  const c = await consoleAttachmentCaller(req, db);
  if (c instanceof Response) return c;
  const a = getConsoleAttachment(db, c.userId, c.messageId, (await params).id);
  return a ? fileResponse(a) : json({ error: "not found" }, 404);
}
