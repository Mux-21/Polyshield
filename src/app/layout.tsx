import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PolyShield Radar — Alertes Whales Filtrées",
  description: "Signaux Polymarket vérifiés : Anti-Hedge, Slippage réel, Fresh Wallets et Radar UMA.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
