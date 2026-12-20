import type { Metadata, Viewport } from "next";
import { RegisterSw } from "@/components/voice/register-sw";
import { THEME_COLOR } from "./manifest";
import "./globals.css";

export const metadata: Metadata = { title: "Golem Planner" };
export const viewport: Viewport = { themeColor: THEME_COLOR };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <RegisterSw />
      </body>
    </html>
  );
}
