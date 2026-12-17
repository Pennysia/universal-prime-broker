"use client";

import type { ExecutionMode } from "@upb/core/contract/order";
import { SOL_MINT } from "@upb/core/fees";
import type { Mint, Raw, TokenInfo } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useEffect, useMemo, useRef, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { useBookmarks } from "../../lib/market/bookmarks";
import type { TokenMarketData } from "../../lib/market/catalog";
import {
  assertCta,
  type CtaAction,
  type CtaInput,
  ctaState,
  MIN_OFFER_LEFT_MS,
  pickerOpen,
  type RiskTick as Tick,
} from "../../lib/trade/cta";
import { fundsCheck } from "../../lib/trade/funds";
import { rankedOffers, tokenLookup } from "../../lib/trade/offers";
import { type ResumeFrom, resumeFrom, resumeOn } from "../../lib/trade/resume";
import { selectedOffer, visibleBook, visibleError } from "../../lib/trade/store";
import { useOrder } from "../../lib/trade/useOrder";
import { useRenderAt, useTrade } from "../../lib/trade/useTrade";
import {
  useWallet,
  useWalletAuth,
  useWalletSigner,
  useWalletStore,
  useWallets,
} from "../../lib/wallet/WalletProvider";
import { amountProblem } from "../trade/AmountInput";
import { counterTokenFor } from "./amount-math";
import type { TradeSide } from "./BuyBox";
import { fetchTokenProfileCached, type TokenProfileData } from "./profile-types";

