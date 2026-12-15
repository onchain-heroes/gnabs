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
  type Log,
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

export const STARGATE_ETH_POOL: Address = "0x221F0E1280Ec657503ca55c708105F1e1529527D";
export const L1_NATIVE_TOKEN_VAULT: Address = "0xbeD1EB542f9a5aA6419Ff3deb921A372681111f6";

export type StargateRoute = {
  symbol: "ETH" | "USDC" | "USDT";
  l2Token: Address | null;
  oft: Address;
  l1Token: Address | null;
  l1Symbol: "ETH" | "USDC" | "USDT";
};

// Canonical Stargate V2 contracts on Abstract mainnet (verified onchain via TokenMessaging 0x183d6b...):
// assetId 1 = USDC.e Hydra OFT, assetId 2 = USDT Hydra OFT, assetId 13 = Native ETH Pool.
export const STARGATE_ROUTES: Record<"ETH" | "USDC" | "USDT", StargateRoute> = {
  ETH: {
    symbol: "ETH",
    l2Token: null,
    oft: STARGATE_ETH_POOL,
    l1Token: null,
    l1Symbol: "ETH",
  },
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
  minAmountLD?: bigint;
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
  proofUnavailable?: boolean;
  substage: SettlementSubstage;
  timestamp?: string;
  estimatedReadyAt?: string;
  ethExecuteTxHash?: Hash | null;
};

export type StargateInFlight = {
  hash: Hash;
  status: string;
  statusMessage?: string;
  guid: Hash;
  created?: string;
  sender?: Address;
  receiver?: Address;
  symbol?: "ETH" | "USDC" | "USDT";
  amount?: string;
  scanUrl: string;
};

export type SavedStargateTx = {
  hash: Hash;
  guid: Hash;
  sender: Address;
  receiver: Address;
  symbol: "ETH" | "USDC" | "USDT";
  amount: string;
  createdAt: number;
};

export type StargateEthPoolStatus = {
  available: boolean;
  reason?: string;
  maxEth?: string;
};

const nativeAbi = parseAbi([
  "function withdraw(address receiver) payable",
  "event Withdrawal(address indexed sender, address indexed receiver, uint256 amount)",
]);
const tokenBridgeAbi = parseAbi([
  "function withdraw(address receiver, address token, uint256 amount)",
  "event WithdrawalInitiated(address indexed sender, address indexed receiver, address indexed token, uint256 amount)",
]);
const unwrapAbi = parseAbi([
  "function withdraw(uint256 amount)",
  "event Withdrawal(address indexed src, uint256 wad)",
]);
const tokenMetaAbi = parseAbi([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
]);
const stargateOftAbi = parseAbi([
  "event OFTSent(bytes32 indexed guid, uint32 dstEid, address indexed fromAddress, uint256 amountSentLD, uint256 amountReceivedLD)",
  "function token() view returns (address)",
  "function quoteOFT((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam) view returns ((uint256 minAmountLD, uint256 maxAmountLD) limit, (int256 feeAmountLD, string description)[] oftFeeDetails, (uint256 amountSentLD, uint256 amountReceivedLD) receipt)",
  "function quoteSend((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam, bool _payInLzToken) view returns ((uint256 nativeFee, uint256 lzTokenFee) msgFee)",
  "function send((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam, (uint256 nativeFee, uint256 lzTokenFee) _fee, address _refundAddress) payable returns ((bytes32 guid, uint64 nonce, (uint256 nativeFee, uint256 lzTokenFee) fee) msgReceipt, (uint256 amountSentLD, uint256 amountReceivedLD) oftReceipt)",
]);

const messageTopic = toEventSelector("L1MessageSent(address,bytes32,bytes)");

export function stargateRouteFor(token: Token): StargateRoute | undefined {
  if (!token.address) return token.symbol === "ETH" ? STARGATE_ROUTES.ETH : undefined;
  return Object.values(STARGATE_ROUTES).find(
    (route) => route.l2Token !== null && isAddressEqual(route.l2Token, token.address!),
  );
}

