export type AssetCode = "XLM" | "USDC";
export type StellarNetwork = "testnet" | "mainnet";

const TESTNET_CONFIG = {
  network: "testnet" as const,
  networkPassphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  circleFaucetUrl: "https://faucet.circle.com/",
  relayerBaseUrl: "https://channels.openzeppelin.com/testnet",
  relayerKeygenUrl: "https://channels.openzeppelin.com/testnet/gen",
  explorerBaseUrl: "https://stellar.expert/explorer/testnet",
  accountWasmHash:
    "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  contracts: {
    spendingLimit: "CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5",
    pausableSpendingLimit: "CCG2WEZXAJDKIHJFPUJVN6YXXPKFDRXKF63TCIKIWDMBFLJ5TAGI5EUU",
    pausableSpendingLimitV1: "CBWPRHKOR5CACQ2X2KGWGUEQXEZWTUX3EVYTHFQO22L3SU2GIQUEPHIG",
    weightedThreshold: "CDBYLFLUNPAYGE3AHZSMB4TFWECFCCHX6CJFMFO6HRPKK2W5PFU2LCKE",
    threshold: "CAZ2WFUDXGX265LOEARFEOYYUL6F4BYWXZLGUAWZNJY3MRFPNLSZVS4S",
    webauthnVerifier: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
    ed25519Verifier: "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4",
    nativeXlmSac: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    usdcSac: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    cctpTokenMessengerMinter:
      "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
    cctpForwarder:
      "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
  },
  defaults: {
    usdcDecimals: 7,
    approxLedgerSeconds: 5,
    ledgersPerDay: 17280,
    minPassCapUsdc: 0.1,
    maxPassCapUsdc: 250,
    maxRuleNameLength: 20,
  },
} as const;

const MAINNET_CONFIG = {
  network: "mainnet" as const,
  networkPassphrase: "Public Global Stellar Network ; September 2015",
  rpcUrl: "https://mainnet.sorobanrpc.com",
  horizonUrl: "https://horizon.stellar.org",
  friendbotUrl: "",
  circleFaucetUrl: "",
  relayerBaseUrl: "https://channels.openzeppelin.com/mainnet",
  relayerKeygenUrl: "https://channels.openzeppelin.com/mainnet/gen",
  explorerBaseUrl: "https://stellar.expert/explorer/public",
  accountWasmHash:
    "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  contracts: {
    spendingLimit: "CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5",
    pausableSpendingLimit: process.env.NEXT_PUBLIC_MAINNET_POLICY_CONTRACT_ID ?? "",
    pausableSpendingLimitV1: "",
    weightedThreshold: "CDBYLFLUNPAYGE3AHZSMB4TFWECFCCHX6CJFMFO6HRPKK2W5PFU2LCKE",
    threshold: "CAZ2WFUDXGX265LOEARFEOYYUL6F4BYWXZLGUAWZNJY3MRFPNLSZVS4S",
    webauthnVerifier: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
    ed25519Verifier: "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4",
    nativeXlmSac: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
    usdcSac: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    usdcIssuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    cctpTokenMessengerMinter: "",
    cctpForwarder: "",
  },
  defaults: TESTNET_CONFIG.defaults,
} as const;

export const STELLAR_NETWORKS = {
  testnet: TESTNET_CONFIG,
  mainnet: MAINNET_CONFIG,
} as const;

export const ACTIVE_NETWORK: StellarNetwork =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK === "mainnet" ? "mainnet" : "testnet";

export const STELLAR_CONFIG =
  ACTIVE_NETWORK === "mainnet" ? MAINNET_CONFIG : TESTNET_CONFIG;

export const SUPPORTED_ASSETS: Record<
  AssetCode,
  {
    code: AssetCode;
    label: string;
    sac: string;
    decimals: number;
    issuer?: string;
    faucetUrl: string;
  }
> = {
  XLM: {
    code: "XLM",
    label: "Native XLM",
    sac: STELLAR_CONFIG.contracts.nativeXlmSac,
    decimals: 7,
    faucetUrl: STELLAR_CONFIG.friendbotUrl,
  },
  USDC: {
    code: "USDC",
    label: ACTIVE_NETWORK === "mainnet" ? "USDC" : "Testnet USDC",
    sac: STELLAR_CONFIG.contracts.usdcSac,
    decimals: 7,
    issuer: STELLAR_CONFIG.contracts.usdcIssuer,
    faucetUrl: STELLAR_CONFIG.circleFaucetUrl,
  },
};

export function getAssetConfig(asset: AssetCode = "XLM") {
  return SUPPORTED_ASSETS[asset] ?? SUPPORTED_ASSETS.XLM;
}

export function getExplorerTxUrl(hash: string): string {
  return `${STELLAR_CONFIG.explorerBaseUrl}/tx/${encodeURIComponent(hash)}`;
}

export function getExplorerContractUrl(contractId: string): string {
  return `${STELLAR_CONFIG.explorerBaseUrl}/contract/${encodeURIComponent(contractId)}`;
}

export function getExplorerAccountUrl(accountId: string): string {
  return `${STELLAR_CONFIG.explorerBaseUrl}/account/${encodeURIComponent(accountId)}`;
}
