/**
 * SOT: card-designer, printable-card, request-card-design
 * WHAT   Designing the cards that go on tables and counters: the words, the colours, and the
 *        code that makes them work.
 * WHY    Attaching a request type mints the authoritative QR on the server when the design is
 *        saved. Nothing here invents a token, because a code the server will not recognise is
 *        a code that opens an error page on something already printed.
 * HOW    The screen is the list of designs; a new one is drawn in a side panel whose form and
 *        preview (card-design-editor.tsx) are loaded with next/dynamic the first time it
 *        opens. Rendering is a command - the artwork is collected from the design once the qr
 *        service has produced it, so the row says whether it is ready.
 * HOW    A design carries ONE code, so it is the lobby poster or the counter card, never the
 *        card on seat H14. Per-place codes - a whole cinema screen of them - print as sheets
 *        from the QR codes screen, filtered to that screen; this page says so and links there.
 * WHERE  services/qr/src/card.handlers.ts, apps/web/src/features/manage/card-design-editor.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Denial } from "@foodos/ui/denial";
import { DropdownMenuGroup, DropdownMenuItem } from "@foodos/ui/dropdown-menu";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@foodos/ui/sheet";
import { Skeleton } from "@foodos/ui/skeleton";
import { toast } from "@foodos/ui/toast";
import {
  Add01Icon,
  Delete02Icon,
  Link01Icon,
  PaintBrush01Icon,
  PrinterIcon,
  QrCode01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";

import { route } from "@/components/nav-links";

import {
  ConfirmDialog,
  DataList,
  ListSkeleton,
  RowActions,
  useConfirm,
} from "@/features/manage/inline-create";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { qrCodesHref } from "@/features/manage/place-words";
import { templateOf } from "@/features/qr/card-templates";
import { useTRPC } from "@/trpc/react";

const loadEditor = () =>
  import("@/features/manage/card-design-editor").then((module) => module.CardDesignEditor);

/** The form and preview: only fetched when somebody starts a new design. */
const CardDesignEditor = dynamic(loadEditor, {
  loading: () => (
    <div className="flex flex-col gap-4 p-6">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  ),
});

type RequestType = OutputOf<"requestType", "read">["items"][number];
type Design = OutputOf<"cardDesign", "read">["items"][number];

