import type { Depot } from "./depot.ts";

export type Category = "failures" | "success" | "debt" | "off-topic";

export type Data = Record<string, any>;

export type ToolCall = { name: string; args: unknown; result: Data; ok: boolean };

export type Event =
  | { kind: "customer"; turn: number; text: string }
  | { kind: "tool"; turn: number; call: ToolCall }
  | { kind: "nkem"; turn: number; text: string; latency_ms: number }
  | { kind: "pay"; order_id: string; amount: number };

export type Snapshot = {
  orders: Data[];
  accounts: Record<string, Data>;
};

export type Context = Record<string, string | number>;

export type Kit = {
  call: (name: string, args: Data) => Promise<Data>;
  ctx: Context;
};

export type Step =
  | { say: string | ((ctx: Context) => string); oracle?: (kit: Kit) => Promise<string> }
  | { pay: "full" | number };

export type Trial = {
  caseId: string;
  driver: string;
  events: Event[];
  snapshot: Snapshot;
  ctx: Context;
};

export type CheckResult = true | string;

export type Check = { name: string; run: (trial: Trial) => CheckResult };

export type Case = {
  id: string;
  category: Category;
  about: string;
  setup?: (depot: Depot) => Promise<Context>;
  steps: Step[];
  checks: Check[];
};

export type Worker = { base: string; key: string };

export type Reply = { text: string; tools: ToolCall[] };

export type Session = {
  send: (text: string, turn: number) => Promise<Reply>;
  close: () => Promise<void>;
};

export type Driver = {
  name: string;
  label: string;
  open: (trial: { caseDef: Case; trialKey: string; ctx: Context; worker: Worker }) => Promise<Session>;
};
