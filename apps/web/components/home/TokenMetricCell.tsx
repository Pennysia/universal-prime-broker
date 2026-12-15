"use client";

import type { ProviderId } from "@upb/core/model/offer";
import type { ReactNode } from "react";
import type { EnrichedToken } from "../../lib/market/catalog";
import { CellHoverPopover } from "./CellHoverPopover";
import {
  ChangePopover,
  MarketCapPopover,
  PricePopover,
  VolumePopover,
} from "./TokenMetricPopovers";
import {
  BuyFlowPopover,
  HoldersPopover,
  LiquidityPopover,
  ProvidersPopover,
} from "./TokenOnchainPopovers";
import { FundingPopover, OpenInterestPopover } from "./TokenPerpsPopovers";

export type TokenMetricKind =
  | "price"
  | "change"
  | "mcap"
  | "volume"
  | "openInterest"
  | "funding"
  | "buyFlow"
  | "liquidity"
  | "holders"
  | "providers";

const CELL_META: Readonly<
  Record<
    TokenMetricKind,
    { readonly title: string; readonly align: "left" | "center" | "right"; readonly wide?: boolean }
  >
> = {
  price: { title: "Price details", align: "left" },
  change: { title: "Price change", align: "center" },
  mcap: { title: "Market cap", align: "center" },
  volume: { title: "24h volume", align: "center" },
  openInterest: { title: "Open interest", align: "center", wide: true },
  funding: { title: "Funding rate", align: "center", wide: true },
  buyFlow: { title: "Buy flow", align: "center" },
  liquidity: { title: "Liquidity", align: "right" },
  holders: { title: "Holders", align: "right" },
  providers: { title: "Eligible providers", align: "right", wide: true },
};

export interface TokenMetricCellProps {
  readonly metric: TokenMetricKind;
  readonly token: EnrichedToken;
  readonly href: string;
  readonly activeProviders?: readonly ProviderId[] | null;
  readonly children: ReactNode;
}

/** Shared table-cell hover wrapper rendering the right interactive breakdown popover per column. */
export function TokenMetricCell({
  metric,
  token,
  href,
  activeProviders = null,
  children,
}: TokenMetricCellProps) {
  const cfg = CELL_META[metric];
  const renderContent = () => {
    switch (metric) {
      case "price":
        return <PricePopover token={token} />;
      case "change":
        return <ChangePopover token={token} />;
      case "mcap":
        return <MarketCapPopover token={token} />;
      case "volume":
        return <VolumePopover token={token} />;
      case "openInterest":
        return <OpenInterestPopover token={token} />;
      case "funding":
        return <FundingPopover token={token} />;
      case "buyFlow":
        return <BuyFlowPopover token={token} />;
      case "liquidity":
        return <LiquidityPopover token={token} />;
      case "holders":
        return <HoldersPopover token={token} />;
      case "providers":
        return <ProvidersPopover token={token} activeProviders={activeProviders} />;
    }
  };

  return (
    <CellHoverPopover
      href={href}
      align={cfg.align}
      wide={cfg.wide === true}
      label={`${cfg.title} for ${token.symbol}`}
      renderContent={renderContent}
    >
      {children}
    </CellHoverPopover>
  );
}
