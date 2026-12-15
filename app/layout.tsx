import type { Metadata } from "next";
import "@fontsource-variable/geist";
import "./globals.css";
import { BridgeStatusBar } from "./bridge-status-bar";
import { Providers } from "./providers";
import { ShutdownNotice } from "./shutdown-notice";
import { VisitorCounter } from "./visitor-counter";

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
        <Providers>
          <BridgeStatusBar />
          {children}
        </Providers>
        <footer className="wrap" data-bridge-background="">
          <div className="footer-main">
            <img src="/onchain-heroes.png" alt="Onchain Heroes" width={98} height={30} />
            <span>
              Created by the <strong>Onchain Heroes</strong> team
            </span>
            <a className="footer-terms-link" href="/terms">
              Terms of Use
            </a>
            <VisitorCounter />
          </div>
          <p className="footer-disclaimer">
            Non-custodial interface using existing third-party deployed contracts. Always
            double-check contract addresses, amounts, and recipients in your wallet before signing.
            No liability — use at your own risk.
          </p>
        </footer>
      </body>
    </html>
  );
}
