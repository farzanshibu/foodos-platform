/**
 * SOT: guest-orders-route, t-orders-page
 * WHAT   Where a guest follows what they ordered.
 * WHY    The tracker polls on its own at the session's interval, so the page hands it nothing.
 * WHERE  apps/web/src/features/table/order-tracker.tsx
 */
import { OrderTracker } from "@/features/table/order-tracker";

export default function TableOrdersPage() {
  return <OrderTracker />;
}
