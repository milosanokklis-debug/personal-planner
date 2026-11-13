import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { addDocument, getGrant } from "@/lib/documents/store";
import { TokenFailureError } from "@/lib/integrations/errors";
import { ID_RE } from "@/components/documents/parse-doc-id";
import { getFileMeta } from "@/lib/integrations/google/docs";

const DOC_MIME = "application/vnd.google-apps.document";
const SHEET_MIME = "application/vnd.google-apps.spreadsheet";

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
      if (meta.mimeType !== DOC_MIME && meta.mimeType !== SHEET_MIME) {
        rejected.push({ fileId, reason: "not a Google Doc or Sheet" });
        continue;
      }
      added.push(addDocument(db, user.id, { grantId: grant.id, kind: meta.mimeType === SHEET_MIME ? "sheet" : "doc", fileId, title: meta.name, webUrl: meta.webViewLink ?? null }));
    } catch (e) {
      if (e instanceof TokenFailureError) {
        if (added.length === 0) return json({ error: "no grant", needsConnect: true }, 404);
        return json({ added, rejected, needsConnect: true });
      }
      rejected.push({ fileId, reason: "could not read file" });
    }
  }
  return json({ added, rejected });
}
