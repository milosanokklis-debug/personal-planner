/**
 * Local single-user mode (owner, 2026-11-25): the container is published on 127.0.0.1 only, so on localhost the
 * planner opens without Google login as the one account LOCAL_USER_EMAIL names. It is on only while APP_URL is a
 * loopback address, so moving APP_URL to a real hostname brings Google login back. No imports: the proxy uses it too.
 */
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

export function localUserEmail(): string | null {
  const email = process.env.LOCAL_USER_EMAIL?.trim().toLowerCase();
  if (!email) return null;
  try {
    return LOOPBACK.includes(new URL(process.env.APP_URL || "http://localhost:3000").hostname) ? email : null;
  } catch {
    return null;
  }
}
