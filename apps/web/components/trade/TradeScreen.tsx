"use client";

import type { Raw } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import errorStyles from "../../app/error.module.css";
import { useResource } from "../../lib/api/useResource";
import {
  assertCta,
  type CtaAction,
  type CtaInput,
  ctaState,
  MIN_OFFER_LEFT_MS,
  pickerOpen,
  type RiskTick as Tick,
} from "../../lib/trade/cta";
import { rankedOffers, tokenLookup } from "../../lib/trade/offers";
import { orderPath } from "../../lib/trade/order-page";
import { type ResumeFrom, resumeFrom, resumeOn } from "../../lib/trade/resume";
import { selectedOffer, visibleBook, visibleError } from "../../lib/trade/store";
import { useOrder } from "../../lib/trade/useOrder";
import { type InitialPair, useRenderAt, useTrade } from "../../lib/trade/useTrade";
import { errorCopy } from "../../lib/ui/errors";
import {
  useWallet,
  useWalletAuth,
  useWalletStore,
  useWallets,
} from "../../lib/wallet/WalletProvider";
import { Card } from "../ui/Card";
import { WalletButton } from "../wallet/WalletButton";
import { WalletPicker } from "../wallet/WalletPicker";
import { amountProblem } from "./AmountInput";
import { CrossChainIntentPanel } from "./CrossChainIntentPanel";
import { FundsLine } from "./FundsLine";
import { OfferTable } from "./OfferTable";
import { OrderProgress } from "./OrderProgress";
import { Receipt } from "./Receipt";
import { ReferenceLine } from "./ReferenceLine";
import { RiskTick } from "./RiskTick";
import { SwapButton } from "./SwapButton";
import { TradeForm } from "./TradeForm";
import styles from "./TradeScreen.module.css";

