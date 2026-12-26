import { describe, expect, it } from "vitest";

import type { SessionDetail } from "../../../../ipc/catalog";
import type { SelectionWindow } from "../../../../state/selection";
import { bindWindows, notebookWindows } from "./notebookWindow";

const PRIMARY: SelectionWindow = { sessionId: "primary", span: { kind: "session" }, colour: "--chart-1" };
const SIBLING: SelectionWindow = { sessionId: "sibling", span: { kind: "session" }, colour: "--chart-2" };
const DETAIL = { session_id: "s", venue_name: "Whistler", timestamp_utc_ms: 0, laps: [], channels: [] } as unknown as SessionDetail;
const BOTH_LOADED = new Map([["primary::session", DETAIL], ["sibling::session", DETAIL]]);

describe("notebookWindows", () => {
  it("notebookWindows — a session still loading — has no detail or span, and says so in its label", () => {
    // Act
    const [window] = notebookWindows([PRIMARY], new Map(), new Map());

    // Assert
    expect(window).toMatchObject({ key: "primary::session", detail: null, span: null, descriptor: { sessionId: "primary", label: "(none)" } });
  });

  it("notebookWindows — a loaded session — is labelled by its venue and spans its recording", () => {
    // Act
    const [window] = notebookWindows([PRIMARY], BOTH_LOADED, new Map([["primary::session", 5_000_000]]));

    // Assert
    expect(window.descriptor.label).toBe("Whistler");
    expect(window.span).toEqual({ startUs: 0, endUs: 5_000_000 });
  });
});

describe("bindWindows", () => {
  it("bindWindows — a second window whose length isn't known yet — is left out until it is", () => {
    // Arrange
    const early = notebookWindows([PRIMARY, SIBLING], BOTH_LOADED, new Map([["primary::session", 1_000_000]]));
    const late = notebookWindows([PRIMARY, SIBLING], BOTH_LOADED, new Map([["primary::session", 1_000_000], ["sibling::session", 2_000_000]]));

    // Act / Assert
    expect(bindWindows(early).map((w) => w.window.session_id)).toEqual(["primary"]);
    expect(bindWindows(late).map((w) => w.window.session_id)).toEqual(["primary", "sibling"]);
  });

  it("bindWindows — the primary's place unknown — gives none, since the rest are relative to it", () => {
    // Arrange
    const windows = notebookWindows([PRIMARY, SIBLING], BOTH_LOADED, new Map([["sibling::session", 2_000_000]]));

    // Act / Assert
    expect(bindWindows(windows)).toEqual([]);
  });
});
