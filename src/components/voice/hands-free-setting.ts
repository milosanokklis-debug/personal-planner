export const AUTO_START_KEY = "wm-voice:auto-start";

/** Per-device "start in hands-free when opened from the home screen" switch; false without localStorage (SSR, privacy mode). */
export function readAutoStart(): boolean {
  try {
    return localStorage.getItem(AUTO_START_KEY) === "on";
  } catch {
    return false;
  }
}

export function shouldAutoStart(): boolean {
  if (typeof window === "undefined" || !readAutoStart()) return false;
  return window.matchMedia?.("(display-mode: standalone)").matches ?? false;
}
