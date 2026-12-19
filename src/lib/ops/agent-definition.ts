const REPO = "milosanokklis-debug/ops-controller";

export type AgentDefinition = { text: string; tools: string[]; model: string | null };

/** The definition file on GitHub, for a link (always shown, also when the fetch fails). */
export const definitionHref = (path: string) => `https://github.com/${REPO}/blob/main/${path}`;

/** A personal agent's code folder in ops-qol-agents (`src/<id>`), for agents with no definition file. */
export const sourceHref = (id: string) => `https://github.com/milosanokklis-debug/ops-qol-agents/tree/main/src/${id}`;

const COMMA_OUTSIDE_PARENS = /,(?![^()]*\))/;

function parse(text: string): AgentDefinition {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
  const field = (k: string) => new RegExp(`^${k}:[ \\t]*(.*)$`, "m").exec(fm)?.[1].trim() || null;
  const tools = (field("tools") ?? "").split(COMMA_OUTSIDE_PARENS).map((t) => t.trim()).filter(Boolean);
  return { text, tools, model: field("model") };
}

/** Server only: the agent's file from ops-controller main, cached an hour; null when it cannot be read. */
export async function loadDefinition(path: string): Promise<AgentDefinition | null> {
  const url = `https://raw.githubusercontent.com/${REPO}/main/${path}`;
  try {
    const res = await fetch(url, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(5000) });
    if (res.ok) return parse(await res.text());
    console.warn(`agent definition ${path}: GitHub answered ${res.status}`);
  } catch (e) {
    console.warn(`agent definition ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return null;
}
