"use client";

import type { WalletSigner } from "../../lib/wallet/signing";
import { OpenDcaOrdersCard } from "../account/OpenDcaOrdersCard";
import { OpenLimitOrdersCard } from "../account/OpenLimitOrdersCard";
import { PortfolioOrdersTable } from "../account/PortfolioOrdersTable";
import { WalletExecutionCard } from "../account/WalletExecutionCard";

export interface PortfolioOrdersTabProps {
  readonly wallet: string;
  readonly signer: WalletSigner | null;
  readonly fetchFn: typeof fetch;
}

/** Combined Orders tab panel: execution scorecard, Spot Limit, Recurring DCA, and history/Tax CSV. */
export function PortfolioOrdersTab({ wallet, signer, fetchFn }: PortfolioOrdersTabProps) {
  return (
    <div id="portfolio-panel-orders" role="tabpanel" aria-labelledby="portfolio-tab-orders">
      <WalletExecutionCard wallet={wallet} fetchFn={fetchFn} />
      <OpenLimitOrdersCard wallet={wallet} signer={signer} fetchFn={fetchFn} />
      <OpenDcaOrdersCard wallet={wallet} signer={signer} fetchFn={fetchFn} />
      <PortfolioOrdersTable wallet={wallet} fetchFn={fetchFn} />
    </div>
  );
}
