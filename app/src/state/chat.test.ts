import { describe, expect, it } from "vitest";

import type { ChatItem, ChatView } from "../ipc/agent";
import { applyEvent, chatRows, chatsRunning, workbooksWritten, type ChatState } from "./chat";

function chat(id: string, over: Partial<ChatView> = {}): ChatView {
  return { id, title: "", session_id: null, items: [], running: false, unfinished: false, error: null, cost_usd: 0, ...over };
}

const showing = (view: ChatView | null, over: Partial<ChatState> = {}): ChatState => ({
  chat: view,
  writing: "",
  ride: null,
  heard: new Map(),
  error: null,
  ...over,
});

function step(text: string, workbook: string | null = null): ChatItem {
  return { kind: "step", text, state: "done", workbook };
}

describe("applyEvent", () => {
  it("applyEvent — the chat on screen has a new message — shows it and drops the draft it came from", () => {
    const state = showing(chat("a", { running: true }), { writing: "Yes, by" });

    const next = applyEvent(state, { type: "chat", chat: chat("a", { items: [{ kind: "reply", text: "Yes, by 4 mm." }] }) });

    expect(next.chat?.items).toHaveLength(1);
    expect(next.writing).toBe("");
    expect(chatsRunning(next)).toBe(0);
  });

  it("applyEvent — another chat is answering — is counted but leaves the one on screen", () => {
    const state = showing(chat("a"));

    const next = applyEvent(state, { type: "chat", chat: chat("b", { running: true }) });

    expect(next.chat).toBe(state.chat);
    expect(chatsRunning(next)).toBe(1);
  });

  it("applyEvent — a draft of another chat's reply — changes nothing", () => {
    const state = showing(chat("a"));

    const next = applyEvent(state, { type: "writing", chat_id: "b", text: "Hello" });

    expect(next).toBe(state);
  });
});

describe("chatRows", () => {
  it("chatRows — steps in a row — become one row, split by what is said between them", () => {
    const rows = chatRows([{ kind: "you", text: "?" }, step("a"), step("b"), { kind: "note", text: "Now the shock." }, step("c")]);

    expect(rows.map((row) => (row.kind === "steps" ? row.steps.length : row.kind))).toEqual(["you", 2, "note", 1]);
  });
});

describe("workbooksWritten", () => {
  it("workbooksWritten — two edits of one workbook after the last question — names it once", () => {
    const items = [step("x", "old.idl1wb"), { kind: "you", text: "?" } as const, step("y", "fork.idl1wb"), step("z", "fork.idl1wb"), step("read")];

    const names = workbooksWritten(items);

    expect(names).toEqual(["fork.idl1wb"]);
  });
});
