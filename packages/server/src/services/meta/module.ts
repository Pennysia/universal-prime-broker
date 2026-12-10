import type { AppModule } from "../../module";
import { notImplemented } from "../../module";

/** GET /api/v1/meta and /api/v1/tokens (quote lane). Scaffold stub. */
export const metaModule: AppModule<"meta"> = {
  id: "meta",
  create: () => ({
    routes: [],
    api: { meta: () => notImplemented("meta.meta") },
  }),
};
