import type { Metadata, Viewport } from "next";
import "@fontsource/crimson-pro/400.css";
import "@fontsource/crimson-pro/600.css";
import "@fontsource/crimson-pro/700.css";
import "@fontsource/crimson-pro/400-italic.css";
import "@fontsource/crimson-pro/600-italic.css";
import "@fontsource/pt-sans/400.css";
import "@fontsource/pt-sans/700.css";
import "@fontsource/spline-sans-mono/500.css";
import "@fontsource/spline-sans-mono/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Questline",
  description: "Track your progress across games and projects.",
  icons: {
    icon: [{ url: "/icons/favicon-32.png", sizes: "32x32" }, { url: "/icons/favicon.ico" }],
    apple: "/icons/apple-touch-icon.png",
  },
  manifest: "/icons/site.webmanifest",
};
export const viewport: Viewport = { themeColor: "#101410", viewportFit: "cover" };

// "light" is what the parchment theme was called before 2.1.1.
const THEME_SCRIPT = `try{var t=localStorage.getItem("ql-theme");document.documentElement.dataset.theme=t==="parchment"||t==="light"?"parchment":"moss"}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Sets the theme before the first paint, so there is no flash: your choice, else moss. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
