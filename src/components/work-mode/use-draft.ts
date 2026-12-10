"use client";

import * as React from "react";

const DELAY_MS = 300;
type Draft = string | Record<string, string>;

const blankDraft = (v: Draft) => (typeof v === "string" ? v.trim() === "" : Object.values(v).every((x) => x.trim() === ""));

/**
 * Unsent text kept in localStorage["wm-draft:<key>"] as JSON, one key per input or form, so windows never overwrite
 * each other's other drafts. Two windows editing the same key: the last write wins, and a `storage` event from the
 * other window replaces this window's value for that key (a removed key resets it). The first render and the server
 * render use `initial`; the stored value is read in an effect, unless `initial` is not blank (a prefill wins). Writes
 * are debounced and flushed on pagehide and unmount; a blank value removes the key. Blocked or full storage keeps
 * the draft for this page only.
 */
export function useDraft<T extends Draft>(key: string, initial: T, isBlank: (v: T) => boolean = blankDraft): [T, React.Dispatch<React.SetStateAction<T>>, () => void] {
  const storeKey = `wm-draft:${key}`;
  const [value, setState] = React.useState(initial);
  const first = React.useRef(initial);
  const current = React.useRef(initial);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const dirty = React.useRef(false);
  const blank = React.useRef(isBlank);

  const flush = React.useCallback(() => {
    clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    try {
      if (blank.current(current.current)) localStorage.removeItem(storeKey);
      else localStorage.setItem(storeKey, JSON.stringify(current.current));
    } catch {
      return;
    }
  }, [storeKey]);

  React.useEffect(() => {
    const adopt = (raw: string | null) => {
      let next = first.current;
      if (raw !== null) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (typeof parsed !== typeof next || parsed === null) return;
          next = (typeof next === "string" ? parsed : { ...(next as object), ...(parsed as object) }) as T;
        } catch {
          return;
        }
      }
      clearTimeout(timer.current);
      dirty.current = false;
      current.current = next;
      setState(next);
    };
    if (blank.current(first.current)) {
      try {
        const raw = localStorage.getItem(storeKey);
        if (raw !== null) adopt(raw);
      } catch {
        // blocked storage: nothing to restore
      }
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === storeKey) adopt(e.newValue);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [storeKey, flush]);

  const set = React.useCallback<React.Dispatch<React.SetStateAction<T>>>((next) => {
    current.current = typeof next === "function" ? (next as (v: T) => T)(current.current) : next;
    setState(current.current);
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, DELAY_MS);
  }, [flush]);

  const clear = React.useCallback(() => {
    clearTimeout(timer.current);
    dirty.current = false;
    current.current = first.current;
    setState(first.current);
    try {
      localStorage.removeItem(storeKey);
    } catch {
      return;
    }
  }, [storeKey]);

  return [value, set, clear];
}
