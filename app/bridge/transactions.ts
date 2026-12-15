import { isAGWAccount } from "@abstract-foundation/agw-client";
import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  erc20Abi,
  fallback,
  formatEther,
  formatUnits,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  isHash,
  pad,
  parseAbi,
  parseEventLogs,
  parseUnits,
  recoverMessageAddress,
  toEventSelector,
  toHex,
  zeroAddress,
  type Address,
  type Chain,
  type EIP1193Provider,
  type Hash,
  type Hex,
} from "viem";
import { abstract, mainnet } from "viem/chains";
import {
  finalizeWithdrawal,
  getDefaultBridgeAddresses,
  getL1ChainId,
  getL1TokenAddress,
  getL2TokenAddress,
  getTransactionDetails,
  isWithdrawalFinalized,
  l2BaseTokenAddress,
} from "viem/zksync";
import { TOKENS, type Token } from "../../lib/tokens";

export const CANONICAL_WETH: Address = "0x3439153EB7AF838Ad19d56E1571FBD09333C2809";
export const ABSTRACT_USDC: Address = "0x84A71ccD554Cc1b02749b35d22F684CC8ec987e1";
export const ABSTRACT_USDT: Address = "0x0709F39376dEEe2A2dfC94A58EdEb2Eb9DF012bD";

export const ETHEREUM_USDC: Address = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
export const ETHEREUM_USDT: Address = "0xdAC17F958D2ee523a2206206994597C13D831ec7";

export const LAYERZERO_ABSTRACT_EID = 30324;
export const LAYERZERO_ETHEREUM_EID = 30101;

export type StargateRoute = {
  symbol: "USDC" | "USDT";
  l2Token: Address;
  oft: Address;
  l1Token: Address;
  l1Symbol: "USDC" | "USDT";
};

// Canonical Stargate V2 Hydra OFT contracts on Abstract mainnet (verified onchain).
export const STARGATE_ROUTES: Record<"USDC" | "USDT", StargateRoute> = {
  USDC: {
    symbol: "USDC",
    l2Token: ABSTRACT_USDC,
    oft: "0x91a5Fe991ccB876d22847967CEd24dCd7A426e0E",
    l1Token: ETHEREUM_USDC,
    l1Symbol: "USDC",
  },
  USDT: {
    symbol: "USDT",
    l2Token: ABSTRACT_USDT,
    oft: "0x943C484278b8bE05D119DfC73CfAa4c9D8f11A76",
    l1Token: ETHEREUM_USDT,
    l1Symbol: "USDT",
  },
};

export const BRIDGE_TOKENS: readonly Token[] = TOKENS;

export const BRIDGEABLE_SYMBOLS = ["ETH", "USDC", "USDT"] as const;
export type BridgeableSymbol = (typeof BRIDGEABLE_SYMBOLS)[number];

const EXPLORER_API = "https://block-explorer-api.mainnet.abs.xyz";
const LAYERZERO_SCAN_API = "https://scan.layerzero-api.com/v1";

const browserProxy = typeof window !== "undefined" ? [http("/api/rpc")] : [];

// Standard EVM reads prefer server /api/rpc proxy (which uses ABSTRACT_RPC_URL), then dRPC, then public Abstract RPC.
const l2Read = createPublicClient({
  chain: abstract,
  transport: fallback([
    ...browserProxy,
    http("https://abstract.drpc.org"),
    http("https://api.mainnet.abs.xyz"),
  ]),
});
// ZKsync-specific zks_* methods route through /api/rpc (ABSTRACT_RPC_URL) in browser, falling back to public Abstract RPC.
export const l2 = createPublicClient({
  chain: abstract,
  transport: fallback([...browserProxy, http("https://api.mainnet.abs.xyz"), http()]),
});
const ethereum = createPublicClient({
  chain: mainnet,
  transport: fallback([http("https://ethereum-rpc.publicnode.com"), http()]),
});

export type Source = { address: Address; agw: boolean; provider: EIP1193Provider };
export type Action = "Bridge" | "Unwrap" | "Send";
export type BridgeRouteKind = "native" | "stargate";
type Call = { to: Address; data: Hex; value: bigint };

export type PreparedTransfer = {
  action: Action;
  token: Token;
  input: string;
  amount: bigint;
  to: Address;
  call: Call;
  approvalCall?: Call;
  routeKind?: BridgeRouteKind;
  l1Token?: Address;
  l1Symbol?: string;
  estimatedReceived?: string;
  minReceived?: string;
  bridgeFeeWei?: bigint;
  bridgeFeeEth?: string;
  requiresClaim?: boolean;
};

export type WithdrawalStage = "settling" | "ready" | "finalized";
export type SettlementSubstage = "batching" | "committed" | "proved" | "executed";

