/**
 * SOT: cinema-grid-assertions, grid-aisles-assertions, grid-gaps-assertions, qr-sheet-assertions
 * WHAT   Plain assertions for a cinema screen's layout and its printed codes: how a grid with
 *        aisles and removed seats expands, what the contract refuses, what the plan gate counts,
 *        and how codes tile an A4 sheet. Run with
 *        `pnpm tsx --conditions=react-server tests/cinema-grid.test.ts` - no runner, no config.
 * WHY    The preview a manager approves and the rows the floor service writes are the same
 *        function (`gridSpots`), so one wrong line in it is a wrong seat label on every seat back
 *        of every screen - and nothing on screen would look broken. The unit count must never
 *        come in UNDER the seats a grid makes, or a plan limit stops meaning anything.
 * WHERE  packages/contracts/src/resources/floor.contract.ts, packages/contracts/src/resources/
 *        qr.contract.ts, services/qr/src/token.ts, packages/registry/src/derive.ts (unitsOf)
 */
import assert from "node:assert/strict";

import {
  contractFor,
  GRID_MAX_PLACES,
  type GridShape,
  gridSeatCount,
  gridSpots,
  QR_SHEET,
  QR_SHEET_MAX_CODES,
  QR_SHEET_MAX_MM,
  QR_SHEET_MIN_MM,
  qrSheetLayout,
} from "../packages/contracts/src/index";
import { unitsOf } from "../packages/registry/src/index";
import { renderQrSheetSvg } from "../services/qr/src/token";

/* ── Fixtures ────────────────────────────────────────────────────────────── */

const createInput = contractFor("place", "create").input;
const sheetInput = contractFor("qrCode", "manage").input;

/** A grid as the gateway parses it at step 5b, defaults and all. */
function parsedGrid(body: Record<string, unknown>): unknown {
  return createInput.parse({ mode: "grid", branchId: "b_1", ...body });
}

function refusal(body: Record<string, unknown>): string {
  const result = createInput.safeParse({ mode: "grid", branchId: "b_1", ...body });
  return result.success ? "" : result.error.issues.map((issue) => issue.message).join(" | ");
}

const shape = (over: Partial<GridShape>): GridShape => ({
  rows: ["A"],
  columns: 6,
  startColumn: 1,
  labelPrefix: "",
  aisles: [],
  gaps: [],
  ...over,
});

const labelsOf = (grid: GridShape, row: string) =>
  gridSpots(grid)
    .filter((spot) => spot.rowLabel === row)
    .map((spot) => spot.label);

const columnsOf = (grid: GridShape, row: string) =>
  gridSpots(grid)
    .filter((spot) => spot.rowLabel === row && spot.label !== null)
    .map((spot) => spot.columnNumber);

const KNOWN_URL = "https://foodos.app/q/q_RN2MY3QN2V";

type Check = { name: string; run: () => void };

