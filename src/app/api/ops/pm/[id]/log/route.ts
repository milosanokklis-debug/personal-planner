export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) { void [req, ctx]; return Response.json({}, { status: 501 }); }
