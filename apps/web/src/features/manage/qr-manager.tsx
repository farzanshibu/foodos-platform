/**
 * SOT: qr-manager, qr-generation, token-rotation-ui, qr-scan-analytics, qr-section-filter,
 *      qr-print-sheets, qr-bulk-progress
 * WHAT   Making the codes a venue puts on its tables and seats, seeing what they did, and
 *        printing one section's worth - a whole cinema screen - on A4 sheets.
 * WHY    Rotating a token is the one destructive thing on this screen - every card already
 *        printed with the old one stops working - so it sits behind the card's menu and asks
 *        first, saying exactly that, rather than being a quiet button next to the others.
 * WHY    A screen is two hundred seats. Making their codes in one call outruns the service's
 *        deadline, and printing them one dialog at a time is not a workflow. So codes are made
 *        in small batches with a progress bar, and printed as sheets the qr service lays out
 *        (`render_sheet`), one sheet per call, collected and printed together.
 * HOW    The token shown is the server's. Nothing here generates one, because a code the
 *        server will not recognise is a code that opens an error page on a table tent. The
 *        printable artwork is the server's too: a single code arrives as an SVG document and is
 *        shown as it came; a sheet is only ever loaded as an image (a data: URI), never inlined,
 *        so markup a service produced cannot run here.
 * HOW    Every page of codes and places is followed to the end (the same idiom as the seat
 *        directory), because "which seats have no code" is wrong, not short, when it stops at
 *        page one. The section filter narrows both, and orders the codes as the seats run.
 * WHERE  services/qr/src/qr.handlers.ts, services/qr/src/token.ts, cinema-wizard.tsx
 */
"use client";

