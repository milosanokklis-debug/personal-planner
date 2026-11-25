import { NextResponse, type NextRequest } from "next/server";
import { localUserEmail } from "@/lib/auth/local";

const PROTECTED = ["calendar", "todo", "goals", "accounts", "assistant", "memory", "settings", "documents", "ops"];
const MAX_AGE = 30 * 86_400;

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const first = pathname.split("/")[1] ?? "";
  const session = req.cookies.get("session");
  const needsSession = PROTECTED.includes(first);
  // Local single-user mode: the page's own requireUser() resolves the account (or sends to /login if it is missing).
  if (needsSession && !session && !localUserEmail(req.headers.get("host") ?? req.nextUrl.host)) {
    return NextResponse.redirect(new URL("/login", process.env.APP_URL ?? req.nextUrl.origin));
  }
  const res = NextResponse.next();
  // Slide the 30-day expiry (the DB row is extended in getSession).
  if (session && /^[\w-]{43}$/.test(session.value)) {
    res.cookies.set("session", session.value, {
      httpOnly: true,
      sameSite: "lax",
      secure: (process.env.APP_URL ?? "").startsWith("https:"),
      path: "/",
      maxAge: MAX_AGE,
    });
  }
  return res;
}

export const config = {
  matcher: [
    "/calendar", "/calendar/:path*",
    "/todo", "/todo/:path*",
    "/goals", "/goals/:path*",
    "/accounts", "/accounts/:path*",
    "/assistant", "/assistant/:path*",
    "/memory", "/memory/:path*",
    "/settings", "/settings/:path*",
    "/documents", "/documents/:path*",
    "/ops", "/ops/:path*",
  ],
};
