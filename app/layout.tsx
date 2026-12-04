import type { Metadata } from "next";
import { Inter, Montserrat, Playfair_Display, Poppins, Space_Grotesk } from "next/font/google";
import "./globals.css";

export const metadata: Metadata = {
  title: "UI Ad Agent",
  description: "App UI creative agent with fidelity QA",
};

// Typefaces for the ad's own text (see lib/fonts.ts). Self-hosted, exposed as CSS variables.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const poppins = Poppins({ subsets: ["latin"], weight: ["400", "600", "700", "800", "900"], variable: "--font-poppins" });
const montserrat = Montserrat({ subsets: ["latin"], variable: "--font-montserrat" });
const grotesk = Space_Grotesk({ subsets: ["latin"], variable: "--font-grotesk" });
const playfair = Playfair_Display({ subsets: ["latin"], variable: "--font-playfair" });

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Browser extensions (Grammarly, theme switchers) add attributes to these
    // tags before React loads; ignore that mismatch instead of reporting it.
    <html lang="en" className={`${inter.variable} ${poppins.variable} ${montserrat.variable} ${grotesk.variable} ${playfair.variable}`} suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
