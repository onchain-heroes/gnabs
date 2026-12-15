import {
  createPublicClient,
  erc20Abi,
  fallback,
  http,
  parseAbi,
  type Address,
  type ContractFunctionParameters,
} from "viem";
import { abstract, mainnet } from "viem/chains";
import { getPortalUsernames } from "./portal-usernames";
import { getTokenPrices, type TokenPrices } from "./prices";
import { TOKENS } from "./tokens";

export type WalletBalances = {
  address: Address;
  agw: boolean | null;
  /** Abstract Portal username if available */
  username: string | null;
  /** raw integer balances on Abstract as decimal strings, keyed by token symbol */
  balances: Record<string, string>;
  /** raw integer ETH balance on Ethereum mainnet (wei string), if lookup succeeded */
  mainnetEth?: string;
  errors: string[];
};

export type BalancesResponse = {
  blockNumber: string;
  ethereumBlock?: string;
  wallets: WalletBalances[];
  totals: Record<string, string>;
  prices: TokenPrices;
};

const MULTICALL3 = abstract.contracts.multicall3.address;
const ETH_MULTICALL3 = mainnet.contracts.multicall3.address;
const AGW_REGISTRY: Address = "0xd5E3efDA6bB5aB545cc2358796E96D9033496Dda";

const getEthBalanceAbi = parseAbi(["function getEthBalance(address addr) view returns (uint256 balance)"]);
const agwRegistryAbi = parseAbi(["function isAGW(address account) view returns (bool)"]);

const transports = [
  ...(process.env.ABSTRACT_RPC_URL ? [http(process.env.ABSTRACT_RPC_URL, { retryCount: 1 })] : []),
  http("https://abstract.drpc.org", { retryCount: 1 }),
  http("https://api.mainnet.abs.xyz", { retryCount: 1 }),
];

const client = createPublicClient({
  chain: abstract,
  transport: fallback(transports),
});

const ethereumClient = createPublicClient({
  chain: mainnet,
  transport: fallback([
    ...(process.env.ETHEREUM_RPC_URL ? [http(process.env.ETHEREUM_RPC_URL, { retryCount: 1 })] : []),
    http("https://ethereum-rpc.publicnode.com", { retryCount: 1 }),
    http("https://eth.llamarpc.com", { retryCount: 1 }),
  ]),
});

export async function getBalances(addresses: Address[]): Promise<BalancesResponse> {
  const [blockNumber, ethereumBlock] = await Promise.all([
    client.getBlockNumber({ cacheTime: 0 }),
    ethereumClient.getBlockNumber({ cacheTime: 0 }).catch(() => undefined),
  ]);
  const erc20s = TOKENS.filter((t) => t.address !== null);
  const callsPerWallet = 2 + erc20s.length;

  const contracts: ContractFunctionParameters[] = [
    ...addresses.flatMap((address): ContractFunctionParameters[] => [
      {
        address: MULTICALL3,
        abi: getEthBalanceAbi,
        functionName: "getEthBalance",
        args: [address],
      },
      {
        address: AGW_REGISTRY,
        abi: agwRegistryAbi,
        functionName: "isAGW",
        args: [address],
      },
      ...erc20s.map(
        (t): ContractFunctionParameters => ({
          address: t.address as Address,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [address],
        }),
      ),
    ]),
  ];

  // Pack Abstract reads + Ethereum mainnet ETH balances + Portal usernames + prices in parallel.
  const [multicallResults, mainnetEthResults, usernames, prices] = await Promise.all([
    client.multicall({ allowFailure: true, contracts, blockNumber }),
    ethereumBlock === undefined ? null : ethereumClient
      .multicall({
        blockNumber: ethereumBlock,
        allowFailure: true,
        contracts: addresses.map((address) => ({
          address: ETH_MULTICALL3,
          abi: getEthBalanceAbi,
          functionName: "getEthBalance" as const,
          args: [address] as const,
        })),
      })
      .catch(() => null),
    getPortalUsernames(addresses),
    getTokenPrices(),
  ]);

  const totals: Record<string, bigint> = Object.fromEntries(
    TOKENS.map((t) => [t.symbol, 0n]),
  );

  const wallets = addresses.map((address, i) => {
    const base = i * callsPerWallet;
    const ethRes = multicallResults[base];
    const agwRes = multicallResults[base + 1];
    const balances: Record<string, string> = {};
    const errors: string[] = [];

    if (ethRes.status === "success") {
      const val = ethRes.result as bigint;
      balances.ETH = val.toString();
      totals.ETH += val;
    } else {
      errors.push("ETH");
    }

    const agw = agwRes.status === "success" ? Boolean(agwRes.result) : null;

    erc20s.forEach((t, j) => {
      const r = multicallResults[base + 2 + j];
      if (r.status === "success") {
        const val = r.result as bigint;
        balances[t.symbol] = val.toString();
        totals[t.symbol] += val;
      } else {
        errors.push(t.symbol);
      }
    });

    const username = usernames[address.toLowerCase()] ?? null;
    const l1Res = mainnetEthResults?.[i];
    const mainnetEth =
      l1Res && l1Res.status === "success" ? (l1Res.result as bigint).toString() : undefined;
    return { address, agw, username, balances, mainnetEth, errors };
  });

  if (!wallets.some(w => Object.keys(w.balances).length > 0))
    throw new Error("No Abstract balances available");

  return {
    blockNumber: blockNumber.toString(),
    ethereumBlock: ethereumBlock?.toString(),
    wallets,
    totals: Object.fromEntries(
      Object.entries(totals).map(([k, v]) => [k, v.toString()]),
    ),
    prices,
  };
}
