import { consoleMessageId, jobChatThread, withConsoleAttachments, withJobFooter } from "@/lib/attachments/store";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { parseAfter, validateConsoleText } from "@/lib/ops/console";
import { getDb } from "@/lib/db";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { jobImagesFrom, linkJobImages } from "@/lib/ops/job-attachments";

type Ctx = { params: Promise<{ id: string }> };

/** A PLAN job's Qualifier chat (hub v3.25), oldest first, owner messages with their files; `after` reads forward from a seq. */
export async function GET(req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const after = parseAfter(new URL(req.url).searchParams.get("after"));
  if (!after.ok) return json({ error: "after must be a seq" }, 400);
  const { id } = await params;
  const r = await withHub((c) => c.jobChat(id, after.value === null ? undefined : { after: after.value }));
  return r.ok ? json(withConsoleAttachments(getDb(), user.id, jobChatThread(id), r.value)) : hubFailureResponse(r);
}

/**
 * The owner's message {text, attachments?} to the job's Qualifier; in needs_answers it answers, in awaiting_approval
 * it rejects. Image uploads are linked to the job and named in a footer of the text (text may be empty then).
 */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readBody(req);
  const db = getDb();
  const files = jobImagesFrom(db, user.id, body.attachments);
  if (files instanceof Response) return files;
  const text = validateConsoleText(withJobFooter(typeof body.text === "string" ? body.text.trim() : "", files));
  if (text === null) return json({ error: "text must be 1 to 20000 characters" }, 400);
  const { id } = await params;
  const r = await withHub((c) => c.postJobChat(id, text), { ownerFrom: req });
  if (!r.ok) return hubFailureResponse(r);
  if (!linkJobImages(db, user.id, files, id, consoleMessageId(jobChatThread(id), r.value.seq))) return json(r.value, 201);
  return json({ ...r.value, attachments: files }, 201);
}
