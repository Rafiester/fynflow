import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import { GeistMono } from "geist/font/mono";
import "./globals.css";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  display: "swap",
  variable: "--font-poppins",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

const THEME_INIT_SCRIPT = `(function(){try{var raw=localStorage.getItem("pm-cortex-ui-prefs-v1");var theme=raw?(JSON.parse(raw).theme||"light"):"light";var isDark=theme==="dark"||(theme==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",isDark);}catch(e){}})();`;

export const metadata: Metadata = {
  applicationName: "FynFlow",
  title: {
    default: "FynFlow — Less Chaos. More Flow.",
    template: "%s | FynFlow",
  },
  description:
    "Operational Intelligence Platform — A unified workspace for project monitoring, team workload management, operational analytics, reporting, and integrations.",
  openGraph: {
    title: "FynFlow — Less Chaos. More Flow.",
    description:
      "Operational Intelligence Platform — A unified workspace for project monitoring, team workload management, operational analytics, reporting, and integrations.",
    siteName: "FynFlow",
    type: "website",
  },
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml" }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#18181b" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${poppins.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="font-sans font-normal antialiased">{children}</body>
    </html>
  );
}
