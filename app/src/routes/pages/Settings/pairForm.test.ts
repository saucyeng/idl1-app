import { describe, expect, it } from "vitest";

import {
  deviceToPair,
  formatMmSs,
  pairButtonLabel,
  pairingCodeState,
  pairingCodeStatusText,
  showCodeButtonLabel,
} from "./pairForm";

describe("deviceToPair", () => {
  const [phone, laptop] = ["phone", "laptop"].map((id) => ({ peer_id: id, name: id, protocol_version: 1 }));

  it("deviceToPair — only one nearby and none picked — that one", () => {
    // Act
    const device = deviceToPair([phone!], null);

    // Assert
    expect(device).toBe(phone);
  });

  it("deviceToPair — two nearby — the picked one, or none until one is", () => {
    // Act
    const [picked, unpicked, gone] = ["laptop", null, "tablet"].map((id) => deviceToPair([phone!, laptop!], id));

    // Assert
    expect([picked, unpicked, gone]).toEqual([laptop, undefined, undefined]);
  });
});

describe("pairButtonLabel", () => {
  it("pairButtonLabel — not pairing — Pair", () => {
    // Act
    const label = pairButtonLabel(false);

    // Assert
    expect(label).toBe("Pair");
  });

  it("pairButtonLabel — pairing in flight — Pairing…", () => {
    // Act
    const label = pairButtonLabel(true);

    // Assert
    expect(label).toBe("Pairing…");
  });
});

describe("pairingCodeState", () => {
  it("pairingCodeState — no code yet — none", () => {
    // Act
    const state = pairingCodeState(null, 1_000);

    // Assert
    expect(state).toEqual({ kind: "none" });
  });

  it("pairingCodeState — freshly minted with the full 120 s remaining — valid at 120 s", () => {
    // Arrange
    const code = { code: "123456", expires_at_ms: 121_000 };

    // Act
    const state = pairingCodeState(code, 1_000);

    // Assert
    expect(state).toEqual({ kind: "valid", secondsRemaining: 120 });
  });

  it("pairingCodeState — 5 s left — valid at 5 s (near-expiry)", () => {
    // Arrange
    const code = { code: "123456", expires_at_ms: 6_000 };

    // Act
    const state = pairingCodeState(code, 1_000);

    // Assert
    expect(state).toEqual({ kind: "valid", secondsRemaining: 5 });
  });

  it("pairingCodeState — now equal to expires_at_ms — expired", () => {
    // Arrange
    const code = { code: "123456", expires_at_ms: 1_000 };

    // Act
    const state = pairingCodeState(code, 1_000);

    // Assert
    expect(state).toEqual({ kind: "expired" });
  });

  it("pairingCodeState — now past expires_at_ms — expired", () => {
    // Arrange
    const code = { code: "123456", expires_at_ms: 1_000 };

    // Act
    const state = pairingCodeState(code, 5_000);

    // Assert
    expect(state).toEqual({ kind: "expired" });
  });
});

describe("formatMmSs", () => {
  it("formatMmSs — 120 seconds — 2:00", () => {
    // Act
    const text = formatMmSs(120);

    // Assert
    expect(text).toBe("2:00");
  });

  it("formatMmSs — 5 seconds — 0:05", () => {
    // Act
    const text = formatMmSs(5);

    // Assert
    expect(text).toBe("0:05");
  });

  it("formatMmSs — 65 seconds — 1:05", () => {
    // Act
    const text = formatMmSs(65);

    // Assert
    expect(text).toBe("1:05");
  });
});

describe("pairingCodeStatusText", () => {
  it("pairingCodeStatusText — no code yet — null", () => {
    // Act
    const text = pairingCodeStatusText({ kind: "none" });

    // Assert
    expect(text).toBeNull();
  });

  it("pairingCodeStatusText — valid with time left — states the countdown", () => {
    // Act
    const text = pairingCodeStatusText({ kind: "valid", secondsRemaining: 90 });

    // Assert
    expect(text).toBe("Expires in 1:30");
  });

  it("pairingCodeStatusText — expired — states it plainly", () => {
    // Act
    const text = pairingCodeStatusText({ kind: "expired" });

    // Assert
    expect(text).toBe("Code expired.");
  });
});

describe("showCodeButtonLabel", () => {
  it("showCodeButtonLabel — no code yet — Show my code", () => {
    // Act
    const label = showCodeButtonLabel({ kind: "none" });

    // Assert
    expect(label).toBe("Show my code");
  });

  it("showCodeButtonLabel — a valid code showing — Show my code", () => {
    // Act
    const label = showCodeButtonLabel({ kind: "valid", secondsRemaining: 90 });

    // Assert
    expect(label).toBe("Show my code");
  });

  it("showCodeButtonLabel — the code has expired — Get a new code", () => {
    // Act
    const label = showCodeButtonLabel({ kind: "expired" });

    // Assert
    expect(label).toBe("Get a new code");
  });
});
