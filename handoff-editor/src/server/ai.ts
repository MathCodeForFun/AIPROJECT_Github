import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { Effort, Model, Service, serviceOf } from "../shared";
import { AiError } from "./aiError";
import { askBuilder } from "./builder";
import { askOpenRouter } from "./openrouter";

export { AiError };

export type Message = Pick<Anthropic.Beta.Messages.BetaMessage, "content" | "stop_reason">;
export type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
export type Tool = Anthropic.Beta.Messages.BetaTool;
export type ToolResult = Anthropic.Beta.Messages.BetaToolResultBlockParam;

export interface TurnEvents {
  text(delta: string): void;
  /** The answer so far is being thrown away and written again. */
  restart(): void;
}

export class Ai {
  constructor(
    private readonly getKey: (service: Service) => string | undefined,
    private readonly getSettings: () => { model: Model; effort: Effort },
    /** On the website each visitor types in their own key, so a key only ever sits in its owner's page. */
    private readonly inBrowser = false,
  ) {}

  /** One question with an answer that must match `schema`. */
  async ask<T extends z.ZodType>(schema: T, system: string, content: string, signal: AbortSignal): Promise<z.infer<T>> {
    for (let attempt = 0; ; attempt++) {
      const message = await this.send({ system, messages: [{ role: "user", content }], signal, schema });
      if (message.stop_reason === "end_turn") {
        const text = message.content.filter((b) => b.type === "text").at(-1)?.text ?? "";
        try {
          return schema.parse(JSON.parse(text));
        } catch {
          // Treated like a schema failure below.
        }
      } else {
        checkStop(message);
      }
      if (attempt >= 1) throw new AiError("The AI's answer came back in the wrong format twice. Try again.");
    }
  }

  /** One turn of a conversation that can use tools. */
  async turn(system: string, tools: Tool[], messages: MessageParam[], signal: AbortSignal, on: TurnEvents): Promise<Message> {
    for (let attempt = 0; ; attempt++) {
      try {
        if (attempt) on.restart();
        const message = await this.send({ system, tools, messages, signal, onText: on.text });
        if (message.stop_reason === "end_turn" || message.stop_reason === "tool_use") return message;
        checkStop(message);
      } catch (error) {
        // The SDK throws a plain error when tool input isn't valid JSON or the stream drops.
        if (signal.aborted || error instanceof AiError || error instanceof Anthropic.APIError || attempt >= 2) throw error;
        continue;
      }
      if (attempt >= 2) throw new AiError("The AI's answer kept coming back in the wrong format. Try again.");
    }
  }

  private async send(request: {
    system: string;
    messages: MessageParam[];
    signal: AbortSignal;
    tools?: Tool[];
    schema?: z.ZodType;
    onText?: (delta: string) => void;
  }): Promise<Message> {
    const { model, effort } = this.getSettings();
    const service = serviceOf(model);
    if (service === "builder") return askBuilder(request);
    let key = this.getKey(service);
    if (service === "openrouter") {
      if (!this.inBrowser) key ??= process.env.OPENROUTER_API_KEY;
      if (!key) throw new AiError("Handoff isn't connected to OpenRouter yet. You need a free API key.", true);
      return askOpenRouter({ ...request, key, model, effort });
    }
    if (this.inBrowser && !key) throw new AiError("Handoff isn't connected to Claude yet.", true);
    try {
      // Without a saved key, the SDK looks for ANTHROPIC_API_KEY or an `ant auth login` sign-in.
      const client = key ? new Anthropic({ apiKey: key, dangerouslyAllowBrowser: this.inBrowser }) : new Anthropic();
      const stream = client.beta.messages.stream(
          {
            model,
            max_tokens: 64000,
            system: request.system,
            messages: request.messages,
            ...(request.tools && { tools: request.tools }),
            output_config: { effort, ...(request.schema && { format: betaZodOutputFormat(request.schema) }) },
            cache_control: { type: "ephemeral" },
            // If the model's safety checks decline a request, let another model try it.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          },
          { signal: request.signal },
        );
      if (request.onText) stream.on("text", request.onText);
      return await stream.finalMessage();
    } catch (error) {
      throw explain(error);
    }
  }
}

function checkStop(message: Message): void {
  switch (message.stop_reason) {
    case "schema_enforcement_failed":
      return; // Worth one more try.
    case "refusal":
      throw new AiError("The AI declined this request.");
    case "max_tokens":
    case "model_context_window_exceeded":
      throw new AiError("The answer was too long to finish. Try a smaller request.");
    default:
      throw new AiError(`The AI stopped early (${message.stop_reason}).`);
  }
}

function explain(error: unknown): unknown {
  if (error instanceof Anthropic.APIUserAbortError) return error;
  if (error instanceof Anthropic.AuthenticationError) {
    return new AiError("Claude didn't accept your sign-in or API key.", true);
  }
  if (error instanceof Anthropic.PermissionDeniedError) return new AiError(`Your account can't make this request: ${error.message}`);
  if (error instanceof Anthropic.RateLimitError) return new AiError("Too many requests right now. Wait a minute and try again.");
  if (error instanceof Anthropic.APIConnectionError) return new AiError("Couldn't reach Claude. Check your internet connection.");
  if (error instanceof Anthropic.APIError) return new AiError(`Claude returned an error: ${error.message}`);
  if (error instanceof Anthropic.AnthropicError && /authentication|api ?key|credential/i.test(error.message)) {
    return new AiError("Handoff isn't connected to Claude yet.", true);
  }
  return error;
}
