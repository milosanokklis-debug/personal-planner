import { TokenFailureError } from "@/lib/integrations/errors";
import type { Db } from "@/lib/db";
import { fetchWithRetry, HttpError } from "../http";
import { getDocsAccessToken } from "./docs-tokens";

const DRIVE = "https://www.googleapis.com/drive/v3/files";
/** Longest exported text we read; one char over the extractor's limit so it can flag "too large". */
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_EXPORT_CHARS = 200_001;

export interface DriveFileMeta {
  name: string;
  mimeType: string;
  modifiedTime: string;
  webViewLink?: string;
}

/** Authorized Drive request. On a 401 it forces one token refresh and retries once. */
async function docsFetch(db: Db, userId: string, accountId: string, url: URL): Promise<Response> {
  const token = async (force?: boolean) => {
    const r = await getDocsAccessToken(db, userId, accountId, force ? { force: true } : {});
    if (!r.ok) throw new TokenFailureError(`docs token unavailable: ${r.reason}`, r.reason === "reauth" ? "no_refresh_token" : r.reason);
    return r.token;
  };
  const go = (t: string) => fetchWithRetry(url, { headers: { authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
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
  url.searchParams.set("fields", "name,mimeType,modifiedTime,webViewLink");
  url.searchParams.set("supportsAllDrives", "true");
  return (await (await docsFetch(db, userId, accountId, url)).json()) as DriveFileMeta;
}

export async function exportText(db: Db, userId: string, accountId: string, fileId: string, mimeType = "text/plain"): Promise<string> {
  const url = new URL(`${DRIVE}/${encodeURIComponent(fileId)}/export?mimeType=${mimeType}`);
  const res = await docsFetch(db, userId, accountId, url);
  const reader = res.body?.getReader();
  if (!reader) return "";
  // UTF-8 is at most 4 bytes per char: stop reading once the cap could be exceeded.
  const maxBytes = MAX_EXPORT_CHARS * 4;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks).toString("utf8").slice(0, MAX_EXPORT_CHARS);
}
