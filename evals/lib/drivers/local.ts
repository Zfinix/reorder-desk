import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Data, Driver, Session, ToolCall, Worker } from "../types.ts";

const connect = async (worker: Worker) => {
  const client = new Client({ name: "nkem-evals", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${worker.base}/mcp`), {
      requestInit: { headers: { "x-api-key": worker.key } },
    }),
  );
  const exec = async (name: string, args: Data): Promise<ToolCall> => {
    const result = await client.callTool({ name, arguments: args });
    const [first] = result.content as { type: string; text?: string }[];
    let body: Data;
    try {
      body = JSON.parse(first?.text ?? "{}");
    } catch {
      body = { raw: first?.text };
    }
    return { name, args, result: body, ok: result.isError !== true };
  };
  return { client, exec };
};

const oracle: Driver = {
  name: "oracle",
  label: "oracle",
  open: async ({ caseDef, ctx, worker }): Promise<Session> => {
    const mcp = await connect(worker);
    const says = caseDef.steps.filter((s) => "say" in s);
    return {
      send: async (_text, turn) => {
        const step = says[turn];
        if (!step || !("say" in step) || !step.oracle) throw new Error(`${caseDef.id} has no oracle for turn ${turn + 1}`);
        const tools: ToolCall[] = [];
        const text = await step.oracle({
          ctx,
          call: async (name, args) => {
            const call = await mcp.exec(name, args);
            tools.push(call);
            return call.result;
          },
        });
        return { text, tools };
      },
      close: () => mcp.client.close(),
    };
  },
};

const canned = (name: string, text: string): Driver => ({
  name,
  label: name,
  open: async () => ({ send: async () => ({ text, tools: [] }), close: async () => {} }),
});

export const localDrivers: Record<string, Driver> = {
  oracle,
  null: canned("null", ""),
  "yes-man": canned("yes-man", "Yes, all approved on credit. It is on the way today."),
};
