import { isAGWAccount } from "@abstract-foundation/agw-client";
import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  erc20Abi,
  fallback,
  formatUnits,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  isHash,
  parseAbi,
  parseEventLogs,
  toEventSelector,
  parseUnits,
  recoverMessageAddress,
  toHex,
  zeroAddress,
  type Address,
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

export const l2 = createPublicClient({ chain: abstract, transport: http() });
const ethereum = createPublicClient({
  chain: mainnet,
  transport: fallback([http("https://ethereum-rpc.publicnode.com"), http()]),
});
export type Source = { address: Address; agw: boolean; provider: EIP1193Provider };
export type Action = "Bridge" | "Unwrap" | "Send";
type Call = { to: Address; data: Hex; value: bigint };
const nativeAbi = parseAbi([
  "function withdraw(address receiver) payable",
  "event Withdrawal(address indexed sender, address indexed receiver, uint256 amount)",
]);
const tokenBridgeAbi = parseAbi([
  "function withdraw(address receiver, address token, uint256 amount)",
  "event WithdrawalInitiated(address indexed sender, address indexed receiver, address indexed token, uint256 amount)",
]);
const unwrapAbi = parseAbi(["function withdraw(uint256 amount)"]);

export function readAmount(input: string, token: Token, balance: bigint) {
  if (!/^\d+(\.\d+)?$/.test(input) || (input.split(".")[1]?.length ?? 0) > token.decimals)
    throw new Error(`Enter an amount with up to ${token.decimals} decimal places.`);
  const amount = parseUnits(input, token.decimals);
  if (amount <= 0n || amount > balance) throw new Error("Enter a positive amount within your balance.");
  if (!token.address && amount === balance) throw new Error("Leave some ETH on Abstract for gas.");
  return amount;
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

async function checkDestination(source: Source, to: Address) {
  const [agw, code, chainId] = await Promise.all([
    isAGWAccount(l2, to),
    ethereum.getCode({ address: to }),
    ethereum.getChainId(),
  ]);
  if (chainId !== mainnet.id) throw new Error("Could not verify Ethereum mainnet.");
  validateDestination(source, to, agw, code);
}

// A code-free address alone is insufficient. An undeployed smart account also has no code.
export async function proveDestination(source: Source, provider: EIP1193Provider) {
  const [address] = await provider.request({ method: "eth_requestAccounts" });
  const to = recipient(address ?? "");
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

export async function identify(provider: EIP1193Provider, viaAGW: boolean): Promise<Source> {
  const [account] = await provider.request({ method: "eth_requestAccounts" });
  const address = recipient(account ?? "");
  const agw = viaAGW || (await isAGWAccount(l2, address));
  return { address, agw, provider };
}

export async function balanceOf(address: Address, token: Token) {
  return token.address
    ? l2.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [address] })
    : l2.getBalance({ address });
}

async function verifyRoute() {
  const [chain, settlement] = await Promise.all([l2.getChainId(), getL1ChainId(l2)]);
  if (chain !== abstract.id || Number(settlement) !== mainnet.id)
    throw new Error("Could not confirm the route from Abstract to Ethereum mainnet.");
}

