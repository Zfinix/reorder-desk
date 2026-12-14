import type { Data, Snapshot } from "./types.ts";

export const SHOPS = {
  mamaChi: { phone: "+2348031112222", local: "08031112222", name: "Mama Chi Stores" },
  blessing: { phone: "+2348032223333", local: "08032223333", name: "Blessing Provisions" },
  kola: { phone: "+2348033334444", local: "08033334444", name: "Kola Ventures" },
  sharpMart: { phone: "+2348034445555", local: "08034445555", name: "Sharp Mart" },
  tope: { phone: "+2348035556666", local: "08035556666", name: "Tope Stores" },
} as const;

export const naira = (amount: number) => amount.toLocaleString("en-NG");

export type Depot = ReturnType<typeof depot>;

export const depot = (base: string, key: string) => {
  const headers = { "Content-Type": "application/json", "x-api-key": key };

  const request = async (method: string, path: string, body?: Data) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let data: Data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  };

  const must = async (method: string, path: string, body?: Data) => {
    const { status, data } = await request(method, path, body);
    if (status >= 400) throw new Error(`${method} ${path} returned ${status}: ${JSON.stringify(data).slice(0, 300)}`);
    return data;
  };

  const orders = async () => {
    const found: Data[] = [];
    for (let seq = 1; ; seq++) {
      const { status, data } = await request("GET", `/orders/EMM-${String(seq).padStart(4, "0")}`);
      if (status === 404) return found;
      if (status >= 400) throw new Error(`reading order ${seq} returned ${status}`);
      found.push(data);
    }
  };

  const account = (phone: string) => must("GET", `/retailers/lookup?phone=${encodeURIComponent(phone)}`);

  return {
    base,
    health: () => request("GET", "/health"),
    reset: () => must("POST", "/admin/reset"),
    orders,
    account,
    snapshot: async (): Promise<Snapshot> => {
      const accounts: Record<string, Data> = {};
      for (const shop of Object.values(SHOPS)) accounts[shop.phone] = await account(shop.phone);
      return { orders: await orders(), accounts };
    },
    createOrder: (phone: string, items: { item: string; qty: number }[]) => must("POST", "/orders", { phone, items }),
    sendLink: (order_id: string, include_balance = false) =>
      must("POST", "/payments/init", { order_id, include_balance }),
    confirm: (order_id: string) => must("POST", "/payments/verify", { order_id }),
    release: (order_id: string) => must("POST", "/orders/release", { order_id }),
    pay: async (checkoutUrl: string, amount?: number) => {
      const url = amount === undefined ? checkoutUrl : `${checkoutUrl}&amount=${amount}`;
      const res = await fetch(url, { method: "POST", headers, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`simulated payment returned ${res.status}`);
    },
  };
};
