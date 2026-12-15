export type HolderProfile = {
  username: string | null;
  avatar: string | null;
  tier: number | null;
  hasTwitterBadge: boolean;
  xHandle: string | null;
  ens: string | null;
  farcaster: string | null;
};

/** Pre-baked Abstract Portal & Web3.bio profiles for seeded wallets (keyed by lowercase address). */
export const SEED_PROFILES: Readonly<Record<string, HolderProfile>> = {
  "0x84b99cb7d2d863bc6d0669f33da9c340d144e046": {
    "username": null,
    "avatar": null,
    "tier": 3,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xc0452507b41d2da08a1630394d064b45617017c6": {
    "username": "bowsie",
    "avatar": "https://imagedelivery.net/BXluQx4ige9GuW0Ia56BHw/5373e1af-722c-4ba6-bf08-d551e5ebb200/original",
    "tier": null,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": null,
    "farcaster": "bowsie"
  },
  "0x88e9f99247d02e99448e48bb8538027057264a37": {
    "username": "FYBSHAWN",
    "avatar": null,
    "tier": 3,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x064cb0bb4c8abe11935134aee670c032d6833556": {
    "username": "gr8collector",
    "avatar": "https://ik.imagekit.io/lens/f066adf6dc5636eb786b632dce84d3c384c4218c0276b401ea3915bb51ecd281_8SDBmWJ8f.webp",
    "tier": null,
    "hasTwitterBadge": false,
    "xHandle": "gr8oncrypto",
    "ens": null,
    "farcaster": "gr8collector"
  },
  "0x494327a08a826f235c68fb6698eda11dffffb0f8": {
    "username": "Pixelcollector",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/57825.png",
    "tier": 5,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xcc95c8e00b42c08b56a710333e2cbc797a71aa96": {
    "username": "MetaV",
    "avatar": null,
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xdb222535249fd4132a050930d98eb8c520010815": {
    "username": "JimmyDuffet",
    "avatar": null,
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x6055b594be8430fef3c5c0bba56a74e7a0019330": {
    "username": "sanjaysan",
    "avatar": null,
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xc2079e5b077eae969dbeca3747bb855ae9df8f3f": {
    "username": "maimu212.eth",
    "avatar": null,
    "tier": null,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": "maimu212.eth",
    "farcaster": null
  },
  "0x66ac98701bb48926114577ba85e0d0487a9cd2da": {
    "username": "Abstract",
    "avatar": null,
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x4b2cf20ad6ab8bec2cfd3ff2f2cbce513d391935": {
    "username": "berrari",
    "avatar": null,
    "tier": 2,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xa7f37b8ae1c146a95a28ba86d588d38ee4093a2e": {
    "username": null,
    "avatar": null,
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xe10f4d87a1f6748b5d1bbab771d443435d4e8661": {
    "username": "tmastiff",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/140104.png",
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xc082bdb52b9f341d8ab5d8ae9da708d13c230cca": {
    "username": "heershingenmosiken.eth",
    "avatar": "https://i.seadn.io/gcs/files/dcedb64af5c1c74aca2574008da39798.png?w=500&auto=format",
    "tier": null,
    "hasTwitterBadge": false,
    "xHandle": "heershingen",
    "ens": "heershingenmosiken.eth",
    "farcaster": "heershingen"
  },
  "0xfe4ef78e27c00634ea1cfd662b74db5dd4ea8670": {
    "username": "GucciGucci",
    "avatar": "https://i2c.seadn.io/abstract/0xb9f37523cbe2f14aec59610d9f71102814baef2e/0b7b019b1160d857c1990592c9a747/d50b7b019b1160d857c1990592c9a747.png",
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x2b4afc2f1ccdf106058084e9a185e0e709c04bb5": {
    "username": "Daila",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/52.png",
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x958eea5d7dbca6210e7cef2d5f9823c1c03aa3ab": {
    "username": "SuperSoze",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/211729.png",
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x6beac2bc91626e9e7a38a72ab54b42459dc5d0ef": {
    "username": null,
    "avatar": null,
    "tier": 5,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xb041df24628cd0f2fc55cd36b56a2d376cff5c07": {
    "username": null,
    "avatar": null,
    "tier": 2,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x4ce9e12f882b518f9690ab10fadf9cb564b13b77": {
    "username": "FredericM",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/39792.webp",
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x65b60de52acede5ee29bc75f6a5611902202ea09": {
    "username": "Doclyndems",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/49737.webp",
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x83483549504bbd52ec19be09614bcb0a404e98cc": {
    "username": null,
    "avatar": null,
    "tier": 2,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xbcb4cf84255e342f733e5b3aa46868d679543776": {
    "username": "bullishbera.eth",
    "avatar": null,
    "tier": null,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": "bullishbera.eth",
    "farcaster": null
  },
  "0x2be88556a37f1a3332924c4d4b14aac1280d9cda": {
    "username": null,
    "avatar": null,
    "tier": 1,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x0651617c76f2d10a1b1a67f5ff01e1169c8095e5": {
    "username": null,
    "avatar": null,
    "tier": 1,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xdff1046d9bb1dde851ea5c81b0c39eaef1c47b23": {
    "username": null,
    "avatar": null,
    "tier": 4,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x0439a2fa38050f7099874b13417699e9b2daabc1": {
    "username": "danielson",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/115314.png",
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x4beb9c24b36f4b5896f0b06871344eb47ad6951b": {
    "username": "Esquelito",
    "avatar": "https://cdn.simplehash.com/assets/3642738f731806a481772e88a53bbeda74324e18e5c4b432e3720a626ea343e4.png",
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xccbfa2cedc0a12bcb97fbee720d5b75726a0bcd6": {
    "username": null,
    "avatar": null,
    "tier": 1,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x385dd291881ad55953bbe862c931a2c7d386e765": {
    "username": "Cryptodede",
    "avatar": "https://i2c.seadn.io/abstract/0xc2e4501d5a0a4280d9d931ce350d5c5e4b57942d/f94a5054263d322df16ad5deff3907/66f94a5054263d322df16ad5deff3907.png",
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x8e5f589e881e958e66cbb70f0e60d9a613a75f95": {
    "username": "ahc",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/1011454.webp",
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x82905c890ec094ebc58293503a4a5648422a8c4a": {
    "username": null,
    "avatar": null,
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x9dc19af857bbc3aab39f0e42a93430682f2c7bd0": {
    "username": null,
    "avatar": null,
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x4e3da360322e14dd502f93f5d3694216d250b997": {
    "username": "MrSchmek",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/38909.jpg",
    "tier": 5,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x8712e9643e635354e6674d17caa88013fe35497f": {
    "username": "richclassdecor.eth",
    "avatar": null,
    "tier": null,
    "hasTwitterBadge": false,
    "xHandle": null,
    "ens": "richclassdecor.eth",
    "farcaster": null
  },
  "0x3d6010776f1fc1e45d7dd037fb5409435c7b41e9": {
    "username": "ColinStu",
    "avatar": null,
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x5adda0bcb2f233fd640c338fd5a020e70d2555a7": {
    "username": null,
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/1301489.webp",
    "tier": 5,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x245ee18c27bd42f4d0da6105e0be6263adfd28ee": {
    "username": "Prime",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/38337.png",
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x78e29cd87546f1646ecfb07e669e719f1338bc1a": {
    "username": "REDCrypto",
    "avatar": "https://i2c.seadn.io/abstract/0xf619a1361b309d85169630f0f3fa568c426437d8/b4429d97c632125c38acfe908abc7b/0eb4429d97c632125c38acfe908abc7b.png",
    "tier": 5,
    "hasTwitterBadge": true,
    "xHandle": "RED__Crypto",
    "ens": null,
    "farcaster": null
  },
  "0x503a35b27253aad528ca475f956f2b72619fe9ec": {
    "username": "kapernikus",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/73492.png",
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xdad39e58a4beb0939cc933a372fd771639169483": {
    "username": null,
    "avatar": null,
    "tier": 3,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x2bfc06dee4f82103aab998a87c2a1f6647deaacf": {
    "username": null,
    "avatar": null,
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0xe0b02d37855d65874b254afe70fa8833d5628802": {
    "username": "AWEwolf",
    "avatar": "https://cdn.simplehash.com/assets/b7512426774129970993ba7548767cac62b7805de6364b451b17c4f088300070.png",
    "tier": 4,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x44f8df73d39ce9ca52a661db592c780cfdf934ce": {
    "username": "luckpp",
    "avatar": "https://abstract-assets.abs.xyz/avatars/profile_override/157318.png",
    "tier": 5,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  },
  "0x0025f5c452b9a7627dc5664a251208a4b0b7972c": {
    "username": "AstroBee",
    "avatar": "https://i2c.seadn.io/abstract/0x1ae811c8879ccf12f2765379b7e336aacb618d5a/d7087798a989d7a102ffd4a7e80f20/d7d7087798a989d7a102ffd4a7e80f20.png",
    "tier": 5,
    "hasTwitterBadge": true,
    "xHandle": null,
    "ens": null,
    "farcaster": null
  }
};
