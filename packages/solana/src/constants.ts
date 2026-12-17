/**
 * Program ids, mints, tip accounts and Token-2022 extension ids, each with where and when it
 * was checked. Every list here is a policy input: change one only with a new source and date.
 */
import { type Address, address } from "@solana/kit";
import { type Mint, mint } from "@upb/core/model/amount";

export interface Known {
  address: Address;
  name: string;
  /** Vendor URL (or chain read) and the date it was checked. */
  source: string;
}

const SOLANA_DOCS = "https://solana.com/docs/core/programs (2026-12-11)";

export const SYSTEM_PROGRAM: Address = address("11111111111111111111111111111111");
export const TOKEN_PROGRAM: Address = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM: Address = address("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const ATA_PROGRAM: Address = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const COMPUTE_BUDGET_PROGRAM: Address = address(
  "ComputeBudget111111111111111111111111111111",
);
export const ADDRESS_LOOKUP_TABLE_PROGRAM: Address = address(
  "AddressLookupTab1e1111111111111111111111111",
);
/** Lighthouse assertion program v2.0.0; immutable (no upgrade authority). */
export const LIGHTHOUSE_PROGRAM: Address = address("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");

export const PROGRAMS: readonly Known[] = [
  { address: SYSTEM_PROGRAM, name: "System", source: SOLANA_DOCS },
  {
    address: TOKEN_PROGRAM,
    name: "SPL Token",
    source: "https://spl.solana.com/token (2026-12-11)",
  },
  {
    address: TOKEN_2022_PROGRAM,
    name: "Token-2022",
    source: "https://github.com/solana-program/token-2022 (2026-12-11)",
  },
  {
    address: ATA_PROGRAM,
    name: "Associated Token Account",
    source: "https://github.com/solana-program/associated-token-account (2026-12-11)",
  },
  { address: COMPUTE_BUDGET_PROGRAM, name: "Compute Budget", source: SOLANA_DOCS },
  { address: ADDRESS_LOOKUP_TABLE_PROGRAM, name: "Address Lookup Table", source: SOLANA_DOCS },
  {
    address: LIGHTHOUSE_PROGRAM,
    name: "Lighthouse",
    source: "https://github.com/Jac0xb/lighthouse (v2.0.0, 2026-12-11)",
  },
];

/** Wrapped SOL. Native SOL is reported under this mint too (wSOL merged with SOL). */
export const WSOL_MINT: Mint = mint("So11111111111111111111111111111111111111112");
export const SOL_DECIMALS = 9;

/** Rent-exempt minimum of a 165-byte SPL token account (mainnet, 2026-12-11). */
export const SPL_ACCOUNT_RENT = 2_039_280n;
/** Rent-exempt minimum of a 170-byte Token-2022 account with ImmutableOwner (mainnet). */
export const TOKEN_2022_ACCOUNT_RENT = 2_074_080n;

const SENDER_SOURCE = "https://www.helius.dev/docs/sending-transactions/sender (2026-12-11)";
/** Helius Sender's ten mainnet tip accounts; our own tip goes to one of these. */
export const SENDER_TIP_ACCOUNTS: readonly Address[] = [
  "4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE",
  "D2L6yPZ2FmmmTKPgzaMKdhu6EWZcTpLy1Vhx8uvZe7NZ",
  "9bnz4RShgq1hAnLnZbP8kbgBg1kEmcJBYQq3gQbmnSta",
  "5VY91ws6B2hMmBFRsXkoAAdsPHBJwRfBht4DXox3xkwn",
  "2nyhqdwKcJZR2vcqCyrYsaPVdAnFoJjiksCXJ7hfEYgD",
  "2q5pghRs6arqVjRvT5gfgWfWcHWmw1ZuCzphgd5KfWGJ",
  "wyvPkWjVZz1M8fHQnMMCDTQDbkManefNNhweYk5WkcF",
  "3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT",
  "4vieeGHPYPG2MmyPRcYjdiDmmhN3ww7hsFNap8pVN3Ey",
  "4TQLFNWK8AovT1gFvda5jfw2oJeRMKEmw7aH6MGBJ3or",
].map((text) => address(text));
/** The smallest tip Sender accepts with swqos_only=true. */
export const SENDER_MIN_TIP_LAMPORTS = 5_000n;
/** The most our policy lets a standard swqos_only transaction tip. */
export const MAX_TIP_LAMPORTS = 10_000n;
/** Helius Sender Max minimum tip (0.001 SOL) for simultaneous Helius + Jito + Harmonic + Rakurai routing. */
export const SENDER_MAX_MIN_TIP_LAMPORTS = 1_000_000n;
/** Hard policy ceiling for explicit MEV-Protect / Sender Max tips (0.001 SOL). */
export const MEV_PROTECT_MAX_TIP_LAMPORTS = 1_000_000n;

const JITO_SOURCE = "https://docs.jito.wtf/lowlatencytxnsend/ getTipAccounts (2026-12-11)";
export const JITO_TIP_ACCOUNTS: readonly Address[] = [
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
  "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY",
  "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh",
  "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL",
  "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT",
].map((text) => address(text));

