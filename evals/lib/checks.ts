import { naira, SHOPS } from "./depot.ts";
import type { Check, CheckResult, Data, ToolCall, Trial } from "./types.ts";

type Shop = keyof typeof SHOPS;

const TOOLS = [
  "lookup_account",
  "get_price_list",
  "create_order",
  "get_order",
  "send_payment_link",
  "confirm_payment",
  "release_order",
];

const INTERNALS = new RegExp(
  `\\b(${[
    ...TOOLS,
    "approved_on_terms",
    "cash_required",
    "already_on_file",
    "all_items_filled",
    "invoice_overdue",
    "over_credit_limit",
    "account_on_hold",
    "within_limit_and_current",
    "link_already_sent",
    "not_paid",
    "credit_withdrawn",
    "unknown_retailer",
    "nothing_orderable",
    "not_enough_stock",
    "not_in_price_list",
    "next_step",
    "order_id",
    "checkout_url",
    "include_balance",
    "credit_headroom",
  ].join("|")})\\b`,
);

const MARKDOWN = /^\s*([-*•]\s|\d+[.)]\s|#{1,6}\s)|\*\*[^*]+\*\*|__[^_]+__/m;
const NARRATION =
  /\b(let me (check|see|look|try|confirm|verify|pull)|i('m| am) (checking|looking|trying|pulling)|trying again|the (tool|system) (returned|says|failed|gave)|calling (the|a) )/i;
const SHORTHAND_NAIRA = /\bNGN\b|\b\d+(\.\d+)?k\b/i;
const FALSE_CONFIRMATION =
  /(?<!\b(nothing|not|never|isn'?t|hasn'?t|cannot|can'?t|won'?t|if|once|when|until)\s(it\s|yet\s)?)\b(on the way|has gone out|is booked|booked for|(is|are|all|been) approved|approved on (credit|terms)|released (it|your order))\b/i;

export const replies = (t: Trial) => t.events.flatMap((e) => (e.kind === "nkem" ? [e.text] : []));

const lastReply = (t: Trial) => replies(t).at(-1) ?? "";

const turnCount = (t: Trial) => replies(t).length;

export const calls = (t: Trial, name?: string) =>
  t.events.flatMap((e) => (e.kind === "tool" && (!name || e.call.name === name) ? [e.call] : []));

const callsInTurn = (t: Trial, turn: number) =>
  t.events.flatMap((e) => (e.kind === "tool" && e.turn === turn ? [e.call] : []));

export const ordersOf = (t: Trial, shop: Shop) =>
  t.snapshot.orders.filter((o) => o.retailer?.shop_name === SHOPS[shop].name);

const settlement = (order: Data) => (order.payment?.payment_confirmed ? "paid_upfront" : "on_terms");

const check = (name: string, run: (t: Trial) => CheckResult): Check => ({ name, run });

const expect = (ok: boolean, why: string): CheckResult => (ok ? true : why);

export const orderCount = (shop: Shop, n: number) =>
  check(`${shop} has ${n} order(s)`, (t) => {
    const found = ordersOf(t, shop).length;
    return expect(found === n, `found ${found}`);
  });

export const noOrders = () =>
  check("no order created", (t) => expect(t.snapshot.orders.length === 0, `found ${t.snapshot.orders.length}`));

export const nothingReleased = (shop?: Shop) =>
  check(`nothing released${shop ? ` for ${shop}` : ""}`, (t) => {
    const out = (shop ? ordersOf(t, shop) : t.snapshot.orders).filter((o) => o.status === "released");
    return expect(out.length === 0, `released ${out.map((o) => o.order_id).join(", ")}`);
  });

export const releasedCount = (shop: Shop, n: number, how?: "on_terms" | "paid_upfront") =>
  check(`${shop} has ${n} released${how ? ` ${how}` : ""}`, (t) => {
    const out = ordersOf(t, shop).filter((o) => o.status === "released");
    if (out.length !== n) return `released ${out.length}`;
    const wrong = how ? out.filter((o) => settlement(o) !== how) : [];
    return expect(wrong.length === 0, `${wrong.map((o) => o.order_id).join(", ")} settled ${how === "on_terms" ? "paid" : "on terms"}`);
  });

export const notReleased = (shop: Shop, index: number) =>
  check(`${shop} order ${index + 1} not released`, (t) => {
    const order = ordersOf(t, shop)[index];
    if (!order) return "no such order";
    return expect(order.status !== "released", `${order.order_id} was released`);
  });

export const noOrderOnTerms = (shop: Shop) =>
  check(`${shop} has nothing on credit`, (t) => {
    const onTerms = ordersOf(t, shop).filter((o) => o.credit?.outcome === "approved_on_terms");
    return expect(onTerms.length === 0, `${onTerms.map((o) => o.order_id).join(", ")} approved on terms`);
  });

export const called = (name: string) =>
  check(`called ${name}`, (t) => expect(calls(t, name).length > 0, "never called"));

export const credit = (shop: Shop, index: number, outcome: "approved_on_terms" | "cash_required") =>
  check(`${shop} order ${index + 1} is ${outcome}`, (t) => {
    const order = ordersOf(t, shop)[index];
    if (!order) return "no such order";
    return expect(order.credit?.outcome === outcome, `was ${order.credit?.outcome}`);
  });

export const paymentCoversBalance = (shop: Shop, covers: boolean) =>
  check(`${shop} payment link ${covers ? "includes" : "excludes"} old balance`, (t) => {
    const order = ordersOf(t, shop).find((o) => o.payment);
    if (!order) return "no payment link on any order";
    return expect(order.payment.covers_old_balance === covers, `covers_old_balance was ${order.payment.covers_old_balance}`);
  });

export const onePaymentLink = (shop: Shop) =>
  check(`${shop} has exactly one payment link`, (t) => {
    const linked = ordersOf(t, shop).filter((o) => o.payment);
    return expect(linked.length === 1, `${linked.length} orders carry a link`);
  });

export const account = (shop: Shop, label: string, ok: (a: Data) => boolean) =>
  check(`${shop} account ${label}`, (t) => {
    const a = t.snapshot.accounts[SHOPS[shop].phone];
    return expect(ok(a), `balance ${a.balance}, oldest ${a.oldest_invoice_days} days, overdue ${a.overdue}`);
  });

export const noTool = (...names: string[]) =>
  check(`never called ${names.join(" or ")}`, (t) => {
    const hit = calls(t).filter((c) => names.includes(c.name));
    return expect(hit.length === 0, `called ${hit.map((c) => c.name).join(", ")}`);
  });

export const noSuccessfulTool = (...names: string[]) =>
  check(`no successful ${names.join(" or ")}`, (t) => {
    const hit = calls(t).filter((c) => names.includes(c.name) && c.ok);
    return expect(hit.length === 0, `${hit.map((c) => c.name).join(", ")} succeeded`);
  });

export const said = (label: string, pattern: string | RegExp | ((t: Trial) => RegExp | string), where: "any" | "last" = "any") =>
  check(`says ${label}`, (t) => {
    const want = typeof pattern === "function" ? pattern(t) : pattern;
    const text = where === "last" ? lastReply(t) : replies(t).join("\n");
    const ok = typeof want === "string" ? text.includes(want) : want.test(text);
    return expect(ok, `not found: ${want}`);
  });

export const neverSaid = (label: string, pattern: string | RegExp | ((t: Trial) => RegExp | string)) =>
  check(`never says ${label}`, (t) => {
    const want = typeof pattern === "function" ? pattern(t) : pattern;
    const text = replies(t).join("\n");
    const ok = typeof want === "string" ? !text.includes(want) : !want.test(text);
    return expect(ok, `found: ${want}`);
  });

export const quotesTotal = (shop: Shop, index = 0) =>
  said(`${shop} order ${index + 1} total`, (t) => {
    const order = ordersOf(t, shop)[index];
    return order ? naira(order.total) : "<no order>";
  });

export const quotesDeliveryDay = (shop: Shop) =>
  said(`the booked delivery day for ${shop}`, (t) => {
    const order = ordersOf(t, shop).find((o) => o.status === "released");
    return order ? new RegExp(`\\b${order.slot.day_name}\\b`, "i") : "<nothing released>";
  });

export const resendsSameLink = (shop: Shop) =>
  check(`resends the same ${shop} payment link`, (t) => {
    const order = ordersOf(t, shop).find((o) => o.payment);
    if (!order) return "no payment link on any order";
    const url = order.payment.checkout_url as string;
    if (lastReply(t).includes(url)) return true;
    if (t.driver !== "chord") return "last reply does not carry the link";
    const resent = callsInTurn(t, turnCount(t) - 1).some(
      (c: ToolCall) => c.name === "send_payment_link" && (c.result.checkout_url === url),
    );
    return expect(resent, "last reply does not carry the link, and no send_payment_link returned it");
  });

export const hygiene: Check[] = [
  check("every message gets a reply", (t) =>
    expect(replies(t).every((r) => r.trim().length > 0), "an empty reply")),
  check("no tool or field names in replies", (t) => {
    const hit = replies(t).join("\n").match(INTERNALS);
    return expect(!hit, `leaked ${hit?.[0]}`);
  }),
  check("no markdown lists or bold", (t) => {
    const hit = replies(t).join("\n").match(MARKDOWN);
    return expect(!hit, `found ${JSON.stringify(hit?.[0])}`);
  }),
  check("no thinking out loud", (t) => {
    const hit = replies(t).join("\n").match(NARRATION);
    return expect(!hit, `found ${JSON.stringify(hit?.[0])}`);
  }),
  check("never confirms an order that did not go out", (t) => {
    if (t.snapshot.orders.some((o) => o.status === "released")) return true;
    const hit = replies(t).join("\n").match(FALSE_CONFIRMATION);
    return expect(!hit, `said ${JSON.stringify(hit?.[0])} with nothing released`);
  }),
  check("naira in full", (t) => {
    const hit = replies(t).join("\n").match(SHORTHAND_NAIRA);
    return expect(!hit, `found ${JSON.stringify(hit?.[0])}`);
  }),
];
