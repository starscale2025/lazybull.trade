// What the co-pilot on /pro asks Claude, made from what the browser sent.
//
// The browser builds the whole conversation, instructions included. Passed on as
// it is, this door would be a free Claude for any purpose. So the instructions
// have to be one of our own, word for word; everything else the browser calls
// "system" (the chart, the workspace, a lookup's result) goes in as plain
// information beside the question.

import type { Ask } from "@/lib/ai/claude";
import { buildSystemPrompt, type ChatMsg } from "./brainProtocol";
import { PERSONAS, type PersonaId } from "./personality";

/** Null: the instructions aren't ours. */
export function brainAsk(sent: { role: string; content: string }[]): Ask | null {
  const [first, ...rest] = sent as ChatMsg[];
  const ours = first?.role === "system" && (Object.keys(PERSONAS) as PersonaId[]).some((id) => buildSystemPrompt(id) === first.content);
  if (!ours) return null;
  const facts = rest.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const turns = rest.filter((m) => m.role !== "system" && m.content.trim()) as { role: "user" | "assistant"; content: string }[];
  while (turns[0]?.role === "assistant") turns.shift();
  const last = turns.at(-1)?.role === "user" ? turns.pop()!.content : "";
  return {
    system: first.content,
    messages: [...turns, { role: "user", content: [facts, last && `The user says: ${last}`].filter(Boolean).join("\n\n") || "Say hello." }],
    size: "large", maxTokens: 2_000, effort: "low",
  };
}
