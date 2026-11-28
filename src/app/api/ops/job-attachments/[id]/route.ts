import { json } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { fileResponse, getJobAttachment } from "@/lib/attachments/store";
import { jobAttachmentCaller } from "@/lib/ops/job-attachments";

type Ctx = { params: Promise<{ id: string }> };

/** ?job=<hub job id>: one of that job's files, as a download; 404 unless the file is linked to the job. */
export async function GET(req: Request, { params }: Ctx) {
  const db = getDb();
  const c = await jobAttachmentCaller(req, db);
  if (c instanceof Response) return c;
  const a = getJobAttachment(db, c.userId, c.jobId, (await params).id);
  return a ? fileResponse(a) : json({ error: "not found" }, 404);
}
