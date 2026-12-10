"use client";

import type { Raw } from "@upb/core/model/amount";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { useOrder } from "../../lib/trade/useOrder";
import { useRenderAt, useTrade } from "../../lib/trade/useTrade";
import { errorCopy } from "../../lib/ui/errors";
import { useWallet, useWalletStore, useWallets } from "../../lib/wallet/WalletProvider";
import { Card } from "../ui/Card";
import { WalletButton } from "../wallet/WalletButton";
import { WalletPicker } from "../wallet/WalletPicker";
import { amountProblem } from "./AmountInput";
import { FundsLine } from "./FundsLine";
import { OfferTable } from "./OfferTable";
import { OrderProgress } from "./OrderProgress";
import { Receipt } from "./Receipt";
import { ReferenceLine } from "./ReferenceLine";
import { RiskTick } from "./RiskTick";
import { SwapButton } from "./SwapButton";
import { TradeForm } from "./TradeForm";
import styles from "./TradeScreen.module.css";

/** How long after a re-quote a new book may still start the order the click asked for. */
const RESUME_MS = 8_000;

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
  const { runner, event } = useOrder();
  /** The book's market out when the order started: the receipt's market at quote. */
  const startedMarketOut = useRef<Raw | null>(null);
  /**
   * Set by Rebuild or a Swap on an expiring offer: the quote it came from and when. The next new
   * book within RESUME_MS starts the order.
   */
  const rebuildFrom = useRef<{ quoteId: string; at: number } | null>(null);
  const rebuild = () => {
    rebuildFrom.current = { quoteId: book?.quoteId ?? "", at: Date.now() };
    fetcher.fetch();
  };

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
      quoteKey: state.key,
      funds: null,
      tick,
      ordering: locked,
      now: at,
    };
  };
  const cta = ctaState(ctaInput(now));

  const startSwap = () => {
    const signer = walletStore.signer();
    if (signer === null || book === null || offer === null) return;
    startedMarketOut.current = book.reference.marketOut;
    store.setPhase("order");
    const intent = { quoteId: book.quoteId, offerId: offer.id, taker: signer.address };
    void runner.start(intent, signer).finally(() => store.setPhase("edit"));
  };

  const onAction = (action: CtaAction) => {
    const fresh = ctaState(ctaInput(Date.now()));
    if (!fresh.enabled || fresh.action !== action) return;
    assertCta(fresh, action);
    if (action === "connect") setPicking(true);
    if (action === "requote") fetcher.fetch();
    if (action === "requote_swap") rebuild();
    if (action === "swap") startSwap();
  };

  const onRebuild = () => {
    runner.dismiss();
    rebuild();
  };

  // After Rebuild or a Swap on an expiring offer, the first new book starts the order, if the
  // button would allow it then.
  const resume = useRef(() => {});
  resume.current = () => {
    const from = rebuildFrom.current;
    if (from === null || book === null || book.quoteId === from.quoteId) return;
    rebuildFrom.current = null;
    if (Date.now() - from.at > RESUME_MS) return;
    if (ctaState(ctaInput(Date.now())).action === "swap") onAction("swap");
  };
  const quoteId = book?.quoteId ?? null;
  useEffect(() => {
    if (quoteId !== null) resume.current();
  }, [quoteId]);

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
        {offer !== null && state.key !== null ? (
          <RiskTick
            offer={offer}
            quoteKey={state.key}
            tick={tick}
            disabled={locked}
            onChange={setTick}
          />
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
        {event !== null ? (
          <OrderProgress event={event} onRebuild={onRebuild} onDismiss={() => runner.dismiss()} />
        ) : null}
        {event?.phase === "done" && event.order.receipt !== null ? (
          <Receipt row={event.order.receipt.row} bookMarketOut={startedMarketOut.current} />
        ) : null}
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