export type WithdrawalStatus = {
  hash: Hash;
  sender?: Address;
  receiver: Address;
  amount: string;
  rawAmount: bigint;
  symbol: string;
  ready: boolean;
  complete: boolean;
  stage: WithdrawalStage;
  substage: SettlementSubstage;
  timestamp?: string;
  estimatedReadyAt?: string;
  ethExecuteTxHash?: Hash | null;
};

export type StargateInFlight = {
  hash: Hash;
  status: string;
  statusMessage?: string;
  created?: string;
  sender?: Address;
  receiver?: Address;
  symbol?: "USDC" | "USDT";
  amount?: string;
  scanUrl: string;
};

export type SavedStargateTx = {
  hash: Hash;
  sender: Address;
  receiver: Address;
  symbol: "USDC" | "USDT";
  amount: string;
  createdAt: number;
};

const nativeAbi = parseAbi([
  "function withdraw(address receiver) payable",
  "event Withdrawal(address indexed sender, address indexed receiver, uint256 amount)",
]);
const tokenBridgeAbi = parseAbi([
  "function withdraw(address receiver, address token, uint256 amount)",
  "event WithdrawalInitiated(address indexed sender, address indexed receiver, address indexed token, uint256 amount)",
]);
const unwrapAbi = parseAbi(["function withdraw(uint256 amount)"]);
const tokenMetaAbi = parseAbi([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
]);
const stargateOftAbi = parseAbi([
  "function token() view returns (address)",
  "function quoteOFT((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam) view returns ((uint256 minAmountLD, uint256 maxAmountLD) limit, (int256 feeAmountLD, string description)[] oftFeeDetails, (uint256 amountSentLD, uint256 amountReceivedLD) receipt)",
  "function quoteSend((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam, bool _payInLzToken) view returns ((uint256 nativeFee, uint256 lzTokenFee) msgFee)",
  "function send((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam, (uint256 nativeFee, uint256 lzTokenFee) _fee, address _refundAddress) payable returns ((bytes32 guid, uint64 nonce, (uint256 nativeFee, uint256 lzTokenFee) fee) msgReceipt, (uint256 amountSentLD, uint256 amountReceivedLD) oftReceipt)",
]);

const messageTopic = toEventSelector("L1MessageSent(address,bytes32,bytes)");

export function stargateRouteFor(token: Token): StargateRoute | undefined {
  if (!token.address) return undefined;
  return Object.values(STARGATE_ROUTES).find((route) => isAddressEqual(route.l2Token, token.address!));
}

export function readAmount(input: string, token: Token, balance: bigint) {
  const trimmed = input.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed) || (trimmed.split(".")[1]?.length ?? 0) > token.decimals)
    throw new Error(`Enter an amount with up to ${token.decimals} decimal places.`);
  const amount = parseUnits(trimmed, token.decimals);
  if (amount <= 0n || amount > balance) throw new Error("Enter a positive amount within your balance.");
  if (!token.address && amount === balance) throw new Error("Leave some ETH on Abstract for gas.");
  return amount;
}

export function maxSpendable(token: Token, balance: bigint, gasReserve = 200_000_000_000_000n) {
  if (balance <= 0n) return "";
  if (token.address) return formatUnits(balance, token.decimals);
  if (balance <= gasReserve) return "";
  return formatUnits(balance - gasReserve, token.decimals);
}

export function recipient(text: string) {
  if (!isAddress(text) || isAddressEqual(text, zeroAddress))
    throw new Error("Enter a valid recipient address.");
  return getAddress(text);
}

export function validateDestination(
  source: Pick<Source, "agw" | "address">,
  to: Address,
  agw: boolean,
  code?: Hex,
) {
  if (source.agw && isAddressEqual(source.address, to))
    throw new Error("Choose a different Ethereum wallet from your Abstract Global Wallet.");
  if (agw || (code && code !== "0x") || isAddressEqual(to, zeroAddress))
    throw new Error(
      "Choose an Ethereum EOA without contract code or delegation. AGW cannot receive this withdrawal.",
    );
}

export async function checkDestination(source: Pick<Source, "agw" | "address">, to: Address) {
  const [agw, code, chainId] = await Promise.all([
    isAGWAccount(l2Read, to),
    ethereum.getCode({ address: to }),
    ethereum.getChainId(),
  ]);
  if (chainId !== mainnet.id) throw new Error("Could not verify Ethereum mainnet.");
  validateDestination(source, to, agw, code);
}

