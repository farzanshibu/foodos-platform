/**
 * SOT: table-party-bar, shared-basket-members, line-attribution, stream-indicator
 * WHAT   Who else is in this basket, and whether what you are looking at is current.
 * WHY    A shared list where dishes appear from nowhere is unsettling. Naming the people at
 *        the table turns "why is there a naan in my order" into "Priya added a naan", which
 *        is the entire difference between the feature working and feeling broken.
 * HOW    Names are assigned by the server, never asked for. Nobody types their name to order
 *        a dosa, and a free-text field shared with whoever else scanned that code is a field
 *        somebody writes something unpleasant into. Initials in a row of avatars say "a
 *        table" at a glance; the names underneath say who. The names are joined by the
 *        language's own list format ("Asha, Priya और Arjun"), never by a hard-coded "and".
 * WHERE  apps/web/src/features/table/table-cart-provider.tsx, cart-page.tsx
 */
"use client";

import type { PlaceKind } from "@foodos/contracts";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@foodos/ui/avatar";
import { Badge } from "@foodos/ui/badge";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@foodos/ui/item";
import { Spinner } from "@foodos/ui/spinner";

import { useCopy } from "@/features/table/i18n/locale-provider";
import type { StreamState, TableMember } from "@/features/table/table-cart-provider";

/** Avatars shown before the rest collapse into "+n". */
const SHOWN = 4;

const initialOf = (name: string) => name.trim().charAt(0).toUpperCase() || "?";

/**
 * The people at this table.
 *
 * "You" is first and marked, because the only member anybody needs to find quickly is
 * themselves - it is how they read the rest of the list.
 */
export function TableParty(props: {
  members: readonly TableMember[];
  stream: StreamState;
  /** A cinema seat's party is "at this seat", not "at this table". */
  placeKind: PlaceKind | null;
  className?: string;
}) {
  const { t, list } = useCopy();
  if (props.members.length <= 1) return null;

  const ordered = [...props.members].sort((left, right) =>
    left.isYou === right.isYou ? 0 : left.isYou ? -1 : 1,
  );

  return (
    <Item
      variant="muted"
      size="sm"
      role="region"
      aria-label={props.placeKind === "seat" ? t("party.regionSeat") : t("party.regionTable")}
      className={props.className}
    >
      <ItemMedia>
        <AvatarGroup>
          {ordered.slice(0, SHOWN).map((member) => (
            <Avatar key={member.sessionId} size="sm">
              <AvatarFallback>{initialOf(member.name)}</AvatarFallback>
            </Avatar>
          ))}
          {ordered.length > SHOWN ? (
            <AvatarGroupCount>+{ordered.length - SHOWN}</AvatarGroupCount>
          ) : null}
        </AvatarGroup>
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle>{t("party.title")}</ItemTitle>
        <ItemDescription>
          {list(
            ordered.map((member) =>
              member.isYou ? t("party.you", { name: member.name }) : member.name,
            ),
          )}
        </ItemDescription>
        {props.stream === "polling" ? (
          <p className="text-muted-foreground text-xs">{t("party.polling")}</p>
        ) : null}
      </ItemContent>
      <ItemActions>
        <LiveState stream={props.stream} />
      </ItemActions>
    </Item>
  );
}

/**
 * Said plainly, because the honest states differ.
 *
 * A table told "live" believes what it sees. A table quietly on a fallback poll must not be
 * told the same thing - the list is still correct, just a few seconds behind, and somebody
 * about to press Confirm deserves to know which of those they are looking at.
 */
function LiveState({ stream }: { stream: StreamState }) {
  const { t } = useCopy();
  if (stream === "live") return <Badge variant="success">{t("party.live")}</Badge>;
  if (stream === "polling") return <Badge variant="warning">{t("party.delayed")}</Badge>;
  return (
    <Badge variant="secondary">
      <Spinner data-icon="inline-start" />
      {t("party.connecting")}
    </Badge>
  );
}

/**
 * Whose dish this is.
 *
 * Nothing is rendered for your own lines: labelling every row "you" on a list that is mostly
 * yours is noise, and the absence of a name is a clearer signal than the word.
 */
export function AddedBy({ name, isMine }: { name: string | null; isMine: boolean }) {
  if (isMine || name === null) return null;
  return <span className="font-normal text-muted-foreground text-xs">· {name}</span>;
}