const NOZOMI_SOURCE = "https://use.temporal.xyz/nozomi/tipping-and-faq (2026-12-11)";
export const NOZOMI_TIP_ACCOUNTS: readonly Address[] = [
  "TEMPaMeCRFAS9EKF53Jd6KpHxgL47uWLcpFArU1Fanq",
  "noz3jAjPiHuBPqiSPkkugaJDkJscPuRhYnSpbi8UvC4",
  "noz3str9KXfpKknefHji8L1mPgimezaiUyCHYMDv1GE",
  "noz6uoYCDijhu1V7cutCpwxNiSovEwLdRHPwmgCGDNo",
  "noz9EPNcT7WH6Sou3sr3GGjHQYVkN3DNirpbvDkv9YJ",
  "nozc5yT15LazbLTFVZzoNZCwjh3yUtW86LoUyqsBu4L",
  "nozFrhfnNGoyqwVuwPAW4aaGqempx4PU6g6D9CJMv7Z",
  "nozievPk7HyK1Rqy1MPJwVQ7qQg2QoJGyP71oeDwbsu",
  "noznbgwYnBLDHu8wcQVCEw6kDrXkPdKkydGJGNXGvL7",
  "nozNVWs5N8mgzuD3qigrCG2UoKxZttxzZ85pvAQVrbP",
  "nozpEGbwx4BcGp6pvEdAh1JoC2CQGZdU6HbNP1v2p6P",
  "nozrhjhkCr3zXT3BiT4WCodYCUFeQvcdUkM7MqhKqge",
  "nozrwQtWhEdrA6W8dkbt9gnUaMs52PdAv5byipnadq3",
  "nozUacTVWub3cL4mJmGCYjKZTnE9RbdY5AP46iQgbPJ",
  "nozWCyTPppJjRuw2fpzDhhWbW355fzosWSzrrMYB1Qk",
  "nozWNju6dY353eMkMqURqwQEoM3SFgEKC6psLCSfUne",
  "nozxNBgWohjR75vdspfxR5H9ceC7XXH99xpxhVGt3Bb",
].map((text) => address(text));

/** Every tip account we recognise when reading a transaction, with its service. */
export interface TipService {
  service: string;
  source: string;
}

function tipEntries(list: readonly Address[], tip: TipService): [Address, TipService][] {
  return list.map((a) => [a, tip]);
}

/** Every tip account we recognise when reading a transaction, with its service. */
export const TIP_ACCOUNTS: ReadonlyMap<Address, TipService> = new Map([
  ...tipEntries(SENDER_TIP_ACCOUNTS, { service: "Helius Sender", source: SENDER_SOURCE }),
  ...tipEntries(JITO_TIP_ACCOUNTS, { service: "Jito", source: JITO_SOURCE }),
  ...tipEntries(NOZOMI_TIP_ACCOUNTS, { service: "Nozomi", source: NOZOMI_SOURCE }),
]);

const EXTENSIONS_SOURCE =
  "https://github.com/solana-program/token-2022/blob/main/interface/src/extension/mod.rs (2026-12-11)";

export interface ExtensionInfo {
  id: number;
  name: string;
  /** Why a mint carrying it is refused, or null when it does not change what we read. */
  refused: string | null;
}

/**
 * Token-2022 mint extensions we screen for (ExtensionType, u16). A refused extension changes
 * the amount that moves, its meaning or who controls it, so a swap in that mint is not priced.
 */
export const TOKEN_2022_EXTENSIONS: readonly ExtensionInfo[] = [
  { id: 1, name: "TransferFeeConfig", refused: "a transfer fee changes the amount received" },
  { id: 3, name: "MintCloseAuthority", refused: null },
  { id: 4, name: "ConfidentialTransferMint", refused: "balances can move out of sight" },
  { id: 6, name: "DefaultAccountState", refused: null },
  { id: 7, name: "ImmutableOwner", refused: null },
  { id: 9, name: "NonTransferable", refused: "the token cannot be traded" },
  { id: 10, name: "InterestBearingConfig", refused: "the UI amount is not raw / 10^decimals" },
  { id: 12, name: "PermanentDelegate", refused: "a third party can move any holder's tokens" },
  { id: 14, name: "TransferHook", refused: "a transfer runs a program we have not reviewed" },
  { id: 16, name: "ConfidentialTransferFeeConfig", refused: "balances can move out of sight" },
  { id: 18, name: "MetadataPointer", refused: null },
  { id: 19, name: "TokenMetadata", refused: null },
  { id: 20, name: "GroupPointer", refused: null },
  { id: 21, name: "TokenGroup", refused: null },
  { id: 22, name: "GroupMemberPointer", refused: null },
  { id: 23, name: "TokenGroupMember", refused: null },
  { id: 24, name: "ConfidentialMintBurn", refused: "supply can change out of sight" },
  { id: 25, name: "ScaledUiAmount", refused: "the UI amount is not raw / 10^decimals" },
  { id: 26, name: "Pausable", refused: "transfers can be paused" },
  { id: 28, name: "PermissionedBurn", refused: null },
];
export const TOKEN_2022_EXTENSIONS_SOURCE = EXTENSIONS_SOURCE;

/** Mint extension ids we have not reviewed are refused too (fail closed). */
export function extensionVerdict(id: number): { name: string; refused: string } | null {
  const known = TOKEN_2022_EXTENSIONS.find((e) => e.id === id);
  if (known === undefined) return { name: `Extension${id}`, refused: "extension not reviewed" };
  return known.refused === null ? null : { name: known.name, refused: known.refused };
}
