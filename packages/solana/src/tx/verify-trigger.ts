/**
 * Pure Solana Trigger transaction verifier (no I/O):
 * - Ensures 1-2 signers with `wallet` as static fee payer (`staticAccounts[0]`)
 * - Blocks SPL Token / Token-2022 Approve (4), SetAuthority (6), ApproveChecked (13) (Rule 8)
 * - Verifies exact stored message bytes, unchanged extra pre-signed slot(s), and Ed25519 signature (Rule 4).
 */
import {
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  signatureBytes,
  verifySignature,
} from "@solana/kit";
import { base58Encode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { Address } from "../types";

// SPL Token / Token-2022: Approve(4), SetAuthority(6), ApproveChecked(13)
const FORBIDDEN_TOKEN_OPCODES = new Set([4, 6, 13]);
// SystemProgram: Assign(1), Allocate(8), AllocateWithSeed(9), AssignWithSeed(10)
const FORBIDDEN_SYSTEM_OPCODES = new Set([1, 8, 9, 10]);
const TOKEN_CLOSE_ACCOUNT_OPCODE = 9;

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export interface InspectedTriggerTx {
  readonly sigCount: number;
  readonly extraSignatures: Uint8Array;
  readonly txMessage: Uint8Array;
}

/** Validates upstream trigger tx wire bytes: 1-2 signers, wallet is payer, zero token approvals. */
export function inspectTriggerTransaction(wire: Uint8Array, wallet: Address): InspectedTriggerTx {
  const sigCount = wire[0] ?? 0;
  if (sigCount < 1 || sigCount > 2 || wire.length <= 1 + sigCount * 64) {
    throw new ApiError("policy_refused", "Invalid trigger transaction signature framing");
  }
  const txMessage = wire.slice(1 + sigCount * 64);
  const extraSignatures = sigCount > 1 ? wire.slice(1 + 64, 1 + sigCount * 64) : new Uint8Array(0);
  let decoded: ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
  try {
    decoded = getCompiledTransactionMessageDecoder().decode(txMessage);
  } catch {
    throw new ApiError("policy_refused", "Malformed trigger transaction message");
  }
  if (!("instructions" in decoded)) {
    throw new ApiError("policy_refused", "Unsupported transaction version");
  }
  if (decoded.header.numSignerAccounts !== sigCount || decoded.staticAccounts[0] !== wallet) {
    throw new ApiError("policy_refused", "Trigger transaction fee payer does not match wallet");
  }
  for (const ix of decoded.instructions) {
    const program = decoded.staticAccounts[ix.programAddressIndex];
    if (
      (program === TOKEN_PROGRAM || program === TOKEN_2022_PROGRAM) &&
      ix.data !== undefined &&
      ix.data.length > 0
    ) {
      const opcode = ix.data[0] ?? -1;
      if (FORBIDDEN_TOKEN_OPCODES.has(opcode)) {
        throw new ApiError("policy_refused", "Token approvals are never permitted", {
          reason: "approval",
        });
      }
      if (opcode === TOKEN_CLOSE_ACCOUNT_OPCODE) {
        const destIdx = ix.accountIndices?.[1];
        const dest = destIdx !== undefined ? decoded.staticAccounts[destIdx] : undefined;
        if (dest !== wallet) {
          throw new ApiError("policy_refused", "CloseAccount destination must be the wallet", {
            reason: "close_authority",
          });
        }
      }
    }
    if (program === SYSTEM_PROGRAM && ix.data !== undefined && ix.data.length >= 4) {
      const sysOp =
        (ix.data[0] ?? 0) |
        ((ix.data[1] ?? 0) << 8) |
        ((ix.data[2] ?? 0) << 16) |
        ((ix.data[3] ?? 0) << 24);
      if (FORBIDDEN_SYSTEM_OPCODES.has(sysOp)) {
        const targetIdx = ix.accountIndices?.[0];
        if (targetIdx !== undefined && decoded.staticAccounts[targetIdx] === wallet) {
          throw new ApiError("policy_refused", "Wallet account ownership changes are forbidden", {
            reason: "wallet_assign",
          });
        }
      }
    }
  }
  return { sigCount, extraSignatures, txMessage };
}

/** Verifies exact bytes + wallet Ed25519 signature and returns our own re-serialized wire buffer. */
export async function verifyAndSerializeTriggerTx(
  expected: InspectedTriggerTx & { readonly wallet: Address },
  clientWire: Uint8Array,
): Promise<{ readonly ourWire: Uint8Array; readonly signature: string }> {
  const expectedLen = 1 + expected.sigCount * 64 + expected.txMessage.length;
  if (clientWire[0] !== expected.sigCount || clientWire.length !== expectedLen) {
    throw new ApiError("message_mismatch", "Signed transaction framing does not match ticket");
  }
  if (!sameBytes(clientWire.subarray(1 + expected.sigCount * 64), expected.txMessage)) {
    throw new ApiError("message_mismatch", "Signed message bytes do not match stored ticket");
  }
  if (
    expected.extraSignatures.length > 0 &&
    !sameBytes(clientWire.subarray(65, 1 + expected.sigCount * 64), expected.extraSignatures)
  ) {
    throw new ApiError("message_mismatch", "Co-signer signature slot was altered");
  }
  const walletSig = clientWire.slice(1, 65);
  const key = await getPublicKeyFromAddress(expected.wallet);
  const valid = await verifySignature(key, signatureBytes(walletSig), expected.txMessage);
  if (!valid) throw new ApiError("signature_invalid", "Wallet Ed25519 signature invalid");

  const ourWire = new Uint8Array(expectedLen);
  ourWire[0] = expected.sigCount;
  ourWire.set(walletSig, 1);
  if (expected.extraSignatures.length > 0) ourWire.set(expected.extraSignatures, 65);
  ourWire.set(expected.txMessage, 1 + expected.sigCount * 64);
  return { ourWire, signature: base58Encode(walletSig) };
}
