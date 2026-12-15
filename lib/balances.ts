import { createPublicClient, erc20Abi, http, type Address } from "viem";
import { abstract } from "viem/chains";
import { TOKENS } from "./tokens";

export type WalletBalances = {
  address: Address;
  /** raw integer balances as decimal strings, keyed by token symbol */
  balances: Record<string, string>;
  errors: string[];
};

export type BalancesResponse = {
  blockNumber: string;
  wallets: WalletBalances[];
  totals: Record<string, string>;
};

const client = createPublicClient({
  chain: abstract,
  transport: http(process.env.ABSTRACT_RPC_URL || undefined, {
    batch: true,
    retryCount: 2,
  }),
});

export async function getBalances(addresses: Address[]): Promise<BalancesResponse> {
  const blockNumber = await client.getBlockNumber();
  const erc20s = TOKENS.filter((t) => t.address !== null);

  const [native, tokenResults] = await Promise.all([
    Promise.allSettled(
      addresses.map((address) => client.getBalance({ address, blockNumber })),
    ),
    client.multicall({
      blockNumber,
      allowFailure: true,
      contracts: addresses.flatMap((address) =>
        erc20s.map((t) => ({
          address: t.address as Address,
          abi: erc20Abi,
          functionName: "balanceOf" as const,
          args: [address] as const,
        })),
      ),
    }),
  ]);

  const totals: Record<string, bigint> = Object.fromEntries(
    TOKENS.map((t) => [t.symbol, 0n]),
  );

  const wallets = addresses.map((address, i) => {
    const balances: Record<string, string> = {};
    const errors: string[] = [];

    const eth = native[i];
    if (eth.status === "fulfilled") {
      balances.ETH = eth.value.toString();
      totals.ETH += eth.value;
    } else {
      errors.push("ETH");
    }

    erc20s.forEach((t, j) => {
      const r = tokenResults[i * erc20s.length + j];
      if (r.status === "success") {
        balances[t.symbol] = r.result.toString();
        totals[t.symbol] += r.result;
      } else {
        errors.push(t.symbol);
      }
    });

    return { address, balances, errors };
  });

  return {
    blockNumber: blockNumber.toString(),
    wallets,
    totals: Object.fromEntries(
      Object.entries(totals).map(([k, v]) => [k, v.toString()]),
    ),
  };
}
