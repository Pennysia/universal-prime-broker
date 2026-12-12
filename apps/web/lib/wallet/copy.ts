/** One short line per wallet error (founder copy: one line, the step, whether anything was sent). */
import type { WalletErrorCode } from "./store";

export function walletErrorLine(code: WalletErrorCode): string {
  switch (code) {
    case "not_connected":
      return "Wallet not connected.";
    case "rejected":
      return "Declined in the wallet.";
    case "timeout":
      return "The wallet did not answer in time.";
    case "expired":
      return "Order expired before signing.";
    case "changed":
      return "The wallet changed the transaction.";
    case "no_account":
      return "The wallet gave no account that can sign.";
    case "unsupported":
      return "This wallet cannot sign messages.";
    case "failed":
      return "The wallet failed.";
  }
}