/** State and UPB execution controller for the `/t/[symbol]` product screen. */
export function useTokenProductState(
  token: TokenInfo,
  initialProfile: TokenProfileData | null = null,
) {
  const [tokensAttempt, setTokensAttempt] = useState(0);
  const [metaAttempt, setMetaAttempt] = useState(0);
  const [balanceTick, setBalanceTick] = useState(0);
  const [liveProfile, setLiveProfile] = useState<TokenProfileData | null>(initialProfile);

  useEffect(() => {
    if (initialProfile !== null && initialProfile.mint === token.mint) {
      setLiveProfile(initialProfile);
      return;
    }
    let active = true;
    void fetchTokenProfileCached(token.mint).then((data) => {
      if (active && data !== null) setLiveProfile(data);
    });
    return () => {
      active = false;
    };
  }, [token.mint, initialProfile]);

  const tokensRes = useResource(
    tokensAttempt === 0 ? "tokens" : `tokens:${tokensAttempt}`,
    (api, signal) => api.tokens({ signal }),
  );
  const metaRes = useResource(metaAttempt === 0 ? "meta" : `meta:${metaAttempt}`, (api, signal) =>
    api.meta({ signal }),
  );
  const marketRes = useResource("market", (api, signal) => api.market({ signal }));

  const wallet = useWallet();
  const signer = useWalletSigner();
  const walletAuth = useWalletAuth();
  const walletStore = useWalletStore();
  const wallets = useWallets();
  const bookmarks = useBookmarks();

  const balancesRes = useResource(
    wallet.address === null ? null : `balances:${wallet.address}:${balanceTick}`,
    (api, signal) => {
      if (wallet.address === null) throw new Error("balances called without wallet");
      return api.balances(wallet.address, { signal });
    },
  );

  const apiTokens = tokensRes.data?.tokens ?? null;
  const allTokens = useMemo(() => {
    const base = apiTokens ?? REVIEWED_TOKENS;
    return base.some((item) => item.mint === token.mint) ? base : [token, ...base];
  }, [apiTokens, token]);
  const meta = metaRes.data;
  const walletBalances = balancesRes.data;
  const bootError = tokensRes.error ?? metaRes.error;

  const marketByMint = useMemo(() => {
    const map = new Map<string, TokenMarketData>();
    for (const row of marketRes.data?.tokens ?? []) map.set(row.mint, row);
    return map;
  }, [marketRes.data]);

  const initialPair = useMemo(
    () =>
      token.symbol === "USDC"
        ? { sellSymbol: "SOL", buySymbol: "USDC" }
        : { sellSymbol: "USDC", buySymbol: token.symbol },
    [token.symbol],
  );

  const { state, store, fetcher } = useTrade(allTokens, wallet.address, initialPair);
  const { runner, event, recoveredOrderId, dismissRecovered } = useOrder();

  const [preferredCounterMint, setPreferredCounterMint] = useState<Mint | null>(null);
  const [expandedOfferId, setExpandedOfferId] = useState<string | null>(null);
  const [tick, setTick] = useState<Tick | null>(null);
  const [picking, setPicking] = useState(false);
  const [executionMode, setExecutionMode] = useState<ExecutionMode>("standard");

  const picker = pickerOpen(picking, wallet.status === "connected");
  if (picker !== picking) setPicking(picker);

  const startedMarketOut = useRef<Raw | null>(null);
  const rebuildFrom = useRef<ResumeFrom | null>(null);

  const donePhase = event?.phase === "done" ? event.order.orderId : null;
  useEffect(() => {
    if (donePhase !== null) setBalanceTick((n) => n + 1);
  }, [donePhase]);

  const lookup = useMemo(() => tokenLookup(allTokens), [allTokens]);
  const book = visibleBook(state);
  const offer = selectedOffer(state);
  const quoteError = visibleError(state);
  const rankedBy = book === null ? "net" : rankedOffers(book).rankedBy;
  const now = useRenderAt(offer === null ? null : offer.expiresAt - MIN_OFFER_LEFT_MS);
  const locked = state.phase === "order";
  const { sell, buy } = state.inputs;

  const side: TradeSide = sell?.mint === token.mint ? "sell" : "buy";
  const counterOptions = useMemo(
    () => allTokens.filter((item) => item.mint !== token.mint),
    [allTokens, token.mint],
  );
  const fallbackCounter = useMemo(
    () => counterTokenFor(token, allTokens, preferredCounterMint) ?? token,
    [token, allTokens, preferredCounterMint],
  );
  const activeCounter =
    side === "buy"
      ? sell !== null && sell.mint !== token.mint
        ? sell
        : fallbackCounter
      : buy !== null && buy.mint !== token.mint
        ? buy
        : fallbackCounter;

  const ctaInput = (at: number, forOffer: Offer | null = offer): CtaInput => {
    const problem = amountProblem(state.inputs.amount, sell?.decimals ?? null);
    const balancesForFunds =
      walletBalances !== null && sell !== null
        ? {
            solLamports: walletBalances.lamports,
            sellToken: sell.mint === SOL_MINT ? null : (walletBalances.tokens[sell.mint] ?? null),
          }
        : null;
    const funds =
      forOffer !== null && buy !== null ? fundsCheck(forOffer, buy, meta, balancesForFunds) : null;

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
      error: quoteError,
      offer: forOffer,
      quoteKey: state.key,
      funds,
      tick,
      ordering: locked,
      now: at,
    };
  };
  const cta = ctaState(ctaInput(now));

  const startSwap = (chosen: Offer | null) => {
    const activeSigner = walletStore.signer();
    if (activeSigner === null || book === null || chosen === null) return;
    startedMarketOut.current = book.reference.marketOut;
    store.setPhase("order");
    const intent = {
      quoteId: book.quoteId,
      offerId: chosen.id,
      taker: activeSigner.address,
      offer: chosen,
      executionMode,
    };
    void runner.start(intent, activeSigner).finally(() => store.setPhase("edit"));
  };

  const rebuild = () => {
    rebuildFrom.current = resumeFrom(state.key, book, offer, Date.now());
    fetcher.fetch();
  };

  const openSignIn = () => {
    if (walletAuth.mode === "privy") walletAuth.openSignIn?.();
    else setPicking(true);
  };

  const onAction = (action: CtaAction) => {
    const fresh = ctaState(ctaInput(Date.now()));
    if (!fresh.enabled || fresh.action !== action) return;
    assertCta(fresh, action);
    if (action === "connect") openSignIn();
    if (action === "requote") fetcher.fetch();
    if (action === "requote_swap") rebuild();
    if (action === "swap") startSwap(offer);
  };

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

  const retryBoot = () => {
    if (tokensRes.error !== null) setTokensAttempt((n) => n + 1);
    if (metaRes.error !== null) setMetaAttempt((n) => n + 1);
  };

  return {
    allTokens,
    meta,
    wallet,
    signer,
    walletStore,
    wallets,
    walletBalances,
    bookmarks,
    openSignIn,
    bootError,
    bootErrorPrefix:
      tokensRes.error !== null ? "Could not load token list: " : "Could not load service info: ",
    retryBoot,
    marketByMint,
    tokenMarket: marketByMint.get(token.mint) ?? null,
    state,
    store,
    runner,
    event,
    recoveredOrderId,
    dismissRecovered,
    startedMarketOut: startedMarketOut.current,
    lookup,
    book,
    offer,
    quoteError,
    rankedBy,
    locked,
    side,
    counterOptions,
    activeCounter,
    expandedOfferId,
    setExpandedOfferId,
    tick,
    setTick,
    picker,
    cta,
    rebuild,
    refreshQuotes: () => fetcher.fetch(),
    onAction,
    setPreferredCounterMint,
    liveProfile,
    executionMode,
    setExecutionMode,
  };
}
