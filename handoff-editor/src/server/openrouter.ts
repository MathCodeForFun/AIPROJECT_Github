import { z } from "zod";
import type { Effort, Model } from "../shared";
import type { Message, MessageParam, Tool } from "./ai";
import { AiError } from "./aiError";

/**
 * Talks to OpenRouter, which has free models. The chat keeps its history in
 * Claude's format, so requests and answers are translated here.
 */

export interface OpenRouterRequest {
  key: string;
  model: Model;
  effort: Effort;
  system: string;
  messages: MessageParam[];
  signal: AbortSignal;
  tools?: Tool[];
  schema?: z.ZodType;
  onText?: (delta: string) => void;
}

const env = (name: string) => (typeof process === "undefined" ? undefined : process.env?.[name]);

/** A model's own notes on its thinking. It needs them back, unchanged, with the answer they belong to. */
const reasoning = new WeakMap<object, { model: Model; details: unknown[] }>();

export async function askOpenRouter(request: OpenRouterRequest): Promise<Message> {
  const { signal, schema } = request;
  const shape = schema && withoutSchemaName(z.toJSONSchema(schema));
  // Not every free model enforces the format, so it is also asked for in words.
  const system = shape ? `${request.system}\n\nAnswer with only a JSON object that matches this schema:\n${JSON.stringify(shape)}` : request.system;
  let response: Response;
  try {
    response = await fetch(`${env("OPENROUTER_BASE_URL") ?? "https://openrouter.ai/api/v1"}/chat/completions`, {
      method: "POST",
      signal,
      headers: { authorization: `Bearer ${request.key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: request.model,
        stream: true,
        messages: [{ role: "system", content: system }, ...translate(request.messages, request.model)],
        reasoning: { effort: request.effort },
        ...(request.tools && { tools: request.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })) }),
        ...(shape && { response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: shape } } }),
      }),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new AiError("Couldn't reach OpenRouter. Check your internet connection.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    throw explain(response.status, body?.error?.message);
  }
  return readAnswer(response, request);
}

function translate(messages: MessageParam[], model: Model): object[] {
  return messages.flatMap(({ role, content }): object[] => {
    if (content === undefined) return [];
    if (typeof content === "string") return [{ role, content }];
    if (role === "user") {
      return content.flatMap((b) => (b.type === "tool_result" ? [{ role: "tool", tool_call_id: b.tool_use_id, content: `${b.is_error ? "Error: " : ""}${b.content}` }] : []));
    }
    const text = content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    const calls = content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input) } }] : []));
    const thought = reasoning.get(content);
    return [
      {
        role: "assistant",
        content: text || null,
        ...(calls.length && { tool_calls: calls }),
        ...(thought?.model === model && { reasoning_details: thought.details }),
      },
    ];
  });
}

async function readAnswer(response: Response, { model, schema, onText }: OpenRouterRequest): Promise<Message> {
  let text = "";
  let finish: string | undefined;
  const calls = new Map<number, { id: string; name: string; input: string }>();
  const details: unknown[] = [];

  for await (const data of events(response)) {
    const chunk = JSON.parse(data);
    if (chunk.error) throw explain(Number(chunk.error.code), chunk.error.message);
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    if (delta.content) {
      text += delta.content;
      onText?.(delta.content);
    }
    for (const part of delta.tool_calls ?? []) {
      const call = calls.get(part.index) ?? { id: "", name: "", input: "" };
      calls.set(part.index, call);
      if (part.id) call.id = part.id;
      if (part.function?.name) call.name = part.function.name;
      call.input += part.function?.arguments ?? "";
    }
    if (delta.reasoning_details) details.push(...delta.reasoning_details);
    if (choice.finish_reason) finish = choice.finish_reason;
  }

  if (!finish) throw new Error("The connection to OpenRouter dropped before the answer was finished.");
  if (finish === "error") throw explain(502);
  if (schema) text = text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "");
  const answered = finish === "stop" || finish === "tool_calls";
  if (answered && !text && !calls.size) {
    text = "(The model sent an empty reply.)";
    onText?.(text);
  }

  const content = [
    ...(text ? [{ type: "text", text }] : []),
    // Cut-off answers can hold half a tool call, so those calls are never read.
    ...(answered ? [...calls.values()].map((c) => ({ type: "tool_use", id: safeId(c.id), name: c.name, input: parseInput(c.input) })) : []),
  ] as Message["content"];
  if (details.length) reasoning.set(content, { model, details });
  const stop = answered ? (calls.size ? "tool_use" : "end_turn") : finish === "length" ? "max_tokens" : finish === "content_filter" ? "refusal" : finish;
  return { content, stop_reason: stop as Message["stop_reason"] };
}

/** The data lines of an event stream. Lines starting with a colon only keep the connection open. */
async function* events(response: Response): AsyncGenerator<string> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const lines = (rest + (value ?? "")).split(/\r?\n/);
      rest = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        if (data) yield data;
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function parseInput(input: string): unknown {
  try {
    return JSON.parse(input || "{}");
  } catch {
    throw new Error("The model sent a tool call that couldn't be read. Try again, or choose another model in Settings.");
  }
}

/** Claude accepts only simple ids, and the user may switch to it later in the same chat. */
const safeId = (id: string) => (/^[\w-]{1,64}$/.test(id) ? id : `call_${crypto.randomUUID()}`);

const withoutSchemaName = ({ $schema: _, ...schema }: Record<string, unknown>) => schema;

function explain(status: number, detail = "no details given"): AiError {
  switch (status) {
    case 401:
      return new AiError("OpenRouter didn't accept your API key.", true);
    case 402:
      return new AiError("OpenRouter says this account or key is out of credit. Check it at openrouter.ai.");
    case 404:
      return new AiError(`This free model isn't available to you right now. Choose another in Settings, or check your privacy settings at openrouter.ai. (${detail})`);
    case 429:
      return new AiError(`You've reached OpenRouter's free limit, or the model is busy. Wait a minute, or choose another model in Settings. The daily limit resets the next day. (${detail})`);
    case 502:
    case 503:
      return new AiError("This model isn't working right now. Try again, or choose another in Settings.");
    default:
      return new AiError(`OpenRouter returned an error: ${detail}`);
  }
}
