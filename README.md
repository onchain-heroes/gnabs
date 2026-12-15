# gnabs

Abstract wallet balance checker. Anyone can add wallets (one input per wallet,
or Connect wallet: Abstract Global Wallet, Rabby, MetaMask and other EIP-6963
browser wallets) and see what they hold on Abstract mainnet (chain 2741).
Connecting only reads the address; nothing is signed.

Tokens checked for now:

| Token | Contract | Decimals |
| --- | --- | --- |
| ETH | native | 18 |
| WETH | `0x3439153EB7AF838Ad19d56E1571FBD09333C2809` | 18 |
| USDC (Stargate USDC.e) | `0x84A71ccD554Cc1b02749b35d22F684CC8ec987e1` | 6 |
| PENGU | `0x9eBe3A824Ca958e4b3Da772D2065518F009CBa62` | 18 |

## How it works

- `app/page.tsx` + `app/checker.tsx`: the page. Wallets go in the URL as
  `?a=0x…,0x…` so a result can be shared.
- `app/api/balances/route.ts`: `GET /api/balances?address=0x…&address=0x…`
  (or comma separated, up to 50 wallets). Returns raw balances per wallet,
  totals and the block number they were read at.
- `lib/balances.ts`: one `eth_getBalance` per wallet plus one Multicall3
  `balanceOf` batch, all pinned to the same block.
- `lib/tokens.ts`: the token list. Add a token here to show it.

- `app/connect-wallet.tsx` + `lib/wagmi.ts`: wagmi with the AGW connector
  and injected wallets. Connect, read the address, then disconnect so another
  wallet can be added.

## Develop

```sh
npm install
npm run dev
npm test
```

`ABSTRACT_RPC_URL` is optional and defaults to the public
`https://api.mainnet.abs.xyz`.

## Deploy

Vercel, Next.js preset, no required env vars. Push to `main` deploys
production (no PRs on this repo). `.npmrc` sets `legacy-peer-deps` because
the AGW SDK pulls an optional `ox` peer that conflicts with current viem.
