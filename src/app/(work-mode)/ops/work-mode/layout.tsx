import { Archivo, Martian_Mono } from "next/font/google";
import { requireUser } from "@/lib/auth/session";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--wm-font-sans", display: "swap" });
const martian = Martian_Mono({ subsets: ["latin"], axes: ["wdth"], variable: "--wm-font-mono", display: "swap" });

/** Work Mode's own full-screen frame (a separate route group, so no (app) sidebar); each page renders WorkShell. */
export default async function WorkModeLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return (
    <div className={`${archivo.variable} ${martian.variable} wm-scroll wm-root h-dvh bg-wm-backdrop font-wm-sans text-wm-text [color-scheme:dark]`}>
      {children}
    </div>
  );
}
