import { jobChatThread, withJobFooter } from "@/lib/attachments/store";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { validateCoding } from "@/lib/ops/coding";
import { MAX_CONSOLE_TEXT } from "@/lib/ops/console";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { jobImagesFrom, linkJobImages } from "@/lib/ops/job-attachments";

/** A new job {lane, title, description, ..., attachments?}: image uploads go with it, named in a footer of its description. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readBody(req);
  const v = validateCoding(body);
  if (!v.ok) return json({ error: v.error }, 400);
  const db = getDb();
  const files = jobImagesFrom(db, user.id, body.attachments);
  if (files instanceof Response) return files;
  const prompt = withJobFooter(v.value.prompt, files);
  if (prompt.length > MAX_CONSOLE_TEXT) return json({ error: "description and attachment names must be at most 20000 characters" }, 400);
  const r = await withHub((c) => c.createJob({ ...v.value, prompt }));
  if (!r.ok) return hubFailureResponse(r);
  linkJobImages(db, user.id, files, r.value.id, jobChatThread(r.value.id));
  return json(r.value, 201);
}