/** The trade screen: inputs, live offers against the market, and the one trade button. */
export function TradeScreen({ initialPair }: { initialPair?: InitialPair } = {}) {
  const [tokensAttempt, setTokensAttempt] = useState(0);
  const [metaAttempt, setMetaAttempt] = useState(0);
  const tokensResource = useResource(
    tokensAttempt === 0 ? "tokens" : `tokens:${tokensAttempt}`,
    (api, signal) => api.tokens({ signal }),
  );
  const metaResource = useResource(
    metaAttempt === 0 ? "meta" : `meta:${metaAttempt}`,
    (api, signal) => api.meta({ signal }),
  );
  const tokens = tokensResource.data?.tokens ?? null;
  const meta = metaResource.data;
  const bootError = tokensResource.error ?? metaResource.error;
  const retryBoot = () => {
    if (tokensResource.error !== null) setTokensAttempt((n) => n + 1);
    if (metaResource.error !== null) setMetaAttempt((n) => n + 1);
  };
  const wallet = useWallet();
  const walletAuth = useWalletAuth();
  const walletStore = useWalletStore();
  const wallets = useWallets();
  const { state, store, fetcher } = useTrade(tokens, wallet.address, initialPair);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [tick, setTick] = useState<Tick | null>(null);
  const [picking, setPicking] = useState(false);
  // Close the picker once a wallet connects (state adjusted during render, React's pattern).
  const picker = pickerOpen(picking, wallet.status === "connected");
  if (picker !== picking) setPicking(picker);
  const { runner, event, recoveredOrderId, dismissRecovered } = useOrder();
  /** The book's market out when the order started: the receipt's market at quote. */
  const startedMarketOut = useRef<Raw | null>(null);
  /**
   * Set by Rebuild or a Swap on an expiring offer: the book, inputs and offer on screen. The next
   * new book starts the order only on those terms (resumeOn); otherwise it waits for a click.
   */
  const rebuildFrom = useRef<ResumeFrom | null>(null);
  const rebuild = () => {
    rebuildFrom.current = resumeFrom(state.key, book, offer, Date.now());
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

  const ctaInput = (at: number, forOffer: Offer | null = offer): CtaInput => {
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
      offer: forOffer,
      quoteKey: state.key,
      funds: null,
      tick,
      ordering: locked,
      now: at,
    };
  };
  const cta = ctaState(ctaInput(now));

  const startSwap = (chosen: Offer | null) => {
    const signer = walletStore.signer();
    if (signer === null || book === null || chosen === null) return;
    startedMarketOut.current = book.reference.marketOut;
    store.setPhase("order");
    const intent = {
      quoteId: book.quoteId,
      offerId: chosen.id,
      taker: signer.address,
      offer: chosen,
    };
    void runner.start(intent, signer).finally(() => store.setPhase("edit"));
  };

  const onAction = (action: CtaAction) => {
    const fresh = ctaState(ctaInput(Date.now()));
    if (!fresh.enabled || fresh.action !== action) return;
    assertCta(fresh, action);
    if (action === "connect") {
      if (walletAuth.mode === "privy") walletAuth.openSignIn?.();
      else setPicking(true);
    }
    if (action === "requote") fetcher.fetch();
    if (action === "requote_swap") rebuild();
    if (action === "swap") startSwap(offer);
  };

  const onRebuild = () => {
    runner.dismiss();
    rebuild();
  };

  // After Rebuild or a Swap on an expiring offer, the first new book starts the order only for
  // the same inputs and offer, at a floor no lower, and if the button would allow it then.
  const resume = useRef(() => {});
  resume.current = () => {
    const from = rebuildFrom.current;
    if (from === null) return;
    const next = resumeOn(from, state.key, book, Date.now());
    if (next.kind === "wait") return;
    rebuildFrom.current = null;
    if (next.kind === "stop") return;
    store.select(next.offer.id);
    const fresh = ctaState(ctaInput(Date.now(), next.offer));
    if (!fresh.enabled || fresh.action !== "swap") return;
    assertCta(fresh, "swap");
    startSwap(next.offer);
  };
  const quoteId = book?.quoteId ?? null;
  useEffect(() => {
    if (quoteId !== null) resume.current();
  }, [quoteId]);

  const touch = () => store.touch();

  return (
    <>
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
          {picker ? (
            <WalletPicker
              wallets={wallets}
              connecting={wallet.status === "connecting" ? wallet.name : null}
              error={wallet.error}
              onPick={(name) => {
                const target = wallets.find((w) => w.name === name);
                if (target !== undefined) void walletStore.connect(target);
              }}
              onCancel={() => walletStore.cancelConnect()}
            />
          ) : null}
        </Card>
        <div className={styles["column"]}>
          {bootError !== null ? (
            <div className={errorStyles["retryRow"]} role="alert">
              <p className={styles["error"]}>
                {tokensResource.error !== null
                  ? "Could not load token list: "
                  : "Could not load service info: "}
                {errorCopy(bootError, "read").line}
              </p>
              <button type="button" className={errorStyles["secondary"]} onClick={retryBoot}>
                Retry
              </button>
            </div>
          ) : null}
          {event === null && recoveredOrderId !== null ? (
            <div className={errorStyles["retryRow"]} role="status">
              <p className={errorStyles["message"]}>
                An order was still in progress before this page reloaded.
              </p>
              <div className={errorStyles["actions"]}>
                <Link
                  href={orderPath(recoveredOrderId)}
                  className={errorStyles["primary"]}
                  onClick={dismissRecovered}
                >
                  Check order
                </Link>
                <button
                  type="button"
                  className={errorStyles["secondary"]}
                  onClick={dismissRecovered}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ) : null}
          {event !== null ? (
            <OrderProgress
              event={event}
              tokens={lookup}
              onConfirm={() => runner.confirmSign()}
              onRebuild={onRebuild}
              onDismiss={() => runner.dismiss()}
            />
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
      <CrossChainIntentPanel />
    </>
  );
}
