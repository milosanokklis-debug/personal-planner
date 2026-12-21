const MAX_SENTENCES = 3;
const MAX_CHARS = 300;

/**
 * A reply cut down for reading aloud: no code blocks, tables, headings, markdown marks, URLs, UUIDs or hex ids of 7+
 * characters; at most 3 sentences and about 300 characters. The full reply stays on screen.
 */
export function toSpoken(text: string): string {
  const sentences = plainSentences(text);
  let out = "";
  for (const s of sentences.slice(0, MAX_SENTENCES)) {
    if (out && out.length + s.length + 1 > MAX_CHARS) break;
    out = out ? `${out} ${s}` : s;
  }
  return out.length > MAX_CHARS ? `${out.slice(0, out.lastIndexOf(" ", MAX_CHARS)).trimEnd()}…` : out;
}

/** The reply as clean plain sentences (same cleaning as `toSpoken`, no cap). */
export function plainSentences(text: string): string[] {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .split("\n")
    .filter((l) => !l.trim().startsWith("|"))
    .map((l) => (/^\s*#{1,6}\s/.test(l) ? "" : l.replace(/^\s*(?:[-*+]|\d+[.)]|>)\s+/, "")))
    .join(" ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+|\b[\w-]+(?:\.[\w-]+)+\/\S*/g, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "")
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/gi, "")
    .replace(/[`*#|~]/g, "")
    .replace(/_/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return plain.match(/.+?(?:[.!?]+(?=\s|$)|$)/g)?.map((s) => s.trim()).filter((s) => /\w/.test(s)) ?? [];
}