function shortAddress(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function isUserRejection(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const err = e as { code?: number; cause?: { code?: number }; message?: string };
  if (err.code === 4001 || err.cause?.code === 4001) return true;
  return /rejected|cancelled|denied/i.test(err.message ?? "");
}

export async function requestAccount(
  provider: EIP1193Provider,
  opts?: { chooseAccount?: boolean },
): Promise<Address> {
  if (opts?.chooseAccount) {
    try {
      await provider.request({
        method: "wallet_requestPermissions",
        params: [{ eth_accounts: {} }],
      });
    } catch (e) {
      if (isUserRejection(e)) throw e;
      /* Some wallets (e.g. AGW or older injected providers) don't support wallet_requestPermissions. */
    }
  }
  const [address] = await provider.request({ method: "eth_requestAccounts" });
  return recipient(address ?? "");
}

// A code-free address alone is insufficient. An undeployed smart account also has no code.
export async function proveDestination(
  source: Pick<Source, "agw" | "address">,
  provider: EIP1193Provider,
  opts?: { requireDifferent?: boolean },
) {
  const to = await requestAccount(provider, { chooseAccount: true });
  if (opts?.requireDifferent && isAddressEqual(source.address, to)) {
    throw new Error(
      `Wallet returned the same account (${shortAddress(to)}). Switch to your receiving account in Rabby/your wallet popup and try again, or paste the Ethereum EOA address below.`,
    );
  }
  await checkDestination(source, to);
  const message = [
    "Verify my Ethereum receiving wallet for gnabs",
    window.location.origin,
    "From Abstract: " + source.address,
    "To Ethereum: " + to,
    "This message does not authorize a transfer.",
    "Nonce: " + toHex(crypto.getRandomValues(new Uint8Array(16))),
  ].join("\n");
  const signature = await provider.request({ method: "personal_sign", params: [toHex(message), to] });
  const recovered = await recoverMessageAddress({ message, signature });
  if (!isAddressEqual(recovered, to)) throw new Error("The signature does not match the receiving wallet.");
  return to;
}

export async function identify(
  provider: EIP1193Provider,
  viaAGW: boolean,
  opts?: { chooseAccount?: boolean },
): Promise<Source> {
  const address = await requestAccount(provider, { chooseAccount: !viaAGW && opts?.chooseAccount });
  const agw = viaAGW || (await isAGWAccount(l2Read, address));
  return { address, agw, provider };
}

export async function balanceOf(address: Address, token: Token) {
  return token.address
    ? l2Read.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [address] })
    : l2Read.getBalance({ address });
}

export async function walletBalances(address: Address) {
  const erc20s = BRIDGE_TOKENS.filter((t) => t.address !== null);
  const [eth, results] = await Promise.all([
    l2Read.getBalance({ address }),
    l2Read.multicall({
      allowFailure: true,
      contracts: erc20s.map((t) => ({
        address: t.address!,
        abi: erc20Abi,
        functionName: "balanceOf" as const,
        args: [address] as const,
      })),
    }),
  ]);
  const map: Record<string, bigint | undefined> = { ETH: eth };
  erc20s.forEach((t, i) => {
    const res = results[i];
    map[t.symbol] = res.status === "success" ? res.result : undefined;
  });
  return map;
}

let routeVerifiedPromise: Promise<void> | null = null;
let bridgeAddressesPromise: ReturnType<typeof getDefaultBridgeAddresses> | null = null;

async function verifyRoute() {
  if (!routeVerifiedPromise) {
    routeVerifiedPromise = (async () => {
      const [chain, settlement] = await Promise.all([l2Read.getChainId(), getL1ChainId(l2)]);
      if (chain !== abstract.id || Number(settlement) !== mainnet.id)
        throw new Error("Could not confirm the route from Abstract to Ethereum mainnet.");
    })().catch((e) => {
      routeVerifiedPromise = null;
      throw e;
    });
  }
  return routeVerifiedPromise;
}

async function cachedBridgeAddresses() {
  if (!bridgeAddressesPromise) {
    bridgeAddressesPromise = getDefaultBridgeAddresses(l2).catch((e) => {
      bridgeAddressesPromise = null;
      throw e;
    });
  }
  return bridgeAddressesPromise;
}

// Only use the native bridge for tokens that map both ways. Never turn a
// third-party bridged token into a different asset on Ethereum by default.
async function tokenRoute(token: Address) {
  const l1Token = await getL1TokenAddress(l2, { token });
  const l1Code = isAddressEqual(l1Token, zeroAddress)
    ? undefined
    : await ethereum.getCode({ address: l1Token });
  if (
    isAddressEqual(l1Token, zeroAddress) ||
    !isAddressEqual(await getL2TokenAddress(l2, { token: l1Token }), token) ||
    !l1Code ||
    l1Code === "0x"
  )
    throw new Error("No matching Ethereum token on this bridge. Choose a supported asset.");
  const { sharedL2 } = await cachedBridgeAddresses();
  return { bridge: recipient(sharedL2), l1Token };
}

