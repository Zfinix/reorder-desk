import type { Data, Driver, ToolCall } from "../types.ts";

type Settings = { base: string; key: string; workspaceId: string; teammateId: string; label: string };

type Server = { base: string; key: string; workspaceId: string; serverId: string };

export const pointTools = async (server: Server, worker: { base: string; key: string }) => {
  const path = `${server.base}/v1/workspaces/${server.workspaceId}/mcp-servers/${server.serverId}`;
  const headers = { Authorization: `Bearer ${server.key}`, "Content-Type": "application/json" };
  const url = `${worker.base.replace(/\/+$/, "")}/mcp`;
  const updated = await fetch(path, {
    method: "PUT",
    headers,
    body: JSON.stringify({ url, auth_type: "api_key", auth_token: worker.key }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!updated.ok) throw new Error(`could not point the MCP server at ${url}: ${updated.status} ${await updated.text()}`);
  const current = (await (await fetch(path, { headers, signal: AbortSignal.timeout(30_000) })).json()) as Data;
  if (current.url !== url) throw new Error(`the MCP server still points at ${current.url}, not ${url}`);
  const health = (await (await fetch(`${path}/health`, { method: "POST", headers, signal: AbortSignal.timeout(60_000) })).json()) as Data;
  if (health.status !== "ok") throw new Error(`Chord cannot reach ${url}: ${JSON.stringify(health)}`);
};

type Step = { tool_name?: string; instruction?: string; result?: string; success?: boolean };

const ATTEMPTS = 5;
const TURN_TIMEOUT_MS = 150_000;

const json = (text: string | undefined): Data => {
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : { value: parsed };
  } catch {
    return { raw: text };
  }
};

const toolName = (raw: string) => {
  const cut = raw.lastIndexOf("__");
  return raw.startsWith("mcp__") && cut > 4 ? raw.slice(cut + 2) : raw;
};

const toCall = (step: Step): ToolCall => {
  const result = json(step.result);
  return {
    name: toolName(step.tool_name ?? "unknown"),
    args: json(step.instruction),
    result,
    ok: step.success === true && !("error" in result),
  };
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const chordDriver = (settings: Settings): Driver => {
  const post = async (body: Data): Promise<Data> => {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${settings.base}/v1/external-chat/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${settings.key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
      });
      if (res.ok) return (await res.json()) as Data;
      const retryable = res.status === 429 || res.status >= 500;
      const detail = await res.text();
      if (!retryable || attempt === ATTEMPTS) throw new Error(`chord returned ${res.status}: ${detail.slice(0, 300)}`);
      const wait = Number(res.headers.get("retry-after")) * 1000 || 2 ** attempt * 1000;
      await pause(wait + Math.random() * 1000);
    }
  };

  return {
    name: "chord",
    label: settings.label,
    open: async ({ trialKey }) => ({
      send: async (text, turn) => {
        const body = await post({
          workspace_id: settings.workspaceId,
          teammate_id: settings.teammateId,
          sender_id: `eval-${trialKey}`,
          session_id: trialKey,
          message_id: `${trialKey}-${turn}`,
          text,
        });
        if (body.agent_invoked === false) throw new Error(`nkem was not invoked: ${body.reason}`);
        const steps = (body.steps ?? []) as Step[];
        return {
          text: String(body.reply ?? ""),
          tools: steps.filter((s) => s.tool_name).map(toCall),
        };
      },
      close: async () => {},
    }),
  };
};
