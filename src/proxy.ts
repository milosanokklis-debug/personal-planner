import { NextResponse, type NextRequest } from "next/server";
export function proxy(_req: NextRequest) { return NextResponse.next(); }