export function buildStargateSendParam(to: Address, amount: bigint, minAmount: bigint) {
  return {
    dstEid: LAYERZERO_ETHEREUM_EID,
    to: pad(getAddress(to), { size: 32 }),
    amountLD: amount,
    minAmountLD: minAmount,
    extraOptions: "0x" as Hex,
    composeMsg: "0x" as Hex,
    oftCmd: "0x" as Hex,
  };
}

export function buildStargateCall(
  oft: Address,
  to: Address,
  amount: bigint,
  minAmount: bigint,
  nativeFee: bigint,
  refundAddress: Address,
): Call {
  const sendParam = buildStargateSendParam(to, amount, minAmount);
  return {
    to: oft,
    value: nativeFee,
    data: encodeFunctionData({
      abi: stargateOftAbi,
      functionName: "send",
      args: [sendParam, { nativeFee, lzTokenFee: 0n }, getAddress(refundAddress)],
    }),
  };
}

export function buildApproveCall(tokenAddress: Address, spender: Address, amount: bigint): Call {
  return {
    to: tokenAddress,
    value: 0n,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [spender, amount],
    }),
  };
}

export function buildCall(action: Action, token: Token, amount: bigint, to: Address, bridge?: Address): Call {
  const asset = token.address;
  if (action === "Send") {
    if (!asset) return { to, value: amount, data: "0x" };
    return {
      to: asset,
      value: 0n,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }),
    };
  }
  if (action === "Unwrap") {
    if (token.symbol !== "WETH" || !asset || !isAddressEqual(asset, CANONICAL_WETH))
      throw new Error("Only canonical Abstract WETH can be unwrapped.");
    return {
      to: CANONICAL_WETH,
      value: 0n,
      data: encodeFunctionData({ abi: unwrapAbi, functionName: "withdraw", args: [amount] }),
    };
  }
  if (!asset)
    return {
      to: l2BaseTokenAddress,
      value: amount,
      data: encodeFunctionData({ abi: nativeAbi, functionName: "withdraw", args: [to] }),
    };
  if (!bridge || token.symbol === "WETH") throw new Error("No verified native bridge route.");
  return {
    to: bridge,
    value: 0n,
    data: encodeFunctionData({ abi: tokenBridgeAbi, functionName: "withdraw", args: [to, asset, amount] }),
  };
}

function isUnknownChainError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const err = e as { code?: number; cause?: { code?: number }; message?: string };
  if (err.code === 4902 || err.cause?.code === 4902) return true;
  return /unrecognized chain|unknown chain|4902/i.test(err.message ?? "");
}

async function selectChain(provider: EIP1193Provider, chain: Chain, address: Address) {
  const wallet = createWalletClient({ transport: custom(provider, { retryCount: 0 }) });
  if ((await wallet.getChainId()) !== chain.id) {
    try {
      await wallet.switchChain({ id: chain.id });
    } catch (e) {
      if (isUnknownChainError(e)) {
        await wallet.addChain({ chain });
        await wallet.switchChain({ id: chain.id });
      } else {
        throw e;
      }
    }
  }
  const [active] = await wallet.getAddresses();
  if (!active || !isAddressEqual(active, address))
    throw new Error(
      `Account changed${active ? ` (currently ${shortAddress(active)})` : ""}. Switch back to ${shortAddress(address)} in your wallet and try again.`,
    );
  if ((await wallet.getChainId()) !== chain.id)
    throw new Error("Network changed. Reconnect the displayed wallet.");
}