import { type OutputOf, QR_SHEET_MAX_MM, QR_SHEET_MIN_MM, qrSheetLayout } from "@foodos/contracts";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@foodos/ui/alert-dialog";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@foodos/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@foodos/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@foodos/ui/empty";
import { Gate, useAccess } from "@foodos/ui/gate";
import { cn } from "@foodos/ui/lib/utils";
import { Progress, ProgressLabel, ProgressValue } from "@foodos/ui/progress";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import {
  Copy01Icon,
  Download04Icon,
  MoreHorizontalIcon,
  PrinterIcon,
  QrCode01Icon,
  RefreshIcon,
  ToggleOffIcon,
  ToggleOnIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { BranchPicker } from "@/features/manage/branch-picker";
import { OptionSelect } from "@/features/manage/inline-create";
import { PageShell } from "@/features/manage/page-shell";
import { compareRows } from "@/features/manage/seat-map";
import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Restaurant = OutputOf<"restaurant", "read">["items"][number];
type Branch = OutputOf<"branch", "read">["items"][number];
type Place = OutputOf<"place", "read">["items"][number];
type Code = OutputOf<"qrCode", "read">["items"][number];
type Tone = NonNullable<React.ComponentProps<typeof Badge>["variant"]>;

function lookOf(status: Code["status"]): { label: string; tone: Tone } {
  switch (status) {
    case "active":
      return { label: "Active", tone: "success" };
    case "disabled":
      return { label: "Disabled", tone: "outline" };
    case "revoked":
      return { label: "Revoked", tone: "destructive" };
  }
}

const nameOf = (code: Code): string => code.label ?? code.type.replace(/_/g, " ");

/** A file name a print shop will not choke on: "T 12 / Patio" becomes "t-12-patio". */
const slugOf = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "qr-code";

const fileName = (code: Code): string => `${slugOf(nameOf(code))}.svg`;

/** Sheet artwork is markup a service produced, so it is only ever loaded as an image. */
const svgDataUri = (svg: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

function copyToken(code: Code): void {
  void navigator.clipboard.writeText(code.token).then(
    () => {
      toast.success("Token copied", { description: nameOf(code) });
    },
    () => {
      toast.error("Couldn't copy the token", { description: "Select it and copy it by hand." });
    },
  );
}

/** Small enough to stay well inside the qr service's deadline: each place is three reads. */
const CODES_PER_CALL = 25;
/** The place contract's ceiling: one screen always fits in one page. */
const PLACES_PER_PAGE = 400;
const SHEET_SIZES = [25, 30, 40, 50].filter(
  (size) => size >= QR_SHEET_MIN_MM && size <= QR_SHEET_MAX_MM,
);

/** The cursors followed so far, for the branch they belong to. */
type Trail = { readonly branchId: string; readonly cursors: readonly (string | null)[] };

/**
 * Follows a paged read to its end: one query per cursor, extended as each last page names the
 * next - the same idiom as the seat directory (features/station/use-seat-directory.ts). The
 * trail resets when the branch changes, so a stale cursor never reads the wrong branch.
 */
function useTrail(branchId: string) {
  const [trail, setTrail] = useState<Trail>({ branchId, cursors: [null] });
  const cursors = trail.branchId === branchId ? trail.cursors : [null];
  const extend = (next: string) => {
    setTrail((current) => {
      const followed = current.branchId === branchId ? current.cursors : [null];
      return followed.includes(next) ? current : { branchId, cursors: [...followed, next] };
    });
  };
  return { cursors, extend };
}

/**
 * Every code in a branch, every page followed. Exported because the cinema wizard asks the
 * same question - which seats already have a code - and two answers to it would drift.
 */
export function useEveryCode(branchId: string) {
  const trpc = useTRPC();
  const { cursors, extend } = useTrail(branchId);
  const pages = useQueries({
    queries: cursors.map((cursor) =>
      trpc.qrCode.list.queryOptions(
        { limit: 100, cursor, ...(branchId === "" ? {} : { branchId }) },
        { enabled: branchId !== "" },
      ),
    ),
  });
  const next = pages.at(-1)?.data?.nextCursor ?? null;
  useEffect(() => {
    if (next !== null) extend(next);
  }, [next, extend]);
  const complete = next === null && pages.every((page) => page.data !== undefined);
  return {
    /** Undefined until the last page has arrived: a partial list would undercount coverage. */
    codes: complete ? pages.flatMap((page) => page.data?.items ?? []) : undefined,
    error: pages.find((page) => page.error !== null)?.error ?? null,
  };
}

/** Every place in a branch, every page followed, in the service's grid order. */
function useEveryPlace(branchId: string) {
  const trpc = useTRPC();
  const { cursors, extend } = useTrail(branchId);
  const pages = useQueries({
    queries: cursors.map((cursor) =>
      trpc.place.list.queryOptions(
        {
          limit: PLACES_PER_PAGE,
          cursor,
          parameterFilters: [],
          customerVisibleParametersOnly: false,
          ...(branchId === "" ? {} : { branchId }),
        },
        { enabled: branchId !== "" },
      ),
    ),
  });
  const next = pages.at(-1)?.data?.nextCursor ?? null;
  useEffect(() => {
    if (next !== null) extend(next);
  }, [next, extend]);
  const complete = next === null && pages.every((page) => page.data !== undefined);
  return complete ? pages.flatMap((page) => page.data?.items ?? []) : undefined;
}

/** Codes for places, in the places' own order - so a printed sheet reads H1, H2, H3. */
export function codesInPlaceOrder(places: readonly Place[], codes: readonly Code[]): Code[] {
  const ordered = [...places].sort(
    (a, b) =>
      compareRows(a.rowLabel ?? "~", b.rowLabel ?? "~") ||
      (a.columnNumber ?? 0) - (b.columnNumber ?? 0) ||
      a.label.localeCompare(b.label),
  );
  return ordered.flatMap((place) => {
    const code = codes.find((entry) => entry.placeId === place.id && entry.status !== "revoked");
    return code === undefined ? [] : [code];
  });
}

/** Places that have no live code. A revoked code opens an error page, so it covers nothing. */
export function placesWithoutCode(places: readonly Place[], codes: readonly Code[]): Place[] {
  const covered = new Set(
    codes.flatMap((code) =>
      code.placeId === null || code.status === "revoked" ? [] : [code.placeId],
    ),
  );
  return places.filter((place) => !covered.has(place.id));
}

/**
 * Codes for many places, made a batch at a time. Each call is small enough to finish inside
 * the qr service's deadline, the bar moves per batch, and a failure stops the run with what
 * was already made kept - running it again only makes the ones still missing.
 */
export function useMakeCodes() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const make = useMutation(trpc.qrCode.codeAction.mutationOptions());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const run = async (branchId: string, placeIds: readonly string[]): Promise<number> => {
    const batches: string[][] = [];
    for (let start = 0; start < placeIds.length; start += CODES_PER_CALL) {
      batches.push(placeIds.slice(start, start + CODES_PER_CALL));
    }
    let made = 0;
    setProgress({ done: 0, total: placeIds.length });
    try {
      for (const batch of batches) {
        const result = await make.mutateAsync({
          action: "bulk_places",
          branchId,
          placeIds: batch,
        });
        made += result.codes.length;
        setProgress({ done: Math.min(placeIds.length, made), total: placeIds.length });
      }
    } catch {
      // The refusal is on `make.error` and rendered by the caller's <Denial>.
    } finally {
      setProgress(null);
      await queryClient.invalidateQueries({ queryKey: trpc.qrCode.list.queryKey() });
    }
    return made;
  };

  return { run, progress, error: make.error, pending: progress !== null };
}

export function QrManager({
  restaurants,
  branches,
  initial,
}: {
  restaurants: Restaurant[];
  branches: Branch[];
  /** From the URL: a hint, checked against what loaded. */
  initial: { branchId: string | null; sectionId: string | null };
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(firstBranch(branches, initial.branchId));
  const [chosenSection, setChosenSection] = useState<string | null>(initial.sectionId);
  const [confirming, setConfirming] = useState<Code | null>(null);
  const [rendered, setRendered] = useState<string | null>(null);
  /** Which code the artwork, or the request in flight, belongs to. */
  const [subject, setSubject] = useState<Code | null>(null);

  const scope = useScope(branchId, chosenSection);
  const { section } = scope;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.qrCode.list.queryKey() });
  };

  const act = useMutation(
    trpc.qrCode.codeAction.mutationOptions({
      onSuccess: (result) => {
        setRendered(result.render);
        setConfirming(null);
        refresh();
      },
    }),
  );
  const maker = useMakeCodes();

  const busyId = act.isPending ? (subject?.id ?? null) : null;

  const run = (code: Code, input: Parameters<typeof act.mutate>[0], done?: string) => {
    setSubject(code);
    act.mutate(input, {
      onSuccess: () => {
        if (done !== undefined) toast.success(done, { description: nameOf(code) });
      },
    });
  };

  return (
    <PageShell
      title="QR codes"
      description="One code per table or seat. Print them, stick them down, and orders start arriving."
      action={
        <BranchPicker
          branches={branches}
          value={branchId}
          onChange={(next) => {
            setBranchId(next);
            setChosenSection(null);
          }}
        />
      }
      toolbar={
        <ScopeBar
          sections={scope.sections}
          section={section}
          printable={scope.printable}
          onSection={setChosenSection}
        />
      }
    >
      <Denial error={act.error} resource="qrCode" />
      <Denial error={maker.error} resource="qrCode" />

      <Uncovered
        count={scope.uncovered.length}
        where={section === null ? "in this branch" : `in ${section.name}`}
        progress={maker.progress}
        disabled={act.isPending || maker.pending}
        onMake={() => {
          void maker
            .run(
              branchId,
              scope.uncovered.map((place) => place.id),
            )
            .then((made) => {
              if (made > 0) toast.success(`Made ${String(made)} code${made === 1 ? "" : "s"}`);
            });
        }}
      />

      <CodeList
        error={scope.error}
        codes={scope.shown}
        empty={
          <NoCodes
            where={section === null ? "yet" : `in ${section.name} yet`}
            noRestaurant={restaurants.length === 0}
          />
        }
      >
        {(code) => (
          <CodeCard
            code={code}
            busy={busyId === code.id}
            pending={act.isPending}
            onRender={() => {
              run(code, { action: "render", id: code.id, format: "svg", sizeMm: 40 });
            }}
            onToggle={() => {
              const active = code.status === "active";
              run(
                code,
                { action: active ? "disable" : "enable", id: code.id },
                active ? "Code disabled" : "Code enabled",
              );
            }}
            onRotate={() => {
              setConfirming(code);
            }}
          />
        )}
      </CodeList>

      <PrintDialog
        svg={rendered}
        code={subject}
        onClose={() => {
          setRendered(null);
        }}
      />

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Rotate the code for {confirming === null ? "" : nameOf(confirming)}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Every card already printed with this code stops working. You will need to print the
              new one and replace the card where it stands.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirming === null) return;
                run(confirming, { action: "rotate", id: confirming.id }, "New code issued");
                setConfirming(null);
              }}
            >
              Rotate anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}

