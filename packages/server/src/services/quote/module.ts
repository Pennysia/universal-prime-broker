import type { AppModule } from "../../module";
import { notImplemented } from "../../module";

/** GET /api/v1/quote and the quote cache (quote lane). Scaffold stub. */
export const quoteModule: AppModule<"quote"> = {
  id: "quote",
  create: () => ({
    routes: [],
    api: {
      quote: () => notImplemented("quote.quote"),
      loadQuotedOffer: () => notImplemented("quote.loadQuotedOffer"),
      recordPrioritySample: () => notImplemented("quote.recordPrioritySample"),
      providerStatus: () => notImplemented("quote.providerStatus"),
    },
  }),
};
