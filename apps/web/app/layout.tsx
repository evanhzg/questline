import type { Metadata, Viewport } from "next";
import "@fontsource/source-sans-3/400.css";
import "@fontsource/source-sans-3/600.css";
import "@fontsource/source-sans-3/700.css";
import "@fontsource/marcellus/400.css";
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
export const viewport: Viewport = { themeColor: "#0f1b27" };

const THEME_SCRIPT = `try{var t=localStorage.getItem("ql-theme");if(t!=="light"&&t!=="navy")t=matchMedia("(prefers-color-scheme: dark)").matches?"navy":"light";document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Sets the theme before the first paint, so there is no flash: your choice, else the system's. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
