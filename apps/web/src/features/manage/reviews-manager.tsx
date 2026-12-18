/**
 * SOT: reviews-manager, review-reply, review-moderation
 * WHAT   What guests said, and the restaurant's reply.
 * WHY    A restaurant can reply and it can flag, but it cannot edit or quietly delete a
 *        rating. Flagging sends it to platform moderation rather than hiding it - a product
 *        where criticism can be removed by the person criticised is a product whose reviews
 *        mean nothing. So reporting lives in the card's menu, out of the way of replying.
 * HOW    The reply box is on the card itself, because replying is the whole point of this
 *        screen and a dialog per reply is a tap per reply nobody needs.
 * WHERE  services/crm/src/crm.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@foodos/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@foodos/ui/empty";
import { Gate, useAccess } from "@foodos/ui/gate";
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@foodos/ui/input-group";
import { Item, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { Flag01Icon, MoreHorizontalIcon, SentIcon, StarIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { PageShell } from "@/features/manage/page-shell";
import { useTRPC } from "@/trpc/react";

type Review = OutputOf<"review", "read">["items"][number];
type Tone = NonNullable<React.ComponentProps<typeof Badge>["variant"]>;

function lookOf(status: Review["status"]): { label: string; tone: Tone } {
  switch (status) {
    case "pending":
      return { label: "Pending", tone: "outline" };
    case "published":
      return { label: "Published", tone: "secondary" };
    case "flagged":
      return { label: "Reported", tone: "destructive" };
    case "removed":
      return { label: "Removed", tone: "outline" };
  }
}

export function ReviewsManager() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [unansweredOnly, setUnansweredOnly] = useState(false);
  /** The card whose reply is being sent, so only its button spins. */
  const [replying, setReplying] = useState<string | null>(null);

  const reviews = useQuery(
    trpc.review.list.queryOptions({ limit: 50, cursor: null, withReplyOnly: false }),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.review.list.queryKey() });
  };
  const reply = useMutation(
    trpc.review.reply.mutationOptions({
      onSuccess: () => {
        refresh();
        toast.success("Reply posted");
      },
      onSettled: () => {
        setReplying(null);
      },
    }),
  );
  const moderate = useMutation(trpc.review.moderate.mutationOptions({ onSuccess: refresh }));

  const all = reviews.data?.items ?? [];
  const unanswered = all.filter((review) => review.reply === null).length;
  const shown = all.filter((review) => !unansweredOnly || review.reply === null);

  return (
    <PageShell
      title="Reviews"
      description="Replying is the whole point. A reply on a bad review reads better than no bad reviews."
      action={
        <ToggleGroup
          variant="outline"
          aria-label="Which reviews"
          deselectable={false}
          value={[unansweredOnly ? "unanswered" : "all"]}
          onValueChange={(next) => {
            setUnansweredOnly(next[0] === "unanswered");
          }}
        >
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          <ToggleGroupItem value="unanswered">
            Needs a reply
            {reviews.data === undefined ? null : (
              <Badge variant={unanswered === 0 ? "secondary" : "warning"}>{unanswered}</Badge>
            )}
          </ToggleGroupItem>
        </ToggleGroup>
      }
    >
      <Denial error={reply.error} resource="review" />
      <Denial error={moderate.error} resource="review" />

      {reviews.data === undefined ? (
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-40 w-full" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={StarIcon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>
              {unansweredOnly ? "Every review has a reply" : "No reviews here"}
            </EmptyTitle>
            <EmptyDescription>
              {unansweredOnly
                ? "Nothing is waiting on you. New reviews land here first."
                : "Guests are asked after their order is completed, and from the feedback QR."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex flex-col gap-3">
          {shown.map((review) => (
            <li key={review.id}>
              <ReviewCard
                review={review}
                sending={reply.isPending && replying === review.id}
                disabled={reply.isPending}
                onReply={(text) => {
                  setReplying(review.id);
                  reply.mutate({ id: review.id, reply: text });
                }}
                onFlag={() => {
                  const flagged = review.status === "flagged";
                  moderate.mutate(
                    {
                      action: flagged ? "unflag" : "flag",
                      id: review.id,
                      reason: "Reported by the restaurant",
                    },
                    {
                      onSuccess: () => {
                        toast.success(flagged ? "Report withdrawn" : "Reported to moderation");
                      },
                    },
                  );
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

/** Five marks, filled to the rounded score. Read out as a number, not as five glyphs. */
function Stars({ score }: { score: number }) {
  const filled = Math.max(0, Math.min(5, Math.round(score)));
  return (
    <span role="img" aria-label={`${score.toFixed(1)} out of 5`} className="tracking-tight">
      <span className="text-warning">{"★".repeat(filled)}</span>
      <span className="text-muted-foreground">{"★".repeat(5 - filled)}</span>
    </span>
  );
}

function ReviewCard({
  review,
  sending,
  disabled,
  onReply,
  onFlag,
}: {
  review: Review;
  sending: boolean;
  disabled: boolean;
  onReply: (text: string) => void;
  onFlag: () => void;
}) {
  const [draft, setDraft] = useState("");
  const canModerate = useAccess("review", "manage").allowed;
  const status = lookOf(review.status);

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Stars score={review.overall} />
          <span className="text-muted-foreground text-sm">
            {review.overall.toFixed(1)} · {review.authorName ?? "Guest"}
          </span>
        </CardTitle>
        <CardDescription>
          Food {review.food} · service {review.service} · ambience {review.ambience} · value{" "}
          {review.value}
        </CardDescription>
        <CardAction className="flex items-center gap-1">
          <Badge variant={status.tone}>{status.label}</Badge>
          {canModerate ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="ghost" size="icon" aria-label="More for this review" />}
              >
                <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    variant={review.status === "flagged" ? "default" : "destructive"}
                    onSelect={onFlag}
                  >
                    <HugeiconsIcon icon={Flag01Icon} strokeWidth={2} />
                    {review.status === "flagged" ? "Withdraw report" : "Report to moderation"}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        {review.body === null ? null : <p className="text-foreground text-sm">{review.body}</p>}

        {review.reply === null ? (
          <Gate resource="review" operation="update">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (draft.trim() !== "") onReply(draft.trim());
              }}
            >
              <InputGroup>
                <InputGroupTextarea
                  value={draft}
                  aria-label={`Reply to ${review.authorName ?? "this guest"}`}
                  placeholder="Thanks for letting us know…"
                  onChange={(event) => {
                    setDraft(event.target.value);
                  }}
                />
                <InputGroupAddon align="block-end" className="justify-end">
                  <Button type="submit" size="sm" disabled={disabled || draft.trim() === ""}>
                    {sending ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <HugeiconsIcon icon={SentIcon} strokeWidth={2} data-icon="inline-start" />
                    )}
                    Reply
                  </Button>
                </InputGroupAddon>
              </InputGroup>
            </form>
          </Gate>
        ) : (
          <Item variant="muted" size="sm">
            <ItemContent>
              <ItemTitle>Your reply</ItemTitle>
              <ItemDescription className="line-clamp-none">{review.reply}</ItemDescription>
            </ItemContent>
          </Item>
        )}
      </CardContent>
    </Card>
  );
}
