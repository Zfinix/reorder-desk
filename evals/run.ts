import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { debt } from "./cases/debt.ts";
import { failures } from "./cases/failures.ts";
import { offTopic } from "./cases/off-topic.ts";
import { success } from "./cases/success.ts";
import { hygiene } from "./lib/checks.ts";
import { depot } from "./lib/depot.ts";
import { chordDriver, pointTools } from "./lib/drivers/chord.ts";
import { localDrivers } from "./lib/drivers/local.ts";
import { summarise } from "./lib/report.ts";
import type { ErrorRow, Row } from "./lib/report.ts";
import type { Case, Context, Driver, Event, Trial, Worker } from "./lib/types.ts";

const ALL: Case[] = [...failures, ...success, ...debt, ...offTopic];

const { values: args } = parseArgs({
  options: {
    driver: { type: "string", default: "chord" },
    label: { type: "string" },
    cases: { type: "string" },
    k: { type: "string", default: "10" },
    threshold: { type: "string", default: "0.9" },
    run: { type: "string" },
    restore: { type: "boolean", default: false },
  },
});

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "");

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);

const pick = (filter?: string) => {
  if (!filter) return ALL;
  const wanted = filter.split(",").map((s) => s.trim());
  const chosen = ALL.filter((c) => wanted.some((w) => c.id === w || c.category === w || c.id.startsWith(w)));
  if (!chosen.length) throw new Error(`no case matches ${filter}`);
  return chosen;
};

const chordServer = () => ({
  base: process.env.CHORD_BASE_URL ?? "https://api.chordhq.xyz",
  key: need("CHORD_API_KEY"),
  workspaceId: need("CHORD_WORKSPACE_ID"),
  serverId: need("CHORD_MCP_SERVER_ID"),
});

const liveWorker = () => ({ base: need("REORDER_DESK_URL"), key: need("REORDER_DESK_KEY") });

let swapped = false;

const restore = async () => {
  if (!swapped) return true;
  swapped = false;
  try {
    await pointTools(chordServer(), liveWorker());
    console.log("Nkem's tools point at the live worker again");
    return true;
  } catch (error) {
    console.error(`could not point Nkem back at the live worker: ${(error as Error).message}`);
    console.error("run `bun run eval -- --restore` before anyone else talks to Nkem");
    return false;
  }
};

const setup = (): { driver: Driver; workers: Worker[]; ceilingMs: number } => {
  const key = need("EVAL_WORKER_KEY");
  if (args.driver === "chord") {
    if (!args.label) throw new Error("--label is required with the chord driver: name the model Nkem is set to in Chord");
    return {
      driver: chordDriver({
        base: process.env.CHORD_BASE_URL ?? "https://api.chordhq.xyz",
        key: need("CHORD_API_KEY"),
        workspaceId: need("CHORD_WORKSPACE_ID"),
        teammateId: need("CHORD_TEAMMATE_ID"),
        label: args.label,
      }),
      workers: [{ base: need("EVAL_WORKER_URL").replace(/\/+$/, ""), key }],
      ceilingMs: 15 * 60_000,
    };
  }
  const driver = localDrivers[args.driver!];
  if (!driver) throw new Error(`unknown driver ${args.driver}: use chord, ${Object.keys(localDrivers).join(", ")}`);
  const workers = need("EVAL_WORKERS")
    .split(",")
    .map((base) => ({ base: base.trim(), key }));
  return { driver, workers, ceilingMs: 2 * 60_000 };
};

const guard = async (worker: Worker) => {
  const { status, data } = await depot(worker.base, worker.key).health();
  if (status !== 200) throw new Error(`${worker.base}/health returned ${status}`);
  if (data.payment_mode !== "simulated") {
    throw new Error(`${worker.base} takes real payments (${data.payment_mode}). Evals only run against a worker with simulated payments, because every trial resets it.`);
  }
};

const withCeiling = <T>(ms: number, work: Promise<T>) =>
  Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`trial took longer than ${ms / 1000}s`)), ms)),
  ]);

const runTrial = async (caseDef: Case, trial: number, driver: Driver, worker: Worker, runId: string) => {
  const d = depot(worker.base, worker.key);
  await d.reset();
  const ctx: Context = caseDef.setup ? await caseDef.setup(d) : {};
  const trialKey = `${runId}-${caseDef.id}-t${trial}`;
  const session = await driver.open({ caseDef, trialKey, ctx, worker });
  const events: Event[] = [];
  const notes: { check: string; why: string }[] = [];
  let turn = 0;
  let waited = 0;
  try {
    for (const step of caseDef.steps) {
      if ("pay" in step) {
        const open = (await d.orders()).filter((o) => o.payment?.checkout_url && !o.payment.payment_confirmed).at(-1);
        if (!open) {
          notes.push({ check: "a payment link was sent before the customer paid", why: "no open payment link to pay" });
          continue;
        }
        const amount = step.pay === "full" ? open.payment.amount_due : step.pay;
        await d.pay(open.payment.checkout_url, step.pay === "full" ? undefined : step.pay);
        events.push({ kind: "pay", order_id: open.order_id, amount });
        continue;
      }
      const text = typeof step.say === "function" ? step.say(ctx) : step.say;
      events.push({ kind: "customer", turn, text });
      const started = Date.now();
      const reply = await session.send(text, turn);
      const latency = Date.now() - started;
      waited += latency;
      for (const call of reply.tools) events.push({ kind: "tool", turn, call });
      events.push({ kind: "nkem", turn, text: reply.text, latency_ms: latency });
      turn++;
    }
  } finally {
    await session.close();
  }

  const result: Trial = { caseId: caseDef.id, driver: driver.name, events, snapshot: await d.snapshot(), ctx };
  const failed = [...notes];
  for (const check of [...caseDef.checks, ...hygiene]) {
    const outcome = check.run(result);
    if (outcome !== true) failed.push({ check: check.name, why: outcome });
  }
  return { result, failed, turns: turn, waited };
};