async function prepareStargateBridge(
  source: Source,
  token: Token,
  route: StargateRoute,
  input: string,
  amount: bigint,
  to: Address,
): Promise<PreparedTransfer> {
  const [oftToken, ethBalance, allowance, oftQuote] = await Promise.all([
    l2Read.readContract({ address: route.oft, abi: stargateOftAbi, functionName: "token" }),
    l2Read.getBalance({ address: source.address }),
    l2Read.readContract({
      address: route.l2Token,
      abi: erc20Abi,
      functionName: "allowance",
      args: [source.address, route.oft],
    }),
    l2Read.readContract({
      address: route.oft,
      abi: stargateOftAbi,
      functionName: "quoteOFT",
      args: [buildStargateSendParam(to, amount, 0n)],
    }),
  ]);

  if (!isAddressEqual(oftToken, route.l2Token))
    throw new Error("Stargate pool token mismatch. Refusing to bridge.");

  const receivedLD = oftQuote[2].amountReceivedLD;
  if (receivedLD <= 0n) throw new Error("Amount is too small to bridge after Stargate fees.");
  const minAmountLD = (receivedLD * 995n) / 1000n || 1n;

  const feeQuote = await l2Read.readContract({
    address: route.oft,
    abi: stargateOftAbi,
    functionName: "quoteSend",
    args: [buildStargateSendParam(to, amount, minAmountLD), false],
  });

  if (ethBalance <= feeQuote.nativeFee) {
    const needed = Number(formatEther(feeQuote.nativeFee)).toFixed(5);
    throw new Error(`Need more than ${needed} ETH on Abstract to cover the Stargate fee and gas.`);
  }

  const call = buildStargateCall(route.oft, to, amount, minAmountLD, feeQuote.nativeFee, source.address);
  const needsApproval = allowance < amount;
  const approvalCall = needsApproval ? buildApproveCall(route.l2Token, route.oft, amount) : undefined;

  if (approvalCall) {
    await l2Read.call({ account: source.address, ...approvalCall });
  } else {
    await l2Read.call({ account: source.address, ...call });
  }

  return {
    action: "Bridge",
    token,
    input: input.trim(),
    amount,
    to,
    call,
    approvalCall,
    routeKind: "stargate",
    l1Token: route.l1Token,
    l1Symbol: route.l1Symbol,
    estimatedReceived: formatUnits(receivedLD, token.decimals),
    minReceived: formatUnits(minAmountLD, token.decimals),
    bridgeFeeWei: feeQuote.nativeFee,
    bridgeFeeEth: formatEther(feeQuote.nativeFee),
    requiresClaim: false,
  };
}

export async function prepare(
  source: Source,
  action: Action,
  token: Token,
  input: string,
  to: Address,
): Promise<PreparedTransfer> {
  const [balance, ethBalance] = await Promise.all([
    balanceOf(source.address, token),
    token.address ? l2Read.getBalance({ address: source.address }) : Promise.resolve(undefined),
  ]);
  const amount = readAmount(input, token, balance);

  if (token.address && ethBalance === 0n) {
    throw new Error("You need a small amount of ETH on Abstract to pay gas.");
  }

  if (action === "Bridge") {
    await Promise.all([verifyRoute(), checkDestination(source, to)]);
    const stargate = stargateRouteFor(token);
    if (stargate) {
      return prepareStargateBridge(source, token, stargate, input, amount, to);
    }
  }

  const route = action === "Bridge" && token.address ? await tokenRoute(token.address) : undefined;
  const call = buildCall(action, token, amount, to, route?.bridge);
  const { data } = await l2Read.call({ account: source.address, ...call });
  if (action === "Send" && token.address && data && data !== "0x" && BigInt(data) === 0n)
    throw new Error("The token rejected this transfer.");

  // Check native ETH gas headroom when sending/bridging native ETH.
  if (!token.address) {
    try {
      const [gas, gasPrice] = await Promise.all([
        l2Read.estimateGas({ account: source.address, ...call }),
        l2Read.getGasPrice(),
      ]);
      if (amount + gas * gasPrice > balance) {
        throw new Error("Leave enough ETH on Abstract to cover the transaction gas fee.");
      }
    } catch (e) {
      if (e instanceof Error && /Leave enough ETH/.test(e.message)) throw e;
    }
  }

  return {
    action,
    token,
    input: input.trim(),
    amount,
    to,
    call,
    routeKind: action === "Bridge" ? "native" : undefined,
    l1Token: route?.l1Token,
    l1Symbol: action === "Bridge" ? token.symbol : undefined,
    requiresClaim: action === "Bridge",
  };
}

export async function submit(
  source: Source,
  review: PreparedTransfer,
  onStep?: (message: string) => void,
) {
  const { action, token, input, to, call } = review;
  await selectChain(source.provider, abstract, source.address);
  const wallet = createWalletClient({
    account: source.address,
    chain: abstract,
    transport: custom(source.provider, { retryCount: 0 }),
  });

  let fresh = await prepare(source, action, token, input, to);

  if (fresh.routeKind === "stargate") {
    if (fresh.call.to !== call.to || fresh.l1Token !== review.l1Token)
      throw new Error("The route changed. Review it again.");
    if (fresh.approvalCall) {
      onStep?.(`Approve ${token.symbol} spend in your wallet (step 1 of 2)…`);
      const approveHash = await wallet.sendTransaction(fresh.approvalCall);
      onStep?.(`Waiting for ${token.symbol} approval confirmation…`);
      await confirm(approveHash, false);
      onStep?.(`Confirm ${token.symbol} bridge in your wallet (step 2 of 2)…`);
      fresh = await prepare(source, action, token, input, to);
      if (fresh.approvalCall) throw new Error("Token approval did not complete. Please try again.");
    }
    if (
      review.bridgeFeeWei &&
      fresh.bridgeFeeWei &&
      fresh.bridgeFeeWei > (review.bridgeFeeWei * 115n) / 100n
    ) {
      throw new Error("Stargate bridge fee changed. Review the quote again.");
    }
    return wallet.sendTransaction(fresh.call);
  }

  if (
    fresh.call.to !== call.to ||
    fresh.call.data !== call.data ||
    fresh.call.value !== call.value ||
    review.l1Token !== fresh.l1Token
  )
    throw new Error("The route changed. Review it again.");

  return wallet.sendTransaction(call);
}

