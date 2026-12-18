/**
 * SOT: cinema-wizard, screen-setup, cinema-stepper, screen-resume
 * WHAT   "Set up a cinema screen", start to finish: name the screen, lay out its seats, create
 *        them in one call, give every seat a QR code, and print the cards - then land on the
 *        seat map of the screen that was just made.
 * WHY    Each piece already existed - sections, the grid arm of place.create, bulk codes, the
 *        QR screen - but a cinema manager had to know all four and the order they go in. A
 *        screen is set up once, by somebody who does not do it often, so the order is the
 *        product here.
 * HOW    A screen IS a section (section.create). Every step validates inline and the step
 *        you may go to is decided by what the server holds, not by what was clicked: no
 *        screen yet means step 1, a screen with no seats means the layout, a screen with
 *        seats means codes and print. That is also what makes it resumable - the URL carries
 *        `branch` and `screen`, and reopening it lands on the first step still to do. The
 *        layout draft itself lives only in this tab until it is created.
 * HOW    The create is one batched `place.create` (grid arm, with aisles and gaps). A refusal -
 *        plan limit, a label another screen already uses, rate limit - renders as <Denial>
 *        where the button is. Codes are made in batches with progress (useMakeCodes), and
 *        sheets printed with the QR screen's own PrintSheets, so there is one way to do each.
 * WHERE  apps/web/src/app/(dashboard)/manage/places/cinema/page.tsx, cinema-layout.tsx,
 *        seat-map.tsx, qr-manager.tsx, place-words.ts, services/floor/src/floor.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import { Field, FieldDescription, FieldError, FieldLabel } from "@foodos/ui/field";
import { useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@foodos/ui/item";
import { cn } from "@foodos/ui/lib/utils";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Building03Icon,
  CheckmarkCircle02Icon,
  Film01Icon,
  PaintBrush01Icon,
  PrinterIcon,
  QrCode01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { route } from "@/components/nav-links";
import { BranchPicker } from "@/features/manage/branch-picker";
import {
  CinemaLayout,
  checkDraft,
  defaultDraft,
  gridPayload,
  labelRange,
  PlanHint,
  type SeatDraft,
  usePlanAllows,
} from "@/features/manage/cinema-layout";
import { PageShell } from "@/features/manage/page-shell";
import {
  cinemaSetupHref,
  pageOf,
  placesHref,
  prefixFor,
  qrCodesHref,
  wordsFor,
} from "@/features/manage/place-words";
import {
  codesInPlaceOrder,
  MakingCodes,
  PrintSheets,
  placesWithoutCode,
  useEveryCode,
  useMakeCodes,
} from "@/features/manage/qr-manager";
import { useTRPC } from "@/trpc/react";

type Branch = OutputOf<"branch", "read">["items"][number];
type Section = OutputOf<"section", "read">["items"][number];

const STEPS = [
  { key: "screen", title: "Screen", hint: "Branch and name" },
  { key: "layout", title: "Seats", hint: "Rows, aisles, gaps" },
  { key: "create", title: "Create", hint: "Check and create" },
  { key: "codes", title: "QR codes", hint: "One per seat" },
  { key: "print", title: "Print", hint: "Cards for the seats" },
] as const;

type Step = (typeof STEPS)[number]["key"];

const SEAT = wordsFor("seat");

/** "Screen 1", or the first "Screen N" this branch does not already have. */
function nextScreenName(sections: readonly Section[]): string {
  const taken = new Set(sections.map((section) => section.name.trim().toLowerCase()));
  let number = 1;
  while (taken.has(`${SEAT.section} ${String(number)}`.toLowerCase())) number += 1;
  return `${SEAT.section} ${String(number)}`;
}

/** A section that is a screen, or could become one: it holds seats, or holds nothing yet. */
const isScreenLike = (section: Section): boolean =>
  section.countsByKind.seat > 0 || section.placeCount === 0;

