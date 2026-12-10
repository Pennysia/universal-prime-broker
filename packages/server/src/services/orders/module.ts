import type { AppModule } from "../../module";
import { notImplemented } from "../../module";

/** Build, submit, settle and receipts (orders lane). Scaffold stub. */
export const ordersModule: AppModule<"orders"> = {
  id: "orders",
  create: () => ({
    routes: [],
    api: {
      get: () => notImplemented("orders.get"),
      findBySignature: () => notImplemented("orders.findBySignature"),
    },
  }),
};
