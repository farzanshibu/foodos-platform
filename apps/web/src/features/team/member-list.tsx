/**
 * SOT: member-list-ui, invite-member-ui, remove-member-ui, station-assignment-ui,
 *      role-change-ui, role-explainer-ui
 * WHAT   The team roster, plus the four controls the registry declared for it: invite
 *        (member:create), change role (member:update), remove (member:delete) and rostering
 *        (member:manage).
 * WHY    Both permissions existed as gateway routes, subjects and audit events with
 *        nothing in the UI able to reach them. Which control a person sees is decided by
 *        the same registry rules the gateway will apply to the call itself.
 * WHY    Removing somebody is the one irreversible action on this screen, so it asks first,
 *        naming the person, rather than firing on a single click beside their name. A role
 *        change asks first too, saying which pages they will gain and lose, because a rank is
 *        what decides everything else they can see.
 * WHY    Whoever chooses a role or a station is told what it opens, in page names computed from
 *        the registry (role-words.ts) - "Kitchen station - opens Kitchen" - rather than a role
 *        name that explains nothing.
 * HOW    Gate wraps the invite button (permission, then plan, then quota) so a spent seat
 *        allowance becomes the registry's own upsell, shown in the page, instead of a
 *        request bound to fail.
 *        AccessGate hides Remove from a role that may not delete. The station toggles are
 *        `STATIONS` itself - a post typed into JSX would be a post the gateway has never
 *        heard of, and the list has exactly one home.
 * HOW    The role picker is `usePermission("member", "update")` - owner-only in the registry -
 *        offering `assignableRoles` of the viewer, and is disabled on the viewer's own row: you
 *        do not demote yourself by accident from a table. The service still refuses what the
 *        picker cannot see, such as demoting the last owner; that refusal is read in the
 *        dialog where the change was confirmed.
 * HOW    A table on a laptop, a list of rows on a phone: the same data and the same row
 *        menu, laid out for the width. The switch is CSS, so server and client agree.
 * WHERE  apps/web/src/app/(dashboard)/team/page.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import {
  assignableRoles,
  isStationGated,
  normalizeRole,
  type OrgRole,
  STATION_GATED_ROLE,
  STATIONS,
  type Station,
} from "@foodos/registry";
import { AccessGate, usePermission } from "@foodos/ui/access-gate";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@foodos/ui/alert-dialog";
import { Avatar, AvatarFallback } from "@foodos/ui/avatar";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card } from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@foodos/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@foodos/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@foodos/ui/item";
import { useUsageLabel } from "@foodos/ui/price-gate";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@foodos/ui/select";
import { Spinner } from "@foodos/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@foodos/ui/table";
import { toast } from "@foodos/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { UpgradePrompt } from "@foodos/ui/upgrade-prompt";
import { useViewer } from "@foodos/ui/viewer";
import {
  Copy01Icon,
  Delete02Icon,
  IdCardLanyardIcon,
  MoreHorizontalIcon,
  UserAdd01Icon,
  UserSwitchIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { navLabel } from "@/components/nav-links";
import { useShell } from "@/components/shell-context";
import { PageShell } from "@/features/manage/page-shell";
import {
  aRole,
  capitalised,
  changeSentence,
  roleWords,
  stationSentence,
} from "@/features/team/role-words";
import { useTRPC } from "@/trpc/react";

type Member = OutputOf<"member", "read">["items"][number];

/** Two letters for the avatar: first and last word of the name, else the email. */
function initialsOf(member: Member): string {
  const words = member.name
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const first = words[0]?.[0] ?? member.email[0] ?? "?";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

export function MemberList({ initialItems }: { initialItems: Member[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  // Who the confirmation is about, kept after it closes so its title does not change
  // mid-animation; `confirming` is whether it is open.
  const [target, setTarget] = useState<Member | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The role change being confirmed, kept after the dialog closes for the same reason.
  const [change, setChange] = useState<{ member: Member; role: OrgRole } | null>(null);
  const [changing, setChanging] = useState(false);
  const { entitlements } = useViewer();

  const members = useQuery(
    trpc.member.list.queryOptions({}, { initialData: { items: initialItems } }),
  );

  const remove = useMutation(
    trpc.member.remove.mutationOptions({
      onSuccess: () => {
        setConfirming(false);
        toast.success("Removed from the team");
        void queryClient.invalidateQueries({ queryKey: trpc.member.list.queryKey() });
      },
    }),
  );

  function askToRemove(member: Member): void {
    remove.reset();
    setTarget(member);
    setConfirming(true);
  }

  const setRole = useMutation(
    trpc.member.setRole.mutationOptions({
      onSuccess: (updated) => {
        setChanging(false);
        toast.success(`${updated.name} is now ${aRole(updated.role)}`);
        void queryClient.invalidateQueries({ queryKey: trpc.member.list.queryKey() });
      },
    }),
  );

  function askToChangeRole(member: Member, role: OrgRole): void {
    if (role === member.role) return;
    setRole.reset();
    setChange({ member, role });
    setChanging(true);
  }

  const seats = useUsageLabel("member");
  const access = useAccess("member", "create");
  // All three, in platform order. AccessGate alone hides; PriceGate alone renders children
  // when the reason is not_in_plan, so a plan that drops seats entirely would have shown the
  // invite form for an endpoint the gateway refuses. `fallback={null}`: a plan refusal is
  // said once, in the page, rather than squeezed into the header slot.
  const invite = (
    <Gate resource="member" operation="create" fallback={null}>
      <InviteDialog />
    </Gate>
  );

  // The gateway answers a query with its output or a command with a receipt. Only the
  // first shape carries rows; initialData covers the paint before the query settles.
  const data = members.data;
  const rows = data !== undefined && "items" in data ? data.items : initialItems;

  return (
    <PageShell
      title={navLabel("member", "Team")}
      description={`Who works here, what they may do, and which posts they cover. Seats ${seats}.`}
      action={rows.length === 0 ? undefined : invite}
    >
      {access.permitted && !access.decision.allowed ? (
        <UpgradePrompt decision={access.decision} />
      ) : null}

      {rows.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={IdCardLanyardIcon} strokeWidth={2} />
              </EmptyMedia>
              <EmptyTitle>No one here yet</EmptyTitle>
              <EmptyDescription>
                Invite the first teammate. They get an email, and appear here once they accept.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{invite}</EmptyContent>
          </Empty>
        </Card>
      ) : (
        <>
          {/* Laptop: one row per person, columns for the facts you scan down. */}
          <Card className="hidden py-0 md:flex">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Member</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Stations</TableHead>
                  <TableHead className="w-12 pr-5">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((member) => (
                  <TableRow key={member.id}>
                    <TableCell className="pl-5">
                      <MemberIdentity member={member} />
                    </TableCell>
                    <TableCell>
                      <RoleControl member={member} onChange={askToChangeRole} />
                    </TableCell>
                    <TableCell>
                      <Stations member={member} />
                    </TableCell>
                    <TableCell className="pr-5 text-right">
                      <RowMenu member={member} onRemove={askToRemove} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          {/* Phone: the same facts stacked, the menu still one thumb away. */}
          <div className="flex flex-col gap-2 md:hidden">
            {rows.map((member) => (
              <Item key={member.id} variant="outline" className="bg-card">
                <ItemMedia>
                  <Avatar>
                    <AvatarFallback>{initialsOf(member)}</AvatarFallback>
                  </Avatar>
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle className="max-w-full">
                    <span className="truncate">{member.name}</span>
                    <RoleControl member={member} onChange={askToChangeRole} picker="never" />
                  </ItemTitle>
                  <ItemDescription className="truncate">{member.email}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <RowMenu member={member} onRemove={askToRemove} touch />
                </ItemActions>
                <div className="flex basis-full flex-wrap items-center gap-2">
                  <RoleControl member={member} onChange={askToChangeRole} picker="only" />
                  <Stations member={member} size="lg" />
                </div>
              </Item>
            ))}
          </div>
          <StationLegend />
        </>
      )}

      <AlertDialog
        open={changing}
        onOpenChange={(open) => {
          if (!open && !setRole.isPending) setChanging(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <HugeiconsIcon icon={UserSwitchIcon} strokeWidth={2} />
            </AlertDialogMedia>
            <AlertDialogTitle>
              {change === null
                ? "Change this role?"
                : `Make ${change.member.name} ${aRole(change.role)}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {change === null
                ? null
                : changeSentence(
                    change.member.role,
                    change.role,
                    change.member.stations,
                    entitlements,
                  )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {/* In the dialog, not behind it: a refusal - the last owner, say - is read where the
              change was confirmed. */}
          <Denial error={setRole.error} resource="member" />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={setRole.isPending}>Keep it</AlertDialogCancel>
            <Button
              disabled={setRole.isPending || change === null}
              onClick={() => {
                if (change !== null) {
                  setRole.mutate({ memberId: change.member.id, role: change.role });
                }
              }}
            >
              {setRole.isPending ? <Spinner data-icon="inline-start" /> : null}
              {change === null ? "Change role" : `Make ${aRole(change.role)}`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setConfirming(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10 text-destructive">
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
            </AlertDialogMedia>
            <AlertDialogTitle>
              Remove {target === null ? "this member" : target.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They lose access to this organisation. You can invite them again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {/* In the dialog, not behind it: a refusal is read where the button was pressed. */}
          <Denial error={remove.error} resource="member" />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Keep them</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={remove.isPending || target === null}
              onClick={() => {
                if (target !== null) remove.mutate({ memberId: target.id });
              }}
            >
              {remove.isPending ? <Spinner data-icon="inline-start" /> : null}
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}

function MemberIdentity({ member }: { member: Member }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar>
        <AvatarFallback>{initialsOf(member)}</AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{member.name}</span>
        <span className="truncate text-muted-foreground text-xs">{member.email}</span>
      </div>
    </div>
  );
}

/**
 * A seat's role: a picker for whoever the registry lets change roles, a badge for everybody
 * else. The phone layout splits the two - the badge beside the name for a reader, the picker on
 * its own row for an owner - so `picker` says which half this spot draws.
 */
function RoleControl({
  member,
  onChange,
  picker = "auto",
}: {
  member: Member;
  onChange: (member: Member, role: OrgRole) => void;
  picker?: "auto" | "only" | "never";
}) {
  const mayChange = usePermission("member", "update");
  const { role: viewerRole } = useViewer();
  const { userId } = useShell();

  if (!mayChange || picker === "never") {
    // A reader always gets the badge, except where the phone layout keeps the picker's row.
    return mayChange || picker === "only" ? null : (
      <Badge variant="secondary" className="capitalize">
        {member.role}
      </Badge>
    );
  }

  const self = member.userId === userId;
  // Never above the viewer's own; the seat's current role stays listed so the picker can show it.
  const offered = assignableRoles(viewerRole);
  const options = offered.includes(member.role) ? offered : [...offered, member.role];
  const items = options.map((option) => ({ value: option, label: capitalised(option) }));

  return (
    <div className="flex items-center gap-1.5">
      <Select
        items={items}
        value={member.role}
        disabled={self}
        onValueChange={(value) => {
          if (value !== null) onChange(member, normalizeRole(value));
        }}
      >
        <SelectTrigger
          size={picker === "only" ? "default" : "sm"}
          className="w-28"
          aria-label={self ? "Your role - you cannot change your own" : `Role for ${member.name}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {items.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {self ? <Badge variant="outline">You</Badge> : null}
    </div>
  );
}

/** What each station opens, in page names the registry computed - under the roster it rules. */
function StationLegend() {
  const { entitlements } = useViewer();
  return (
    <p className="max-w-prose text-muted-foreground text-xs leading-relaxed">
      Stations decide which floor pages {aRole(STATION_GATED_ROLE)} opens:{" "}
      {STATIONS.map((station) => stationSentence(station, entitlements)).join(" · ")}. Roles above{" "}
      {STATION_GATED_ROLE} see every station.
    </p>
  );
}

function RowMenu({
  member,
  onRemove,
  touch = false,
}: {
  member: Member;
  onRemove: (member: Member) => void;
  touch?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size={touch ? "icon-touch" : "icon-sm"}
            aria-label={`Actions for ${member.name}`}
          />
        }
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        <DropdownMenuGroup>
          <DropdownMenuItem
            onSelect={() => {
              void navigator.clipboard.writeText(member.email).then(
                () => toast.success("Email copied"),
                () => toast.error("Could not copy the email"),
              );
            }}
          >
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={2} />
            Copy email
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <AccessGate resource="member" operation="delete">
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                onRemove(member);
              }}
            >
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
              Remove from team
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </AccessGate>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The invite form, in a dialog so the roster stays the first thing on the page. */
function InviteDialog() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { role: viewerRole, entitlements } = useViewer();
  // Roles this viewer may grant - never above their own. member -> [member],
  // admin -> [member, admin], owner -> all three.
  const grantableRoles = assignableRoles(viewerRole);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  // The least privileged role the registry recognises - what an unknown role degrades to.
  const [role, setRole] = useState<OrgRole>(normalizeRole(null));

  const invite = useMutation(
    trpc.member.invite.mutationOptions({
      onSuccess: () => {
        setEmail("");
        setOpen(false);
        void queryClient.invalidateQueries({ queryKey: trpc.member.list.queryKey() });
      },
    }),
  );

  const items = grantableRoles.map((option) => ({
    value: option,
    label: capitalised(option),
    words: roleWords(option, entitlements),
  }));
  const chosen = roleWords(role, entitlements);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) invite.reset();
      }}
    >
      <DialogTrigger render={<Button />}>
        <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={2} data-icon="inline-start" />
        Invite
      </DialogTrigger>
      <DialogContent>
        {/* A form, so Enter invites and the browser knows this is an email field. */}
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            const address = email.trim();
            if (address.length === 0) return;
            invite.mutate(
              { email: address, role },
              {
                // create is a command, not an rpc: the seat appears once identity has run it.
                onSuccess: () => {
                  toast.success("Invitation on its way", {
                    description: `${address} gets an email shortly.`,
                  });
                },
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Invite a teammate</DialogTitle>
            <DialogDescription>
              They get an email with a link that adds them to this organisation.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="invite-email">Email</FieldLabel>
              <Input
                id="invite-email"
                type="email"
                autoComplete="off"
                required
                placeholder="name@restaurant.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="invite-role">Role</FieldLabel>
              <Select
                items={items}
                value={role}
                onValueChange={(value) => {
                  if (value !== null) setRole(normalizeRole(value));
                }}
              >
                <SelectTrigger
                  id="invite-role"
                  className="w-full"
                  aria-describedby="invite-role-words"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {items.map((option) => (
                      <SelectItem key={option.value} value={option.value} label={option.label}>
                        <span className="flex min-w-0 flex-col">
                          <span>{option.label}</span>
                          <span className="truncate text-muted-foreground text-xs">
                            {option.words.short}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {/* Computed from the nav this grant would draw, so it cannot promise a page the
                  registry would hide or forget one it would show. */}
              <FieldDescription id="invite-role-words" className="flex flex-col gap-1.5">
                <span>{chosen.long}</span>
                {isStationGated(role) ? (
                  <span className="flex flex-col gap-0.5">
                    {STATIONS.map((station) => (
                      <span key={station}>{stationSentence(station, entitlements)}</span>
                    ))}
                  </span>
                ) : null}
                <span>You can grant your own role or any below it.</span>
              </FieldDescription>
            </Field>
          </FieldGroup>
          <Denial error={invite.error} resource="member" />
          <DialogFooter>
            <Button type="submit" disabled={email.trim().length === 0 || invite.isPending}>
              {invite.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={2} data-icon="inline-start" />
              )}
              Send invitation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The set with one post flipped, rebuilt from `STATIONS` so it comes back in the registry's
 * own order and can never contain a name the registry does not declare. The whole set is
 * sent, which is what the contract asks for: two managers each toggling their own half of a
 * roster would otherwise take turns undoing each other.
 */
function rostered(next: readonly string[]): Station[] {
  return STATIONS.filter((candidate) => next.some((value) => value === candidate));
}

/**
 * Which posts this seat works, editable by anybody the registry lets roster and read-only to
 * everybody else. The branch is `usePermission("member", "manage")` - the same question the
 * gateway will ask of the call - rather than a role compared by hand.
 *
 * It is a branch rather than an `AccessGate` because the two answers are different things:
 * a station is a fact `member:read` already returned, so somebody who may see the roster may
 * see it. What they may not do is change it, and that control simply is not rendered.
 */
function Stations({ member, size = "sm" }: { member: Member; size?: "sm" | "lg" }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const mayRoster = usePermission("member", "manage");

  const roster = useMutation(
    trpc.member.setStations.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.member.list.queryKey() });
      },
    }),
  );

  if (!mayRoster) {
    return member.stations.length === 0 ? (
      <span className="text-muted-foreground text-sm">No stations</span>
    ) : (
      <div className="flex flex-wrap items-center gap-1">
        {member.stations.map((station) => (
          <Badge key={station} variant="outline" className="capitalize">
            {station}
          </Badge>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <ToggleGroup
        multiple
        variant="outline"
        size={size}
        spacing={1}
        aria-label={`Stations for ${member.name}`}
        value={[...member.stations]}
        disabled={roster.isPending}
        onValueChange={(next) => {
          roster.mutate({ memberId: member.id, stations: rostered(next) });
        }}
      >
        {STATIONS.map((station) => (
          <ToggleGroupItem key={station} value={station} className="capitalize">
            {station}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Denial error={roster.error} resource="member" />
    </div>
  );
}
