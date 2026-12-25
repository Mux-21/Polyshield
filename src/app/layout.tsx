import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PolyShield Radar — Verified Polymarket Whale Signals",
  description:
    "Real-time Polymarket whale radar: Anti-Hedge filter, live CLOB slippage, Fresh Wallets, and AI UMA resolution risk auditor.",
  openGraph: {
    title: "PolyShield Radar — Verified Polymarket Whale Signals",
    description:
      "Anti-Hedge filtering, real CLOB slippage & AI UMA resolution risk audits for Polymarket traders and VIP groups.",
    type: "website",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
