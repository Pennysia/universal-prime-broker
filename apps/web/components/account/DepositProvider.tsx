"use client";

import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import { useWallet, useWalletAuth } from "../../lib/wallet/WalletProvider";
import { DepositModal } from "./DepositModal";
import { useCashProviders } from "./use-cash-providers";

const DepositCtx = createContext<(() => void) | null>(null);

/** Returns a callback that opens the shared Deposit sheet, or null when no wallet is connected. */
export function useDeposit(): (() => void) | null {
  return useContext(DepositCtx);
}

/**
 * Single root-mounted Deposit provider matching original Pennysia's `AddFundsProvider`:
 * - Prefetches regional card providers in the background on sign-in (throttled to 30s) and
 *   refreshes on open so VPN / location changes take effect immediately.
 * - Keeps state mounted while Privy's embedded Stripe/Bridge modal takes focus, reopening the
 *   sheet on "methods" cleanly if Privy fails (never showing error banners).
 */
export function DepositProvider({ children }: { readonly children: ReactNode }) {
  const wallet = useWallet();
  const auth = useWalletAuth();
  const [open, setOpen] = useState(false);

  const address = wallet.status === "connected" ? wallet.address : null;
  const funding = auth.funding ?? null;
  const providersState = useCashProviders(funding?.cashProviders, open);

  const openDeposit = useCallback(() => {
    setOpen(true);
  }, []);

  const closeDeposit = useCallback(() => {
    setOpen(false);
  }, []);

  const reopenDeposit = useCallback(() => {
    setOpen(true);
  }, []);

  return (
    <DepositCtx.Provider value={address !== null ? openDeposit : null}>
      {children}
      {address !== null ? (
        <DepositModal
          open={open}
          address={address}
          walletName={wallet.name ?? "Pennysia wallet"}
          funding={funding}
          providersState={providersState}
          onClose={closeDeposit}
          onReopen={reopenDeposit}
        />
      ) : null}
    </DepositCtx.Provider>
  );
}