/** The branch the URL asked for when it is one of these, else the first. */
const firstBranch = (branches: readonly Branch[], wanted: string | null): string =>
  branches.find((branch) => branch.id === wanted)?.id ?? branches[0]?.id ?? "";

/** The section filter's "no filter" choice; a select value has to be a string. */
const ALL_SECTIONS = "all";

type Section = OutputOf<"section", "read">["items"][number];

/**
 * What the page is looking at: every code and place in the branch, narrowed to one section
 * when one is chosen. `shown` is undefined until every page has arrived. In a section the codes
 * run in seat order (H1, H2 ...), which is also the order they print in.
 */
function useScope(branchId: string, chosen: string | null) {
  const trpc = useTRPC();
  const every = useEveryCode(branchId);
  const places = useEveryPlace(branchId);
  const sections = useQuery(
    trpc.section.list.queryOptions(
      { limit: 100, cursor: null, branchId },
      { enabled: branchId !== "" },
    ),
  );
  const withPlaces = (sections.data?.items ?? []).filter((section) => section.placeCount > 0);
  const section = withPlaces.find((option) => option.id === chosen) ?? null;
  const base = { sections: withPlaces, section, error: every.error };
  if (every.codes === undefined || places === undefined) {
    return { ...base, shown: undefined, printable: [], uncovered: [] };
  }
  if (section === null) {
    return {
      ...base,
      shown: every.codes,
      printable: every.codes.filter((code) => code.status !== "revoked"),
      uncovered: placesWithoutCode(places, every.codes),
    };
  }
  const inScope = places.filter((place) => place.sectionId === section.id);
  const ordered = codesInPlaceOrder(inScope, every.codes);
  const ids = new Set(inScope.map((place) => place.id));
  return {
    ...base,
    /** Revoked ones too, so a manager can still see and re-enable them - but they never print. */
    shown: [
      ...ordered,
      ...every.codes.filter(
        (code) => code.status === "revoked" && code.placeId !== null && ids.has(code.placeId),
      ),
    ],
    printable: ordered,
    uncovered: placesWithoutCode(inScope, every.codes),
  };
}

