import type { Metadata } from "next";
import "@fontsource-variable/geist";
import "./globals.css";
import { Providers } from "./providers";
import { ShutdownNotice } from "./shutdown-notice";

const title = "gnabs — Abstract Wallet Balance Checker";
const description =
  "See what you still have on Abstract. Check ETH, WETH, USDC.e and PENGU balances across up to 50 wallets and share the results.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, type: "website", siteName: "gnabs" },
  twitter: { card: "summary_large_image", title, description },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ShutdownNotice />
        <Providers>{children}</Providers>
        <footer className="wrap" data-bridge-background="">
          <img src="/onchain-heroes.png" alt="" width={98} height={30} />
          <span>
            Created by the <strong>Onchain Heroes</strong> team
          </span>
        </footer>
      </body>
    </html>
  );
}
