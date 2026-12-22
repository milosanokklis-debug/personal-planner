"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Console } from "@ops-hub/client";
import { isDetach } from "@/lib/ops/concierge-route";
import type { Lane } from "@/lib/ops/lane";
import { postJson } from "./bits";
import { ConsolePane } from "./console-pane";
import { Composer } from "./transcript";

const NAME = "project console";

/**
 * The project's console (hub v3.76): its own lane terminal, embedded at the top of the project page. Before it is
 * opened a composer shows; the first message opens it and goes to its terminal. A hub without project consoles
 * (404 not_found) shows nothing; a failed load says so.
 */
export function ProjectConsole({ projectId, lane }: { projectId: string; lane: Lane }) {
  const url = `/api/ops/projects/${encodeURIComponent(projectId)}/console`;
  const router = useRouter();
  const [terminal, setTerminal] = React.useState<number | "none" | null>(null);
  const [text, setText] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(url);
        const b = (await res.json().catch(() => ({}))) as Partial<Console> & { error?: string };
        if (!alive) return;
        if (res.ok && typeof b.terminal === "number") setTerminal(b.terminal);
        else if (res.status === 404 && b.error === "no_console") setTerminal("none");
        else if (res.status !== 404) setLoadError(b.error ?? `HTTP ${res.status}`);
      } catch (e) {
        if (alive) setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [url]);

  async function first() {
    const t = text.trim();
    if (!t || sending) return;
    if (isDetach(t)) {
      setText("");
      return router.push("/ops/work-mode/concierge");
    }
    setSending(true);
    setError(null);
    const opened = await postJson<Console>(url);
    const n = opened.ok ? opened.value.terminal : null;
    const sent = typeof n === "number" ? await postJson(`/api/ops/console/${lane}/messages?terminal=${n}`, { text: t }) : null;
    setSending(false);
    if (!opened.ok) return setError(`${opened.error} Your text is still in the box.`);
    if (!sent?.ok) return setError(`${sent ? sent.error : "The hub sent no terminal."} Your text is still in the box.`);
    setTerminal(n);
  }

  if (typeof terminal === "number") return <ConsolePane lane={lane} terminal={terminal} initial={undefined} embedded name={NAME} />;
  if (loadError) return <p role="alert" className="text-sm text-wm-muted">The project console could not load: {loadError}</p>;
  if (terminal !== "none") return null;
  return (
    <section aria-label="Project console" className="wm-console rounded-tile border border-wm-border bg-wm-card px-4 py-3">
      <Composer variant="console" id="project-console-text" label={`Message to the ${NAME}`} mic={`the ${NAME} message`} value={text} onChange={setText}
        onSend={() => void first()} onDetach={() => router.push("/ops/work-mode/concierge")} sending={sending} canSend={text.trim() !== "" && !sending} error={error}
        placeholder="Ask about this project, or tell its console what to do (Enter sends)…" />
    </section>
  );
}
