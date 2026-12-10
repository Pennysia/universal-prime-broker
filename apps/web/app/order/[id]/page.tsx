import { notFound } from "next/navigation";
import { OrderScreen } from "../../../components/trade/OrderScreen";
import { isOrderId } from "../../../lib/trade/order-page";

/** One order's receipt, read-only and shareable by its unguessable id. */
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isOrderId(id)) notFound();
  return (
    <main>
      <h1>Order</h1>
      <OrderScreen key={id} orderId={id} />
    </main>
  );
}
