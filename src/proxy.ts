import { NextResponse, type NextRequest } from "next/server";
import { accessGate, localEmailFor } from "@/lib/auth/access";
import { appUrl } from "@/lib/auth/google";
import { isPlannerApi, isPlannerPage, plannerEnabled } from "@/lib/planner-flag";

const PROTECTED = ["calendar", "todo", "goals", "accounts", "assistant", "memory", "settings", "documents", "ops", "life"];
const MAX_AGE = 30 * 86_400;

const ACCESS_EXEMPT = [
  // Signed by the hub with REPLAN_SECRET; it cannot pass Access.
  "/api/ops/replan",
  // Static public files the phone may fetch without the Access cookie while installing.
  "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/apple-icon.png",
];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // Cloudflare Access, when configured: every request but local mode needs a valid JWT for an allowed email.
  const gate = ACCESS_EXEMPT.includes(pathname) ? null : await accessGate(req.headers);
  if (gate?.kind === "denied") {
    return pathname.startsWith("/api/")
      ? NextResponse.json({ error: "forbidden" }, { status: 403 })
      : new NextResponse("Forbidden: sign in through Cloudflare Access.", { status: 403, headers: { "content-type": "text/plain" } });
  }
  if (isPlannerApi(pathname)) return plannerEnabled() ? NextResponse.next() : NextResponse.json({ error: "not_found" }, { status: 404 });
  if (isPlannerPage(pathname) && !plannerEnabled()) {
    return NextResponse.redirect(new URL("/ops/work-mode", process.env.APP_URL ?? req.nextUrl.origin));
  }
  const first = pathname.split("/")[1] ?? "";
  const session = req.cookies.get("session");
  const needsSession = PROTECTED.includes(first);
  // Local single-user mode: the page's own requireUser() resolves the account (or sends to /login if it is missing).
  if (needsSession && !session && gate?.kind !== "ok" && !localEmailFor({ get: (n) => (n === "host" ? (req.headers.get("host") ?? req.nextUrl.host) : req.headers.get(n)) })) {
    return NextResponse.redirect(new URL("/login", process.env.APP_URL ?? req.nextUrl.origin));
  }
  const res = NextResponse.next();
  // Slide the 30-day expiry (the DB row is extended in getSession).
  if (session && /^[\w-]{43}$/.test(session.value)) {
    res.cookies.set("session", session.value, {
      httpOnly: true,
      sameSite: "lax",
      secure: appUrl().protocol === "https:",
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
    "/life", "/life/:path*",
    "/api/planner", "/api/planner/:path*",
    "/api/todos", "/api/todos/:path*",
    "/api/goals", "/api/goals/:path*",
    "/api/priorities", "/api/priorities/:path*",
    "/api/questions", "/api/questions/:path*",
    "/api/documents", "/api/documents/:path*",
    "/api/assistant", "/api/assistant/:path*",
    "/api/wizard", "/api/wizard/:path*",
    "/api/integrations", "/api/integrations/:path*",
    "/api/runs", "/api/runs/:path*",
    // Every other page, for the Access gate (a no-op when Access is not configured). APIs check it in requireApiUser.
    "/((?!api/|_next/static|_next/image|favicon.ico|icon.svg|2fa(?:/|$)).*)",
  ],
};
