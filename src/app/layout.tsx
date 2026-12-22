import type { Metadata, Viewport } from "next";
import { RegisterSw } from "@/components/voice/register-sw";
import { THEME_COLOR } from "@/lib/theme-color";
import "./globals.css";

export const metadata: Metadata = {
  title: "Golem Planner",
  // "black" keeps the page below the notch without viewport-fit or safe-area padding.
  appleWebApp: { capable: true, title: "Golem", statusBarStyle: "black" },
  // Next writes only mobile-web-app-capable for `capable`.
  other: { "apple-mobile-web-app-capable": "yes" },
};
export const viewport: Viewport = { themeColor: THEME_COLOR };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {/* Next's own manifest link omits the Access cookie outside Vercel previews. */}
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
        {children}
        <RegisterSw />
      </body>
    </html>
  );
}
