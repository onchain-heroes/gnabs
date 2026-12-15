import { ArrowLeft } from "lucide-react";
import {
  ABSTRACT_USDC,
  ABSTRACT_USDT,
  CANONICAL_WETH,
  ETHEREUM_USDC,
  ETHEREUM_USDT,
  STARGATE_ROUTES,
} from "../bridge/transactions";

export const metadata = {
  title: "Terms of Use — gnabs",
  description: "Terms of use, third-party contract disclosures, and limitation of liability for gnabs.",
};

export default function TermsPage() {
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
            <ArrowLeft size={14} /> Back to app
          </a>
        </div>
      </header>
      <main>
        <div className="hero">
          <div className="wrap">
            <h1>
              Terms of Use<span>.</span>
            </h1>
            <p>Non-custodial interface · Read carefully before signing any transaction.</p>
          </div>
        </div>
        <div className="wrap content">
          <article className="panel terms-panel">
            <p className="terms-updated">Last updated: December 15, 2026</p>

            <h2>1. Acceptance of Terms</h2>
            <p>
              By accessing or using <strong>gnabs</strong> (the &ldquo;Interface&rdquo;), you agree
              to be bound by these Terms of Use. If you do not agree, do not use the Interface or
              sign transactions prepared through it.
            </p>

            <h2>2. Non-Custodial Interface Only</h2>
            <p>
              gnabs is a client-side web interface that reads publicly available blockchain data and
              helps construct unsigned transaction payloads for your wallet. We never take custody of
              your funds, never have access to your private keys or seed phrases, cannot sign
              transactions on your behalf, and cannot reverse, cancel, or recover any blockchain
              transaction.
            </p>

            <h2>3. Existing Third-Party Deployed Contracts</h2>
            <p>
              gnabs does not deploy or operate any bridge, token, or custody smart contracts. All
              transactions constructed by the Interface interact directly with pre-existing,
              third-party contracts deployed on Abstract Mainnet and Ethereum Mainnet, including:
            </p>
            <ul className="terms-contracts">
              <li>
                <strong>Abstract Canonical WETH</strong>: <code>{CANONICAL_WETH}</code>
              </li>
              <li>
                <strong>Abstract Native Base Token Bridge</strong>:{" "}
                <code>0x000000000000000000000000000000000000800A</code>
              </li>
              <li>
                <strong>Abstract USDC.e</strong>: <code>{ABSTRACT_USDC}</code> ·{" "}
                <strong>Stargate V2 OFT</strong>: <code>{STARGATE_ROUTES.USDC.oft}</code> →{" "}
                <strong>Ethereum USDC</strong>: <code>{ETHEREUM_USDC}</code>
              </li>
              <li>
                <strong>Abstract USDT</strong>: <code>{ABSTRACT_USDT}</code> ·{" "}
                <strong>Stargate V2 OFT</strong>: <code>{STARGATE_ROUTES.USDT.oft}</code> →{" "}
                <strong>Ethereum USDT</strong>: <code>{ETHEREUM_USDT}</code>
              </li>
            </ul>
            <p>
              We do not control, audit, endorse, or guarantee the security, uptime, liquidity, or
              behavior of Abstract, ZKsync, Ethereum, Stargate, LayerZero, third-party RPCs, block
              explorers, or price feeds.
            </p>

            <h2>4. Double-Check Every Transaction Before Signing</h2>
            <p>
              You are solely responsible for independently verifying every transaction in your
              wallet&rsquo;s confirmation prompt before signing, including:
            </p>
            <ul>
              <li>The target contract address and encoded calldata / function being called.</li>
              <li>The token, amount, bridge fee, gas fee, and minimum received output.</li>
              <li>
                The destination Ethereum address — especially for Abstract Global Wallet (AGW)
                accounts, which cannot sign transactions on Ethereum mainnet. Sending funds to an
                inaccessible, smart-contract, or wrong address may result in permanent loss.
              </li>
              <li>
                Native Abstract ETH withdrawals require a ~24-hour Ethereum settlement period and a
                second Ethereum claim transaction paid in ETH on Ethereum mainnet.
              </li>
            </ul>

            <h2>5. No Warranties &amp; Limitation of Liability</h2>
            <p>
              THE INTERFACE IS PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE&rdquo; WITHOUT
              WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A
              PARTICULAR PURPOSE, ACCURACY, OR NON-INFRINGEMENT.
            </p>
            <p>
              TO THE MAXIMUM EXTENT PERMITTED BY LAW, ONCHAIN HEROES AND ITS CONTRIBUTORS SHALL NOT
              BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR EXEMPLARY
              DAMAGES — INCLUDING LOSS OF FUNDS, TOKENS, PROFITS, OR DATA — ARISING OUT OF OR IN
              CONNECTION WITH YOUR USE OF THE INTERFACE, SMART CONTRACT BUGS, BRIDGE OR RELAYER
              FAILURES, NETWORK SHUTDOWNS, STALE OR INACCURATE BALANCES/PRICES, RPC ERRORS, OR USER
              ERROR. YOU USE THIS INTERFACE ENTIRELY AT YOUR OWN RISK.
            </p>

            <h2>6. No Advice</h2>
            <p>
              Nothing on this site constitutes financial, investment, legal, or tax advice. Displayed
              USD values, balances, settlement timers, and statuses are best-effort estimates sourced
              from third-party APIs and RPCs and may be delayed or inaccurate.
            </p>
          </article>
        </div>
      </main>
    </>
  );
}
