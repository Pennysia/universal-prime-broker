"use client";

import { useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import {
  assertCta,
  type CtaAction,
  type CtaInput,
  ctaState,
  MIN_OFFER_LEFT_MS,
  type RiskTick as Tick,
} from "../../lib/trade/cta";
import { rankedOffers, tokenLookup } from "../../lib/trade/offers";
import { selectedOffer, visibleBook, visibleError } from "../../lib/trade/store";
import { useRenderAt, useTrade } from "../../lib/trade/useTrade";
import { errorCopy } from "../../lib/ui/errors";
import { useWallet, useWalletStore, useWallets } from "../../lib/wallet/WalletProvider";
import { Card } from "../ui/Card";
import { WalletButton } from "../wallet/WalletButton";
import { WalletPicker } from "../wallet/WalletPicker";
import { amountProblem } from "./AmountInput";
import { FundsLine } from "./FundsLine";
import { OfferTable } from "./OfferTable";
import { ReferenceLine } from "./ReferenceLine";
import { RiskTick } from "./RiskTick";
import { SwapButton } from "./SwapButton";
import { TradeForm } from "./TradeForm";
import styles from "./TradeScreen.module.css";

/** The trade screen: inputs, live offers against the market, and the one trade button. */
export function TradeScreen() {
  const tokensResource = useResource("tokens", (api, signal) => api.tokens({ signal }));
  const metaResource = useResource("meta", (api, signal) => api.meta({ signal }));
  const tokens = tokensResource.data?.tokens ?? null;
  const meta = metaResource.data;
  const wallet = useWallet();
  const walletStore = useWalletStore();
  const wallets = useWallets();
  const { state, store, fetcher } = useTrade(tokens, wallet.address);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [tick, setTick] = useState<Tick | null>(null);
  const [picking, setPicking] = useState(false);

  const lookup = useMemo(() => tokenLookup(tokens ?? []), [tokens]);
  const book = visibleBook(state);
  const offer = selectedOffer(state);
  const error = visibleError(state);
  const rankedBy = book === null ? "net" : rankedOffers(book).rankedBy;
  const now = useRenderAt(offer === null ? null : offer.expiresAt - MIN_OFFER_LEFT_MS);
  const { sell, buy } = state.inputs;
  const locked = state.phase === "order";

  const ctaInput = (at: number): CtaInput => {
    const problem = amountProblem(state.inputs.amount, sell?.decimals ?? null);
    return {
      ordersAvailable: meta === null ? null : meta.capabilities.orders,
      connected: wallet.status === "connected",
      connecting: wallet.status === "connecting",
      hasTokens: sell !== null && buy !== null && sell.mint !== buy.mint,
      amount:
        state.inputs.amount.trim() === ""
          ? { kind: "empty" }
          : problem !== null
            ? { kind: "invalid", why: problem }
            : { kind: "ok" },
      loading: state.loading,
      error,
      offer,
      funds: null,
      tick,
      ordering: locked,
      now: at,
    };
  };
  const cta = ctaState(ctaInput(now));

  const onAction = (action: CtaAction) => {
    const fresh = ctaState(ctaInput(Date.now()));
    if (!fresh.enabled || fresh.action !== action) return;
    assertCta(fresh, action);
    if (action === "connect") setPicking(true);
    if (action === "requote") fetcher.fetch();
  };

  const touch = () => store.touch();

  return (
    <div className={styles["layout"]}>
      <Card title="Swap" aside={<WalletButton />}>
        <TradeForm
          tokens={tokens ?? []}
          inputs={state.inputs}
          offer={offer}
          rankedBy={rankedBy}
          locked={locked}
          onInputs={(patch) => store.setInputs(patch)}
          onFlip={() => store.flip()}
        />
        {offer !== null && sell !== null && buy !== null ? (
          <FundsLine offer={offer} sell={sell} buy={buy} meta={meta} />
        ) : null}
        {offer !== null ? (
          <RiskTick offer={offer} tick={tick} disabled={locked} onChange={setTick} />
        ) : null}
        <SwapButton state={cta} onAction={onAction} />
        {picking && wallet.status !== "connected" ? (
          <WalletPicker
            wallets={wallets}
            connecting={wallet.status === "connecting" ? wallet.name : null}
            onPick={(name) => {
              const target = wallets.find((w) => w.name === name);
              if (target !== undefined) void walletStore.connect(target);
            }}
          />
        ) : null}
      </Card>
      <div className={styles["column"]}>
        {book !== null ? (
          <>
            <OfferTable
              book={book}
              tokens={lookup}
              selectedId={offer?.id ?? null}
              expandedId={expanded}
              disabled={locked}
              onSelect={(id) => {
                touch();
                store.select(id);
              }}
              onToggle={(id) => {
                touch();
                setExpanded((open) => (open === id ? null : id));
              }}
            />
            <ReferenceLine book={book} tokens={lookup} attribution={meta?.attribution ?? null} />
          </>
        ) : error !== null ? (
          <p className={styles["error"]}>{errorCopy(error, "read").line}</p>
        ) : (
          <p className={styles["empty"]}>{state.loading ? "Quoting…" : "No offers yet"}</p>
        )}
      </div>
    </div>
  );
}
