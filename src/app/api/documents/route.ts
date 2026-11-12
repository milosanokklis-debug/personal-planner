import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { addDocument, getGrant, listDocuments } from "@/lib/documents/store";
import { TokenFailureError } from "@/lib/integrations/errors";
import { getFileMeta } from "@/lib/integrations/google/docs";

const ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
const DOC_MIME = "application/vnd.google-apps.document";

export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return json({ documents: listDocuments(getDb(), user.id) });
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { accountId, fileIds } = await readBody(req);
  if (
    typeof accountId !== "string" ||
    !Array.isArray(fileIds) ||
    fileIds.length < 1 ||
    fileIds.length > 20 ||
    !fileIds.every((f) => typeof f === "string" && ID_RE.test(f))
  ) {
    return json({ error: "invalid input" }, 400);
  }
  const db = getDb();
  const grant = getGrant(db, user.id, accountId);
  if (!grant) return json({ error: "no grant", needsConnect: true }, 404);

  const added: unknown[] = [];
  const rejected: { fileId: string; reason: string }[] = [];
  for (const fileId of fileIds as string[]) {
    try {
      const meta = await getFileMeta(db, user.id, accountId, fileId);
      if (meta.mimeType !== DOC_MIME) {
        rejected.push({ fileId, reason: "not a Google Doc" });
        continue;
      }
      added.push(addDocument(db, user.id, { grantId: grant.id, fileId, title: meta.name, webUrl: meta.webViewLink ?? null }));
    } catch (e) {
      if (e instanceof TokenFailureError) return json({ error: "no grant", needsConnect: true }, 404);
      rejected.push({ fileId, reason: "could not read file" });
    }
  }
  return json({ added, rejected });
}
