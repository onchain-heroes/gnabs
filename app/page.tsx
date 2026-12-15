import { Suspense } from "react";
import { ExternalLink, Megaphone } from "lucide-react";
import { Checker } from "./checker";

export default function Page() {
  return (
    <>
      <a
        className="notice"
        href="https://x.com/AbstractChain/status/2132610390798590071"
        target="_blank"
        rel="noreferrer"
      >
        <Megaphone size={16} /> Abstract is shutting down <ExternalLink size={14} />
      </a>
      <Suspense
        fallback={
          <div className="startup" role="status">
            Loading wallets…
          </div>
        }
      >
        <Checker />
      </Suspense>
      <footer className="wrap">
        <img src="/onchain-heroes.png" alt="" width={130} height={40} />
        <span>
          Created by the <strong>Onchain Heroes</strong> team
        </span>
      </footer>
    </>
  );
}
