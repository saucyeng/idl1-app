import { agentAccount, agentWatch, deleteChat, readChat, sendChat, type AgentAccount, type AgentEvent, type ChatItem, type ChatView } from "../ipc/agent";
import { toIpcError, type IpcError } from "../ipc/ipcError";
import { createStore } from "./createStore";

/** The ride a new chat is about. */
export interface ChatRide {
  sessionId: string;
  /** What to call it on screen. */
  name: string;
}

/** The chat on screen, and the latest word on the others. */
export interface ChatState {
  /** Null for a new one, with nothing asked yet. */
  chat: ChatView | null;
  /** The reply being written to it. */
  writing: string;
  /** The ride a new chat is about. */
  ride: ChatRide | null;
  /** Every chat Rust has told of since launch, as it last was. */
  heard: ReadonlyMap<string, ChatView>;
  /** Why the last question could not be sent. */
  error: IpcError | null;
}

export const chatState = createStore<ChatState>({ chat: null, writing: "", ride: null, heard: new Map(), error: null });

/** The Claude account; null until read. */
export const account = createStore<AgentAccount | null>(null);

/** `state` after Rust said `event`. */
export function applyEvent(state: ChatState, event: AgentEvent): ChatState {
  if (event.type === "writing") {
    return state.chat?.id === event.chat_id ? { ...state, writing: event.text } : state;
  }
  const heard = new Map(state.heard).set(event.chat.id, event.chat);
  return state.chat?.id === event.chat.id ? { ...state, heard, chat: event.chat, writing: "" } : { ...state, heard };
}

/** How many chats are being answered. */
export function chatsRunning(state: ChatState): number {
  return [...state.heard.values()].filter((chat) => chat.running).length;
}

let started = false;

/** Starts following the agent. Once per launch. */
export function startChats(): void {
  if (started) return;
  started = true;
  void agentWatch((event) => chatState.set(applyEvent(chatState.get(), event)));
  void agentAccount().then(account.set);
}

/** Shows an empty chat, about `ride` if given. */
export function newChat(ride: ChatRide | null = null): void {
  chatState.set({ ...chatState.get(), chat: null, writing: "", ride, error: null });
}

/** Shows an earlier chat. */
export async function openChat(id: string): Promise<void> {
  try {
    const chat = chatState.get().heard.get(id) ?? (await readChat(id));
    chatState.set({ ...chatState.get(), chat, writing: "", ride: null, error: null });
  } catch (thrown) {
    chatState.set({ ...chatState.get(), error: toIpcError(thrown) });
  }
}

/** Asks `text` in the chat on screen, or carries on when it is empty.
 *  Resolves to whether it was sent. */
export async function ask(text: string): Promise<boolean> {
  const { chat, ride } = chatState.get();
  const sessionId = chat?.session_id ?? ride?.sessionId;
  try {
    const sent = await sendChat(chat?.id ?? null, text, sessionId === undefined || sessionId === null ? {} : { session_id: sessionId });
    const now = chatState.get();
    // Meanwhile the rider may have opened another chat, or the answer moved on.
    if (now.chat?.id === chat?.id) chatState.set({ ...now, chat: now.heard.get(sent.id) ?? sent, ride: null, error: null });
    return true;
  } catch (thrown) {
    chatState.set({ ...chatState.get(), error: toIpcError(thrown) });
    return false;
  }
}

/** Deletes a chat, and leaves it if it is on screen. */
export async function removeChat(id: string): Promise<void> {
  try {
    await deleteChat(id);
    const state = chatState.get();
    const heard = new Map(state.heard);
    heard.delete(id);
    chatState.set({ ...state, heard, error: null });
    if (state.chat?.id === id) newChat();
  } catch (thrown) {
    chatState.set({ ...chatState.get(), error: toIpcError(thrown) });
  }
}

/** What the thread draws: steps in a row are one line. */
export type ChatRow = Exclude<ChatItem, { kind: "step" }> | { kind: "steps"; steps: Extract<ChatItem, { kind: "step" }>[] };

/** `items` with each run of steps gathered into one row. */
export function chatRows(items: readonly ChatItem[]): ChatRow[] {
  const rows: ChatRow[] = [];
  for (const item of items) {
    const last = rows[rows.length - 1];
    if (item.kind !== "step") rows.push(item);
    else if (last?.kind === "steps") last.steps.push(item);
    else rows.push({ kind: "steps", steps: [item] });
  }
  return rows;
}

/** The file names of the workbooks written since the last question. */
export function workbooksWritten(items: readonly ChatItem[]): string[] {
  const asked = items.map((item) => item.kind).lastIndexOf("you");
  const names = items.slice(asked + 1).flatMap((item) => (item.kind === "step" && item.workbook !== null ? [item.workbook] : []));
  return [...new Set(names)];
}
