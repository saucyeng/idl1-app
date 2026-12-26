import { describe, expect, it } from "vitest";

import type { PeerLibrary, PeerStatus, SyncResult } from "../../../ipc/sync";
import {
  AUTO_SYNC_OPTIONS,
  buildPushSelection,
  visibleSelectedIds,
  describeTransferred,
  libraryLoadReducer,
  onlinePeers,
  type LibraryLoadState,
} from "./peerLibraryState";

const emptyLibrary: PeerLibrary = { schema_version: 1, sessions: [], workbooks: [] };

function result(overrides: Partial<SyncResult> = {}): SyncResult {
  return {
    blobs_transferred: 0,
    workbooks_merged: 0,
    conflicts: 0,
    sessions_updated: 0,
    tracks_updated: 0,
    profiles_updated: 0,
    bike_log_updated: 0,
    blob_bytes: 0,
    session_bytes: 0,
    workbook_bytes: 0,
    track_bytes: 0,
    profile_bytes: 0,
    bike_log_bytes: 0,
    elapsed_ms: 0,
    cancelled: false,
    failed_items: 0,
    last_failure: null,
    sessions_decoded: 0,
    sessions_incomplete: [],
    ...overrides,
  };
}

function peer(id: string, online: boolean): PeerStatus {
  return { peer_id: id, name: id, online, state: { kind: online ? "idle" : "offline" }, auto_sync: "off", last_result: null };
}

describe("libraryLoadReducer", () => {
  it("libraryLoadReducer — loaded after loading — holds the library", () => {
    const state: LibraryLoadState = { status: "loading" };

    const next = libraryLoadReducer(state, { type: "loaded", library: emptyLibrary });

    expect(next).toEqual({ status: "ready", library: emptyLibrary });
  });

  it("libraryLoadReducer — failed — keeps the backend reason", () => {
    const next = libraryLoadReducer({ status: "loading" }, { type: "failed", message: "peer is still indexing" });

    expect(next).toEqual({ status: "error", message: "peer is still indexing" });
  });

  it("libraryLoadReducer — refresh while ready — keeps showing the old library", () => {
    const state: LibraryLoadState = { status: "ready", library: emptyLibrary };

    const next = libraryLoadReducer(state, { type: "refreshing" });

    expect(next).toEqual({ status: "ready", library: emptyLibrary });
  });

  it("libraryLoadReducer — refresh from error — goes back to loading", () => {
    const next = libraryLoadReducer({ status: "error", message: "x" }, { type: "refreshing" });

    expect(next).toEqual({ status: "loading" });
  });
});

describe("describeTransferred", () => {
  it("describeTransferred — sessions and workbooks — names counts and size", () => {
    const text = describeTransferred(result({ sessions_updated: 2, workbooks_merged: 1, session_bytes: 3 * 1024 * 1024 }));

    expect(text).toBe("2 sessions, 1 workbook · 3 MB");
  });

  it("describeTransferred — nothing moved — says so", () => {
    const text = describeTransferred(result());

    expect(text).toBe("Nothing new to transfer");
  });

  it("describeTransferred — one session — is singular", () => {
    const text = describeTransferred(result({ sessions_updated: 1 }));

    expect(text).toBe("1 session · 0 MB");
  });
});

describe("onlinePeers / autoSync", () => {
  it("onlinePeers — mixed — keeps only online peers", () => {
    const peers = [peer("a", true), peer("b", false), peer("c", true)];

    const online = onlinePeers(peers);

    expect(online.map((p) => p.peer_id)).toEqual(["a", "c"]);
  });

  it("AUTO_SYNC_OPTIONS — order — is Off, Send new, Mirror", () => {
    const labels = AUTO_SYNC_OPTIONS.map((o) => o.label);

    expect(labels).toEqual(["Off", "Send new", "Mirror"]);
  });
});

describe("buildPushSelection", () => {
  it("buildPushSelection — duplicate ids — sends each once with an explicit empty workbooks list", () => {
    const built = buildPushSelection(["a", "b", "a"]);

    expect(built).toEqual({ direction: "push", sessions: ["a", "b"], workbooks: [] });
  });

  it("buildPushSelection — no ids — sends empty lists, never an omitted one", () => {
    const built = buildPushSelection([]);

    expect(built).toEqual({ direction: "push", sessions: [], workbooks: [] });
  });
});

describe("visibleSelectedIds", () => {
  it("visibleSelectedIds — some ticks hidden by a filter — keeps only the visible ones", () => {
    const ids = visibleSelectedIds(["a", "b", "c", "a"], ["c", "a", "z"]);

    expect(ids).toEqual(["a", "c"]);
  });

  it("visibleSelectedIds — nothing visible — is empty", () => {
    const ids = visibleSelectedIds(["a"], []);

    expect(ids).toEqual([]);
  });
});
