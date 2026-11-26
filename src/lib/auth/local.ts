// Local single-user mode (docs/ops-web.md): no Google login, only for a loopback APP_URL and request Host.
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

const isLoopback = (hostname: string) => LOOPBACK.includes(hostname.toLowerCase());

/** True when a Host header names this machine (localhost, 127.0.0.1, [::1]), with or without a port. */
export function isLoopbackHost(host: string | null): boolean {
  if (!host || /[@/?#\\\s]/.test(host)) return false;
  try {
    return isLoopback(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

/** The local account's email, or null. host: the request's Host header; a tunnel or proxy sends its own name. */
export function localUserEmail(host: string | null): string | null {
  const email = process.env.LOCAL_USER_EMAIL?.trim().toLowerCase();
  const app = process.env.APP_URL?.trim();
  if (!email || !app || !host) return null;
  try {
    return isLoopback(new URL(app).hostname) && isLoopback(new URL(`http://${host}`).hostname) ? email : null;
  } catch {
    return null;
  }
}
