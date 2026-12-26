import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import Relock from "../components/relock";
import { HIDE_COOKIE } from "../lib/hide-values";
import { THEME_CANVAS, THEME_COOKIE, parseTheme } from "../lib/theme";
import { ThemeProvider } from "../components/theme-provider";
import { PrivacyProvider } from "../components/finance/shared/privacy";
import { QuickJump } from "../components/quick-jump";
import "./globals.css";
import "./themes.css";
import "../components/finance/shared/dropdown.css";
import "../components/quick-jump.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap"
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-mono",
  display: "swap"
});

export const metadata: Metadata = {
  title: "Atlas | Private home",
  description: "Your private records, plans, and portals.",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Atlas", statusBarStyle: "black" }
};

export async function generateViewport(): Promise<Viewport> {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: theme === "system" ?
    [{ media: "(prefers-color-scheme: dark)", color: THEME_CANVAS.dark },
      { media: "(prefers-color-scheme: light)", color: THEME_CANVAS.light }] : THEME_CANVAS[theme] };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const jar = await cookies(), hidden = jar.get(HIDE_COOKIE)?.value === "1";
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  const htmlClass = [plusJakartaSans.variable, jetbrainsMono.variable, hidden ? "hide-values" : ""].filter(Boolean).join(" ");
  return <html lang="en" data-theme={theme} data-privacy={hidden ? "on" : "off"} className={htmlClass}>
    <body><ThemeProvider initial={theme}><PrivacyProvider initial={hidden}><Relock /><QuickJump />{children}</PrivacyProvider></ThemeProvider></body></html>;
}
