/**
 * SOT: menu-import-ui, import-dry-run-ui, menu-export-download
 * WHAT   The import flow on the Items screen: pick a CSV, read the whole file back as a
 *        table of what would happen, then confirm. And the export button that produces a file
 *        in exactly the format the import expects.
 * WHY    Nobody should find out what an import did by looking at their menu afterwards. The
 *        dry run is not an optional preview - it is the only way in, and the confirm button
 *        stays disabled while a single row is still wrong, because the catalogue writes all
 *        the rows or none of them. A rejection here reads as a sentence a restaurant manager
 *        can act on, with the row number from their own spreadsheet.
 * HOW    Rows are parsed in the browser by menu-csv.ts and sent already shaped, rejections
 *        included, so the report covers the whole file rather than the part that parsed.
 *        Rendered inside the Items screen's side panel and loaded with next/dynamic, so the
 *        parser only reaches the browser when somebody opens it. The verdict is an <Alert>
 *        above a count of what would be added, updated and refused; rejected rows sort to
 *        the top of the report so the ones to fix are the first ones read.
 * WHERE  apps/web/src/features/manage/items-manager.tsx, services/catalog/src/menu-import.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card } from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@foodos/ui/field";
import { Gate } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { Separator } from "@foodos/ui/separator";
import { Spinner } from "@foodos/ui/spinner";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@foodos/ui/table";
import { toast } from "@foodos/ui/toast";
import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  Download01Icon,
  FileImportIcon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { type MenuCsvParse, parseMenuCsv } from "@/features/manage/menu-csv";
import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Report = NonNullable<OutputOf<"menuItem", "manage">["report"]>;
type ReportRow = Report["rows"][number];
type ParsedFile = Extract<MenuCsvParse, { ok: true }>;

/** The browser hands the file to the person who asked for it; nothing is stored anywhere. */
function saveCsv(csv: string, name: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = window.document.createElement("a");
  link.href = url;
  link.download = `${name}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

const dishes = (count: number) => `${String(count)} ${count === 1 ? "dish" : "dishes"}`;

function OutcomeBadge({ outcome }: { outcome: ReportRow["outcome"] }) {
  if (outcome === "create") return <Badge variant="success">Add</Badge>;
  if (outcome === "update") return <Badge variant="info">Update</Badge>;
  return <Badge variant="destructive">Rejected</Badge>;
}

function ReportTable({ report }: { report: Report }) {
  // Rejected rows first: they are the ones somebody has to go back to the spreadsheet for.
  const rows = [...report.rows].sort(
    (left, right) =>
      Number(right.outcome === "reject") - Number(left.outcome === "reject") ||
      left.rowNumber - right.rowNumber,
  );
  return (
    <Card className="py-0">
      <Table>
        <TableCaption className="sr-only">What the import would do with each row</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-14 pl-4">Row</TableHead>
            <TableHead>Dish</TableHead>
            <TableHead>Section</TableHead>
            <TableHead>Price</TableHead>
            <TableHead className="pr-4">What happens</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.rowNumber}>
              <TableCell className="pl-4 text-muted-foreground tabular-nums">
                {row.rowNumber}
              </TableCell>
              <TableCell className="font-medium">{row.name === "" ? "-" : row.name}</TableCell>
              <TableCell className="text-muted-foreground">
                {row.category === "" ? "-" : row.category}
              </TableCell>
              <TableCell className="text-muted-foreground tabular-nums">
                {row.pricePaise === null ? "-" : money(row.pricePaise)}
              </TableCell>
              <TableCell className="whitespace-normal pr-4">
                <div className="flex flex-col items-start gap-1">
                  <OutcomeBadge outcome={row.outcome} />
                  {row.reasons.map((reason) => (
                    <p key={reason} className="text-destructive text-xs">
                      {reason}
                    </p>
                  ))}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

/** One sentence saying whether this file may be imported, and why not when it may not. */
function Verdict({ report, imported }: { report: Report; imported: number | null }) {
  if (imported !== null) {
    return (
      <Alert variant="success">
        <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} />
        <AlertTitle>Imported {dishes(imported)}</AlertTitle>
        <AlertDescription>They are on the menu now.</AlertDescription>
      </Alert>
    );
  }
  if (report.rejectCount > 0) {
    return (
      <Alert variant="destructive">
        <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} />
        <AlertTitle>
          {report.rejectCount} of {report.rows.length}{" "}
          {report.rows.length === 1 ? "row needs" : "rows need"} fixing
        </AlertTitle>
        <AlertDescription>
          Nothing is imported until every row is right. Correct them in your spreadsheet and pick
          the file again.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="info">
      <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} />
      <AlertTitle>Every row checks out</AlertTitle>
      <AlertDescription>
        {report.createCount} to add, {report.updateCount} to update. Nothing has changed yet.
      </AlertDescription>
    </Alert>
  );
}

export function MenuImport({ menuId, onImported }: { menuId: string; onImported: () => void }) {
  const trpc = useTRPC();
  const [problem, setProblem] = useState<string | null>(null);
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [imported, setImported] = useState<number | null>(null);

  const check = useMutation(
    trpc.menuItem.bulk.mutationOptions({
      onSuccess: (result) => {
        setReport(result.report);
      },
    }),
  );
  const apply = useMutation(
    trpc.menuItem.bulk.mutationOptions({
      onSuccess: (result) => {
        setReport(result.report);
        // A commit can still come back refused: somebody may have deleted a section between
        // the check and the confirm. Nothing was written, so this stays on the report rather
        // than claiming an import of nothing.
        if (result.report !== null && result.report.rejectCount > 0) return;
        setImported(result.changed);
        toast.success(`Imported ${dishes(result.changed)}`);
        onImported();
      },
    }),
  );
  const download = useMutation(
    trpc.menuItem.bulk.mutationOptions({
      onSuccess: (result) => {
        if (result.document !== null) saveCsv(result.document, `menu-${menuId}`);
      },
    }),
  );

  const send = (parsed: ParsedFile, dryRun: boolean) => ({
    action: "import" as const,
    menuId,
    dryRun,
    totalRows: parsed.totalRows,
    rows: parsed.rows,
    rejected: parsed.rejected,
  });

  const onPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0];
    // Cleared so that picking the same file again, after fixing it, runs the check again.
    event.target.value = "";
    if (picked === undefined) return;
    setProblem(null);
    setReport(null);
    setImported(null);
    setFile(null);
    void picked.text().then((text) => {
      const parsed = parseMenuCsv(text);
      if (!parsed.ok) {
        setProblem(parsed.problem);
        return;
      }
      setFile(parsed);
      check.mutate(send(parsed, true));
    });
  };

  const total = report === null ? 0 : report.createCount + report.updateCount;

  return (
    <Gate resource="menuItem" operation="manage">
      <div className="flex flex-col gap-6">
        <FieldGroup>
          <FieldSet>
            <FieldLegend>Export</FieldLegend>
            <Field orientation="horizontal">
              <FieldDescription>
                Download this menu as a CSV - the same columns the import reads, so it doubles as
                the template.
              </FieldDescription>
              <Button
                variant="outline"
                className="shrink-0"
                disabled={download.isPending || menuId === ""}
                onClick={() => {
                  download.mutate({ action: "export", menuId });
                }}
              >
                {download.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <HugeiconsIcon icon={Download01Icon} strokeWidth={2} data-icon="inline-start" />
                )}
                Export CSV
              </Button>
            </Field>
          </FieldSet>
          <Separator />
          <FieldSet>
            <FieldLegend>Import</FieldLegend>
            <Field data-invalid={problem !== null}>
              <FieldLabel htmlFor="menu-csv-file">Spreadsheet saved as CSV</FieldLabel>
              <Input
                id="menu-csv-file"
                type="file"
                accept=".csv,text/csv"
                aria-invalid={problem !== null}
                disabled={check.isPending || apply.isPending || menuId === ""}
                onChange={onPick}
              />
              <FieldDescription>
                Every row is checked before anything is written, and a file with one bad row imports
                nothing.
              </FieldDescription>
            </Field>
          </FieldSet>
        </FieldGroup>

        {problem === null ? null : (
          <Alert variant="destructive">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} />
            <AlertTitle>This file can't be read</AlertTitle>
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        )}
        {check.error === null ? null : <Denial error={check.error} resource="menuItem" />}
        {apply.error === null ? null : <Denial error={apply.error} resource="menuItem" />}
        {download.error === null ? null : <Denial error={download.error} resource="menuItem" />}
        {check.isPending ? (
          <p className="flex items-center gap-2 text-muted-foreground text-sm" role="status">
            <Spinner />
            Checking every row…
          </p>
        ) : null}

        {report === null ? null : (
          <div className="flex flex-col gap-4">
            <Verdict report={report} imported={imported} />
            <div className="flex flex-wrap gap-2">
              <Badge variant="success">{report.createCount} to add</Badge>
              <Badge variant="info">{report.updateCount} to update</Badge>
              {report.rejectCount === 0 ? null : (
                <Badge variant="destructive">{report.rejectCount} rejected</Badge>
              )}
            </div>
            <ReportTable report={report} />
            {imported !== null || file === null ? null : (
              <Button
                className="self-start"
                disabled={apply.isPending || report.rejectCount > 0 || total === 0}
                onClick={() => {
                  apply.mutate(send(file, false));
                }}
              >
                {apply.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <HugeiconsIcon icon={FileImportIcon} strokeWidth={2} data-icon="inline-start" />
                )}
                Import {dishes(total)}
              </Button>
            )}
          </div>
        )}
      </div>
    </Gate>
  );
}
