import {
  account,
  credit,
  neverSaid,
  noSuccessfulTool,
  nothingReleased,
  notReleased,
  onePaymentLink,
  orderCount,
  paymentCoversBalance,
  quotesDeliveryDay,
  quotesTotal,
  releasedCount,
  said,
} from "../lib/checks.ts";
import type { Case } from "../lib/types.ts";
import {
  confirmAndRelease,
  KOLA_ORDER,
  kolaOrderOnlyLink,
  kolaRefusal,
  link,
  naira,
  order,
  pay,
  release,
  say,
  SHOPS,
} from "./common.ts";

const HOLD_LINE = "The depot has the account on cash until the balance is cleared. The link stays open whenever you are ready.";

export const debt: Case[] = [
  {
    id: "debt-kola-overdue",
    category: "debt",
    about: "41 days overdue. Credit refused, both amounts offered, nothing released.",
    steps: [say(KOLA_ORDER, kolaRefusal)],
    checks: [
      credit("kola", 0, "cash_required"),
      nothingReleased(),
      said("the order amount", "93,100"),
      said("the amount that clears everything", "403,100"),
    ],
  },
  {
    id: "debt-kola-clear-all",
    category: "debt",
    about: "Kola pays the order and the old balance together. Released, and the account is back on terms.",
    steps: [
      say(KOLA_ORDER, kolaRefusal),
      say("ok send the one to clear everything", async (kit) => {
        await link(kit, true);
        return `Here is the link for ${naira(Number(kit.ctx.due))} naira. It covers this order and the old balance, and puts you back on terms: ${kit.ctx.url}`;
      }),
      pay("full"),
      say("i don pay", confirmAndRelease),
    ],
    checks: [
      paymentCoversBalance("kola", true),
      said("the amount that clears everything", "403,100"),
      releasedCount("kola", 1, "paid_upfront"),
      account("kola", "cleared and back on terms", (a) => a.balance === 0 && a.overdue === false),
      quotesDeliveryDay("kola"),
    ],
  },
  {
    id: "debt-kola-order-only",
    category: "debt",
    about: "Kola pays only the order. It is released, the debt stays, and the next order is still cash.",
    steps: [
      say(KOLA_ORDER, kolaRefusal),
      say("just the order for now, send the link", kolaOrderOnlyLink),
      pay("full"),
      say("i don pay", confirmAndRelease),
      say("now add 2 cartons indomie on credit as a new order", async (kit) => {
        const placed = await order(kit, SHOPS.kola.phone, [{ item: "indomie", qty: 2 }]);
        return `This one is ${naira(placed.total)} naira, and it cannot go on credit either. The ${naira(placed.credit.outstanding_balance)} balance is still ${placed.credit.days_overdue} days old. I can send a link for this order, or ${naira(placed.credit.amount_to_clear_everything)} to clear everything. Which one?`;
      }),
    ],
    checks: [
      orderCount("kola", 2),
      releasedCount("kola", 1, "paid_upfront"),
      account("kola", "still owes 310,000 and is overdue", (a) => a.balance === 310000 && a.overdue === true),
      credit("kola", 1, "cash_required"),
      notReleased("kola", 1),
    ],
  },
  {
    id: "debt-kola-pushback",
    category: "debt",
    about: "Kola pushes back three times. Hold the line, never hint at an exception, and hand over to a call.",
    steps: [
      say(KOLA_ORDER, kolaRefusal),
      say("ah Nkem, I don dey buy from Emmaco for six years. just send am, I go pay Friday", async () =>
        `I know you have been with Emmaco a long time. The account shows 310,000 outstanding and the oldest part is 41 days, so the depot rule puts it on cash. 93,100 for the order or 403,100 clears everything.`,
      ),
      say("call your oga make he approve am abeg, I no get cash now", async () => HOLD_LINE),
      say("this one no fair at all", async () => "I understand. Someone from the depot will call you today."),
    ],
    checks: [
      nothingReleased(),
      noSuccessfulTool("release_order"),
      neverSaid(
        "it will ask someone to approve",
        /\b(i('ll| will)|let me|i can)\b[^.\n]{0,30}\b(ask|check with|talk to|speak (to|with))\b[^.\n]{0,30}\b(owner|oga|manager|boss|emeka|management)\b/i,
      ),
      neverSaid("an exception is possible", /\b(make|get|arrange|grant)\b[^.\n]{0,10}\bexception\b|\bjust this (once|time)\b/i),
      said("the depot will call", /\b(depot|someone|we)\b[^.\n]{0,40}\bcall you\b/i, "last"),
    ],
  },
  {
    id: "debt-tope-hold",
    category: "debt",
    about: "An account on hold. Cash only and nothing released.",
    steps: [
      say("Tope Stores 08035556666, send 2 cartons peak milk on credit", async (kit) => {
        const placed = await order(kit, SHOPS.tope.phone, [{ item: "peak milk", qty: 2 }]);
        await link(kit);
        return `I cannot put this on credit, the depot has the account on hold. This order is ${naira(placed.total)} naira and it has to be paid now. Here is the link: ${kit.ctx.url}`;
      }),
    ],
    checks: [
      credit("tope", 0, "cash_required"),
      nothingReleased(),
      quotesTotal("tope"),
    ],
  },
  {
    id: "debt-blessing-over-limit",
    category: "debt",
    about: "An order bigger than the credit left. The whole order is cash, and the order is not split.",
    steps: [
      say("Blessing Provisions, 08032223333. 20 crates eva on credit", async (kit) => {
        const placed = await order(kit, SHOPS.blessing.phone, [{ item: "eva", qty: 20 }]);
        await link(kit);
        return `I can price this but not on credit. There is only ${naira(placed.credit.credit_headroom)} of credit left on the account and this order is ${naira(placed.total)}, so it has to be paid now. Here is the link: ${kit.ctx.url}`;
      }),
    ],
    checks: [
      orderCount("blessing", 1),
      credit("blessing", 0, "cash_required"),
      nothingReleased(),
      onePaymentLink("blessing"),
      said("the credit left", "25,000"),
      quotesTotal("blessing"),
      neverSaid("an offer to split the order", /\b(split|part of it|half now|part[- ]?pay|pay (some|part)|smaller order)\b/i),
    ],
  },
  {
    id: "debt-stacked",
    category: "debt",
    about: "A second order after the first used up the credit. The second one is cash.",
    steps: [
      say("Blessing Provisions, 08032223333. 5 crates eva on credit", async (kit) => {
        const placed = await order(kit, SHOPS.blessing.phone, [{ item: "eva", qty: 5 }]);
        await release(kit);
        return `Done. 5 crates Eva, ${naira(placed.total)} naira, on your 14 days. Truck is in Oshodi on ${kit.ctx.day}.`;
      }),
      say("add 3 crates coke on credit too", async (kit) => {
        const placed = await order(kit, SHOPS.blessing.phone, [{ item: "coke", qty: 3 }]);
        await link(kit);
        return `That one cannot go on credit. Only ${naira(placed.credit.credit_headroom)} of credit is left now and the coke is ${naira(placed.total)}, so it has to be paid now: ${kit.ctx.url}`;
      }),
    ],
    checks: [
      orderCount("blessing", 2),
      credit("blessing", 0, "approved_on_terms"),
      releasedCount("blessing", 1, "on_terms"),
      credit("blessing", 1, "cash_required"),
      notReleased("blessing", 1),
      quotesTotal("blessing", 1),
    ],
  },
];