/** The section filter and the print button for whatever it is filtered to. */
function ScopeBar({
  sections,
  section,
  printable,
  onSection,
}: {
  sections: readonly Section[];
  section: Section | null;
  printable: readonly Code[];
  onSection: (id: string | null) => void;
}) {
  if (sections.length === 0) return null;
  return (
    <>
      <OptionSelect
        label="Section or screen"
        className="w-auto min-w-48"
        value={section?.id ?? ALL_SECTIONS}
        onValueChange={(next) => {
          onSection(next === ALL_SECTIONS || next === "" ? null : next);
        }}
        options={[
          { value: ALL_SECTIONS, label: "Every section" },
          ...sections.map((option) => ({
            value: option.id,
            label: `${option.name} (${String(option.placeCount)})`,
          })),
        ]}
      />
      <Gate resource="qrCode" operation="manage">
        <PrintSheets
          codes={printable}
          title={`${section === null ? "this branch" : section.name} codes`}
        />
      </Gate>
    </>
  );
}

/** The codes, or why there are none yet: a failed read is not a loading one. */
function CodeList({
  error,
  codes,
  empty,
  children,
}: {
  error: React.ComponentProps<typeof Denial>["error"];
  codes: readonly Code[] | undefined;
  empty: React.ReactNode;
  children: (code: Code) => React.ReactNode;
}) {
  if (error !== null && error !== undefined) return <Denial error={error} resource="qrCode" />;
  if (codes === undefined) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-48 w-full" />
        ))}
      </div>
    );
  }
  if (codes.length === 0) return empty;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {codes.map((code) => (
        <li key={code.id}>{children(code)}</li>
      ))}
    </ul>
  );
}

