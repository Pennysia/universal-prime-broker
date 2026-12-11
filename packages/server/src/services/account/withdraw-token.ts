/**
 * Chain-state preparation for SPL / Token-2022 withdraw builds: screens mint extensions,
 * verifies sender ATA balance & status, and checks whether the recipient ATA must be created.
 */
import { type Lamports, lamports, type Mint, type Raw } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM } from "@upb/solana/constants";
import { deriveAta, tokenProgramOf } from "@upb/solana/tx/ata";
import { decodeTokenAccount } from "@upb/solana/tx/token-account";
import { screenWithdrawMint } from "@upb/solana/tx/transfer/build";
import type { WithdrawTokenInput } from "@upb/solana/tx/transfer/types";
import type { AccountInfo, Address, Rpc } from "@upb/solana/types";

export interface PreparedTokenWithdraw {
  readonly token: WithdrawTokenInput;
  readonly senderLamports: Lamports;
  readonly recipientRentLamports: Lamports;
  readonly preState: ReadonlyMap<Address, AccountInfo | null>;
}

function isEmptyOrAbsent(info: AccountInfo | null): boolean {
  return info === null || (info.owner === SYSTEM_PROGRAM && info.data.length === 0);
}

export async function prepareTokenWithdraw(input: {
  rpc: Pick<Rpc, "getMultipleAccounts" | "getMinimumBalanceForRentExemption">;
  wallet: Address;
  recipient: Address;
  mint: Mint;
  amount: Raw;
}): Promise<PreparedTokenWithdraw> {
  const { rpc, wallet, recipient, mint, amount } = input;
  const initAccounts = await rpc.getMultipleAccounts([wallet, mint as string as Address]);
  if (initAccounts.length !== 2) {
    throw new ApiError("upstream_unavailable", "Unexpected RPC response");
  }
  const senderAcc = initAccounts[0] ?? null;
  const mintAcc = initAccounts[1] ?? null;
  const screen = screenWithdrawMint(mint, mintAcc);
  if (!screen.ok) {
    throw new ApiError("policy_refused", "Unsupported token mint", {
      reason: "unsupported_mint",
      mintReason: screen.reason,
      extension: screen.refused?.name ?? null,
    });
  }

  const tokenProgram = tokenProgramOf(screen.info.program);
  const [sourceAta, destinationAta] = await Promise.all([
    deriveAta(wallet, mint, tokenProgram),
    deriveAta(recipient, mint, tokenProgram),
  ]);
  const ataAccounts = await rpc.getMultipleAccounts([sourceAta, destinationAta]);
  if (ataAccounts.length !== 2) {
    throw new ApiError("upstream_unavailable", "Unexpected RPC response");
  }
  const srcAcc = ataAccounts[0] ?? null;
  const dstAcc = ataAccounts[1] ?? null;
  const srcToken = decodeTokenAccount(srcAcc);
  if (
    srcToken === null ||
    srcToken.owner !== wallet ||
    srcToken.mint !== mint ||
    srcToken.program !== tokenProgram
  ) {
    throw new ApiError("policy_refused", "Sender token account unavailable", {
      reason: "source_account_missing",
    });
  }
  if (srcToken.frozen) {
    throw new ApiError("policy_refused", "Sender token account is frozen", {
      reason: "source_frozen",
    });
  }
  if (srcToken.amount < amount) {
    throw new ApiError("policy_refused", "Insufficient token balance", {
      reason: "insufficient_tokens",
    });
  }

  let createRecipientAta = false;
  let recipientRentLamports: Lamports = lamports(0n);
  if (isEmptyOrAbsent(dstAcc)) {
    createRecipientAta = true;
    recipientRentLamports = await rpc.getMinimumBalanceForRentExemption(
      tokenProgram === TOKEN_2022_PROGRAM ? 170 : 165,
    );
  } else {
    const dstToken = decodeTokenAccount(dstAcc);
    if (
      dstToken === null ||
      dstToken.owner !== recipient ||
      dstToken.mint !== mint ||
      dstToken.program !== tokenProgram
    ) {
      throw new ApiError("policy_refused", "Recipient token account invalid", {
        reason: "recipient_account_invalid",
      });
    }
    if (dstToken.frozen) {
      throw new ApiError("policy_refused", "Recipient token account is frozen", {
        reason: "recipient_frozen",
      });
    }
  }

  return {
    token: {
      program: screen.info.program,
      decimals: screen.info.decimals,
      createRecipientAta,
      mintAccount: mintAcc,
      ...(createRecipientAta ? { recipientRent: recipientRentLamports } : {}),
    },
    senderLamports: senderAcc?.lamports ?? lamports(0n),
    recipientRentLamports,
    preState: new Map<Address, AccountInfo | null>([
      [wallet, senderAcc],
      [sourceAta, srcAcc],
      [destinationAta, dstAcc],
    ]),
  };
}
