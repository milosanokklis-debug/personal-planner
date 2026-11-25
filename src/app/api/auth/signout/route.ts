import { NextResponse, type NextRequest } from "next/server";
import { accessRefusal } from "@/lib/auth/access";
import { cookies } from "next/headers";
import { appRedirect, appUrl } from "@/lib/auth/google";
import { SESSION_COOKIE, hashToken } from "@/lib/auth/session";
import { getDb } from "@/lib/db";

export async function POST(req: NextRequest) {
  const refused = await accessRefusal(req.headers);
  if (refused) return refused;
  if (req.headers.get("origin") !== appUrl().origin) return new NextResponse(null, { status: 403 });
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) getDb().prepare("DELETE FROM auth_sessions WHERE token_hash=?").run(hashToken(token));
  jar.delete(SESSION_COOKIE);
  return NextResponse.redirect(appRedirect("/login"), 303);
}
