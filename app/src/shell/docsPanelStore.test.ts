import { beforeEach, describe, expect, it } from "vitest";

import { closeDocs, docsPanel, openDocs, toggleDocs } from "./docsPanelStore";

beforeEach(() => {
  docsPanel.set({ open: false, doc: "workbook", anchor: null, nonce: 0 });
});

describe("openDocs", () => {
  it("openDocs — with an anchor — the panel opens carrying it", () => {
    // Arrange / Act
    openDocs("welch");

    // Assert
    expect(docsPanel.get()).toMatchObject({ open: true, anchor: "welch", doc: "workbook" });
  });

  it("openDocs — with no doc argument — defaults to the workbook reference", () => {
    // Arrange / Act
    openDocs();

    // Assert
    expect(docsPanel.get().doc).toBe("workbook");
  });

  it("openDocs — with doc \"cli\" — opens the CLI reference", () => {
    // Arrange / Act
    openDocs(null, "cli");

    // Assert
    expect(docsPanel.get()).toMatchObject({ open: true, doc: "cli" });
  });

  it("openDocs — the same anchor twice — the nonce advances so the second request still scrolls", () => {
    // Arrange
    openDocs("welch");
    const first = docsPanel.get().nonce;

    // Act
    openDocs("welch");

    // Assert
    expect(docsPanel.get().nonce).toBeGreaterThan(first);
  });
});

describe("closeDocs", () => {
  it("closeDocs — after opening at an anchor — the panel closes but keeps where the reader was", () => {
    // Arrange
    openDocs("welch");

    // Act
    closeDocs();

    // Assert
    expect(docsPanel.get()).toMatchObject({ open: false, anchor: "welch" });
  });
});

describe("toggleDocs", () => {
  it("toggleDocs — with no anchor while closed — opens", () => {
    // Arrange / Act
    toggleDocs();

    // Assert
    expect(docsPanel.get().open).toBe(true);
  });

  it("toggleDocs — with no anchor while open — closes", () => {
    // Arrange
    openDocs();

    // Act
    toggleDocs();

    // Assert
    expect(docsPanel.get().open).toBe(false);
  });

  it("toggleDocs — with an anchor while open — stays open and moves to the anchor", () => {
    // Arrange
    openDocs("alpha");

    // Act
    toggleDocs("beta");

    // Assert — F1 on a second function must not close the panel the reader
    // is using.
    expect(docsPanel.get()).toMatchObject({ open: true, anchor: "beta" });
  });

  it("toggleDocs — open on \"workbook\", asked for \"cli\" with no anchor — switches rather than closing", () => {
    // Arrange
    openDocs(null, "workbook");

    // Act
    toggleDocs(null, "cli");

    // Assert — `help.cliReference` while the panel is already open on the
    // workbook reference must open the CLI reference, not close the panel.
    expect(docsPanel.get()).toMatchObject({ open: true, doc: "cli" });
  });

  it("toggleDocs — open on \"cli\" with no anchor, asked for \"cli\" again — closes", () => {
    // Arrange
    openDocs(null, "cli");

    // Act
    toggleDocs(null, "cli");

    // Assert
    expect(docsPanel.get().open).toBe(false);
  });
});
