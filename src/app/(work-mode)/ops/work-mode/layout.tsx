import { Archivo, Martian_Mono } from "next/font/google";
import { DisplayProvider } from "@/components/work-mode/display";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { readDisplayZone } from "@/lib/ops/display-zone";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--wm-font-sans", display: "swap" });
const martian = Martian_Mono({ subsets: ["latin"], axes: ["wdth"], variable: "--wm-font-mono", display: "swap" });

/** The request time, read once per server render. */
const requestTime = () => Date.now();

/** Work Mode's own full-screen frame (a separate route group, so no (app) sidebar); each page renders WorkShell. */
export default async function WorkModeLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <div className={`${archivo.variable} ${martian.variable} wm-scroll wm-root h-dvh bg-wm-backdrop font-wm-sans text-wm-text [color-scheme:dark]`}>
      <DisplayProvider zone={readDisplayZone(getDb(), user.id)} now={requestTime()}>{children}</DisplayProvider>
    </div>
  );
}
