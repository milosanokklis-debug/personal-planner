"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { formatIn } from "@/lib/ops/zone";
import { BODY, H1, H2, LABEL, postJson } from "./bits";
import { WmInput } from "./controls";
import { useNow, useZone } from "./display";

/** The user's own Work Mode settings. */
export function SettingsPane({ zones }: { zones: string[] }) {
  return (
    <section aria-labelledby="settings-title" className="h-full overflow-y-auto">
      <header className="flex min-h-12 items-center border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="settings-title" className={H1}>Settings</h1>
      </header>
      <div className={`grid max-w-3xl gap-6 px-4 py-6 md:px-6 ${BODY}`}>
        <section aria-labelledby="times-title" className="grid gap-3">
          <h2 id="times-title" className={H2}>Times</h2>
          <TimeZoneField zones={zones} />
          <p className="text-[13px] leading-5 text-wm-muted">Schedules, quiet hours and the daily summary keep the hub&apos;s own time zone.</p>
        </section>
      </div>
    </section>
  );
}

const nameOf = (zone: string) => zone.replaceAll("_", " ");
const REFUSED: Record<string, string> = {
  invalid: "the planner does not know this time zone.",
  "prefs-corrupt": "your saved settings are damaged and were left as they are.",
};

/** A combobox with a list popup: https://www.w3.org/WAI/ARIA/apg/patterns/combobox/ */
function TimeZoneField({ zones }: { zones: string[] }) {
  const router = useRouter();
  const now = useNow();
  const id = React.useId();
  const fromServer = useZone();
  const [picked, setPicked] = React.useState<string | null>(null);
  const zone = picked ?? fromServer;
  /** What the user types; null while the field shows the saved zone. */
  const [query, setQuery] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const [saving, setSaving] = React.useState(false);
  const [result, setResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  const list = React.useRef<HTMLUListElement>(null);

  const matches = query === null ? zones : zones.filter((z) => nameOf(z).toLowerCase().includes(nameOf(query.trim()).toLowerCase()));
  const show = () => {
    if (open) return;
    setOpen(true);
    setActive(zones.indexOf(zone));
  };
  const close = () => {
    setOpen(false);
    setQuery(null);
  };
  React.useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  const save = async (next: string) => {
    if (saving) return;
    close();
    setSaving(true);
    setResult(null);
    const r = await postJson("/api/ops/display-zone", { timeZone: next }, "PUT");
    setSaving(false);
    if (!r.ok) return setResult({ ok: false, text: `${nameOf(next)} was not saved: ${REFUSED[r.code ?? ""] ?? r.error}` });
    setPicked(next);
    setResult({ ok: true, text: `Saved. Work Mode now shows times in ${nameOf(next)}.` });
    router.refresh();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) show();
      else if (matches.length) setActive((active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (matches[active]) void save(matches[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      close();
    }
  };

  const failed = result?.ok === false;
  return (
    <div className="grid max-w-md gap-1.5">
      <label htmlFor={id} className={LABEL}>Time zone</label>
      <div className="relative">
        <WmInput id={id} type="text" role="combobox" autoComplete="off" spellCheck={false} translate="no" className="w-full"
          aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && matches[active] ? `${id}-${active}` : undefined}
          aria-describedby={failed ? `${id}-now ${id}-error` : `${id}-now`} aria-busy={saving || undefined} invalid={failed}
          value={query ?? nameOf(zone)} onClick={show} onKeyDown={onKeyDown} onBlur={close} onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }} />
        {open ? (
          <div className="absolute inset-x-0 top-full z-20 mt-1 rounded-tile border border-wm-border-strong bg-wm-panel">
            {matches.length ? null : <p className="px-3 py-2 text-[13px] text-wm-muted">No time zone matches.</p>}
            <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Time zones" className="max-h-72 overflow-y-auto">
              {matches.map((z, i) => (
                // The input keeps the focus, so the press must not take it.
                <li key={z} id={`${id}-${i}`} role="option" aria-selected={z === zone} translate="no" onMouseDown={(e) => e.preventDefault()} onClick={() => void save(z)}
                  className={`flex min-h-11 cursor-pointer items-center px-3 text-[13px] leading-5 hover:bg-wm-card md:min-h-8 ${i === active ? "bg-wm-card-2 outline-2 -outline-offset-2 outline-wm-blue" : ""} ${z === zone ? "font-semibold text-wm-lane" : "text-wm-text"}`}>
                  {nameOf(z)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <p id={`${id}-now`} className="text-[13px] leading-5 text-wm-muted">It is now {formatIn(zone, now, "long", true)} there.</p>
      <p role="status" className="text-[13px] leading-5 text-wm-green empty:hidden">{saving ? "Saving…" : result?.ok ? result.text : null}</p>
      {failed ? <p id={`${id}-error`} role="alert" className="text-[13px] leading-5 break-words text-wm-red">{result.text}</p> : null}
    </div>
  );
}