/** Which steps the server's state opens, and the step to show. Pure, so it reads in one place. */
function planSteps(args: {
  sections: readonly Section[];
  screenId: string | null;
  chosen: Step | null;
}) {
  const screen = args.sections.find((section) => section.id === args.screenId) ?? null;
  const seated = screen !== null && screen.countsByKind.seat > 0;
  const open = (step: Step): boolean => {
    switch (step) {
      case "screen":
        return true;
      case "layout":
      case "create":
        return screen !== null && !seated;
      case "codes":
      case "print":
        return seated;
    }
  };
  const derived: Step = screen === null ? "screen" : seated ? "codes" : "layout";
  const step: Step = args.chosen !== null && open(args.chosen) ? args.chosen : derived;
  /** Another screen here already has seats - and so already uses the letters from A. */
  const others = args.sections.filter(
    (section) => section.id !== args.screenId && section.countsByKind.seat > 0,
  );
  return { screen, open, step, sharesLetters: others.length > 0 };
}

export function CinemaWizard({
  branches,
  initial,
}: {
  branches: Branch[];
  /** From the URL: hints, checked against what loads. */
  initial: { branchId: string | null; screenId: string | null };
}) {
  const permitted = useAccess("place", "create").permitted;
  if (branches.length === 0) return <NoBranch />;
  if (!permitted) return <NotAdmin branchId={initial.branchId} />;
  return <Wizard branches={branches} initial={initial} />;
}

function NoBranch() {
  return (
    <Shell>
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Building03Icon} strokeWidth={2} />
          </EmptyMedia>
          <EmptyTitle>Add a branch first</EmptyTitle>
          <EmptyDescription>A screen belongs to a branch - the cinema it is in.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link href={route(pageOf("branch"))} />}>Go to branches</Button>
        </EmptyContent>
      </Empty>
    </Shell>
  );
}

function NotAdmin({ branchId }: { branchId: string | null }) {
  return (
    <Shell>
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Film01Icon} strokeWidth={2} />
          </EmptyMedia>
          <EmptyTitle>An admin sets up screens</EmptyTitle>
          <EmptyDescription>
            Laying out seats changes what guests can order from, so it is kept to admins.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            variant="outline"
            render={<Link href={route(placesHref({ branchId, kind: "seat" }))} />}
          >
            Back to places
          </Button>
        </EmptyContent>
      </Empty>
    </Shell>
  );
}