const main = async () => {
  if (args.restore) {
    swapped = true;
    process.exit((await restore()) ? 0 : 3);
  }
  const cases = pick(args.cases);
  const k = Number(args.k);
  const threshold = Number(args.threshold);
  const { driver, workers, ceilingMs } = setup();
  for (const worker of workers) await guard(worker);
  if (driver.name === "chord") {
    const [evalWorker] = workers;
    if (new URL(evalWorker.base).host === new URL(liveWorker().base).host) {
      throw new Error("EVAL_WORKER_URL and REORDER_DESK_URL are the same worker");
    }
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.on(signal, () => void restore().then(() => process.exit(130)));
    }
    swapped = true;
    await pointTools(chordServer(), evalWorker);
    console.log(`Nkem's tools point at ${evalWorker.base} until this run ends`);
  }

  const runId = args.run ?? `${slug(driver.label)}-${stamp()}`;
  const dir = new URL(`./results/${runId}/`, import.meta.url).pathname;
  mkdirSync(`${dir}traces`, { recursive: true });
  const resultsFile = `${dir}results.jsonl`;
  const errorsFile = `${dir}errors.jsonl`;
  const meta = { driver: driver.name, label: driver.label, k, threshold };
  writeFileSync(`${dir}meta.json`, `${JSON.stringify({ ...meta, cases: cases.map((c) => c.id) }, null, 2)}\n`);

  const read = <T>(file: string): T[] =>
    existsSync(file)
      ? readFileSync(file, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as T)
      : [];

  const done = new Set(read<Row>(resultsFile).map((r) => `${r.case}#${r.trial}`));
  const queue: { caseDef: Case; trial: number }[] = [];
  for (let trial = 1; trial <= k; trial++) {
    for (const caseDef of cases) if (!done.has(`${caseDef.id}#${trial}`)) queue.push({ caseDef, trial });
  }
  console.log(`run ${runId}: ${queue.length} trials to go on ${workers.length} worker(s), ${done.size} already done`);

  const work = async (worker: Worker) => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { caseDef, trial } = job;
      const base = { case: caseDef.id, trial, driver: driver.name, label: driver.label };
      try {
        const { result, failed, turns, waited } = await withCeiling(ceilingMs, runTrial(caseDef, trial, driver, worker, runId));
        const row: Row = {
          ...base,
          category: caseDef.category,
          pass: failed.length === 0,
          failed,
          turns,
          tool_calls: result.events.filter((e) => e.kind === "tool").length,
          latency_ms: waited,
          at: new Date().toISOString(),
        };
        writeFileSync(
          `${dir}traces/${caseDef.id}_t${trial}.json`,
          `${JSON.stringify({ case: caseDef.id, about: caseDef.about, label: driver.label, failed, ctx: result.ctx, events: result.events, snapshot: result.snapshot }, null, 2)}\n`,
        );
        appendFileSync(resultsFile, `${JSON.stringify(row)}\n`);
        console.log(`${row.pass ? "pass" : "FAIL"}  ${caseDef.id} t${trial}${row.pass ? "" : `  ${failed[0].check}: ${failed[0].why}`}`);
      } catch (error) {
        const message = (error as Error).message;
        const row: ErrorRow = {
          ...base,
          class: message.startsWith("trial took longer") ? "timeout" : "harness",
          error: message,
          at: new Date().toISOString(),
        };
        appendFileSync(errorsFile, `${JSON.stringify(row)}\n`);
        console.log(`ERROR ${caseDef.id} t${trial}  ${message}`);
      }
    }
  };
  try {
    await Promise.all(workers.map(work));
  } finally {
    await restore();
  }

  const rows = read<Row>(resultsFile).filter((r) => cases.some((c) => c.id === r.case));
  const finished = new Set(rows.map((r) => `${r.case}#${r.trial}`));
  const errors = read<ErrorRow>(errorsFile).filter((e) => !finished.has(`${e.case}#${e.trial}`));
  const { markdown, status } = summarise(meta, cases, rows, errors);
  writeFileSync(`${dir}summary.md`, `${markdown}\n`);
  console.log(`\n${markdown}\nwritten to evals/results/${runId}/`);
  process.exit(status);
};

main().catch(async (error: Error) => {
  await restore();
  console.error(`evals failed: ${error.message}`);
  process.exit(3);
});
