/**
 * SOT: branch-picker, branch-scope
 * WHAT   Which branch the screen is about.
 * WHY    Every operational screen is per branch - a pass, a floor, a queue of requests all
 *        belong to one building. A single-branch restaurant never sees this at all, because
 *        asking somebody to choose between one thing is a control that only wastes a tap.
 * WHERE  apps/web/src/features/manage/inline-create.tsx (OptionSelect)
 */
"use client";

import type { OutputOf } from "@foodos/contracts";

import { OptionSelect } from "@/features/manage/inline-create";

type Branch = OutputOf<"branch", "read">["items"][number];

export function BranchPicker({
  branches,
  value,
  onChange,
}: {
  branches: Branch[];
  value: string;
  onChange: (branchId: string) => void;
}) {
  if (branches.length <= 1) return null;
  return (
    <OptionSelect
      label="Branch"
      className="w-auto min-w-44"
      value={value}
      onValueChange={(next) => {
        if (next !== "") onChange(next);
      }}
      options={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
    />
  );
}