export async function checkStargateEthPool(): Promise<StargateEthPoolStatus> {
  try {
    const oftQuote = await l2Read.readContract({
      address: STARGATE_ETH_POOL,
      abi: stargateOftAbi,
      functionName: "quoteOFT",
      args: [buildStargateSendParam(zeroAddress, 10_000_000_000_000_000n, 0n)],
    });
    const maxLD = oftQuote[0].maxAmountLD;
    if (maxLD <= 0n) {
      return { available: false, reason: "No Ethereum liquidity available in Stargate's ETH pool." };
    }
    return { available: true, maxEth: formatEther(maxLD) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("0x1dd77766")) {
      return { available: false, reason: "Stargate's Abstract ETH pool is currently paused onchain." };
    }
    return { available: false, reason: "Stargate ETH route is currently unavailable." };
  }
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

export function isEip7702Delegation(code?: Hex): boolean {
  if (!code || !/^0xef0100[0-9a-f]{40}$/i.test(code)) return false;
  const delegate = `0x${code.slice(8)}` as Address;
  return !isAddressEqual(delegate, zeroAddress);
}

export function validateDestination(
  source: Pick<Source, "agw" | "address">,
  to: Address,
  agw: boolean,
  code?: Hex,
) {
  if (source.agw && isAddressEqual(source.address, to))
    throw new Error("Choose a different Ethereum wallet from your Abstract Global Wallet.");
  if (agw || isAddressEqual(to, zeroAddress))
    throw new Error(
      "Choose a non-AGW Ethereum wallet. Abstract Global Wallets cannot receive this withdrawal on Ethereum mainnet.",
    );
  if (code && code !== "0x" && !isEip7702Delegation(code))
    throw new Error(
      "Choose an Ethereum EOA without contract code. Smart contracts and AGW cannot receive this withdrawal.",
    );
}

export async function checkDestination(source: Pick<Source, "agw" | "address">, to: Address) {
  const [agw, code, chainId, sourceCode] = await Promise.all([
    isAGWAccount(l2Read, to),
    ethereum.getCode({ address: to }),
    ethereum.getChainId(),
    isAddressEqual(source.address, to) ? l2Read.getCode({ address: to }) : undefined,
  ]);
  if (chainId !== mainnet.id) throw new Error("Could not verify Ethereum mainnet.");
  if (sourceCode && sourceCode !== "0x")
    throw new Error("Choose a separate Ethereum receiving wallet for this Abstract smart account.");
  validateDestination(source, to, agw, code);
  if (isEip7702Delegation(code)) {
    try {
      await ethereum.call({
        account: L1_NATIVE_TOKEN_VAULT,
        to,
        value: 1n,
        data: "0x",
      });
    } catch {
      throw new Error(
        "This Ethereum wallet's EIP-7702 delegate rejects incoming ETH transfers. Choose another Ethereum wallet or revoke the delegation first.",
      );
    }
  }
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
  opts?: { chooseAccount?: boolean; signal?: AbortSignal },
): Promise<Address> {
  if (opts?.chooseAccount) {
    opts.signal?.throwIfAborted();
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
  opts?.signal?.throwIfAborted();
  const [address] = await provider.request({ method: "eth_requestAccounts" });
  return recipient(address ?? "");
}

// A code-free address alone is insufficient. An undeployed smart account also has no code.
export async function proveDestination(
  source: Pick<Source, "agw" | "address">,
  provider: EIP1193Provider,
  opts?: { requireDifferent?: boolean; expected?: Address; signal?: AbortSignal },
) {
  const to = await requestAccount(provider, { chooseAccount: true, signal: opts?.signal });
  if (opts?.expected && !isAddressEqual(to, opts.expected))
    throw new Error("The wallet account does not match the pasted address.");
  if (opts?.requireDifferent && isAddressEqual(source.address, to)) {
    throw new Error(
      `Wallet returned the same account (${shortAddress(to)}). Switch to your receiving account in Rabby/your wallet popup and try again, then sign with that account.`,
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
  opts?.signal?.throwIfAborted();
  const signature = await provider.request({ method: "personal_sign", params: [toHex(message), to] });
  const recovered = await recoverMessageAddress({ message, signature });
  if (!isAddressEqual(recovered, to)) throw new Error("The signature does not match the receiving wallet.");
  return to;
}

export async function identify(
  provider: EIP1193Provider,
  viaAGW: boolean,
  opts?: { chooseAccount?: boolean; signal?: AbortSignal },
): Promise<Source> {
  const address = await requestAccount(provider, { chooseAccount: !viaAGW && opts?.chooseAccount, signal: opts?.signal });
  const agw = viaAGW || (await isAGWAccount(l2Read, address));
  return { address, agw, provider };
}

export async function balanceOf(address: Address, token: Token) {
  return token.address
    ? l2Read.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [address] })
    : l2Read.getBalance({ address });
}

export async function walletBalances(address: Address, minimumBlock = 0n) {
  const latest = await l2Read.getBlockNumber({ cacheTime: 0 });
  const blockNumber = latest < minimumBlock ? minimumBlock : latest;
  const erc20s = BRIDGE_TOKENS.filter((t) => t.address !== null);
  const [eth, results] = await Promise.all([
    l2Read.getBalance({ address, blockNumber }),
    l2Read.multicall({
      blockNumber,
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
  isNativeEth = false,
): Call {
  const sendParam = buildStargateSendParam(to, amount, minAmount);
  return {
    to: oft,
    value: isNativeEth ? amount + nativeFee : nativeFee,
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

async function selectChain(provider: EIP1193Provider, chain: Chain, address: Address, signal?: AbortSignal) {
  const wallet = createWalletClient({ transport: custom(provider, { retryCount: 0 }) });
  if ((await wallet.getChainId()) !== chain.id) {
    signal?.throwIfAborted();
    try {
      await wallet.switchChain({ id: chain.id });
    } catch (e) {
      if (isUnknownChainError(e)) {
        signal?.throwIfAborted();
        await wallet.addChain({ chain });
        signal?.throwIfAborted();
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

// Guard the actual request, including viem's internally prepared L1 finalization.
function signingTransport(provider: EIP1193Provider, address: Address, chain: Chain, signal?: AbortSignal) {
  return custom({
    async request(request: { method: string; params?: unknown[] }) {
      if (request.method === "eth_sendTransaction" || request.method === "wallet_sendTransaction") {
        const tx = request.params?.[0] as { from: Address; to: Address; data: Hex };
        if (!isAddressEqual(tx.from, address)) throw new Error("Account changed. Review again.");
        if (chain.id === mainnet.id) {
          const [balance, gas, price] = await Promise.all([
            ethereum.getBalance({ address }),
            ethereum.estimateGas({ account: address, to: tx.to, data: tx.data }),
            ethereum.getGasPrice(),
          ]);
          if (balance < gas * price * 12n / 10n)
            throw new Error("Insufficient ETH on Ethereum for claim gas.");
        }
        const [[active], current] = await Promise.all([
          provider.request({ method: "eth_accounts" }), provider.request({ method: "eth_chainId" }),
        ]);
        if (!active || !isAddressEqual(active, address))
          throw new Error(`Account changed. Switch back to ${shortAddress(address)} and review again.`);
        if (Number(current) !== chain.id) throw new Error("Network changed. Review again.");
      }
      signal?.throwIfAborted();
      return provider.request(request as Parameters<EIP1193Provider["request"]>[0]);
    },
  }, { retryCount: 0 });
}

function checkTokenResult(data: Hex | undefined, operation: string) {
  // Some legacy tokens return no bytes. ABI bool true is exactly one 32-byte word.
  if (data && data !== "0x" && data !== toHex(1, { size: 32 }))
    throw new Error(`The token rejected this ${operation} or returned an invalid result.`);
}

async function checkGas(address: Address, call: Call, balance: bigint, followingFee?: bigint) {
  const [gas, price] = await Promise.all([
    l2Read.estimateGas({ account: address, ...call }),
    l2Read.getGasPrice(),
  ]);
  // The OFT cannot be estimated before allowance exists. Reserve for the send,
  // then estimate the exact call against the post-approval balance.
  const reserve = followingFee === undefined ? 0n : followingFee + 1_000_000n * price;
  if (call.value + gas * price * 12n / 10n + reserve > balance)
    throw new Error("Leave enough ETH on Abstract for the fees and transaction gas.");
}

async function prepareStargateBridge(
  source: Source,
  token: Token,
  route: StargateRoute,
  input: string,
  amount: bigint,
  to: Address,
): Promise<PreparedTransfer> {
  const isNativeEth = route.l2Token === null;
  let oftToken: Address;
  let ethBalance: bigint;
  let allowance: bigint;
  let oftQuote: readonly [
    { minAmountLD: bigint; maxAmountLD: bigint },
    readonly { feeAmountLD: bigint; description: string }[],
    { amountSentLD: bigint; amountReceivedLD: bigint },
  ];
  try {
    [oftToken, ethBalance, allowance, oftQuote] = await Promise.all([
      l2Read.readContract({ address: route.oft, abi: stargateOftAbi, functionName: "token" }),
      l2Read.getBalance({ address: source.address }),
      isNativeEth
        ? Promise.resolve(amount)
        : l2Read.readContract({
            address: route.l2Token!,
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
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("0x1dd77766")) {
      throw new Error("Stargate's Abstract ETH pool is currently paused. Use Native Bridge instead.");
    }
    throw e;
  }

  const expectedToken = route.l2Token ?? zeroAddress;
  if (!isAddressEqual(oftToken, expectedToken))
    throw new Error("Stargate pool token mismatch. Refusing to bridge.");

  const [limits, , receipt] = oftQuote;
  if (amount < limits.minAmountLD || amount > limits.maxAmountLD || receipt.amountSentLD !== amount)
    throw new Error("Amount exceeds current Stargate route capacity or does not match the quote.");
  const receivedLD = receipt.amountReceivedLD;
  if (receivedLD <= 0n) throw new Error("Amount is too small to bridge after Stargate fees.");
  const minAmountLD = (receivedLD * 995n) / 1000n || 1n;

  const feeQuote = await l2Read.readContract({
    address: route.oft,
    abi: stargateOftAbi,
    functionName: "quoteSend",
    args: [buildStargateSendParam(to, amount, minAmountLD), false],
  });

  const requiredEth = isNativeEth ? amount + feeQuote.nativeFee : feeQuote.nativeFee;
  if (ethBalance <= requiredEth) {
    const needed = formatEther(feeQuote.nativeFee);
    throw new Error(
      isNativeEth
        ? `Need more than ${needed} extra ETH on Abstract to cover the Stargate fee and gas.`
        : `Need more than ${needed} ETH on Abstract to cover the Stargate fee and gas.`,
    );
  }

  const call = buildStargateCall(
    route.oft,
    to,
    amount,
    minAmountLD,
    feeQuote.nativeFee,
    source.address,
    isNativeEth,
  );
  const needsApproval = !isNativeEth && allowance < amount;
  const approvalCall =
    needsApproval && route.l2Token ? buildApproveCall(route.l2Token, route.oft, amount) : undefined;

  const nextCall = approvalCall ?? call;
  const { data } = await l2Read.call({ account: source.address, ...nextCall });
  if (approvalCall) checkTokenResult(data, "approval");
  await checkGas(source.address, nextCall, ethBalance, approvalCall ? feeQuote.nativeFee : undefined);

  return {
    action: "Bridge",
    token,
    input: input.trim(),
    amount,
    to,
    call,
    approvalCall,
    routeKind: "stargate",
    l1Token: route.l1Token ?? undefined,
    l1Symbol: route.l1Symbol,
    estimatedReceived: formatUnits(receivedLD, token.decimals),
    minAmountLD,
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
  opts?: { route?: BridgeRouteKind },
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
    const preferredRoute = opts?.route ?? (token.address && stargate ? "stargate" : "native");
    if (preferredRoute === "stargate") {
      if (!stargate) throw new Error(`${token.symbol} is not supported on Stargate V2.`);
      return prepareStargateBridge(source, token, stargate, input, amount, to);
    }
  }

  const route = action === "Bridge" && token.address ? await tokenRoute(token.address) : undefined;
  const call = buildCall(action, token, amount, to, route?.bridge);
  const { data } = await l2Read.call({ account: source.address, ...call });
  if (action === "Send" && token.address) checkTokenResult(data, "transfer");
  await checkGas(source.address, call, ethBalance ?? balance);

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

function assertReviewedQuote(review: PreparedTransfer, fresh: PreparedTransfer, approved = false) {
  if (review.routeKind !== "stargate" || fresh.routeKind !== "stargate" ||
      fresh.call.to !== review.call.to || fresh.l1Token !== review.l1Token ||
      fresh.amount !== review.amount || fresh.minAmountLD === undefined ||
      review.minAmountLD === undefined || fresh.minAmountLD < review.minAmountLD ||
      fresh.bridgeFeeWei === undefined || review.bridgeFeeWei === undefined ||
      fresh.bridgeFeeWei > review.bridgeFeeWei ||
      (approved ? !!fresh.approvalCall : fresh.approvalCall?.data !== review.approvalCall?.data))
    throw new Error("Stargate quote or approval changed. Review the transfer again.");
}

export async function submit(
  source: Source,
  review: PreparedTransfer,
  onStep?: (message: string) => void,
  signal?: AbortSignal,
) {
  const { action, token, input, to, call } = review;
  signal?.throwIfAborted();
  await selectChain(source.provider, abstract, source.address, signal);
  const wallet = createWalletClient({
    account: source.address,
    chain: abstract,
    transport: signingTransport(source.provider, source.address, abstract, signal),
  });

  let fresh = await prepare(source, action, token, input, to, { route: review.routeKind });

  if (fresh.routeKind === "stargate") {
    assertReviewedQuote(review, fresh);
    if (fresh.approvalCall) {
      onStep?.(`Approve ${token.symbol} spend in your wallet (step 1 of 2)…`);
      const approveHash = await wallet.sendTransaction(fresh.approvalCall);
      onStep?.(`Waiting for ${token.symbol} approval confirmation…`);
      await confirm(approveHash, false);
      signal?.throwIfAborted();
      onStep?.(`Confirm ${token.symbol} bridge in your wallet (step 2 of 2)…`);
      fresh = await prepare(source, action, token, input, to, { route: review.routeKind });
      assertReviewedQuote(review, fresh, true);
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
  if (!details) throw new Error("Withdrawal status is temporarily unavailable.");
  const executed = Boolean(details.ethExecuteTxHash || details.status === "verified");
  let ready = executed;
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
  const substage: SettlementSubstage = executed
    ? "executed"
    : details?.ethProveTxHash
      ? "proved"
      : details?.ethCommitTxHash
        ? "committed"
        : "batching";
  const receivedAt =
    timestamp ?? (details?.receivedAt instanceof Date ? details.receivedAt.toISOString() : details?.receivedAt);
  const estimatedReadyAt =
    !executed ? await estimateReadyAt(receipt.l1BatchNumber, receivedAt) : undefined;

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
    proofUnavailable: executed && !ready,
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

async function fetchExplorerWithdrawalHashes(address: Address) {
  const found = new Map<Hash, string | undefined>();
  const signal = AbortSignal.timeout(8000);
  try {
    for (let page = 1; page <= 3; page++) {
      const url = `${EXPLORER_API}/address/${address}/transfers?type=withdrawal&limit=50&page=${page}`;
      const res = await fetch(url, { signal });
      if (!res.ok) break;
      const body = await res.json() as { items?: ExplorerTransfer[]; meta?: { totalPages?: number } };
      if (!Array.isArray(body.items)) break;
      for (const item of body.items) {
        if (item.type === "withdrawal" && item.transactionHash && isHash(item.transactionHash))
          found.set(item.transactionHash.toLowerCase() as Hash, item.timestamp);
      }
      if (page >= (body.meta?.totalPages ?? 1)) return { found, incomplete: false };
    }
  } catch {
    // Keep successful pages and let the UI offer a manual lookup.
  }
  return { found, incomplete: true };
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

// Completed withdrawals need no more proof requests during this browser session.
const completed = new Map<Hash, WithdrawalStatus>();

export async function discoverWithdrawals(
  addresses: readonly Address[],
  savedHashes: readonly Hash[] = [],
) {
  const tracked = new Set(addresses.map(a => getAddress(a)));
  const scans = await mapPool([...tracked], 5, fetchExplorerWithdrawalHashes);
  let incomplete = scans.some(scan => scan.incomplete);
  const queues = scans.map(scan => [...scan.found.entries()]);
  const candidates = new Map<Hash, string | undefined>();
  // Round robin keeps an active wallet from crowding out the other wallets.
  for (let i = 0; queues.some(queue => i < queue.length); i++) {
    for (const queue of queues) {
      if (queue[i]) candidates.set(...queue[i]);
    }
  }
  const inspected = new Map<Hash, WithdrawalStatus>();
  const pending = new Map<Hash, string | undefined>();
  for (const [hash, ts] of candidates) {
    const known = completed.get(hash);
    if (known) inspected.set(hash, known);
    else if (pending.size < 50) pending.set(hash, ts);
    else incomplete = true;
  }
  // Local submissions have a separate budget, including before explorer indexing.
  let remaining = 30;
  for (const saved of savedHashes) {
    if (!isHash(saved)) continue;
    const hash = saved.toLowerCase() as Hash;
    if (inspected.has(hash) || pending.has(hash)) continue;
    const known = completed.get(hash);
    if (known) inspected.set(hash, known);
    else if (remaining > 0) {
      pending.set(hash, undefined);
      remaining--;
    } else incomplete = true;
  }
  await mapPool([...pending], 3, async ([hash, ts]) => {
    try {
      const item = await withdrawalStatus(hash, ts);
      inspected.set(hash, item);
      if (item.complete) {
        if (completed.size >= 500) completed.delete(completed.keys().next().value!);
        completed.set(hash, item);
      }
    } catch {
      incomplete = true;
    }
  });
  const stageRank: Record<WithdrawalStage, number> = { ready: 0, settling: 1, finalized: 2 };
  const items = [...inspected.values()]
    .filter(w => !tracked.size || tracked.has(getAddress(w.receiver)) ||
      (w.sender && tracked.has(getAddress(w.sender))))
    .sort((a, b) => stageRank[a.stage] - stageRank[b.stage] ||
      (b.timestamp ?? "").localeCompare(a.timestamp ?? ""));
  return { items, incomplete };
}

type LayerZeroMessage = {
  guid?: string;
  pathway?: {
    srcEid?: number; dstEid?: number;
    sender?: { id?: string; address?: string };
    receiver?: { address?: string };
  };
  source?: { tx?: { txHash?: string; from?: string; payload?: string } };
  status?: { name?: string; message?: string };
  created?: string;
};

const STARGATE_ASSET_SYMBOLS: Record<number, "ETH" | "USDC" | "USDT"> = {
  1: "USDC",
  2: "USDT",
  13: "ETH",
};

// Stargate V2 Taxi message format:
// byte 0: cmd (0x01 = taxi), bytes 1..2: uint16 assetId (1=USDC, 2=USDT, 13=ETH),
// bytes 3..34: bytes32 receiver (right-aligned address), bytes 35..42: uint64 amountSD (6 decimals)
export function decodeStargateTaxiPayload(payload?: string): {
  symbol?: "ETH" | "USDC" | "USDT";
  receiver?: Address;
  amount?: string;
} {
  if (!payload || !/^0x[0-9a-fA-F]{86,}$/.test(payload)) return {};
  const hex = payload.slice(2);
  const cmd = parseInt(hex.slice(0, 2), 16);
  if (cmd !== 1) return {};
  const assetId = parseInt(hex.slice(2, 6), 16);
  const symbol = STARGATE_ASSET_SYMBOLS[assetId];
  if (!symbol || !/^0{24}$/.test(hex.slice(6, 30)) || hex.length % 2) return {};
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
  const tracked = new Set(addresses.map(a => getAddress(a)));
  const seen = new Map<Hash, StargateInFlight>();
  const delivered = new Set<Hash>();

  async function scan(path: string, expected?: Hash) {
    try {
      const res = await fetch(`${LAYERZERO_SCAN_API}/messages/${path}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const body = await res.json() as { data?: LayerZeroMessage[] };
      for (const msg of body.data ?? []) {
        const { pathway, guid } = msg;
        const hash = msg.source?.tx?.txHash;
        const status = msg.status?.name;
        if (!hash || !isHash(hash) || (expected && hash !== expected) || !guid || !isHash(guid) || !status ||
            pathway?.srcEid !== LAYERZERO_ABSTRACT_EID || pathway.dstEid !== LAYERZERO_ETHEREUM_EID ||
            pathway.sender?.address?.toLowerCase() !== "0x183d6b82680189bb4db826f739cdc9527d467b25" ||
            pathway.receiver?.address?.toLowerCase() !== "0x6d6620efa72948c5f68a3c8646d58c00d3f4a980") continue;
        const decoded = decodeStargateTaxiPayload(msg.source?.tx?.payload);
        const from = msg.source?.tx?.from;
        const sender = from && isAddress(from) ? getAddress(from) : undefined;
        if (!decoded.symbol || !decoded.amount || !decoded.receiver ||
            (!tracked.has(decoded.receiver) && !(sender && tracked.has(sender)))) continue;

        if (status === "DELIVERED") {
          delivered.add(guid);
          seen.delete(guid);
        } else if (!delivered.has(guid)) {
          seen.set(guid, {
            guid, hash, status, sender, ...decoded,
            statusMessage: msg.status?.message, created: msg.created,
            scanUrl: `https://layerzeroscan.com/tx/${hash}`,
          });
        }
      }
    } catch {
      // A confirmed local submission can still be displayed while indexing is unavailable.
    }
  }

  await mapPool([...tracked], 5, addr => scan(`wallet/${addr}?limit=20`));
  const cutoff = Date.now() - 30 * 60_000;
  await mapPool(savedTxs.slice(0, 20), 3, async saved => {
    if (saved.createdAt < cutoff || saved.createdAt > Date.now() || seen.has(saved.guid) || delivered.has(saved.guid) ||
        !(tracked.has(getAddress(saved.sender)) || tracked.has(getAddress(saved.receiver)))) return;
    await scan(`tx/${saved.hash}`, saved.hash);
    if (!seen.has(saved.guid) && !delivered.has(saved.guid)) {
      seen.set(saved.guid, {
        ...saved, status: "INDEXING", statusMessage: "Confirmed on Abstract. Checking LayerZero delivery.",
        created: new Date(saved.createdAt).toISOString(),
        scanUrl: `https://layerzeroscan.com/tx/${saved.hash}`,
      });
    }
  });
  return [...seen.values()];
}

export async function finalize(provider: EIP1193Provider, hash: Hash, signal?: AbortSignal) {
  const status = await withdrawalStatus(hash);
  if (!status.ready || status.complete)
    throw new Error("This withdrawal cannot be finalized now. Check its status again.");
  const account = await requestAccount(provider, { signal });
  if (!isAddressEqual(account, status.receiver))
    throw new Error(
      `Select the receiving Ethereum account (${status.receiver.slice(0, 6)}…${status.receiver.slice(-4)}) in your browser wallet (currently ${shortAddress(account)}).`,
    );
  await selectChain(provider, mainnet, account, signal);
  const wallet = createWalletClient({
    account,
    chain: mainnet,
    transport: signingTransport(provider, account, mainnet, signal),
  });
  return finalizeWithdrawal(wallet, { client: l2, hash });
}

export function verifyTransferLogs(logs: Log[], sender: Address, review: PreparedTransfer) {
  const { token, action, amount, to, call } = review;
  if (action === "Send" && !token.address) return;
  const emitted = logs.filter(log => isAddressEqual(log.address, call.to));
  if (action === "Send") {
    const transfers = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: emitted });
    if (transfers.some(({ args }) => isAddressEqual(args.from, sender) &&
        isAddressEqual(args.to, to) && args.value === amount)) return;
  } else if (action === "Unwrap") {
    const withdrawals = parseEventLogs({ abi: unwrapAbi, logs: emitted });
    if (withdrawals.some(({ args }) => isAddressEqual(args.src, sender) && args.wad === amount)) return;
  } else if (review.routeKind === "stargate") {
    const sent = parseEventLogs({ abi: stargateOftAbi, logs: emitted }).find(({ args }) =>
      isAddressEqual(args.fromAddress, sender) && args.dstEid === LAYERZERO_ETHEREUM_EID &&
      args.amountSentLD === amount && review.minAmountLD !== undefined && args.amountReceivedLD >= review.minAmountLD);
    if (sent && (token.symbol === "ETH" || token.symbol === "USDC" || token.symbol === "USDT")) {
      return {
        sender, receiver: to, symbol: token.symbol, guid: sent.args.guid,
        amount: formatUnits(sent.args.amountReceivedLD, token.decimals),
      } satisfies Omit<SavedStargateTx, "hash" | "createdAt">;
    }
  } else {
    const withdrawals = parseEventLogs({ abi: nativeAbi, logs: emitted });
    if (withdrawals.some(({ args }) => isAddressEqual(args.sender, sender) &&
        isAddressEqual(args.receiver, to) && args.amount === amount)) return;
  }
  throw new Error("Receipt does not show the expected transfer. Check the explorer before retrying.");
}

// Only definitive receipt failures should discard a pending lookup. RPC errors may be transient.
export class TransactionFailedError extends Error {}

export async function confirm(hash: Hash, onEthereum = false) {
  let expected = hash;
  let replaced = false;
  const receipt = await (onEthereum ? ethereum : l2Read).waitForTransactionReceipt({
    hash, timeout: 180_000,
    onReplaced({ reason, transaction }) {
      // viem compares sender, nonce, recipient, input and value for repricing.
      if (reason !== "repriced") replaced = true;
      else expected = transaction.hash;
    },
  });
  if (replaced || receipt.transactionHash.toLowerCase() !== expected.toLowerCase())
    throw new TransactionFailedError("Transaction cancelled or replaced. Check the explorer before trying again.");
  if (receipt.status !== "success")
    throw new TransactionFailedError("Transaction reverted. Check the explorer before trying again.");
  return receipt;
}
