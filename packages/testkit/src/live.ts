/**
 * The live-test gate: `*.live.test.ts` files call `describe.skipIf(!live())`. The one place
 * outside packages/config that reads the environment (design 2.3).
 */
export function live(): boolean {
  return process.env["UPB_LIVE"] === "1";
}