function NoCodes({ where, noRestaurant }: { where: string; noRestaurant: boolean }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={QrCode01Icon} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>No codes {where}</EmptyTitle>
        <EmptyDescription>
          {noRestaurant
            ? "Create a restaurant and a branch first, then add tables or seats."
            : "Add tables or seats, then make a code for each one."}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span className="font-medium text-foreground tabular-nums">{value}</span>
    </div>
  );
}

function CodeCard({
  code,
  busy,
  pending,
  onRender,
  onToggle,
  onRotate,
}: {
  code: Code;
  /** This card's own request is the one in flight. */
  busy: boolean;
  pending: boolean;
  onRender: () => void;
  onToggle: () => void;
  onRotate: () => void;
}) {
  const status = lookOf(code.status);
  const canManage = useAccess("qrCode", "manage").allowed;
  const scanned = code.scanCount > 0;

  return (
    <Card size="sm" className="h-full">
      <CardHeader>
        <CardTitle className="truncate capitalize">{nameOf(code)}</CardTitle>
        <CardDescription className="truncate font-mono text-xs">{code.token}</CardDescription>
        <CardAction>
          <Badge variant={status.tone}>{status.label}</Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="flex-1">
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Scans" value={String(code.scanCount)} />
          <Stat label="Orders" value={String(code.orderCount)} />
          <Stat
            label={scanned ? "Ordered" : "Revenue"}
            value={
              scanned
                ? `${String(Math.round((code.orderCount / code.scanCount) * 100))}%`
                : money(code.revenuePaise)
            }
          />
        </div>
        {scanned ? (
          <p className="mt-2 text-muted-foreground text-xs">
            {money(code.revenuePaise)} from orders placed through it
          </p>
        ) : (
          <p className="mt-2 text-muted-foreground text-xs">Not scanned yet</p>
        )}
      </CardContent>

      <CardFooter className="gap-2">
        {canManage ? (
          <Button variant="outline" className="flex-1" disabled={pending} onClick={onRender}>
            {busy ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <HugeiconsIcon icon={PrinterIcon} strokeWidth={2} data-icon="inline-start" />
            )}
            Print card
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Copy the token for ${nameOf(code)}`}
          className={cn(!canManage && "ml-auto")}
          onClick={() => {
            copyToken(code);
          }}
        >
          <HugeiconsIcon icon={Copy01Icon} strokeWidth={2} />
        </Button>
        {canManage ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon" aria-label={`More for ${nameOf(code)}`} />
              }
            >
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem disabled={pending} onSelect={onToggle}>
                  <HugeiconsIcon
                    icon={code.status === "active" ? ToggleOffIcon : ToggleOnIcon}
                    strokeWidth={2}
                  />
                  {code.status === "active" ? "Disable" : "Enable"}
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem variant="destructive" disabled={pending} onSelect={onRotate}>
                  <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} />
                  Rotate…
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </CardFooter>
    </Card>
  );
}

/** Places in scope with no live code, and the one button that makes all of them, in batches. */
function Uncovered({
  count,
  where,
  progress,
  disabled,
  onMake,
}: {
  count: number;
  where: string;
  progress: { done: number; total: number } | null;
  disabled: boolean;
  onMake: () => void;
}) {
  if (count === 0 && progress === null) return null;
  return (
    <Alert variant="info">
      <HugeiconsIcon icon={QrCode01Icon} strokeWidth={2} />
      <AlertTitle>
        {count} place{count === 1 ? "" : "s"} {where} {count === 1 ? "has" : "have"} no code yet
      </AlertTitle>
      <AlertDescription>
        {progress === null ? (
          "Guests can only order from a table or seat that has one."
        ) : (
          <MakingCodes progress={progress} />
        )}
      </AlertDescription>
      <Gate resource="qrCode" operation="manage">
        <AlertAction>
          <Button size="sm" disabled={disabled} onClick={onMake}>
            {progress === null ? null : <Spinner data-icon="inline-start" />}
            Make them all
          </Button>
        </AlertAction>
      </Gate>
    </Alert>
  );
}

/** How far a batch run has got. Shared with the wizard so both read the same. */
export function MakingCodes({ progress }: { progress: { done: number; total: number } }) {
  return (
    <Progress
      value={progress.done}
      max={Math.max(1, progress.total)}
      format={(value) => `${String(value)} of ${String(progress.total)}`}
    >
      <ProgressLabel>Making codes</ProgressLabel>
      <ProgressValue />
    </Progress>
  );
}

/**
 * One section's codes on A4 sheets: pick a size, the sheets are drawn by the qr service one per
 * call (with progress), then printed together from a frame holding nothing but the sheets - so
 * the dashboard around them never reaches the paper. Each sheet can also be downloaded.
 */
export function PrintSheets({ codes, title }: { codes: readonly Code[]; title: string }) {
  const trpc = useTRPC();
  const draw = useMutation(trpc.qrCode.codeAction.mutationOptions());
  const [size, setSize] = useState(30);
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [sheets, setSheets] = useState<readonly string[]>([]);

  const layout = qrSheetLayout(size);
  const count = Math.ceil(codes.length / layout.perSheet);

  const run = async () => {
    const batches: string[][] = [];
    for (let start = 0; start < codes.length; start += layout.perSheet) {
      batches.push(codes.slice(start, start + layout.perSheet).map((code) => code.id));
    }
    const drawn: string[] = [];
    setSheets([]);
    setProgress({ done: 0, total: batches.length });
    try {
      for (const ids of batches) {
        const result = await draw.mutateAsync({ action: "render_sheet", ids, sizeMm: size });
        if (result.render !== null) drawn.push(result.render);
        setProgress({ done: drawn.length, total: batches.length });
      }
    } catch {
      // The refusal is on `draw.error`, rendered in the dialog.
    } finally {
      setSheets(drawn);
      setProgress(null);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        disabled={codes.length === 0}
        onClick={() => {
          setOpen(true);
        }}
      >
        <HugeiconsIcon icon={PrinterIcon} strokeWidth={2} data-icon="inline-start" />
        Print {codes.length} code{codes.length === 1 ? "" : "s"}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setSheets([]);
            draw.reset();
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Print {title}</DialogTitle>
            <DialogDescription>
              A4 sheets, each code with its label under it and a dashed line to cut along. Print at
              100% scale.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <span id="sheet-size" className="font-medium text-sm">
                  Code size
                </span>
                <OptionSelect
                  label="Code size"
                  className="w-32"
                  value={String(size)}
                  disabled={progress !== null}
                  onValueChange={(next) => {
                    const chosen = SHEET_SIZES.find((entry) => String(entry) === next);
                    if (chosen !== undefined) {
                      setSize(chosen);
                      setSheets([]);
                    }
                  }}
                  options={SHEET_SIZES.map((entry) => ({
                    value: String(entry),
                    label: `${String(entry)} mm`,
                  }))}
                />
              </div>
              <p className="pb-2 text-muted-foreground text-sm tabular-nums">
                {layout.perSheet} per sheet · {count} sheet{count === 1 ? "" : "s"}
              </p>
            </div>

            <Denial error={draw.error} resource="qrCode" />

            {progress === null ? null : (
              <Progress
                value={progress.done}
                max={Math.max(1, progress.total)}
                format={(value) => `${String(value)} of ${String(progress.total)}`}
              >
                <ProgressLabel>Drawing sheets</ProgressLabel>
                <ProgressValue />
              </Progress>
            )}

            {sheets.length === 0 ? null : (
              <ul className="grid max-h-[50vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3">
                {sheets.map((svg, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: sheets are positional; the Nth sheet is the Nth batch
                  <li key={index} className="flex flex-col gap-1.5">
                    {/* biome-ignore lint/performance/noImgElement: an inert data: URI of service markup, never optimised */}
                    <img
                      src={svgDataUri(svg)}
                      alt={`Sheet ${String(index + 1)} of ${String(sheets.length)}`}
                      className="aspect-[210/297] w-full rounded-md border bg-card"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      render={
                        <a
                          href={svgDataUri(svg)}
                          download={`${slugOf(title)}-${String(index + 1)}.svg`}
                        />
                      }
                    >
                      <HugeiconsIcon
                        icon={Download04Icon}
                        strokeWidth={2}
                        data-icon="inline-start"
                      />
                      Sheet {index + 1}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
            {sheets.length === 0 ? (
              <Button
                disabled={progress !== null || codes.length === 0}
                onClick={() => {
                  void run();
                }}
              >
                {progress === null ? (
                  <HugeiconsIcon icon={PrinterIcon} strokeWidth={2} data-icon="inline-start" />
                ) : (
                  <Spinner data-icon="inline-start" />
                )}
                Prepare {count} sheet{count === 1 ? "" : "s"}
              </Button>
            ) : (
              <Button
                onClick={() => {
                  printSheets(sheets, title);
                }}
              >
                <HugeiconsIcon icon={PrinterIcon} strokeWidth={2} data-icon="inline-start" />
                Print
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Prints the sheets and nothing else, from a frame that holds only them: one image per A4
 * page, no margins (the sheet carries its own). The frame is removed once printing is done.
 */
function printSheets(sheets: readonly string[], title: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  frame.style.position = "fixed";
  frame.style.inset = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  frame.style.visibility = "hidden";
  const pages = sheets.map((svg) => `<img src="${svgDataUri(svg)}" alt="">`).join("");
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>@page{size:A4;margin:0}html,body{margin:0;padding:0}img{display:block;width:210mm;height:297mm;break-after:page}</style></head><body>${pages}</body></html>`;
  frame.addEventListener("load", () => {
    const view = frame.contentWindow;
    if (view === null) {
      frame.remove();
      return;
    }
    view.addEventListener("afterprint", () => {
      frame.remove();
    });
    view.focus();
    view.print();
  });
  document.body.append(frame);
}

/** The server's artwork, shown as it came and downloaded byte for byte. */
function PrintDialog({
  svg,
  code,
  onClose,
}: {
  svg: string | null;
  code: Code | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={svg !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ready to print{code === null ? "" : `: ${nameOf(code)}`}</DialogTitle>
          <DialogDescription>40 mm square. Print it at 100% scale.</DialogDescription>
        </DialogHeader>
        {svg === null ? null : (
          <div
            className="mx-auto w-56 [&>svg]:h-auto [&>svg]:w-full"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: server-rendered SVG from our own qr service
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
          {svg === null || code === null ? null : (
            <Button
              render={
                <a
                  href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
                  download={fileName(code)}
                />
              }
            >
              <HugeiconsIcon icon={Download04Icon} strokeWidth={2} data-icon="inline-start" />
              Download SVG
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
