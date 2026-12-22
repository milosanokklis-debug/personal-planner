import { getDb } from "@/lib/db";
import { jobAttachments, jobChatThread } from "@/lib/attachments/store";
import { confirmAgentUpload, jobAttachmentCaller, uploadAgentImage } from "@/lib/ops/job-attachments";

/** ?job=<hub job id>: the files the concierge gave that job, [{id, name, mime, size, sha256}] (the opsctl listener). */
export async function GET(req: Request) {
  const db = getDb();
  const c = await jobAttachmentCaller(req, db);
  if (c instanceof Response) return c;
  return Response.json(jobAttachments(db, c.userId, c.jobId), { headers: { "cache-control": "private, no-store" } });
}

/** ?job=&lane=: an agent's image for its own job's page (opsctl job attach); service token only. */
export async function POST(req: Request) {
  const db = getDb();
  const c = await jobAttachmentCaller(req, db, true);
  return c instanceof Response ? c : uploadAgentImage(req, db, c.userId, jobChatThread(c.jobId));
}

/** {ids}: confirms the job's images once the hub has the message that names them. */
export async function PUT(req: Request) {
  const db = getDb();
  const c = await jobAttachmentCaller(req, db, true);
  return c instanceof Response ? c : confirmAgentUpload(req, db, c.userId, jobChatThread(c.jobId));
}
