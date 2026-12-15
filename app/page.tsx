import { Suspense } from "react";
import { Checker } from "./checker";

export default function Page() {
  return (
    <main>
      <header>
        <h1>Abstract balance checker</h1>
        <p className="muted">
          Paste one or more wallet addresses to see their ETH, WETH, USDC and PENGU on Abstract.
        </p>
      </header>
      <Suspense>
        <Checker />
      </Suspense>
    </main>
  );
}
