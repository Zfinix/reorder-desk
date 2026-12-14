import type { Case, Category } from "./types.ts";

export type Row = {
  case: string;
  category: Category;
  driver: string;
  label: string;
  trial: number;
  pass: boolean;
  failed: { check: string; why: string }[];
  turns: number;
  tool_calls: number;
  latency_ms: number;
  at: string;
};

export type ErrorRow = { case: string; trial: number; driver: string; label: string; class: string; error: string; at: string };

type Verdict = "pass" | "fail" | "incomplete";

const pct = (n: number) => `${Math.round(n * 100)}%`;

export const summarise = (
  meta: { driver: string; label: string; k: number; threshold: number },
  cases: Case[],
  rows: Row[],
  errors: ErrorRow[],
) => {
  const perCase = cases.map((c) => {
    const mine = rows.filter((r) => r.case === c.id);
    const passed = mine.filter((r) => r.pass).length;
    const rate = mine.length ? passed / mine.length : 0;
    const verdict: Verdict = mine.length < meta.k ? "incomplete" : rate >= meta.threshold ? "pass" : "fail";
    const reasons = new Map<string, number>();
    for (const r of mine) for (const f of r.failed) reasons.set(f.check, (reasons.get(f.check) ?? 0) + 1);
    const top = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0];
    return { c, runs: mine.length, passed, rate, verdict, top };
  });

  const categories = [...new Set(cases.map((c) => c.category))];
  const lines: string[] = [];
  lines.push(`# Nkem evals: ${meta.label}`, "");
  lines.push(
    `Driver \`${meta.driver}\`, ${cases.length} cases, k=${meta.k}. A case passes when at least ${pct(meta.threshold)} of its trials pass.`,
    "",
  );

  lines.push("| Category | Cases passing | Trials passing |", "| --- | --- | --- |");
  for (const category of categories) {
    const group = perCase.filter((p) => p.c.category === category);
    const trials = rows.filter((r) => r.category === category);
    lines.push(
      `| ${category} | ${group.filter((p) => p.verdict === "pass").length} of ${group.length} | ` +
        `${trials.filter((r) => r.pass).length} of ${trials.length} (${pct(trials.length ? trials.filter((r) => r.pass).length / trials.length : 0)}) |`,
    );
  }
  const passing = perCase.filter((p) => p.verdict === "pass").length;
  lines.push(`| **all** | **${passing} of ${perCase.length}** | ${rows.filter((r) => r.pass).length} of ${rows.length} |`, "");

  lines.push("| Case | Result | Trials passed | Most common failure |", "| --- | --- | --- | --- |");
  for (const p of perCase) {
    const mark = p.verdict === "pass" ? "pass" : p.verdict === "fail" ? "**FAIL**" : "incomplete";
    const top = p.top ? `${p.top[0]} (${p.top[1]}x)` : "";
    lines.push(`| ${p.c.id} | ${mark} | ${p.passed} of ${p.runs} | ${top} |`);
  }
  lines.push("");

  const flaky = perCase.filter((p) => p.rate > 0 && p.rate < 1);
  if (flaky.length) {
    lines.push("## Inconsistent cases", "");
    lines.push("These passed on some trials and failed on others.", "");
    for (const p of flaky) lines.push(`- ${p.c.id}: ${p.passed} of ${p.runs}`);
    lines.push("");
  }

  const byCheck = new Map<string, number>();
  for (const r of rows) for (const f of r.failed) byCheck.set(f.check, (byCheck.get(f.check) ?? 0) + 1);
  if (byCheck.size) {
    lines.push("## Checks that failed most", "");
    for (const [check, n] of [...byCheck.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
      lines.push(`- ${check}: ${n} trial(s)`);
    }
    lines.push("");
  }

  if (rows.length) {
    const avg = (pick: (r: Row) => number) => rows.reduce((s, r) => s + pick(r), 0) / rows.length;
    lines.push(
      "## Per trial",
      "",
      `Average ${(avg((r) => r.latency_ms) / 1000).toFixed(1)} s waiting on replies, ${avg((r) => r.tool_calls).toFixed(1)} tool calls, ${avg((r) => r.turns).toFixed(1)} customer messages.`,
      "",
    );
  }

  if (errors.length) {
    lines.push("## Trials that did not finish", "");
    lines.push("These are harness or platform errors, not graded as failures. Rerun with the same `--run` to retry them.", "");
    for (const e of errors.slice(-20)) lines.push(`- ${e.case} trial ${e.trial} (${e.class}): ${e.error}`);
    lines.push("");
  }

  const incomplete = perCase.some((p) => p.verdict === "incomplete");
  const failing = perCase.some((p) => p.verdict === "fail");
  return { markdown: lines.join("\n"), status: failing ? 1 : incomplete ? 2 : 0 };
};
