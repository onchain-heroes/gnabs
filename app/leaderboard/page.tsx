import Link from "next/link";
import { ArrowLeft, ArrowLeftRight } from "lucide-react";
import { Leaderboard } from "./leaderboard";

export const metadata = {
  title: "Top 100 Holders — gnabs",
  description:
    "Live Top 100 remaining Abstract mainnet holders ranked by total ETH value across ETH, WETH, USDC.e, USDT, and PENGU, with Abstract Portal and OpenSea links.",
};

export default function LeaderboardPage() {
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
          <Link className="bridge-link" href="/">
            <ArrowLeft size={14} /> Checker
          </Link>
          <Link className="bridge-link" href="/bridge">
            <ArrowLeftRight size={14} /> Bridge
          </Link>
        </div>
      </header>
      <main>
        <div className="hero">
          <div className="wrap">
            <h1>
              Top 100 holders<span>.</span>
            </h1>
            <p>Largest wallets still holding funds on Abstract — ping them before shutdown.</p>
          </div>
        </div>
        <div className="wrap content">
          <Leaderboard />
        </div>
      </main>
    </>
  );
}
