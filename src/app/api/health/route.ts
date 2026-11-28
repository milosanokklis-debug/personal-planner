/**
 * The container healthcheck (Dockerfile). Outside the Access gate (the proxy skips /api/*) and reveals nothing.
 */
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ ok: true });
}