export function CardDesigner({ requestTypes }: { requestTypes: RequestType[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const confirm = useConfirm<Design>();
  const canCreate = useAccess("cardDesign", "create").allowed;
  const canRender = useAccess("cardDesign", "manage").allowed;
  const canDelete = useAccess("cardDesign", "delete").allowed;

  const designs = useQuery(trpc.cardDesign.list.queryOptions({ limit: 50, cursor: null }));

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.cardDesign.list.queryKey() });
  };
  const render = useMutation(
    trpc.cardDesign.render.mutationOptions({
      onSuccess: () => {
        toast.success("Rendering", {
          description: "The artwork appears on the design as soon as it is ready.",
        });
        refresh();
      },
    }),
  );
  const remove = useMutation(
    trpc.cardDesign.remove.mutationOptions({
      onSuccess: () => {
        toast.success("Design deleted");
        refresh();
      },
      onSettled: () => {
        confirm.setOpen(false);
      },
    }),
  );

  const opens = (design: Design) =>
    design.requestTypeId === null ? (
      <Badge variant="outline">Menu</Badge>
    ) : (
      <Badge variant="info">
        {design.linkedRequestTypeNames.length === 0
          ? "Request card"
          : design.linkedRequestTypeNames.join(", ")}
      </Badge>
    );

  const artwork = (design: Design) =>
    design.renderedSvg === null ? (
      <Badge variant="secondary">Not rendered</Badge>
    ) : (
      <Badge variant="success">Ready to print</Badge>
    );

  const actions = (design: Design) => (
    <RowActions label={`Actions for ${design.name}`}>
      <DropdownMenuGroup>
        {canRender ? (
          <DropdownMenuItem
            disabled={render.isPending}
            onSelect={() => {
              render.mutate({ id: design.id, format: "svg" });
            }}
          >
            <HugeiconsIcon icon={PaintBrush01Icon} strokeWidth={2} />
            {design.renderedSvg === null ? "Render" : "Render again"}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          onSelect={() => {
            window.open(design.hostedPath, "_blank", "noopener");
          }}
        >
          <HugeiconsIcon icon={Link01Icon} strokeWidth={2} />
          Open card page
        </DropdownMenuItem>
      </DropdownMenuGroup>
      {canDelete ? (
        <DropdownMenuGroup>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              confirm.ask(design);
            }}
          >
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
            Delete
          </DropdownMenuItem>
        </DropdownMenuGroup>
      ) : null}
    </RowActions>
  );

  const newDesign = canCreate ? (
    <Button
      onPointerEnter={() => {
        void loadEditor();
      }}
      onClick={() => {
        setCreating(true);
      }}
    >
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
      New design
    </Button>
  ) : undefined;

  return (
    <PageShell
      title="Card designer"
      description="Printable cards with a working code on them. Table tents, stickers, posters."
      {...(newDesign === undefined ? {} : { action: newDesign })}
    >
      {/* The editor is a side panel; its gate sits at the top of the page so the registry's
          upgrade copy shows here when the plan is the blocker. */}
      <Gate resource="cardDesign" operation="create">
        <Sheet open={creating} onOpenChange={setCreating}>
          <SheetContent className="w-full data-[side=right]:sm:max-w-3xl">
            <SheetHeader className="border-b pr-14">
              <SheetTitle>New card design</SheetTitle>
              <SheetDescription>
                Drawn at the printed size. The code is minted when you save.
              </SheetDescription>
            </SheetHeader>
            <CardDesignEditor
              requestTypes={requestTypes}
              onCreated={() => {
                setCreating(false);
                refresh();
              }}
            />
          </SheetContent>
        </Sheet>
      </Gate>

      <Alert>
        <HugeiconsIcon icon={QrCode01Icon} strokeWidth={2} />
        <AlertTitle>A card for every table or seat?</AlertTitle>
        <AlertDescription>
          A design carries one code - right for a poster or a counter card. Each table and seat has
          its own code: print a whole section or cinema screen of them, on A4 sheets, from QR codes.
        </AlertDescription>
        <AlertAction>
          <Button
            size="sm"
            variant="outline"
            render={<Link href={route(qrCodesHref({ branchId: null }))} />}
          >
            Open QR codes
          </Button>
        </AlertAction>
      </Alert>

      {render.error === null ? null : <Denial error={render.error} resource="cardDesign" />}
      {remove.error === null ? null : <Denial error={remove.error} resource="cardDesign" />}
      {designs.error === null ? null : <Denial error={designs.error} resource="cardDesign" />}

      {designs.data === undefined ? (
        <ListSkeleton />
      ) : designs.data.items.length === 0 ? (
        <Empty
          icon={PrinterIcon}
          title="No designs yet"
          detail="Design one, render it, and print as many as you have tables."
          {...(newDesign === undefined ? {} : { action: newDesign })}
        />
      ) : (
        <DataList
          caption="Card designs"
          rows={designs.data.items}
          rowKey={(design) => design.id}
          columns={[
            {
              key: "name",
              header: "Design",
              cell: (design) => (
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{design.name}</span>
                  <span className="truncate text-muted-foreground text-xs">
                    {design.theme.headline}
                  </span>
                </div>
              ),
            },
            {
              key: "template",
              header: "Template",
              cell: (design) => (
                <span className="text-muted-foreground">{templateOf(design.template).label}</span>
              ),
            },
            { key: "opens", header: "Opens", cell: opens },
            { key: "artwork", header: "Artwork", cell: artwork },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              className: "w-12 text-right",
              cell: actions,
            },
          ]}
          item={(design) => (
            <Item variant="outline" size="sm">
              <ItemContent className="min-w-0">
                <ItemTitle>{design.name}</ItemTitle>
                <ItemDescription>
                  {templateOf(design.template).label} · {design.theme.headline}
                </ItemDescription>
                <div className="flex flex-wrap gap-1">
                  {opens(design)}
                  {artwork(design)}
                </div>
              </ItemContent>
              <ItemActions>{actions(design)}</ItemActions>
            </Item>
          )}
        />
      )}

      <ConfirmDialog
        open={confirm.open}
        onOpenChange={confirm.setOpen}
        title={`Delete ${confirm.target?.name ?? "this design"}?`}
        description="The design and its artwork are deleted. This cannot be undone."
        pending={remove.isPending}
        onConfirm={() => {
          if (confirm.target !== null) remove.mutate({ id: confirm.target.id });
        }}
      />
    </PageShell>
  );
}
