import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { cancelClaudeLogin, readClaudeLogin, sendClaudeLoginCode, startClaudeLogin, startMcpLogin } from "@/lib/ops/connections";
import { hubFailureResponse } from "@/lib/ops/hub";
import { opsOwnerId } from "@/lib/ops/owner";

async function ownerCheck(req: Request): Promise<Response | null> {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return user.id === opsOwnerId(getDb()) ? null : json({ error: "owner_only" }, 403);
}

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;

/** Body {device} starts a Claude sign-in on that PC, {device, connection} one to that MCP server; {id, code} sends the code or address the owner pasted, {id, cancel: true} ends it. */
export async function POST(req: Request) {
  const denied = await ownerCheck(req);
  if (denied) return denied;
  const b = await readBody(req);
  const r = text(b.device, 200) && b.connection === undefined ? await startClaudeLogin(b.device)
    : text(b.device, 200) && text(b.connection, 200) ? await startMcpLogin(b.device, b.connection)
    : text(b.id, 200) && text(b.code, 4000) ? await sendClaudeLoginCode(b.id, b.code.trim())
    : text(b.id, 200) && b.cancel === true ? await cancelClaudeLogin(b.id)
    : null;
  if (!r) return json({ error: "device (with a connection name for an MCP server), or id with a code or cancel, is required" }, 400);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** ?id=: the state of a sign-in. */
export async function GET(req: Request) {
  const denied = await ownerCheck(req);
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("id");
  if (!text(id, 200)) return json({ error: "id is required" }, 400);
  const r = await readClaudeLogin(id);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
