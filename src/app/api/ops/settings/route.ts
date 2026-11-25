import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { saveSpeechEngine, speechEngineOf, validateSettings } from "@/lib/ops/settings";

/** {hub: the hub's Settings, speech_engine: the local choice or null}. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await withHub((c) => c.getSettings());
  if (!r.ok) return hubFailureResponse(r);
  return json({ hub: r.value, speech_engine: speechEngineOf(getDb(), user.id) });
}

/** Any subset of the editable hub fields (sent with PUT /v1/settings) and speech_engine (kept here). 400 {error, field}. */
export async function PUT(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateSettings(await readBody(req));
  if (!v.ok) return json({ error: "invalid", field: v.field }, 400);
  const r = await withHub((c) => (Object.keys(v.hub).length ? c.putSettings(v.hub) : c.getSettings()));
  if (!r.ok) return hubFailureResponse(r);
  const db = getDb();
  if (v.speech !== undefined) saveSpeechEngine(db, user.id, v.speech);
  return json({ hub: r.value, speech_engine: speechEngineOf(db, user.id) });
}
