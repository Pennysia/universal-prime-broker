import { parseConfig } from "./parse";
import type { Config } from "./schema";

/** The one place the server's environment is read (design 2.5). Call once at boot. */
export function loadConfig(): Config {
  return parseConfig(process.env);
}
