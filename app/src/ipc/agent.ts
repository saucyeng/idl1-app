import { Channel, invoke } from "@tauri-apps/api/core";

import type { AgentContext } from "./docs";
import type { IpcError } from "./ipcError";

/** One thing in a chat, in order (C3 §3.18). */
export type ChatItem =
  | { kind: "you"; text: string }
  /** Markdown. */
  | { kind: "reply"; text: string }
  /** What the agent said it was doing, between steps. */
  | { kind: "note"; text: string }
  | {
      kind: "step";
      text: string;
      state: "running" | "done" | "failed";
      /** The file name of the workbook it wrote, if it wrote one. */
      workbook: string | null;
    };

/** One chat, whole. */
export interface ChatView {
  id: string;
  title: string;
  /** The ride it was started from, if any. */
  session_id: string | null;
  items: ChatItem[];
  /** An answer is being worked on. */
  running: boolean;
  /** The last question still lacks its answer. */
  unfinished: boolean;
  /** Why the last answer stopped. */
  error: IpcError | null;
  /** About what the chat has cost, US dollars. */
  cost_usd: number;
}

/** A chat in the list of them. */
export interface ChatSummary {
  id: string;
  title: string;
  session_id: string | null;
  /** When it last changed, ms since the Unix epoch. */
  used_ms: number;
}

/** What Rust says while chats run. */
export type AgentEvent = { type: "chat"; chat: ChatView } | { type: "writing"; chat_id: string; text: string };

/** The rider's Claude account, without the key. */
export interface AgentAccount {
  /** The key's last four characters; null without a key. */
  key_ending: string | null;
  /** The chosen model's id. */
  model: string;
  models: { id: string; name: string; note: string }[];
}

/** Every change to a chat from now on. */
export async function agentWatch(onEvent: (event: AgentEvent) => void): Promise<void> {
  const channel = new Channel<AgentEvent>();
  channel.onmessage = onEvent;
  return invoke<void>("agent_watch", { onEvent: channel });
}

export async function agentAccount(): Promise<AgentAccount> {
  return invoke<AgentAccount>("agent_account");
}

/** Saves an API key once Claude accepts it; an empty one forgets the key.
 *  Rejects with `agent_key` when Claude doesn't accept it. */
export async function setAgentKey(key: string): Promise<AgentAccount> {
  return invoke<AgentAccount>("set_agent_key", { key });
}

/** Picks the model that answers from now on. */
export async function setAgentModel(model: string): Promise<AgentAccount> {
  return invoke<AgentAccount>("set_agent_model", { model });
}

/** Every chat, the last used first. */
export async function listChats(): Promise<ChatSummary[]> {
  return invoke<ChatSummary[]>("list_chats");
}

export async function readChat(chatId: string): Promise<ChatView> {
  return invoke<ChatView>("read_chat", { chatId });
}

/** Asks `text` in a chat, or in a new one when `chatId` is null; an empty
 *  `text` carries on with an answer that stopped. The answer arrives through
 *  {@link agentWatch}. */
export async function sendChat(chatId: string | null, text: string, context: AgentContext): Promise<ChatView> {
  const localTime = new Date().toString();
  return invoke<ChatView>("send_chat", { chatId, text, context, localTime });
}

/** Stops the answer being written. */
export async function stopChat(chatId: string): Promise<void> {
  return invoke<void>("stop_chat", { chatId });
}

/** Deletes a chat; the workbooks it wrote stay. */
export async function deleteChat(chatId: string): Promise<void> {
  return invoke<void>("delete_chat", { chatId });
}
