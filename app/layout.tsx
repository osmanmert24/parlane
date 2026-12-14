import type { Metadata } from "next";
import { Geist, Geist_Mono, IBM_Plex_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import "@xterm/xterm/css/xterm.css";

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

// Arayüzdeki mono metinler (rozetler, yollar, kod çipleri).
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

// Sadece terminal (lib/terminalFonts.ts). 2026-11-02 kullanıcı seçimi:
// Geist Mono terminalde "klasik claude terminali" gibi duruyordu. 400/600 —
// xterm'in fontWeight/fontWeightBold değerleri.
const terminalMono = IBM_Plex_Mono({
  variable: "--font-terminal",
  subsets: ["latin", "latin-ext"],
  weight: ["400", "600"],
});

export const metadata: Metadata = {
  title: "Parlane",
  description: "AI coding CLI'larını yöneten masaüstü uygulaması",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="tr"
      className={`${geist.variable} ${spaceGrotesk.variable} ${geistMono.variable} ${terminalMono.variable} h-full`}
    >
      <body className="h-full bg-page text-fg antialiased">{children}</body>
    </html>
  );
}
