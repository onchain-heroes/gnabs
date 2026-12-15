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
import { ETHEREUM_TOKENS, TOKENS } from "./tokens";

export type WalletBalances = {
  address: Address;
  agw: boolean | null;
  /** Abstract Portal username if available */
  username: string | null;
  /** raw integer balances on Abstract as decimal strings, keyed by token symbol */
  balances: Record<string, string>;
  /** raw integer balances on Ethereum mainnet as decimal strings, keyed by token symbol */
  mainnetBalances: Record<string, string>;
  errors: string[];
};

export type BalancesResponse = {
  blockNumber: string;
  ethereumBlock?: string;
  wallets: WalletBalances[];
  totals: Record<string, string>;
  mainnetTotals: Record<string, string>;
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

  const l1Erc20s = ETHEREUM_TOKENS.filter((t) => t.address !== null);
  const l1CallsPerWallet = 1 + l1Erc20s.length;

  const absContracts: ContractFunctionParameters[] = addresses.flatMap(
    (address): ContractFunctionParameters[] => [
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
    ],
  );

  const ethContracts: ContractFunctionParameters[] = addresses.flatMap(
    (address): ContractFunctionParameters[] => [
      {
        address: ETH_MULTICALL3,
        abi: getEthBalanceAbi,
        functionName: "getEthBalance",
        args: [address],
      },
      ...l1Erc20s.map(
        (t): ContractFunctionParameters => ({
          address: t.address as Address,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [address],
        }),
      ),
    ],
  );

  // Pack Abstract reads + Ethereum mainnet reads + Portal usernames + prices in parallel.
  const [multicallResults, mainnetResults, usernames, prices] = await Promise.all([
    client.multicall({ allowFailure: true, contracts: absContracts, blockNumber }),
    ethereumBlock === undefined ? null : ethereumClient
      .multicall({ allowFailure: true, contracts: ethContracts, blockNumber: ethereumBlock })
      .catch(() => null),
    getPortalUsernames(addresses),
    getTokenPrices(),
  ]);

  const totals: Record<string, bigint> = Object.fromEntries(TOKENS.map((t) => [t.symbol, 0n]));
  const mainnetTotals: Record<string, bigint> = Object.fromEntries(
    ETHEREUM_TOKENS.map((t) => [t.symbol, 0n]),
  );

  const wallets = addresses.map((address, i) => {
    const base = i * callsPerWallet;
    const ethRes = multicallResults[base];
    const agwRes = multicallResults[base + 1];
    const balances: Record<string, string> = {};
    const mainnetBalances: Record<string, string> = {};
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

    if (mainnetResults) {
      const l1Base = i * l1CallsPerWallet;
      const l1Eth = mainnetResults[l1Base];
      if (l1Eth?.status === "success") {
        const val = l1Eth.result as bigint;
        mainnetBalances.ETH = val.toString();
        mainnetTotals.ETH += val;
      }
      l1Erc20s.forEach((t, j) => {
        const r = mainnetResults[l1Base + 1 + j];
        if (r?.status === "success") {
          const val = r.result as bigint;
          mainnetBalances[t.symbol] = val.toString();
          mainnetTotals[t.symbol] += val;
        }
      });
    }

    const username = usernames[address.toLowerCase()] ?? null;
    return { address, agw, username, balances, mainnetBalances, errors };
  });

  if (!wallets.some(w => Object.keys(w.balances).length > 0))
    throw new Error("No Abstract balances available");

  return {
    blockNumber: blockNumber.toString(),
    ethereumBlock: ethereumBlock?.toString(),
    wallets,
    totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.toString()])),
    mainnetTotals: Object.fromEntries(
      Object.entries(mainnetTotals)
        .filter(([symbol]) => wallets.every(w => w.mainnetBalances[symbol] !== undefined))
        .map(([k, v]) => [k, v.toString()]),
    ),
    prices,
  };
}
