/**
 * SOT: payment-support, order-status-narrowing
 * WHAT   Narrowing a stored order status before a payment decides anything from it.
 * WHY    Narrowing happens in exactly one place across this service, and the payment path's
 *        version refuses rather than falls back. What a payment then does to the order is
 *        payment-rules.ts, which asks the state machine in constants.ts.
 * WHERE  services/orders/src/constants.ts, services/orders/src/payment-rules.ts
 */
import "server-only";

import { ServiceError } from "@foodos/contracts";

import { isOrderStatus, type OrderStatus } from "./constants";

/**
 * Narrows a stored status, and refuses rather than falling back. A payment is about to move
 * money; guessing at a status we cannot read is exactly the wrong place to be forgiving.
 */
export function asOrderStatusOrThrow(value: string): OrderStatus {
  if (!isOrderStatus(value)) {
    throw new ServiceError("INTERNAL", `Unrecognised order status "${value}".`);
  }
  return value;
}
