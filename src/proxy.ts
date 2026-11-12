import { NextResponse, type NextRequest } from "next/server";

const PROTECTED = ["calendar", "todo", "goals", "accounts", "assistant", "memory", "settings"];

export function proxy(req: NextRequest) {
  const first = req.nextUrl.pathname.split("/")[1] ?? "";
  if (PROTECTED.includes(first) && !req.cookies.get("session")) {
    return NextResponse.redirect(new URL("/login", process.env.APP_URL ?? req.nextUrl.origin));
  }
  return NextResponse.next();
}

export const config = {
  matcher: PROTECTED.flatMap((p) => [`/${p}`, `/${p}/:path*`]),
};
