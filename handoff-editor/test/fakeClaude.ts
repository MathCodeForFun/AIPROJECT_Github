import { createServer, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** Stands in for the Claude API, so the real SDK and streaming code are exercised. */

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
export type Reply = { blocks: Block[]; stop: string } | { status: number } | { hang: true };

let toolId = 0;
export const say = (text: string): Reply => ({ blocks: [{ type: "text", text }], stop: "end_turn" });
export const json = (value: unknown): Reply => say(JSON.stringify(value));
export const use = (...calls: [name: string, input: unknown][]): Reply => ({
  blocks: calls.map(([name, input]) => ({ type: "tool_use", id: `toolu_${++toolId}`, name, input })),
  stop: "tool_use",
});

export async function fakeClaude() {
  const requests: any[] = [];
  const replies: Reply[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c)).on("end", () => {
      requests.push(JSON.parse(body));
      const reply = replies.shift() ?? { status: 400 };
      if ("hang" in reply) return;
      if ("status" in reply) {
        res.writeHead(reply.status, { "content-type": "application/json" });
        res.end(JSON.stringify({ type: "error", error: { type: "test_error", message: "test error" } }));
      } else stream(res, reply.blocks, reply.stop);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    requests,
    replies,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => (server.closeAllConnections(), server.close()),
  };
}

function stream(res: ServerResponse, blocks: Block[], stop: string) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("message_start", {
    message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } },
  });
  blocks.forEach((block, index) => {
    const start = block.type === "text" ? { ...block, text: "" } : { ...block, input: {} };
    const delta = block.type === "text" ? { type: "text_delta", text: block.text } : { type: "input_json_delta", partial_json: JSON.stringify(block.input) };
    send("content_block_start", { index, content_block: start });
    send("content_block_delta", { index, delta });
    send("content_block_stop", { index });
  });
  send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
  send("message_stop", {});
  res.end();
}
