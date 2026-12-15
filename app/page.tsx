import { Suspense } from "react";

import { Checker } from "./checker";

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="startup" role="status">
          Loading wallets…
        </div>
      }
    >
      <Checker />
    </Suspense>
  );
}
