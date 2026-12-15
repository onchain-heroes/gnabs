import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeft, Trophy } from "lucide-react";
import { Transfers } from "./transfers";
import "./bridge.css";

export const metadata = { title: "Bridge to Ethereum — gnabs" };

export default function BridgePage() {
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="brand-group">
            <Link className="brand" href="/">
              <img src="/icon.svg" alt="" width={22} height={22} />
              gnabs
            </Link>
            <span className="brand-divider" aria-hidden="true" />
            <img
              className="och-header-logo"
              src="/onchain-heroes.png"
              alt="Onchain Heroes"
              width={78}
              height={24}
            />
          </div>
          <Link className="bridge-link" href="/leaderboard">
            <Trophy size={14} /> Leaderboard
          </Link>
          <Link className="bridge-link" href="/">
            <ArrowLeft size={14} /> Balance checker
          </Link>
        </div>
      </header>
      <main>
        <div className="hero">
          <div className="wrap">
            <h1>
              Move funds<span>.</span>
            </h1>
            <p>Unwrap WETH, bridge ETH / USDC / USDT to Ethereum, and finalize withdrawals.</p>
          </div>
        </div>
        <Suspense
          fallback={
            <div className="wrap content">
              <div className="panel transfer" role="status">
                Loading bridge…
              </div>
            </div>
          }
        >
          <Transfers />
        </Suspense>
      </main>
    </>
  );
}
