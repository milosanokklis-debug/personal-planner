import type { Lane } from "@ops-hub/client";
import { serviceClientLanes, verifyServiceToken } from "@/lib/auth/access";
import { requireApiUser } from "@/lib/auth/session";
import type { Db } from "@/lib/db";
import { type Attachment, validateAttachmentIds } from "@/lib/attachments/shared";
import { AttachmentError, agentImages, confirmAgentImages, consoleMessageId, isJobId, jobChatThread, jobImages, linkToJob, saveAgentImage } from "@/lib/attachments/store";
import { attachmentJson, readUpload } from "@/lib/attachments/upload";
import { readBody } from "@/lib/auth/origin";
import { loadJob } from "./jobs";
import { parseLane } from "./lane";
import { opsOwnerId } from "./owner";
import type { JobView } from "./work-mode-board";

const notFound = () => Response.json({ error: "not found" }, { status: 404 });

/**
 * Who calls a machine route (/api/ops/job-attachments, /api/ops/console-attachments): the opsctl listener with an
 * allowlisted Access service token (ACCESS_SERVICE_CLIENT_IDS), acting for the ops owner, or the signed-in owner.
 * A service token must name its ?lane=, and a client id bound in ACCESS_SERVICE_CLIENT_LANES only a lane of its list
 * (else 404). Returns the user id and the named lane (null: the owner named none), or the refusal.
 * `machineOnly` (the agent image routes): the signed-in owner is refused too.
 */
export async function machineCaller(req: Request, db: Db, machineOnly = false): Promise<{ userId: string; lane: Lane | null } | Response> {
  const client = await verifyServiceToken(req.headers);
  let userId: string | null;
  if (client) {
    userId = opsOwnerId(db);
    if (!userId) return Response.json({ error: "no ops owner" }, { status: 404 });
  } else if (machineOnly) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  } else {
    const user = await requireApiUser();
    if (user instanceof Response) return user;
    userId = user.id;
  }
  const raw = new URL(req.url).searchParams.get("lane");
  const lane = parseLane(raw);
  if ((client || raw !== null) && !lane) return Response.json({ error: "lane must be personal, work or hub" }, { status: 400 });
  const bound = client ? serviceClientLanes(client) : null;
  if (bound && !(lane && bound.includes(lane))) return notFound();
  return { userId, lane };
}

/**
 * machineCaller for /api/ops/job-attachments?job=<id>: when a lane is named, the hub's job must be in it. A mismatch,
 * an unknown job or a hub error is 404, so another lane learns nothing.
 * Hub reads, only when a lane is named: one GET /jobs/<id> (one hub D1 row) per list and per file download. opsctl
 * downloads at most 20 files (attachments.py MAX_FILES), so at most 21 per agent start that has files: about 20
 * such starts a day is under 450 rows. opsctl job attach adds one per image and one per confirm: 50 a day is about 100.
 */
export async function jobAttachmentCaller(req: Request, db: Db, machineOnly = false): Promise<{ userId: string; jobId: string } | Response> {
  const c = await machineCaller(req, db, machineOnly);
  if (c instanceof Response) return c;
  const jobId = new URL(req.url).searchParams.get("job");
  if (!isJobId(jobId)) return Response.json({ error: "job must be a job id" }, { status: 400 });
  if (c.lane) {
    const job = await loadJob(jobId);
    if (!job.ok || job.value.lane !== c.lane) return notFound();
  }
  return { userId: c.userId, jobId };
}

/**
 * machineCaller for /api/ops/console-attachments?lane=<lane>&seq=<seq>: the console message id "<lane>:<seq>" is built
 * from the checked lane, so a caller only ever reaches messages of the lane it may name.
 */
export async function consoleAttachmentCaller(req: Request, db: Db): Promise<{ userId: string; messageId: string } | Response> {
  const c = await machineCaller(req, db);
  if (c instanceof Response) return c;
  const seq = new URL(req.url).searchParams.get("seq");
  if (!c.lane || !seq || !/^\d{1,15}$/.test(seq)) return Response.json({ error: "lane and seq are required" }, { status: 400 });
  return { userId: c.userId, messageId: consoleMessageId(c.lane, Number(seq)) };
}

/** The job view with the images its progress entries and questions name. */
export function withJobImages(db: Db, userId: string, job: JobView): JobView {
  const withImages = <T extends { imageIds?: string[] }>(x: T) =>
    (x.imageIds ? { ...x, images: agentImages(db, userId, jobChatThread(job.id), x.imageIds) } : x);
  return { ...job, progress: job.progress.map(withImages), questions: job.questions.map(withImages) };
}

/** Multipart {file, caption?}: stores an agent's image for `target` ("console:<lane>", "job:<job id>") and answers {id}. */
export async function uploadAgentImage(req: Request, db: Db, userId: string, target: string): Promise<Response> {
  const up = await readUpload(req);
  if (up instanceof Response) return up;
  const caption = up.form.get("caption");
  return attachmentJson(() => ({ id: saveAgentImage(db, userId, { ...up, caption: typeof caption === "string" ? caption : null }, target).id }));
}

/** {ids}: marks the target's images as sent once the hub has the message that names them. */
export async function confirmAgentUpload(req: Request, db: Db, userId: string, target: string): Promise<Response> {
  const ids = validateAttachmentIds((await readBody(req)).ids);
  if (!ids.ok || !ids.ids.length) return Response.json({ error: "ids must be a list of 1 to 10 attachment ids" }, { status: 400 });
  return attachmentJson(() => {
    confirmAgentImages(db, userId, ids.ids, target);
    return { ok: true };
  });
}

/** A request body's `attachments` for a new job or a job chat message: the owner's unsent image uploads, or the refusal. */
export function jobImagesFrom(db: Db, userId: string, v: unknown): Attachment[] | Response {
  const ids = validateAttachmentIds(v);
  if (!ids.ok) return Response.json({ error: ids.error }, { status: 400 });
  try {
    return jobImages(db, userId, ids.ids);
  } catch (e) {
    if (e instanceof AttachmentError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

/** linkToJob once the hub has the job or message: true when files were linked; a failure is logged (the hub call already happened). */
export function linkJobImages(db: Db, userId: string, files: Attachment[], jobId: string, messageId: string): boolean {
  if (!files.length) return false;
  try {
    linkToJob(db, userId, files.map((f) => f.id), jobId, messageId);
    return true;
  } catch (e) {
    console.error(`job ${jobId}: linking attachments failed: ${e instanceof Error ? e.message : e}`);
    return false;
  }
}
