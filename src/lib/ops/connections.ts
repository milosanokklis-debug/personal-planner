import type { Lane } from "@ops-hub/client";
import { withHub } from "./hub";
import { CANVAS_LABEL, LANES } from "./labels";

/** Every device's logins, OAuth connections and personal agents, each with its account and owner fix step (hub contract v3.66, v3.71; person only). */
export const loadConnections = () => withHub((c) => c.connections());

export const testConnections = (t: { lane: Lane; device?: string }) => withHub((c) => c.testConnections(t));

export const askAboutConnection = (device: string, name: string) => withHub((c) => c.connectionHelpmee(device, name));

/** Asks the ops-pc device to open its Canvas sign-in window for `label`, and reads that request (hub v3.75; person only). */
export const startCanvasLogin = (device: string, label: string) => withHub((c) => c.canvasLogin(device, label));

export const readCanvasLogin = (id: string) => withHub((c) => c.pcAgentRequest(id));

/** A sign-in of one device to Claude (hub v3.105) or to a lane's MCP server (v3.107), person only: the PC's link comes to the owner, the owner's one-time code or address goes back. */
export const startClaudeLogin = (device: string) => withHub((c) => c.startClaudeLogin(device));
export const startMcpLogin = (device: string, connection: string) => withHub((c) => c.startMcpLogin(device, connection));
export const readClaudeLogin = (id: string) => withHub((c) => c.claudeLogin(id));
export const sendClaudeLoginCode = (id: string, code: string) => withHub((c) => c.sendClaudeLoginCode(id, code));
export const cancelClaudeLogin = (id: string) => withHub((c) => c.cancelClaudeLogin(id));

/** A credential the owner gives a device (hub v3.110, person only): the hub passes on what the browser sealed to the device's one-time key. */
export const startCredential = (device: string, name: string) => withHub((c) => c.startCredential(device, name));
export const readCredential = (id: string) => withHub((c) => c.credential(id));
export const sendCredential = (id: string, sealed: string) => withHub((c) => c.sendCredential(id, sealed));
export const cancelCredential = (id: string) => withHub((c) => c.cancelCredential(id));

const ref = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= 200;

/** A re-test body: {lane, device?}, or an error. */
export function testBody(b: Record<string, unknown>): { ok: true; value: { lane: Lane; device?: string } } | { ok: false; error: string } {
  if (!LANES.includes(b.lane as Lane)) return { ok: false, error: "lane must be personal, work or hub" };
  if (b.device !== undefined && !ref(b.device)) return { ok: false, error: "device must be a device id or name" };
  return { ok: true, value: b.device === undefined ? { lane: b.lane as Lane } : { lane: b.lane as Lane, device: b.device as string } };
}

/** Sealed text starts with an uncompressed P-256 point, so typed text is not it. */
const SEALED = /^B[A-Za-z0-9+/]{127,11998}={0,2}$/;

/** A credential body with exactly the fields of one of its three forms, or null. */
export function credentialBody(b: Record<string, unknown>): { device: string; name: string } | { id: string; sealed: string } | { id: string; cancel: true } | null {
  const { device, name, id, sealed, cancel } = b;
  if (Object.keys(b).length !== 2) return null;
  if (ref(device) && ref(name)) return { device, name };
  if (!ref(id)) return null;
  if (typeof sealed === "string" && SEALED.test(sealed)) return { id, sealed };
  return cancel === true ? { id, cancel } : null;
}

/** An Ask me body: {device, name}. */
export const helpmeeBody = (b: Record<string, unknown>) => ref(b.device) && ref(b.name);

/** A Canvas sign-in body: {device, label}. */
export const canvasLoginBody = (b: Record<string, unknown>) => ref(b.device) && typeof b.label === "string" && CANVAS_LABEL.test(b.label);
