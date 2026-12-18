/**
 * SOT: guest-review-route, t-review-page
 * WHAT   The review form, addressed to the restaurant and branch this session belongs to.
 * WHY    Which restaurant is being reviewed comes from the signed session, never from the form.
 * WHERE  apps/web/src/features/table/review-form.tsx
 */
import { ReviewForm } from "@/features/table/review-form";
import { api } from "@/trpc/server";

export default async function TableReviewPage() {
  const session = await api.qrSession.current({});
  return (
    <ReviewForm
      restaurantId={session.context.restaurantId}
      branchId={session.context.branchId}
      restaurantName={session.context.restaurantName}
    />
  );
}
