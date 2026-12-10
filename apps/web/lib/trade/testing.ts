/**
 * Trade fixtures for tests, decoded from the contract's constructed examples (only tests may
 * import those, so they are passed in), plus small builders for variations.
 */
import { decode } from "@upb/core/contract/codec";
import { type MetaView, MetaViewSchema } from "@upb/core/contract/meta";
import { BuildTicketSchema, OrderViewSchema } from "@upb/core/contract/order";
import type { WireSchema } from "@upb/core/contract/primitives";
import { QuoteBookSchema } from "@upb/core/contract/quote";
import { TokenListSchema } from "@upb/core/contract/tokens";
import type { TokenInfo } from "@upb/core/model/amount";
import type { QuoteBook } from "@upb/core/model/offer";
import type { BuildTicket, OrderView } from "@upb/core/model/order";

function decodeAs<T>(schema: WireSchema<T>, example: unknown): T {
  const decoded = decode(schema, JSON.stringify(example));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

export const decodeBook = (example: unknown): QuoteBook => decodeAs(QuoteBookSchema, example);
export const decodeTicket = (example: unknown): BuildTicket => decodeAs(BuildTicketSchema, example);
export const decodeOrder = (example: unknown): OrderView => decodeAs(OrderViewSchema, example);
export const decodeMeta = (example: unknown): MetaView => decodeAs(MetaViewSchema, example);
export const decodeTokens = (example: unknown): TokenInfo[] =>
  decodeAs(TokenListSchema, example).tokens;
