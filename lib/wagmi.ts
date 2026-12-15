import { abstractWalletConnector } from "@abstract-foundation/agw-react/connectors";
import { createConfig, http } from "wagmi";
import { abstract } from "wagmi/chains";
import { injected } from "wagmi/connectors";

// Wallets are only used to read an address; nothing is signed or sent.
// Browser wallets (Rabby, MetaMask, Phantom, ...) are found through EIP-6963;
// the plain injected() connector is a fallback for wallets that don't announce.
export const wagmiConfig = createConfig({
  chains: [abstract],
  transports: { [abstract.id]: http() },
  connectors: [abstractWalletConnector(), injected({ target: "metaMask" }), injected()],
  multiInjectedProviderDiscovery: true,
  ssr: true,
});