const checks: Check[] = [
  /* ── Expansion ─────────────────────────────────────────────────────────── */
  {
    name: "REGRESSION: a plain rectangle labels and places seats exactly as before aisles existed",
    run: () => {
      const grid = shape({ rows: ["A", "B"], columns: 4, startColumn: 3, labelPrefix: "S2-" });
      assert.deepEqual(labelsOf(grid, "B"), ["S2-B3", "S2-B4", "S2-B5", "S2-B6"]);
      assert.deepEqual(columnsOf(grid, "B"), [3, 4, 5, 6]);
    },
  },
  {
    name: "an aisle moves every physical column after it and renames nothing",
    run: () => {
      const grid = shape({ columns: 6, aisles: [2, 4] });
      assert.deepEqual(labelsOf(grid, "A"), ["A1", "A2", "A3", "A4", "A5", "A6"]);
      assert.deepEqual(columnsOf(grid, "A"), [1, 2, 4, 5, 7, 8]);
    },
  },
  {
    name: "a removed seat leaves its column empty and the next seat takes its number (J1..J14)",
    run: () => {
      const grid = shape({
        rows: ["J"],
        columns: 16,
        gaps: [
          { row: "J", position: 1 },
          { row: "J", position: 2 },
        ],
      });
      const labels = labelsOf(grid, "J");
      assert.deepEqual(labels.slice(0, 3), [null, null, "J1"]);
      assert.equal(labels.at(-1), "J14");
      assert.deepEqual(columnsOf(grid, "J").slice(0, 2), [3, 4]);
    },
  },
  {
    name: "a gap on one row does not renumber another",
    run: () => {
      const grid = shape({ rows: ["A", "B"], columns: 3, gaps: [{ row: "A", position: 2 }] });
      assert.deepEqual(labelsOf(grid, "A"), ["A1", null, "A2"]);
      assert.deepEqual(labelsOf(grid, "B"), ["B1", "B2", "B3"]);
    },
  },
  {
    name: "a row listed twice is laid out once, exactly as the unit count counts it",
    run: () => {
      const grid = shape({ rows: ["A", "A"], columns: 5 });
      assert.equal(gridSpots(grid).length, 5);
      assert.equal(gridSeatCount(grid), 5);
    },
  },
  {
    name: "the seat count is the number of labelled spots, for any mix of aisles and gaps",
    run: () => {
      const grid = shape({
        rows: ["A", "B", "C"],
        columns: 10,
        aisles: [3, 7],
        gaps: [
          { row: "A", position: 1 },
          { row: "A", position: 10 },
          { row: "C", position: 5 },
        ],
      });
      const labelled = gridSpots(grid).filter((spot) => spot.label !== null).length;
      assert.equal(gridSeatCount(grid), labelled);
      assert.equal(labelled, 27);
    },
  },

  /* ── What the contract refuses ─────────────────────────────────────────── */
  {
    name: "a removed seat outside the grid is refused, not silently ignored",
    run: () => {
      assert.match(
        refusal({ rows: ["A"], columns: 4, gaps: [{ row: "B", position: 1 }] }),
        /position in the grid/,
      );
      assert.match(
        refusal({ rows: ["A"], columns: 4, gaps: [{ row: "A", position: 5 }] }),
        /position in the grid/,
      );
    },
  },
  {
    name: "a removed seat listed twice is refused - which is what makes gaps.length exact",
    run: () => {
      assert.match(
        refusal({
          rows: ["A"],
          columns: 4,
          gaps: [
            { row: "A", position: 2 },
            { row: "A", position: 2 },
          ],
        }),
        /listed once/,
      );
    },
  },
  {
    name: "an aisle has to sit between two positions, once",
    run: () => {
      assert.match(refusal({ rows: ["A"], columns: 4, aisles: [4] }), /between two seats/);
      assert.match(refusal({ rows: ["A"], columns: 4, aisles: [2, 2] }), /between two seats/);
      assert.equal(refusal({ rows: ["A"], columns: 4, aisles: [1, 3] }), "");
    },
  },
  {
    name: "a grid with every seat removed is refused",
    run: () => {
      assert.match(
        refusal({
          rows: ["A"],
          columns: 2,
          gaps: [
            { row: "A", position: 1 },
            { row: "A", position: 2 },
          ],
        }),
        /at least one seat/,
      );
    },
  },
  {
    name: "a row that would run past the last column a seat can stand in is refused",
    run: () => {
      assert.match(
        refusal({ rows: ["A"], columns: 10, startColumn: 195, aisles: [1] }),
        /past column/,
      );
    },
  },
  {
    name: "REGRESSION: a grid that sends neither aisles nor gaps parses with both empty",
    run: () => {
      const parsed = createInput.parse({ mode: "grid", branchId: "b_1", rows: ["A"], columns: 3 });
      assert.equal(parsed.mode, "grid");
      if (parsed.mode !== "grid") return;
      assert.deepEqual(parsed.aisles, []);
      assert.deepEqual(parsed.gaps, []);
    },
  },

  /* ── The plan gate ─────────────────────────────────────────────────────── */
  {
    name: "the unit count is never below the seats a grid makes, gaps or no gaps",
    run: () => {
      const grids: readonly GridShape[] = [
        shape({ rows: ["A", "B"], columns: 10 }),
        shape({ rows: ["A", "B"], columns: 10, aisles: [5] }),
        shape({
          rows: ["A", "B"],
          columns: 10,
          gaps: [
            { row: "A", position: 1 },
            { row: "B", position: 10 },
          ],
        }),
        shape({ rows: ["A", "A", "B"], columns: 3, gaps: [{ row: "A", position: 2 }] }),
      ];
      for (const grid of grids) {
        const units = unitsOf(
          "place",
          "create",
          parsedGrid({
            rows: [...grid.rows],
            columns: grid.columns,
            aisles: [...grid.aisles],
            gaps: [...grid.gaps],
          }),
        );
        const seats = gridSeatCount(grid);
        assert.ok(units >= seats, `units ${String(units)} < seats ${String(seats)}`);
      }
    },
  },
  {
    name: "aisles cost nothing against the plan: the count is the same with or without them",
    run: () => {
      assert.equal(
        unitsOf("place", "create", parsedGrid({ rows: ["A", "B"], columns: 10, aisles: [3, 7] })),
        unitsOf("place", "create", parsedGrid({ rows: ["A", "B"], columns: 10 })),
      );
    },
  },
  {
    name: "REGRESSION: one screen is still at most the contract's ceiling of positions",
    run: () => {
      const rows = Array.from({ length: 21 }, (_, index) => `R${String(index)}`);
      assert.match(refusal({ rows, columns: 20 }), new RegExp(String(GRID_MAX_PLACES)));
    },
  },

  /* ── Print sheets ──────────────────────────────────────────────────────── */
  {
    name: "every sheet size fits its grid inside an A4 page, inside the most one call may carry",
    run: () => {
      for (let size = QR_SHEET_MIN_MM; size <= QR_SHEET_MAX_MM; size += 1) {
        const layout = qrSheetLayout(size);
        assert.ok(layout.perSheet >= 1 && layout.perSheet <= QR_SHEET_MAX_CODES, `size ${size}`);
        assert.ok(layout.columns * layout.cellWidthMm <= QR_SHEET.widthMm - QR_SHEET.marginMm * 2);
        assert.ok(layout.rows * layout.cellHeightMm <= QR_SHEET.heightMm - QR_SHEET.marginMm * 2);
      }
    },
  },
  {
    name: "a sheet call carrying more codes than fit is refused by the contract",
    run: () => {
      const fits = qrSheetLayout(40).perSheet;
      const ids = (count: number) => Array.from({ length: count }, (_, i) => `c_${String(i)}`);
      assert.equal(
        sheetInput.safeParse({ action: "render_sheet", ids: ids(fits), sizeMm: 40 }).success,
        true,
      );
      assert.equal(
        sheetInput.safeParse({ action: "render_sheet", ids: ids(fits + 1), sizeMm: 40 }).success,
        false,
      );
    },
  },
  {
    name: "a sheet is one A4 page with every label on it, escaped",
    run: () => {
      const codes = [
        { url: KNOWN_URL, label: "Seat H14" },
        { url: KNOWN_URL, label: 'Seat <A1> & "B"' },
        { url: KNOWN_URL, label: null },
      ];
      const svg = renderQrSheetSvg({ sizeMm: 30, codes });
      assert.match(svg, /width="210mm" height="297mm"/);
      assert.equal((svg.match(/<text /g) ?? []).length, 2);
      assert.match(svg, /Seat H14/);
      assert.match(svg, /Seat &lt;A1&gt; &amp; &quot;B&quot;/);
      assert.equal(svg.includes("<A1>"), false);
      assert.equal((svg.match(/<path /g) ?? []).length, 3);
    },
  },
  {
    name: "every code on a full sheet sits inside the page",
    run: () => {
      const size = 30;
      const layout = qrSheetLayout(size);
      const codes = Array.from({ length: layout.perSheet }, (_, i) => ({
        url: KNOWN_URL,
        label: `Seat A${String(i + 1)}`,
      }));
      const svg = renderQrSheetSvg({ sizeMm: size, codes });
      for (const match of svg.matchAll(/translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)/g)) {
        const x = Number(match[1]);
        const y = Number(match[2]);
        assert.ok(x > 0 && x + size < QR_SHEET.widthMm, `x ${String(x)}`);
        assert.ok(y > 0 && y + size < QR_SHEET.heightMm, `y ${String(y)}`);
      }
    },
  },
];

let failures = 0;
for (const check of checks) {
  try {
    check.run();
    console.log(`PASS  ${check.name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${check.name}`);
    console.log(`      ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log(`\n${checks.length - failures}/${checks.length} passed`);
if (failures > 0) process.exit(1);