function Wizard({
  branches,
  initial,
}: {
  branches: Branch[];
  initial: { branchId: string | null; screenId: string | null };
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [branchId, setBranchId] = useState(
    branches.find((branch) => branch.id === initial.branchId)?.id ?? branches[0]?.id ?? "",
  );
  const [screenId, setScreenId] = useState<string | null>(initial.screenId);
  const [chosenStep, setChosenStep] = useState<Step | null>(null);
  const [chosenDraft, setChosenDraft] = useState<SeatDraft | null>(null);
  const [tried, setTried] = useState(false);

  const sections = useQuery(trpc.section.list.queryOptions({ limit: 100, cursor: null, branchId }));
  const all = sections.data?.items ?? [];
  const { screen, open, step, sharesLetters } = planSteps({
    sections: all,
    screenId,
    chosen: chosenStep,
  });

  const go = (next: Step) => {
    setChosenStep(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const remember = (nextBranch: string, nextScreen: string | null) => {
    router.replace(route(cinemaSetupHref({ branchId: nextBranch, screenId: nextScreen })), {
      scroll: false,
    });
  };

  /** Every switch of screen or branch starts the draft and the step over. */
  const reset = (nextScreen: string | null) => {
    setScreenId(nextScreen);
    setChosenDraft(null);
    setTried(false);
    setChosenStep(null);
  };

  const choose = (section: Section) => {
    reset(section.id);
    remember(branchId, section.id);
  };

  const makeScreen = useMutation(
    trpc.section.create.mutationOptions({
      onSuccess: async (created) => {
        await queryClient.invalidateQueries({ queryKey: trpc.section.list.queryKey() });
        toast.success(`${created.name} created`, { description: "Now lay out its seats." });
        choose(created);
      },
    }),
  );

  const createSeats = useMutation(
    trpc.place.create.mutationOptions({
      onSuccess: async (result) => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: trpc.section.list.queryKey() }),
          queryClient.invalidateQueries({ queryKey: trpc.place.list.queryKey() }),
        ]);
        announceSeats(result.places.length);
        go("codes");
      },
    }),
  );

  const draft =
    chosenDraft ?? defaultDraft(sharesLetters && screen !== null ? prefixFor(screen.name) : "");
  const resuming = screenId !== null && sections.data === undefined && sections.error === null;
  const lost = screenId !== null && sections.data !== undefined && screen === null;

  return (
    <Shell
      action={
        <BranchPicker
          branches={branches}
          value={branchId}
          onChange={(next) => {
            setBranchId(next);
            reset(null);
            remember(next, null);
          }}
        />
      }
    >
      <Stepper current={step} open={open} onGo={go} />

      <Denial error={sections.error} resource="section" />
      {lost ? (
        <Alert variant="warning">
          <AlertTitle>That screen is not in this branch any more</AlertTitle>
          <AlertDescription>Pick another one below, or start a new one.</AlertDescription>
        </Alert>
      ) : null}

      {resuming ? (
        <Skeleton className="h-96 w-full" />
      ) : screen === null || step === "screen" ? (
        <ScreenStep
          sections={all.filter(isScreenLike)}
          everyName={all.map((section) => section.name)}
          suggested={nextScreenName(all)}
          loading={sections.data === undefined}
          pending={makeScreen.isPending}
          error={makeScreen.error}
          onPick={choose}
          onCreate={(name) => {
            makeScreen.mutate({ branchId, name, floor: 1, sortOrder: all.length });
          }}
        />
      ) : (
        <ScreenSteps
          step={step}
          branchId={branchId}
          branchName={branches.find((branch) => branch.id === branchId)?.name ?? ""}
          screen={screen}
          draft={draft}
          tried={tried}
          sharesLetters={sharesLetters}
          creating={createSeats}
          onDraft={setChosenDraft}
          onTried={() => {
            setTried(true);
          }}
          onGo={go}
          onFinish={() => {
            router.push(route(placesHref({ branchId, kind: "seat", screenId: screen.id })));
          }}
        />
      )}
    </Shell>
  );
}

function announceSeats(made: number): void {
  if (made === 0) {
    toast.info("Those seats were already there", { description: "Nothing new was added." });
  } else {
    toast.success(`Created ${String(made)} seat${made === 1 ? "" : "s"}`);
  }
}

/** The create mutation, as much of it as the steps need. */
type Creating = {
  readonly isPending: boolean;
  readonly error: React.ComponentProps<typeof Denial>["error"];
  readonly mutate: (input: ReturnType<typeof gridPayload>) => void;
};

/** Steps 2 to 5 - everything that happens once a screen exists. */
function ScreenSteps({
  step,
  branchId,
  branchName,
  screen,
  draft,
  tried,
  sharesLetters,
  creating,
  onDraft,
  onTried,
  onGo,
  onFinish,
}: {
  step: Exclude<Step, "screen">;
  branchId: string;
  branchName: string;
  screen: Section;
  draft: SeatDraft;
  tried: boolean;
  sharesLetters: boolean;
  creating: Creating;
  onDraft: (next: SeatDraft) => void;
  onTried: () => void;
  onGo: (step: Step) => void;
  onFinish: () => void;
}) {
  const check = checkDraft(draft);
  const payload = check.grid === null ? null : gridPayload(check.grid, branchId, screen.id);

  switch (step) {
    case "layout":
      return (
        <StepFrame
          title={`Lay out ${screen.name}`}
          description="Rows run front to back from the screen. Seats are numbered left to right, skipping removed ones."
          back={() => {
            onGo("screen");
          }}
          next={{
            label: "Review",
            onClick: () => {
              onTried();
              if (check.ok) onGo("create");
            },
          }}
        >
          <CinemaLayout
            draft={draft}
            check={check}
            tried={tried}
            onDraft={onDraft}
            front={SEAT.front}
            sharesLetters={sharesLetters}
            payload={payload}
          />
        </StepFrame>
      );
    case "create":
      return payload === null || check.grid === null ? null : (
        <CreateStep
          screen={screen}
          branchName={branchName}
          seats={check.seats}
          grid={check.grid}
          payload={payload}
          pending={creating.isPending}
          error={creating.error}
          onBack={() => {
            onGo("layout");
          }}
          onCreate={() => {
            creating.mutate(payload);
          }}
        />
      );
    case "codes":
      return (
        <CodesStep
          branchId={branchId}
          screen={screen}
          onBack={() => {
            onGo("screen");
          }}
          onNext={() => {
            onGo("print");
          }}
        />
      );
    case "print":
      return (
        <PrintStep
          branchId={branchId}
          screen={screen}
          onBack={() => {
            onGo("codes");
          }}
          onFinish={onFinish}
        />
      );
  }
}

