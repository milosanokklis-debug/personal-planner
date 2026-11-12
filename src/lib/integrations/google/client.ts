import { TokenFailureError } from "@/lib/integrations/errors";
import type { Db } from "@/lib/db";
import { fetchWithRetry, HttpError } from "../http";
import { getAccessToken } from "./tokens";

/** Authorized Google request. On a 401 it forces one token refresh and retries once; a second 401 propagates. */
export async function googleFetch(
  db: Db,
  userId: string,
  accountId: string,
  url: URL,
  init: RequestInit = {},
): Promise<Response> {
  const token = async (force?: boolean) => {
    const r = await getAccessToken(db, userId, accountId, force ? { force: true } : {});
    if (!r.ok) throw new TokenFailureError(`google token unavailable: ${r.reason}`, r.reason);
    return r.token;
  };
  const go = (t: string) => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${t}`);
    return fetchWithRetry(url, { ...init, headers });
  };
  const first = await token();
  try {
    return await go(first);
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 401)) throw e;
    return go(await token(true));
  }
}
