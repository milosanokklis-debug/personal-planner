import { json, readBody } from "@/lib/auth/origin";
import { cancelClaudeLogin, readClaudeLogin, sendClaudeLoginCode, startClaudeLogin, startMcpLogin } from "@/lib/ops/connections";
import { hubFailureResponse } from "@/lib/ops/hub";
import { ownerCheck } from "@/lib/ops/owner-check";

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
