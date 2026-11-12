import { TokenFailureError } from "@/lib/integrations/errors";
import type { Db } from "@/lib/db";
import { fetchWithRetry, HttpError } from "../http";
import { getDocsAccessToken } from "./docs-tokens";

const DRIVE = "https://www.googleapis.com/drive/v3/files";
/** Longest exported text we read; one char over the extractor's limit so it can flag "too large". */
const MAX_EXPORT_CHARS = 200_001;

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  webViewLink?: string;
}

/** Authorized Drive request. On a 401 it forces one token refresh and retries once. */
export async function docsFetch(db: Db, userId: string, accountId: string, url: URL): Promise<Response> {
  const token = async (force?: boolean) => {
    const r = await getDocsAccessToken(db, userId, accountId, force ? { force: true } : {});
    if (!r.ok) throw new TokenFailureError(`docs token unavailable: ${r.reason}`, r.reason);
    return r.token;
  };
  const go = (t: string) => fetchWithRetry(url, { headers: { authorization: `Bearer ${t}` } });
  const first = await token();
  try {
    return await go(first);
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 401)) throw e;
    return go(await token(true));
  }
}

export async function getFileMeta(db: Db, userId: string, accountId: string, fileId: string): Promise<DriveFileMeta> {
  const url = new URL(`${DRIVE}/${encodeURIComponent(fileId)}`);
  url.searchParams.set("fields", "id,name,mimeType,modifiedTime,webViewLink");
  url.searchParams.set("supportsAllDrives", "true");
  return (await (await docsFetch(db, userId, accountId, url)).json()) as DriveFileMeta;
}

export async function exportText(db: Db, userId: string, accountId: string, fileId: string): Promise<string> {
  const url = new URL(`${DRIVE}/${encodeURIComponent(fileId)}/export?mimeType=text/plain`);
  const text = await (await docsFetch(db, userId, accountId, url)).text();
  return text.slice(0, MAX_EXPORT_CHARS);
}
