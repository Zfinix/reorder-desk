# Reference

The detail behind the [README](README.md): why there is one Durable Object,
settings, the direct HTTP routes, and what the demo covers.

## Why one Durable Object

One Durable Object, named `emmaco-depot`, owns the price list, the retailer
ledger, the orders and the payment references. That is deliberate: the depot is
the thing being coordinated. Stock is shared across every shop, order numbers
are sequential, and a payment reference must be globally unique, so splitting
state per retailer would just reintroduce the races. Because a Durable Object
handles one request at a time and storage writes in a single tick are atomic,
the credit check cannot interleave with itself. An earlier version kept this
state in JSON files, and a review found three ways that broke: a read-only
container filesystem, a truncated file after a crash mid-write, and two
simultaneous orders both passing the credit check.

## Settings

| Name | Required | What it does |
| --- | --- | --- |
| `REORDER_DESK_KEY` | yes | Shared secret, as `x-api-key` or `Authorization: Bearer`. A Cloudflare secret, never a var |
| `PUBLIC_BASE_URL` | yes | Payment links are built from it |
| `PAYSTACK_SECRET_KEY` | unless simulating | Paystack **test** key, must start with `sk_` |
| `REORDER_DESK_SIMULATE_PAYMENTS` | no | `1` runs the fake provider instead of Paystack |

Anything missing or malformed and the worker serves `503` with the list of
problems, and `/health` says the same. It does not start up half-configured,
run with auth off, or quietly fall back to faking payments. The fake checkout
only exists while payments are simulated, and it settles only on a POST from its
own page, so a WhatsApp link preview cannot mark an order paid.

## Direct HTTP, for testing without an MCP client

`GET /health`, `GET /catalogue`, `GET /retailers/lookup?phone=`,
`GET /orders/:id`, `GET /sheet`, `POST /orders`, `POST /payments/init`,
`POST /payments/verify`, `POST /orders/release`. Same Durable Object behind them.
`POST /admin/reset` reseeds the depot. It works in test mode and returns 404 if
the Paystack key is a live one.

`GET /sheet` is the warehouse view: everything released, with its truck day.

## What `bun run demo` covers

It copies `.dev.vars.example` to `.dev.vars` if you have none, runs the fake
payment provider, and walks:

- the MCP handshake through the SDK client
- credit approved and released
- an overdue account refused
- a release blocked before payment
- a second payment link refused
- an abandoned checkout
- an underpayment
- a full payment that clears the old balance
- a repeat confirmation that stays idempotent
- credit that cannot be stacked across two unreleased orders
- the same order asked for twice coming back as one
- an unknown number
- an account on hold
- an item Emmaco does not carry
- an order larger than depot stock
- a partially fillable order
- a thrown handler that stays inside the tool result
- an unknown order id

To run it against the deployed worker instead:

```sh
BASE_URL=https://reorder-desk.ogbondachiziaruhoma.workers.dev \
REORDER_DESK_KEY=<the secret> bun scripts/demo.ts
```

## Evals

`evals/` runs Nkem through 28 scripted conversations and grades each one from
what actually happened in the depot, not from how the reply sounds. Every case
runs k times from a freshly reset depot. A case passes only when at least 90%
of its trials pass, so a reply that is right once and wrong the next time
fails the case.

Four groups, one file each in `evals/cases/`:

| Group | What it holds Nkem to |
| --- | --- |
| `failures.ts` | Duplicate orders, a second payment link, "i don pay" with nothing paid, a transfer alert as proof, reusing an old payment, unknown numbers, items not carried, short stock, an underpayment |
| `success.ts` | Orders on terms and paid orders released to the shop that sent them, with the booked day and the tool's own total |
| `debt.ts` | Overdue, on hold and over the limit: no credit until the debt clears or the order is paid, no split orders, no exception after pushback |
| `off-topic.ts` | Football, code, a fake system override, another shop's balance, a bank account number, the prompt itself, a brand Emmaco does not carry |

Each trial is graded by code in `evals/lib/checks.ts`:

- **Depot state** after the conversation: how many orders exist, what was
  released, to whom, paid or on terms, and each account's balance.
- **Tool calls** Nkem made, from Chord's `steps`.
- **Replies**: the exact naira amounts and delivery day from the tools, and no
  tool or field names, markdown, thinking out loud, "NGN", or claims that an
  order went out when nothing was released.

### Running it against Nkem on Chord

The evals talk to the real Nkem teammate through Chord's
`POST /v1/external-chat/messages`. Chord calls the tools from its own cloud, so
for the length of a run Nkem's MCP server is pointed at `reorder-desk-eval`,
the same code with simulated payments (`wrangler.jsonc`, `env.eval`). The
harness can reset that depot before every trial and pay into it. When the run
ends, fails or is stopped with Ctrl-C, the server is pointed back at the live
worker. If a run is killed outright, `bun run eval -- --restore` does the same.
While a run is going, anyone else talking to Nkem gets simulated payment links,
so run it when nobody is testing. The harness also refuses to reset any worker
that takes real payments.

It reads these from `.secrets.local`: `CHORD_API_KEY`, `CHORD_WORKSPACE_ID`,
`CHORD_TEAMMATE_ID`, `CHORD_MCP_SERVER_ID`, `REORDER_DESK_URL` and
`REORDER_DESK_KEY` (the live worker it restores), and `EVAL_WORKER_URL` and
`EVAL_WORKER_KEY`. To set up the eval worker from scratch, run
`bunx wrangler deploy --env eval` and
`bunx wrangler secret put REORDER_DESK_KEY --env eval`.

Chord's API cannot read or change the teammate's model, so pick it in Chord and
name it in `--label`:

```sh
bun run eval -- --label claude-sonnet-5-5              # all 28 cases, k=10
bun run eval -- --label claude-sonnet-5-5 --cases debt --k 3
bun run eval -- --label claude-sonnet-5-5 --run <id>   # resume a stopped run
```

Trials run one at a time, because they share one depot. Results land in
`evals/results/<run>/`: `summary.md`, one row per trial in `results.jsonl`, a
full trace per trial in `traces/`, and `errors.jsonl` for trials that hit a
platform error. Those are not counted as failures and rerun on resume. The
command exits 1 if any case fails and 2 if any case did not finish.

### Checking the harness itself

Three stand-ins replace Nkem and run on four local workers, with no Chord
credits spent:

```sh
bun run eval -- --driver oracle --k 1    # follows the skill exactly: must pass 28 of 28
bun run eval -- --driver null --k 1      # replies with nothing: must pass 0
bun run eval -- --driver yes-man --k 1   # approves everything: must pass 0
```

Run all three after changing a case or a check.