async function resolveWithdrawalToken(asset?: Address): Promise<{ symbol: string; decimals: number }> {
  if (!asset) return { symbol: "ETH", decimals: 18 };
  const known = BRIDGE_TOKENS.find((t) => t.address && isAddressEqual(t.address, asset));
  if (known) return { symbol: known.symbol, decimals: known.decimals };
  try {
    const [symbol, decimals] = await Promise.all([
      l2Read.readContract({ address: asset, abi: tokenMetaAbi, functionName: "symbol" }),
      l2Read.readContract({ address: asset, abi: tokenMetaAbi, functionName: "decimals" }),
    ]);
    return { symbol, decimals };
  } catch {
    throw new Error("This withdrawal uses an unsupported token.");
  }
}

const TIMELOCK_AFTER_COMMIT_MS = 24 * 60 * 60 * 1000;
const ESTIMATE_BEFORE_COMMIT_MS = 25 * 60 * 60 * 1000;

export function formatRemainingCountdown(iso?: string, nowMs = Date.now()): string | null {
  if (!iso) return null;
  const target = Date.parse(iso);
  if (Number.isNaN(target)) return null;
  const diffMs = target - nowMs;
  if (diffMs <= 0) return "Finalizing soon";
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `~${hours}h ${minutes}m left`;
  return `~${minutes}m left`;
}

async function estimateReadyAt(
  l1BatchNumber: bigint | null | undefined,
  receivedAt?: string | Date | null,
): Promise<string | undefined> {
  if (l1BatchNumber != null) {
    try {
      const batch = (await l2.request({
        method: "zks_getL1BatchDetails" as never,
        params: [Number(l1BatchNumber)] as never,
      })) as { committedAt?: string | null; timestamp?: number | null } | null;
      if (batch?.committedAt) {
        const committedMs = Date.parse(batch.committedAt);
        if (!Number.isNaN(committedMs)) {
          return new Date(committedMs + TIMELOCK_AFTER_COMMIT_MS).toISOString();
        }
      }
      if (batch?.timestamp) {
        return new Date(batch.timestamp * 1000 + ESTIMATE_BEFORE_COMMIT_MS).toISOString();
      }
    } catch {
      /* Fall back to transaction timestamp */
    }
  }
  if (receivedAt) {
    const ms = typeof receivedAt === "string" ? Date.parse(receivedAt) : receivedAt.getTime();
    if (!Number.isNaN(ms)) {
      return new Date(ms + ESTIMATE_BEFORE_COMMIT_MS).toISOString();
    }
  }
  return undefined;
}

export async function withdrawalStatus(value: string, timestamp?: string): Promise<WithdrawalStatus> {
  if (!isHash(value)) throw new Error("Enter the 0x transaction hash from Abstract.");
  await verifyRoute();
  const receipt = await l2Read.getTransactionReceipt({ hash: value });
  if (receipt.status !== "success") throw new Error("This withdrawal reverted on Abstract.");
  const { sharedL2 } = await cachedBridgeAddresses();
  const eth = parseEventLogs({ abi: nativeAbi, logs: receipt.logs }).filter((log) =>
    isAddressEqual(log.address, l2BaseTokenAddress),
  );
  const erc = parseEventLogs({ abi: tokenBridgeAbi, logs: receipt.logs }).filter((log) =>
    isAddressEqual(log.address, sharedL2),
  );
  const messages = receipt.logs.filter(
    (log) =>
      isAddressEqual(log.address, "0x0000000000000000000000000000000000008008") &&
      log.topics[0] === messageTopic,
  );
  if (eth.length + erc.length !== 1 || messages.length !== 1)
    throw new Error("Expected a single native bridge withdrawal. Check this hash on the official bridge.");

  const asset = erc[0]?.args.token;
  const token = await resolveWithdrawalToken(asset);
  const event = (eth[0] ?? erc[0]).args;
  const details = await getTransactionDetails(l2, { txHash: value });
  let ready = Boolean(details?.ethExecuteTxHash || details?.status === "verified");
  let complete = false;
  if (ready) {
    try {
      complete = await isWithdrawalFinalized(ethereum, { client: l2, hash: value });
    } catch {
      // Batch execution can appear slightly before the L2-to-L1 proof is indexed.
      ready = false;
      complete = false;
    }
  }
  const stage: WithdrawalStage = complete ? "finalized" : ready ? "ready" : "settling";
  const substage: SettlementSubstage = ready || complete
    ? "executed"
    : details?.ethProveTxHash
      ? "proved"
      : details?.ethCommitTxHash
        ? "committed"
        : "batching";
  const receivedAt =
    timestamp ?? (details?.receivedAt instanceof Date ? details.receivedAt.toISOString() : details?.receivedAt);
  const estimatedReadyAt =
    stage === "settling" ? await estimateReadyAt(receipt.l1BatchNumber, receivedAt) : undefined;

  return {
    hash: value,
    sender: event.sender,
    receiver: event.receiver,
    amount: formatUnits(event.amount, token.decimals),
    rawAmount: event.amount,
    symbol: token.symbol,
    ready,
    complete,
    stage,
    substage,
    timestamp: receivedAt ?? undefined,
    estimatedReadyAt,
    ethExecuteTxHash: details?.ethExecuteTxHash ?? null,
  };
}

