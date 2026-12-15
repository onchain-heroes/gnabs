import { abstractWalletConnector } from "@abstract-foundation/agw-react/connectors";
import { createConfig, http } from "wagmi";
import { abstract } from "wagmi/chains";
import { injected } from "wagmi/connectors";

// The checker reads addresses. Bridge signing uses the selected connector provider.
// Browser wallets (Rabby, MetaMask, Phantom, ...) are found through EIP-6963;
// the plain injected() connector is a fallback for wallets that don't announce.
export const wagmiConfig = createConfig({
  chains: [abstract],
  transports: { [abstract.id]: http() },
  connectors: [abstractWalletConnector(), injected({ target: "metaMask" }), injected()],
  multiInjectedProviderDiscovery: true,
  ssr: true,
});
