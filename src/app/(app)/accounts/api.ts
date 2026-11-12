export type ApiResult = { ok: true } | { ok: false; error: string };

/** Same-origin JSON call. Returns the API's error text instead of throwing. */
export async function call(url: string, method: string, body?: unknown): Promise<ApiResult> {
  try {
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.ok) return { ok: true };
    let msg = `Request failed (${res.status})`;
    try {
      const j = (await res.json()) as { error?: unknown };
      if (typeof j.error === "string" && j.error) msg = j.error;
    } catch {
      // keep generic message
    }
    return { ok: false, error: msg };
  } catch {
    return { ok: false, error: "Network error. Try again." };
  }
}
