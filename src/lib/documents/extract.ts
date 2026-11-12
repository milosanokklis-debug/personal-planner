import type { Db } from "@/lib/db";

export type DocAgentRequest = { model: "haiku" | "sonnet"; input: string };
export type DocAgentResult = { ok: true; value: unknown } | { ok: false; error: string };
export type DocAgent = (req: DocAgentRequest) => Promise<DocAgentResult>;

export interface ExtractOptions {
  agent: DocAgent;
  now: Date;
  modifiedTime: string | null;
  contentHash: string | null;
}

export type ExtractResult = { ok: true; extractionId: string } | { ok: false; error: string };

// STUB: no real logic yet.
export async function extractDocument(
  _db: Db,
  _userId: string,
  _documentId: string,
  _text: string,
  _opts: ExtractOptions,
): Promise<ExtractResult> {
  return { ok: false, error: "not implemented" };
}
