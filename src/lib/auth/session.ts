export async function getSession(): Promise<null> { return null; }
export async function getCurrentUser(): Promise<{ id: string; email: string } | null> { return { id: "stub", email: "" }; }
export async function createSession(_userId: string, _meta?: { userAgent?: string }): Promise<{ token: string }> { return { token: "" }; }
