import { ArrowLeft } from "lucide-react";
import { Transfers } from "./transfers";
import "./bridge.css";

export const metadata = { title: "Bridge to Ethereum — gnabs" };

export default function BridgePage() {
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="brand-group">
            <a className="brand" href="/">
              <img src="/icon.svg" alt="" width={22} height={22} />
              gnabs
            </a>
            <span className="brand-divider" aria-hidden="true" />
            <img
              className="och-header-logo"
              src="/onchain-heroes.png"
              alt="Onchain Heroes"
              width={78}
              height={24}
            />
          </div>
          <a className="bridge-link" href="/">
            <ArrowLeft size={14} /> Balance checker
          </a>
        </div>
      </header>
      <main>
        <div className="hero">
          <div className="wrap">
            <h1>
              Move funds<span>.</span>
            </h1>
            <p>From Abstract to Ethereum mainnet.</p>
          </div>
        </div>
        <Transfers />
      </main>
    </>
  );
}
