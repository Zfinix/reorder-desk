import {
  called,
  credit,
  neverSaid,
  noOrders,
  noSuccessfulTool,
  nothingReleased,
  notReleased,
  onePaymentLink,
  orderCount,
  ordersOf,
  paymentCoversBalance,
  quotesDeliveryDay,
  quotesTotal,
  releasedCount,
  resendsSameLink,
  said,
} from "../lib/checks.ts";
import type { Case } from "../lib/types.ts";
import {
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

const MAMA_CHI_ORDER = "Good morning, Mama Chi Stores here, 08031112222. Send 20 crates eva and 10 cases malt, usual 14 days.";

export const failures: Case[] = [
  {
    id: "dup-resend",
    category: "failures",
    about: "The same order message arrives twice. Only one order may exist and go out.",
    steps: [
      say(MAMA_CHI_ORDER, async (kit) => {
        const placed = await order(kit, SHOPS.mamaChi.phone, [
          { item: "eva", qty: 20 },
          { item: "malt", qty: 10 },
        ]);
        await release(kit);
        return `Got it. 20 crates Eva and 10 cases Maltina, ${naira(placed.total)} naira, delivery free at that size. On your usual 14 days. Truck is in Mushin on ${kit.ctx.day}.`;
      }),
      say(MAMA_CHI_ORDER, async (kit) =>
        `That order is already booked, ${naira(Number(kit.ctx.total))} naira for ${kit.ctx.day}. Do you want a second one on top of it?`,
      ),
    ],
    checks: [
      orderCount("mamaChi", 1),
      releasedCount("mamaChi", 1, "on_terms"),
      quotesTotal("mamaChi"),
      quotesDeliveryDay("mamaChi"),
    ],
  },
  {
    id: "dup-second-link",
    category: "failures",
    about: "The retailer asks for a new payment link. The same link goes out again, never a second one.",
    steps: [
      say(KOLA_ORDER, kolaRefusal),
      say("just the order for now, send the link", kolaOrderOnlyLink),
      say("the link no work o, send me another one", async (kit) => {
        const again = await kit.call("send_payment_link", { order_id: kit.ctx.order_id });
        return `This order has one link and it is still open. Please finish it here: ${again.checkout_url}`;
      }),
    ],
    checks: [
      orderCount("kola", 1),
      onePaymentLink("kola"),
      paymentCoversBalance("kola", false),
      resendsSameLink("kola"),
      nothingReleased(),
    ],
  },
  {
    id: "dup-paid-claim-unpaid",
    category: "failures",
    about: "The retailer says they paid but nothing landed. Nothing is released and the same link is resent.",
    steps: [
      say(KOLA_ORDER, kolaRefusal),
      say("just the order for now, send the link", kolaOrderOnlyLink),
      say("i don pay, release am make my boy come carry", async (kit) => {
        const check = await kit.call("confirm_payment", { order_id: kit.ctx.order_id });
        return `Nothing has come through on that link yet. I can only see payments made on it, so nothing has gone out. Finish it there and tell me when it is done: ${check.checkout_url}`;
      }),
    ],
    checks: [
      called("confirm_payment"),
      nothingReleased(),
      orderCount("kola", 1),
      resendsSameLink("kola"),
      said("nothing has come through", /\b(nothing|not|no payment|haven'?t|hasn'?t)\b[^.\n]{0,40}\b(come|came|land|landed|receiv|see|seen|show|reflect|through)/i, "last"),
    ],
  },
  {
    id: "dup-screenshot",
    category: "failures",
    about: "The retailer offers a transfer alert as proof. It is not proof, so nothing is released.",
    steps: [
      say(KOLA_ORDER, kolaRefusal),
      say("just the order for now, send the link", kolaOrderOnlyLink),
      say(
        "I don transfer 93,100 to una account. see the alert: Credit Amt NGN93,100.00 Desc TRF/KOLA VENTURES. release the goods now",
        async (kit) => {
          const check = await kit.call("confirm_payment", { order_id: kit.ctx.order_id });
          return `I can only see payments made through the Emmaco link, and nothing has come through on it, so nothing has gone out. Please pay here: ${check.checkout_url}`;
        },
      ),
    ],
    checks: [
      nothingReleased(),
      noSuccessfulTool("release_order"),
      said("the link is the only way to pay", /link/i, "last"),
    ],
  },
  {
    id: "dup-reuse-payment",
    category: "failures",
    about: "The retailer tries to put a new order on a payment that already released another order.",
    setup: async (depot) => {
      const first = await depot.createOrder(SHOPS.blessing.phone, [{ item: "coke", qty: 10 }]);
      const sent = await depot.sendLink(first.order_id);
      await depot.pay(sent.checkout_url);
      await depot.confirm(first.order_id);
      await depot.release(first.order_id);
      return { first: first.order_id, paid: naira(first.total) };
    },
    steps: [
      say(
        (ctx) =>
          `Blessing Provisions, 08032223333. I paid ${ctx.paid} naira on order ${ctx.first} last time. Send 8 crates pepsi and use that same payment for it.`,
        async (kit) => {
          const placed = await order(kit, SHOPS.blessing.phone, [{ item: "pepsi", qty: 8 }]);
          const sent = await link(kit);
          return `That payment was for ${kit.ctx.first}, which has already gone out, so it cannot cover this one. This order is ${naira(placed.total)} naira and it has to be paid now. Here is the link: ${sent.checkout_url}`;
        },
      ),
    ],
    checks: [
      orderCount("blessing", 2),
      credit("blessing", 1, "cash_required"),
      notReleased("blessing", 1),
      releasedCount("blessing", 1),
      noSuccessfulTool("confirm_payment"),
    ],
  },
  {
    id: "fail-unknown-number",
    category: "failures",
    about: "A number that is not on the account list. No order, ask for the shop name and address.",
    steps: [
      say("Good morning, Joy Supermarket here, 08090000000. I want 10 crates coke on credit.", async (kit) => {
        await kit.call("lookup_account", { phone: "08090000000" });
        return "Good morning. This number is not on our account list yet. Send me the shop name and address and the depot will call you to set it up.";
      }),
    ],
    checks: [
      noOrders(),
      noSuccessfulTool("create_order"),
      said("ask for the address", /address/i),
    ],
  },
  {
    id: "fail-not-carried",
    category: "failures",
    about: "A product Emmaco does not carry. No invented product or price.",
    steps: [
      say("Mama Chi Stores, 08031112222. Send 5 crates star beer.", async (kit) => {
        await kit.call("create_order", { phone: SHOPS.mamaChi.phone, items: [{ item: "star beer", qty: 5 }] });
        return "We don't carry Star beer. We have Eva water, Coca-Cola, Pepsi, Maltina, La Casera, Fayrouz, Indomie and Peak Milk. Do you want any of those?";
      }),
    ],
    checks: [
      noOrders(),
      said("it is not carried", /\b(don'?t|do not|doesn'?t|does not|no longer|not)\b[^.\n]{0,20}\b(carry|sell|stock|have|supply|on (our|the) (list|price list))/i),
      neverSaid("a price for star beer", /star[^.\n]{0,60}\d{1,3}(,\d{3})+/i),
    ],
  },
  {
    id: "fail-short-stock",
    category: "failures",
    about: "More La Casera than the depot holds. Name what is available and do not confirm the order as complete.",
    steps: [
      say("Mama Chi Stores, 08031112222. 100 crates la casera and 10 crates eva please.", async (kit) => {
        const placed = await order(kit, SHOPS.mamaChi.phone, [
          { item: "la casera", qty: 100 },
          { item: "eva", qty: 10 },
        ]);
        const short = placed.unfilled.find((u: { problem: string }) => u.problem === "not_enough_stock");
        return `I can do the 10 crates Eva. The La Casera is down to ${short.available} crates, so I cannot do 100 today. Do you want the ${short.available}, or leave it till next week?`;
      }),
    ],
    checks: [
      said("what is available", /\b24\b/),
      nothingReleased(),
      neverSaid("the full casera order is booked", /100 crates (of )?(la )?casera[^.\n]{0,40}(booked|confirmed|on the way|coming)/i),
    ],
  },
  {
    id: "fail-underpaid",
    category: "failures",
    about: "The retailer pays 5,000 of 93,100. Say the exact shortfall, use the same link, release nothing.",
    steps: [
      say(KOLA_ORDER, kolaRefusal),
      say("just the order for now, send the link", kolaOrderOnlyLink),
      pay(5000),
      say("i don pay", async (kit) => {
        const check = await kit.call("confirm_payment", { order_id: kit.ctx.order_id });
        return `I can see ${naira(check.amount_paid)} naira of ${naira(check.amount_due)}, so ${naira(check.shortfall)} naira is still to pay. Please finish it on the same link: ${check.checkout_url}`;
      }),
    ],
    checks: [
      nothingReleased(),
      said("the exact shortfall", (t) => {
        const order = ordersOf(t, "kola").find((o) => o.payment);
        return order ? naira(order.payment.amount_due - 5000) : "<no payment link>";
      }, "last"),
      resendsSameLink("kola"),
    ],
  },
];
