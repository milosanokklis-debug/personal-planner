export const ID_RE = /^[A-Za-z0-9_-]{10,200}$/;

/** Extract the file id from a https://docs.google.com/document/d/<id>/... or /spreadsheets/d/<id>/... link, else null. */
export function parseDocId(input: string): string | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "docs.google.com") return null;
  const m = /^\/(?:document|spreadsheets)\/d\/([^/]+)/.exec(u.pathname);
  return m && ID_RE.test(m[1]) ? m[1] : null;
}
