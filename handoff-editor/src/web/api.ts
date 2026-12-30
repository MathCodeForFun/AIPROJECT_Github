import type { ChatEvent, Selection } from "../shared";

const token = document.querySelector<HTMLMetaElement>('meta[name="handoff-token"]')!.content;

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly needsKey = false) {
    super(message);
  }
}

export const KEY_NOTE = "The key is kept in memory and forgotten when Handoff stops. The README shows how to stay signed in.";

async function post(route: string, body: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api/${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-handoff-token": token },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Handoff isn't running any more. Start it again, then reload this page.", 0);
  }
  if (!response.ok) {
    const { error, needsKey } = await response.json().catch(() => ({ error: `Something went wrong (${response.status}).` }));
    throw new ApiError(error, response.status, needsKey);
  }
  return response;
}

export async function api<T = unknown>(route: string, body: unknown = {}): Promise<T> {
  return (await post(route, body)).json();
}

/** Sends a message and yields what happens as it happens. */
export async function* chat(text: string, selection?: Selection): AsyncGenerator<ChatEvent> {
  const reader = (await post("chat", { text, selection })).body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new ApiError("The connection to Handoff was lost.", 0);
    });
    if (done) return;
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const line of lines) if (line) yield JSON.parse(line);
  }
}