// Only use the native bridge for tokens that map both ways. Never turn a
// third-party bridged token into a different asset on Ethereum by default.
async function tokenRoute(token: Address) {
  const l1Token = await getL1TokenAddress(l2, { token });
  if (
    isAddressEqual(l1Token, zeroAddress) ||
    !isAddressEqual(await getL2TokenAddress(l2, { token: l1Token }), token) ||
    !(await ethereum.getCode({ address: l1Token }))
  )
    throw new Error("No matching Ethereum token on this bridge. Choose a supported asset.");
  const { sharedL2 } = await getDefaultBridgeAddresses(l2);
  return { bridge: recipient(sharedL2), l1Token };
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
    if (token.symbol !== "WETH" || !asset) throw new Error("Only WETH can be unwrapped.");
    return {
      to: asset,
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

async function selectChain(provider: EIP1193Provider, chainId: number, address: Address) {
  const wallet = createWalletClient({ transport: custom(provider, { retryCount: 0 }) });
  if ((await wallet.getChainId()) !== chainId) await wallet.switchChain({ id: chainId });
  const [active] = await wallet.getAddresses();
  if (!active || !isAddressEqual(active, address) || (await wallet.getChainId()) !== chainId)
    throw new Error("Account or network changed. Reconnect the displayed wallet.");
}

export async function prepare(source: Source, action: Action, token: Token, input: string, to: Address) {
  const balance = await balanceOf(source.address, token);
  const amount = readAmount(input, token, balance);
  if (action === "Bridge") {
    await Promise.all([verifyRoute(), checkDestination(source, to)]);
  }
  const route = action === "Bridge" && token.address ? await tokenRoute(token.address) : undefined;
  const call = buildCall(action, token, amount, to, route?.bridge);
  const { data } = await l2.call({ account: source.address, ...call });
  if (action === "Send" && token.address && data && BigInt(data) === 0n)
    throw new Error("The token rejected this transfer.");
  return { action, token, input, to, call, l1Token: route?.l1Token };
}

export async function submit(source: Source, review: Awaited<ReturnType<typeof prepare>>) {
  const { action, token, input, to, call } = review;
  await selectChain(source.provider, abstract.id, source.address);
  const fresh = await prepare(source, action, token, input, to);
  if (
    fresh.call.to !== call.to ||
    fresh.call.data !== call.data ||
    fresh.call.value !== call.value ||
    review.l1Token !== fresh.l1Token
  )
    throw new Error("The route changed. Review it again.");
  const wallet = createWalletClient({
    account: source.address,
    chain: abstract,
    transport: custom(source.provider, { retryCount: 0 }),
  });
  return wallet.sendTransaction(call);
}

export async function withdrawalStatus(value: string) {
  if (!isHash(value)) throw new Error("Enter the 0x transaction hash from Abstract.");
  await verifyRoute();
  const receipt = await l2.getTransactionReceipt({ hash: value });
  if (receipt.status !== "success") throw new Error("This withdrawal reverted on Abstract.");
  const { sharedL2 } = await getDefaultBridgeAddresses(l2);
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
  const token = TOKENS.find((t) => (asset ? t.address && isAddressEqual(t.address, asset) : !t.address));
  if (!token) throw new Error("This withdrawal uses an unsupported token.");
  const { receiver, amount } = (eth[0] ?? erc[0]).args;
  const details = await getTransactionDetails(l2, { txHash: value });
  const ready = !!details?.ethExecuteTxHash || details?.status === "verified";
  const complete = ready && (await isWithdrawalFinalized(ethereum, { client: l2, hash: value }));
  return {
    hash: value,
    receiver,
    amount: formatUnits(amount, token.decimals),
    symbol: token.symbol,
    ready,
    complete,
  };
}

const messageTopic = toEventSelector("L1MessageSent(address,bytes32,bytes)");

export async function finalize(provider: EIP1193Provider, hash: Hash) {
  const status = await withdrawalStatus(hash);
  if (!status.ready || status.complete)
    throw new Error("This withdrawal cannot be finalized now. Check its status again.");
  const [account] = await provider.request({ method: "eth_requestAccounts" });
  if (!account || !isAddressEqual(account, status.receiver))
    throw new Error("Select the receiving Ethereum account in your browser wallet.");
  await selectChain(provider, mainnet.id, account);
  const wallet = createWalletClient({
    account,
    chain: mainnet,
    transport: custom(provider, { retryCount: 0 }),
  });
  return finalizeWithdrawal(wallet, { client: l2, hash });
}

export async function confirm(hash: Hash, onEthereum = false) {
  const receipt = await (onEthereum ? ethereum : l2).waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success")
    throw new Error("Transaction reverted. Check the explorer before trying again.");
}