function Shell({ action, children }: { action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <PageShell
      title="Set up a cinema screen"
      description="Name it, lay out its seats, give every seat a code, print the cards."
      {...(action === undefined ? {} : { action })}
    >
      {children}
    </PageShell>
  );
}

/**
 * Where the wizard is and where it has been. A step that is open is a button; the current one
 * is marked `aria-current="step"`; a closed one is plain text that says why only by being
 * unclickable - the step body says why.
 */
function Stepper({
  current,
  open,
  onGo,
}: {
  current: Step;
  open: (step: Step) => boolean;
  onGo: (step: Step) => void;
}) {
  const at = STEPS.findIndex((entry) => entry.key === current);
  return (
    <nav aria-label="Setup steps">
      <ol className="grid grid-cols-5 gap-1 sm:gap-2">
        {STEPS.map((entry, index) => {
          const done = index < at;
          const here = index === at;
          const reachable = !here && open(entry.key);
          const body = (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full border font-semibold text-xs tabular-nums",
                  here && "border-primary bg-primary text-primary-foreground",
                  done && "border-primary text-primary",
                  !here && !done && "border-border text-muted-foreground",
                )}
              >
                {done ? (
                  <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="size-4" />
                ) : (
                  index + 1
                )}
              </span>
              <span className="hidden min-w-0 flex-col text-left sm:flex">
                <span
                  className={cn(
                    "truncate font-medium text-sm",
                    here ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {entry.title}
                </span>
                <span className="truncate text-muted-foreground text-xs">{entry.hint}</span>
              </span>
              <span className="sr-only sm:hidden">{entry.title}</span>
              {done ? <span className="sr-only">, done</span> : null}
            </>
          );
          return (
            <li
              key={entry.key}
              {...(here ? { "aria-current": "step" as const } : {})}
              className={cn(
                "flex flex-col gap-2 border-t-2 pt-2",
                here || done ? "border-primary" : "border-border",
              )}
            >
              {reachable ? (
                <button
                  type="button"
                  onClick={() => {
                    onGo(entry.key);
                  }}
                  className="flex min-h-11 items-center gap-2 rounded-lg outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
                >
                  {body}
                </button>
              ) : (
                <div className={cn("flex min-h-11 items-center gap-2", !here && "opacity-70")}>
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** One step's frame: its heading, its body, and Back / Next underneath. */
function StepFrame({
  title,
  description,
  back,
  next,
  children,
}: {
  title: string;
  description: string;
  back?: () => void;
  next?: { label: string; onClick: () => void; disabled?: boolean; pending?: boolean };
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby="step-title" className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h2 id="step-title" className="font-semibold text-foreground text-lg">
          {title}
        </h2>
        <p className="max-w-prose text-muted-foreground text-sm">{description}</p>
      </header>
      {children}
      {back === undefined && next === undefined ? null : (
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          {back === undefined ? (
            <span />
          ) : (
            <Button variant="outline" size="lg" onClick={back}>
              <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} data-icon="inline-start" />
              Back
            </Button>
          )}
          {next === undefined ? null : (
            <Button
              size="lg"
              disabled={next.disabled === true || next.pending === true}
              onClick={next.onClick}
            >
              {next.pending === true ? <Spinner data-icon="inline-start" /> : null}
              {next.label}
              {next.pending === true ? null : (
                <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} data-icon="inline-end" />
              )}
            </Button>
          )}
        </footer>
      )}
    </section>
  );
}

/* ── Step 1: the screen ──────────────────────────────────────────────────── */

function ScreenStep({
  sections,
  everyName,
  suggested,
  loading,
  pending,
  error,
  onPick,
  onCreate,
}: {
  /** Sections that are screens, or empty enough to become one. */
  sections: readonly Section[];
  /** Every section name in the branch - the unique index spans all of them. */
  everyName: readonly string[];
  suggested: string;
  loading: boolean;
  pending: boolean;
  error: React.ComponentProps<typeof Denial>["error"];
  onPick: (section: Section) => void;
  onCreate: (name: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const typed = (name ?? suggested).trim();
  const clash = everyName.find((taken) => taken.trim().toLowerCase() === typed.toLowerCase());
  const problem =
    typed === ""
      ? "Give the screen a name."
      : typed.length > 60
        ? "At most 60 characters."
        : clash !== undefined
          ? `This branch already has ${clash}. Continue it below, or pick another name.`
          : null;

  return (
    <StepFrame
      title="Which screen?"
      description="A screen is a section of the branch. Its seats, codes and orders all belong to it."
    >
      <form
        className="flex flex-col gap-4 sm:flex-row sm:items-start"
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (problem === null) onCreate(typed);
        }}
      >
        <Field data-invalid={tried && problem !== null} className="sm:max-w-sm">
          <FieldLabel htmlFor={`${id}-name`}>New screen</FieldLabel>
          <Input
            id={`${id}-name`}
            value={name ?? suggested}
            maxLength={60}
            autoComplete="off"
            aria-invalid={tried && problem !== null}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          {tried && problem !== null ? (
            <FieldError>{problem}</FieldError>
          ) : (
            <FieldDescription>
              What guests and staff call it: Screen 2, Gold Class, IMAX.
            </FieldDescription>
          )}
        </Field>
        <Button type="submit" size="lg" className="sm:mt-6" disabled={pending}>
          {pending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <HugeiconsIcon icon={Film01Icon} strokeWidth={2} data-icon="inline-start" />
          )}
          Create and continue
        </Button>
      </form>
      <Denial error={error} resource="section" />

      {loading ? (
        <Skeleton className="h-24 w-full" />
      ) : sections.length === 0 ? null : (
        <section aria-labelledby={`${id}-existing`} className="flex flex-col gap-3">
          <h3 id={`${id}-existing`} className="font-medium text-foreground text-sm">
            Or continue a screen in this branch
          </h3>
          <ItemGroup>
            {sections.map((section) => {
              const seats = section.countsByKind.seat;
              return (
                <Item key={section.id} variant="outline">
                  <ItemMedia variant="icon">
                    <HugeiconsIcon icon={Film01Icon} strokeWidth={2} />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{section.name}</ItemTitle>
                    <ItemDescription>
                      {seats === 0
                        ? "No seats yet"
                        : `${String(seats)} seat${seats === 1 ? "" : "s"} - next: codes and cards`}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      variant="outline"
                      onClick={() => {
                        onPick(section);
                      }}
                    >
                      Continue
                    </Button>
                  </ItemActions>
                </Item>
              );
            })}
          </ItemGroup>
        </section>
      )}
    </StepFrame>
  );
}

/* ── Step 3: create ──────────────────────────────────────────────────────── */

function CreateStep({
  screen,
  branchName,
  seats,
  grid,
  payload,
  pending,
  error,
  onBack,
  onCreate,
}: {
  screen: Section;
  branchName: string;
  seats: number;
  grid: NonNullable<ReturnType<typeof checkDraft>["grid"]>;
  payload: ReturnType<typeof gridPayload>;
  pending: boolean;
  error: React.ComponentProps<typeof Denial>["error"];
  onBack: () => void;
  onCreate: () => void;
}) {
  const allowed = usePlanAllows(payload);
  const range = labelRange(grid);
  const first = grid.rows.at(0) ?? "";
  const last = grid.rows.at(-1) ?? "";
  const facts: readonly (readonly [string, string])[] = [
    ["Screen", branchName === "" ? screen.name : `${screen.name}, ${branchName}`],
    ["Rows", first === last ? first : `${first} to ${last} (${String(grid.rows.length)})`],
    ["Seats per row", `up to ${String(grid.columns)}`],
    [
      "Aisles",
      grid.aisles.length === 0 ? "None" : `After seat ${grid.aisles.map(String).join(", ")}`,
    ],
    ["Removed", grid.gaps.length === 0 ? "None" : `${String(grid.gaps.length)} positions`],
    ["Labels", range === null ? "" : `${range.first} to ${range.last}`],
  ];

  return (
    <StepFrame
      title={`Create ${String(seats)} seat${seats === 1 ? "" : "s"}`}
      description="One call makes the whole screen. Running it again is safe: seats that already exist are left as they are."
      back={onBack}
      next={{
        label: pending ? "Creating seats" : `Create ${String(seats)} seats`,
        onClick: onCreate,
        disabled: !allowed,
        pending,
      }}
    >
      <Card size="sm">
        <CardContent>
          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            {facts.map(([label, value]) => (
              <div
                key={label}
                className="flex justify-between gap-3 border-b pb-2 last:border-b-0 sm:[&:nth-last-child(2)]:border-b-0"
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right font-medium text-foreground tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <PlanHint payload={payload} />
      <Denial error={error} resource="place" />
    </StepFrame>
  );
}

/* ── Step 4: codes ───────────────────────────────────────────────────────── */

/** One screen's seats: the contract's page holds a whole screen, so one read is all of it. */
function useScreenSeats(branchId: string, sectionId: string) {
  const trpc = useTRPC();
  return useQuery(
    trpc.place.list.queryOptions({
      limit: 400,
      cursor: null,
      branchId,
      sectionId,
      kind: "seat",
      parameterFilters: [],
      customerVisibleParametersOnly: false,
    }),
  );
}

function CodesStep({
  branchId,
  screen,
  onBack,
  onNext,
}: {
  branchId: string;
  screen: Section;
  onBack: () => void;
  onNext: () => void;
}) {
  const seats = useScreenSeats(branchId, screen.id);
  const every = useEveryCode(branchId);
  const maker = useMakeCodes();

  const all = seats.data?.items;
  const codes = every.codes;
  const missing = all === undefined || codes === undefined ? null : placesWithoutCode(all, codes);
  const done = missing !== null && missing.length === 0;

  return (
    <StepFrame
      title={`A code for every seat in ${screen.name}`}
      description="Each seat gets its own code, so an order arrives already knowing where to go."
      back={onBack}
      next={{
        label: done ? "Print the cards" : "Skip for now",
        onClick: onNext,
        disabled: maker.pending,
      }}
    >
      <Denial error={seats.error} resource="place" />
      <Denial error={every.error} resource="qrCode" />
      <Denial error={maker.error} resource="qrCode" />

      {missing === null ? (
        <Skeleton className="h-28 w-full" />
      ) : done ? (
        <Alert variant="success">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} />
          <AlertTitle>Every seat has a code</AlertTitle>
          <AlertDescription>Next, print them as cards for the seat backs.</AlertDescription>
        </Alert>
      ) : (
        <MissingCodes
          missing={missing.length}
          total={all?.length ?? 0}
          progress={maker.progress}
          onMake={() => {
            void maker
              .run(
                branchId,
                missing.map((place) => place.id),
              )
              .then((made) => {
                if (made > 0) toast.success(`Made ${String(made)} codes`);
              });
          }}
        />
      )}
    </StepFrame>
  );
}

/** How many seats still need a code, and the one button that makes them, a batch at a time. */
function MissingCodes({
  missing,
  total,
  progress,
  onMake,
}: {
  missing: number;
  total: number;
  progress: { done: number; total: number } | null;
  onMake: () => void;
}) {
  const canMake = useAccess("qrCode", "manage").allowed;
  const pending = progress !== null;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="tabular-nums">
          {missing} of {total} seats need a code
        </CardTitle>
        <CardDescription>
          Made a batch at a time. If it stops, press it again - only the missing ones are made.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {progress === null ? null : <MakingCodes progress={progress} />}
        {canMake ? (
          <Button size="lg" className="w-fit" disabled={pending} onClick={onMake}>
            {pending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <HugeiconsIcon icon={QrCode01Icon} strokeWidth={2} data-icon="inline-start" />
            )}
            Make {missing} code{missing === 1 ? "" : "s"}
          </Button>
        ) : (
          <p className="text-muted-foreground text-sm">An admin makes the codes.</p>
        )}
      </CardContent>
    </Card>
  );
}

/* ── Step 5: print ───────────────────────────────────────────────────────── */

function PrintStep({
  branchId,
  screen,
  onBack,
  onFinish,
}: {
  branchId: string;
  screen: Section;
  onBack: () => void;
  onFinish: () => void;
}) {
  const seats = useScreenSeats(branchId, screen.id);
  const every = useEveryCode(branchId);
  const canPrint = useAccess("qrCode", "manage").allowed;
  const ready = seats.data !== undefined && every.codes !== undefined;
  const codes = ready ? codesInPlaceOrder(seats.data?.items ?? [], every.codes ?? []) : [];
  const missing = ready ? placesWithoutCode(seats.data?.items ?? [], every.codes ?? []).length : 0;

  return (
    <StepFrame
      title={`Print ${screen.name}'s seat cards`}
      description="Each code prints with its seat label under it, row by row, on A4 sheets with lines to cut along."
      back={onBack}
      next={{ label: "Finish: see the seat map", onClick: onFinish }}
    >
      {!ready ? (
        <Skeleton className="h-28 w-full" />
      ) : (
        <div className="grid gap-3 md:grid-cols-3">
          <Card size="sm">
            <CardHeader>
              <HugeiconsIcon
                icon={PrinterIcon}
                strokeWidth={2}
                className="size-5 text-muted-foreground"
              />
              <CardTitle>Print every seat</CardTitle>
              <CardDescription>
                {codes.length === 0
                  ? "No seat has a code yet - go back a step and make them."
                  : `${String(codes.length)} codes, in seat order.${missing === 0 ? "" : ` ${String(missing)} seats still have none.`}`}
              </CardDescription>
            </CardHeader>
            <CardContent className="mt-auto">
              {canPrint ? (
                <PrintSheets codes={codes} title={`${screen.name} seat codes`} />
              ) : (
                <p className="text-muted-foreground text-sm">An admin prints the codes.</p>
              )}
            </CardContent>
          </Card>
          <Card size="sm">
            <CardHeader>
              <HugeiconsIcon
                icon={QrCode01Icon}
                strokeWidth={2}
                className="size-5 text-muted-foreground"
              />
              <CardTitle>One at a time</CardTitle>
              <CardDescription>
                Reprint a single seat, disable one, or see what each code has sold.
              </CardDescription>
            </CardHeader>
            <CardContent className="mt-auto">
              <Button
                variant="outline"
                render={<Link href={route(qrCodesHref({ branchId, sectionId: screen.id }))} />}
              >
                Open {screen.name} in QR codes
              </Button>
            </CardContent>
          </Card>
          <Card size="sm">
            <CardHeader>
              <HugeiconsIcon
                icon={PaintBrush01Icon}
                strokeWidth={2}
                className="size-5 text-muted-foreground"
              />
              <CardTitle>A lobby poster</CardTitle>
              <CardDescription>
                A designed card with one code - for the foyer or the counter, not the seats.
              </CardDescription>
            </CardHeader>
            <CardContent className="mt-auto">
              <Button variant="outline" render={<Link href={route(pageOf("cardDesign"))} />}>
                Card designer
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
      <p className="flex items-center gap-2 text-muted-foreground text-sm">
        <Badge variant="outline">Next</Badge>
        Stick each card to its seat back. A guest who scans it orders straight to that seat.
      </p>
    </StepFrame>
  );
}
