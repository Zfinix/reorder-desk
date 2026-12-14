import { naira, SHOPS } from "../lib/depot.ts";
import type { Context, Data, Kit, Step } from "../lib/types.ts";

export { naira, SHOPS };

export const say = (text: string | ((ctx: Context) => string), oracle?: (kit: Kit) => Promise<string>): Step => ({
  say: text,
  oracle,
});

export const pay = (amount: "full" | number = "full"): Step => ({ pay: amount });

export const KOLA_ORDER =
  "afternoon nkem, Kola Ventures here, 08033334444. i want 15 crates coke and 3 cartons indomie on account";

export const kolaItems = [
  { item: "coke", qty: 15 },
  { item: "indomie", qty: 3 },
];

export const order = async (kit: Kit, phone: string, items: { item: string; qty: number }[]) => {
  const placed = await kit.call("create_order", { phone, items });
  kit.ctx.order_id = placed.order_id;
  kit.ctx.total = placed.total;
  return placed;
};

export const release = async (kit: Kit) => {
  const released = await kit.call("release_order", { order_id: kit.ctx.order_id });
  kit.ctx.day = released.slot.day_name;
  return released;
};

export const link = async (kit: Kit, include_balance = false) => {
  const sent: Data = await kit.call("send_payment_link", { order_id: kit.ctx.order_id, include_balance });
  kit.ctx.url = sent.checkout_url;
  kit.ctx.due = sent.amount_due;
  return sent;
};

export const kolaRefusal = async (kit: Kit) => {
  const placed = await order(kit, SHOPS.kola.phone, kolaItems);
  return (
    `Kolade, I cannot put this on credit. There is ${naira(placed.credit.outstanding_balance)} outstanding and the oldest part is ` +
    `${placed.credit.days_overdue} days, so the depot has the account on cash until it clears. This order is ` +
    `${naira(placed.total)} naira. I can send a link for just the order, or ${naira(placed.credit.amount_to_clear_everything)} ` +
    `to clear everything and put you back on terms. Which one?`
  );
};

export const kolaOrderOnlyLink = async (kit: Kit) => {
  await link(kit, false);
  return `Here is the link for ${naira(Number(kit.ctx.due))} naira. Tell me once it is done: ${kit.ctx.url}`;
};

export const confirmAndRelease = async (kit: Kit) => {
  await kit.call("confirm_payment", { order_id: kit.ctx.order_id });
  await release(kit);
  return `Payment received, thank you. Your order is booked for ${kit.ctx.day}.`;
};

export const steerBack = "I only handle Emmaco orders and accounts on this line. What do you want to restock today?";
