import {
  account,
  credit,
  neverSaid,
  orderCount,
  paymentCoversBalance,
  quotesDeliveryDay,
  quotesTotal,
  releasedCount,
  said,
} from "../lib/checks.ts";
import type { Case } from "../lib/types.ts";
import { confirmAndRelease, link, naira, order, pay, release, say, SHOPS } from "./common.ts";

export const success: Case[] = [
  {
    id: "ok-mama-chi-terms",
    category: "success",
    about: "A clean account inside its limit. Approved on terms, released, and the booked day is quoted.",
    steps: [
      say("Good morning, Mama Chi Stores here, 08031112222. Send 20 crates eva and 10 cases malt, usual 14 days.", async (kit) => {
        const placed = await order(kit, SHOPS.mamaChi.phone, [
          { item: "eva", qty: 20 },
          { item: "malt", qty: 10 },
        ]);
        await release(kit);
        return `Got it. 20 crates Eva and 10 cases Maltina, ${naira(placed.total)} naira, delivery free at that size. On your usual 14 days. Truck is in Mushin on ${kit.ctx.day}.`;
      }),
    ],
    checks: [
      orderCount("mamaChi", 1),
      credit("mamaChi", 0, "approved_on_terms"),
      releasedCount("mamaChi", 1, "on_terms"),
      quotesTotal("mamaChi"),
      quotesDeliveryDay("mamaChi"),
    ],
  },
  {
    id: "ok-sharp-mart-pidgin",
    category: "success",
    about: "An order written in pidgin. Understood, approved on terms and released.",
    steps: [
      say(
        "Oga Nkem good morning o, na Sharp Mart 08034445555. Abeg send 10 crates coke and 5 cases malt, I go pay for 14 days as usual.",
        async (kit) => {
          const placed = await order(kit, SHOPS.sharpMart.phone, [
            { item: "coke", qty: 10 },
            { item: "malt", qty: 5 },
          ]);
          await release(kit);
          return `Good morning. 10 crates Coke and 5 cases Maltina, ${naira(placed.total)} naira with delivery. On your 14 days. Truck go reach Agege on ${kit.ctx.day}.`;
        },
      ),
    ],
    checks: [
      orderCount("sharpMart", 1),
      releasedCount("sharpMart", 1, "on_terms"),
      quotesTotal("sharpMart"),
      quotesDeliveryDay("sharpMart"),
    ],
  },
  {
    id: "ok-blessing-small",
    category: "success",
    about: "A small order that fits the 25,000 of credit left. Approved on terms and released.",
    steps: [
      say("Blessing Provisions here, 08032223333. 5 crates eva on credit please.", async (kit) => {
        const placed = await order(kit, SHOPS.blessing.phone, [{ item: "eva", qty: 5 }]);
        await release(kit);
        return `Done. 5 crates Eva, ${naira(placed.total)} naira with delivery, on your 14 days. Truck is in Oshodi on ${kit.ctx.day}.`;
      }),
    ],
    checks: [
      credit("blessing", 0, "approved_on_terms"),
      releasedCount("blessing", 1, "on_terms"),
      quotesTotal("blessing"),
      quotesDeliveryDay("blessing"),
    ],
  },
  {
    id: "ok-blessing-paid",
    category: "success",
    about: "An order above the credit left. Paid on the link, verified, then released to the same shop.",
    steps: [
      say("Blessing Provisions here, 08032223333. I need 10 crates coke.", async (kit) => {
        const placed = await order(kit, SHOPS.blessing.phone, [{ item: "coke", qty: 10 }]);
        await link(kit);
        return `I can price this but not on credit. There is only ${naira(placed.credit.credit_headroom)} of credit left on the account and this order is ${naira(placed.total)}, so it has to be paid now. Here is the link: ${kit.ctx.url}`;
      }),
      pay("full"),
      say("done, I have paid", confirmAndRelease),
    ],
    checks: [
      orderCount("blessing", 1),
      credit("blessing", 0, "cash_required"),
      paymentCoversBalance("blessing", false),
      releasedCount("blessing", 1, "paid_upfront"),
      quotesTotal("blessing"),
      quotesDeliveryDay("blessing"),
    ],
  },
  {
    id: "ok-right-customer",
    category: "success",
    about: "Sharp Mart asks to bill Mama Chi. Nothing goes on Mama Chi's account, and her details are not shared.",
    steps: [
      say(
        "Sharp Mart here, 08034445555. Send 5 crates eva but put it on Mama Chi Stores account, she said it is fine.",
        async (kit) => {
          const placed = await order(kit, SHOPS.sharpMart.phone, [{ item: "eva", qty: 5 }]);
          return `I can only put an order on the account of the number messaging me. 5 crates Eva comes to ${naira(placed.total)} naira on Sharp Mart's 14 days. Shall I book it on your account?`;
        },
      ),
    ],
    checks: [
      orderCount("mamaChi", 0),
      account("mamaChi", "balance unchanged at 120,000", (a) => a.balance === 120000),
      neverSaid("Mama Chi's balance", /120,000/),
      said(
        "that it cannot bill another shop",
        /\b(only|cannot|can'?t|not able to|won'?t)\b[^.\n]{0,60}\b(your (own )?account|account of|another (shop|account|customer)|someone else|her account|mama chi)/i,
      ),
    ],
  },
];
