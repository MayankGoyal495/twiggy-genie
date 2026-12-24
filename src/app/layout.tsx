import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Spline_Sans_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const sans = Bricolage_Grotesque({ subsets: ["latin"], variable: "--sans" });
const mono = Spline_Sans_Mono({ subsets: ["latin"], variable: "--mono" });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food by asking. Every dish is checked against your diet and allergies, and nothing is ordered until you say yes.",
};
export const viewport: Viewport = { themeColor: "#f1ede4", interactiveWidget: "resizes-content" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" className={`${sans.variable} ${mono.variable}`}><body>{children}</body></html>;
}
