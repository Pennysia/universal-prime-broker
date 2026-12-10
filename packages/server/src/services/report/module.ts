import type { AppModule } from "../../module";
import { notImplemented } from "../../module";

/** The fill report jobs (report lane). Scaffold stub. */
export const reportModule: AppModule<"report"> = {
  id: "report",
  create: () => ({
    routes: [],
    api: {
      get: () => notImplemented("report.get"),
      start: () => notImplemented("report.start"),
    },
  }),
};
