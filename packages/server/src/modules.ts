/** The module list, written once by the scaffold (lead-owned). Order = start order. */
import type { AppModule, ModuleId } from "./module";
import { metaModule } from "./services/meta/module";
import { ordersModule } from "./services/orders/module";
import { quoteModule } from "./services/quote/module";
import { reportModule } from "./services/report/module";

export const MODULES: readonly AppModule<ModuleId>[] = [
  metaModule,
  quoteModule,
  ordersModule,
  reportModule,
];