type ExplorerTransfer = {
  transactionHash?: string;
  timestamp?: string;
  type?: string;
};

async function fetchExplorerWithdrawalHashes(address: Address): Promise<Map<Hash, string | undefined>> {
  const found = new Map<Hash, string | undefined>();
  try {
    const res = await fetch(`${EXPLORER_API}/address/${address}/transfers?type=withdrawal&limit=50`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return found;
    const body = (await res.json()) as { items?: ExplorerTransfer[] };
    for (const item of body.items ?? []) {
      if (item.type === "withdrawal" && item.transactionHash && isHash(item.transactionHash)) {
        if (!found.has(item.transactionHash)) found.set(item.transactionHash, item.timestamp);
      }
    }
  } catch {
    /* Graceful fallback to saved hashes / manual lookup */
  }
  return found;
}

async function mapPool<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

export async function discoverWithdrawals(
  addresses: readonly Address[],
  savedHashes: readonly Hash[] = [],
): Promise<WithdrawalStatus[]> {
  const uniqueAddrs = [...new Set(addresses.map((a) => getAddress(a)))];
  const hashMap = new Map<Hash, string | undefined>();

  for (const h of savedHashes) {
    if (isHash(h)) hashMap.set(h, undefined);
  }

  const explorerMaps = await Promise.all(uniqueAddrs.map(fetchExplorerWithdrawalHashes));
  for (const m of explorerMaps) {
    for (const [h, ts] of m.entries()) {
      hashMap.set(h, ts ?? hashMap.get(h));
    }
  }

  const entries = [...hashMap.entries()].slice(0, 25);
  if (entries.length === 0) return [];

  const inspected = await mapPool(entries, 2, async ([hash, ts]) => {
    try {
      return await withdrawalStatus(hash, ts);
    } catch {
      return null;
    }
  });

  const stageRank: Record<WithdrawalStage, number> = { ready: 0, settling: 1, finalized: 2 };
  return inspected
    .filter((item): item is WithdrawalStatus => item !== null)
    .sort((a, b) => {
      if (stageRank[a.stage] !== stageRank[b.stage]) return stageRank[a.stage] - stageRank[b.stage];
      if (a.timestamp && b.timestamp) return b.timestamp.localeCompare(a.timestamp);
      return 0;
    });
}

type LayerZeroMessage = {
  pathway?: { srcEid?: number; dstEid?: number; sender?: { id?: string } };
  source?: { tx?: { txHash?: string; from?: string; payload?: string } };
  status?: { name?: string; message?: string };
  created?: string;
};

const STARGATE_ASSET_SYMBOLS: Record<number, "USDC" | "USDT"> = {
  1: "USDC",
  2: "USDT",
};

// Stargate V2 Taxi message format:
// byte 0: cmd (0x01 = taxi), bytes 1..2: uint16 assetId (1=USDC, 2=USDT),
// bytes 3..34: bytes32 receiver (right-aligned address), bytes 35..42: uint64 amountSD (6 decimals)
export function decodeStargateTaxiPayload(payload?: string): {
  symbol?: "USDC" | "USDT";
  receiver?: Address;
  amount?: string;
} {
  if (!payload || !/^0x[0-9a-fA-F]{86,}$/.test(payload)) return {};
  const hex = payload.slice(2);
  const cmd = parseInt(hex.slice(0, 2), 16);
  if (cmd !== 1) return {};
  const assetId = parseInt(hex.slice(2, 6), 16);
  const symbol = STARGATE_ASSET_SYMBOLS[assetId];
  const receiverHex = "0x" + hex.slice(30, 70);
  const receiver = isAddress(receiverHex) ? getAddress(receiverHex) : undefined;
  const amountHex = hex.slice(70, 86);
  let amount: string | undefined;
  try {
    const amountSD = BigInt("0x" + amountHex);
    if (amountSD > 0n) amount = formatUnits(amountSD, 6);
  } catch {
    amount = undefined;
  }
  return { symbol, receiver, amount };
}

export async function discoverStargateInFlight(
  addresses: readonly Address[],
  savedTxs: readonly SavedStargateTx[] = [],
): Promise<StargateInFlight[]> {
  const uniqueAddrs = [...new Set(addresses.map((a) => getAddress(a)))];
  const seen = new Map<Hash, StargateInFlight>();
  const delivered = new Set<Hash>();

  await Promise.all(
    uniqueAddrs.map(async (addr) => {
      try {
        const res = await fetch(`${LAYERZERO_SCAN_API}/messages/wallet/${addr}?limit=20`, {
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return;
        const body = (await res.json()) as { data?: LayerZeroMessage[] };
        for (const msg of body.data ?? []) {
          const hash = msg.source?.tx?.txHash;
          const status = msg.status?.name ?? "";
          if (
            msg.pathway?.srcEid === LAYERZERO_ABSTRACT_EID &&
            msg.pathway?.dstEid === LAYERZERO_ETHEREUM_EID &&
            hash &&
            isHash(hash)
          ) {
            if (status === "DELIVERED") {
              delivered.add(hash);
              continue;
            }
            if (status && !seen.has(hash)) {
              const from = msg.source?.tx?.from;
              const decoded = decodeStargateTaxiPayload(msg.source?.tx?.payload);
              seen.set(hash, {
                hash,
                status,
                statusMessage: msg.status?.message,
                created: msg.created,
                sender: from && isAddress(from) ? getAddress(from) : undefined,
                receiver: decoded.receiver,
                symbol: decoded.symbol,
                amount: decoded.amount,
                scanUrl: `https://layerzeroscan.com/tx/${hash}`,
              });
            }
          }
        }
      } catch {
        /* Best-effort status check */
      }
    }),
  );

  // Include locally submitted Stargate bridges from the last 30 minutes before LayerZero Scan indexes them.
  const cutoff = Date.now() - 30 * 60_000;
  for (const saved of savedTxs) {
    if (saved.createdAt < cutoff || seen.has(saved.hash) || delivered.has(saved.hash)) continue;
    // Check tx status directly on LayerZero Scan if not returned by wallet query yet.
    try {
      const res = await fetch(`${LAYERZERO_SCAN_API}/messages/tx/${saved.hash}`, {
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: LayerZeroMessage[] };
        const msg = body.data?.[0];
        if (msg?.status?.name === "DELIVERED") continue;
        seen.set(saved.hash, {
          hash: saved.hash,
          status: msg?.status?.name ?? "INFLIGHT",
          statusMessage: msg?.status?.message ?? "Indexing on LayerZero…",
          created: msg?.created ?? new Date(saved.createdAt).toISOString(),
          sender: saved.sender,
          receiver: saved.receiver,
          symbol: saved.symbol,
          amount: saved.amount,
          scanUrl: `https://layerzeroscan.com/tx/${saved.hash}`,
        });
        continue;
      }
    } catch {
      /* Show local pending state */
    }
    seen.set(saved.hash, {
      hash: saved.hash,
      status: "INFLIGHT",
      statusMessage: "Submitted · waiting for LayerZero verification",
      created: new Date(saved.createdAt).toISOString(),
      sender: saved.sender,
      receiver: saved.receiver,
      symbol: saved.symbol,
      amount: saved.amount,
      scanUrl: `https://layerzeroscan.com/tx/${saved.hash}`,
    });
  }

  return [...seen.values()];
}

export async function finalize(provider: EIP1193Provider, hash: Hash) {
  const status = await withdrawalStatus(hash);
  if (!status.ready || status.complete)
    throw new Error("This withdrawal cannot be finalized now. Check its status again.");
  const account = await requestAccount(provider);
  if (!isAddressEqual(account, status.receiver))
    throw new Error(
      `Select the receiving Ethereum account (${status.receiver.slice(0, 6)}…${status.receiver.slice(-4)}) in your browser wallet (currently ${shortAddress(account)}).`,
    );
  await selectChain(provider, mainnet, account);
  const l1Balance = await ethereum.getBalance({ address: account });
  if (l1Balance === 0n) {
    throw new Error("Add ETH on Ethereum mainnet to this receiving wallet to pay the claim gas fee.");
  }
  const wallet = createWalletClient({
    account,
    chain: mainnet,
    transport: custom(provider, { retryCount: 0 }),
  });
  return finalizeWithdrawal(wallet, { client: l2, hash });
}

export async function confirm(hash: Hash, onEthereum = false) {
  const receipt = await (onEthereum ? ethereum : l2Read).waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success")
    throw new Error("Transaction reverted. Check the explorer before trying again.");
}
