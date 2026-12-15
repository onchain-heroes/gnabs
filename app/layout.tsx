import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Abstract balance checker",
  description: "Check ETH, WETH, USDC and PENGU balances for any Abstract wallet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
