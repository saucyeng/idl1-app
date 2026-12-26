import { describe, expect, it } from "vitest";

import { fftFormat } from "../plotForm/formats/fft";
import { extractCalls, extractChannelCalls } from "./jsCellCalls";

const spectrum = fftFormat.dataCall!;

describe("extractChannelCalls", () => {
  it("extractChannelCalls — a bare channel() call with no surrounding form — extracts it", () => {
    // Act
    const calls = extractChannelCalls('const data = channel("fork_velocity");');

    // Assert
    expect(calls).toEqual([{ channel: "fork_velocity", lap: null, range: null }]);
  });

  it("extractChannelCalls — a channel() call with a { lap } option — extracts the lap number", () => {
    // Act
    const calls = extractChannelCalls('channel("fork_velocity", { lap: 3 })');

    // Assert
    expect(calls).toEqual([{ channel: "fork_velocity", lap: 3, range: null }]);
  });

  it("extractChannelCalls — two distinct calls anywhere in the source — extracts both, in order", () => {
    // Act
    const calls = extractChannelCalls('const a = channel("fork_velocity");\nconst b = channel("rear_wheel_speed");');

    // Assert
    expect(calls).toEqual([
      { channel: "fork_velocity", lap: null, range: null },
      { channel: "rear_wheel_speed", lap: null, range: null },
    ]);
  });

  it("extractChannelCalls — a call named inside a // line comment — is not extracted", () => {
    // Act
    const calls = extractChannelCalls('// channel("fork_velocity")\nconst x = 1;');

    // Assert
    expect(calls).toEqual([]);
  });

  it("extractChannelCalls — a call named inside a block comment — is not extracted", () => {
    // Act
    const calls = extractChannelCalls('/* channel("fork_velocity") */\nconst x = 1;');

    // Assert
    expect(calls).toEqual([]);
  });

  it("extractChannelCalls — a call named inside a string literal — is not extracted", () => {
    // Act
    const calls = extractChannelCalls('const label = \'channel("fork_velocity")\';');

    // Assert
    expect(calls).toEqual([]);
  });

  it("extractChannelCalls — a .channel(...) property access — is not extracted", () => {
    // Act
    const calls = extractChannelCalls('someObject.channel("fork_velocity");');

    // Assert
    expect(calls).toEqual([]);
  });

  it("extractChannelCalls — an identifier merely ending in \"channel\" — is not extracted", () => {
    // Act
    const calls = extractChannelCalls('mychannel("fork_velocity");');

    // Assert
    expect(calls).toEqual([]);
  });

  it("extractChannelCalls — a call whose argument isn't a string literal — is not extracted", () => {
    // Act
    const calls = extractChannelCalls("channel(someVariable);");

    // Assert
    expect(calls).toEqual([]);
  });

  it("extractChannelCalls — no channel() calls at all — returns an empty array", () => {
    // Act
    const calls = extractChannelCalls("const x = 1;\nreturn x + 1;");

    // Assert
    expect(calls).toEqual([]);
  });
});

describe("extractCalls", () => {
  it("extractCalls — a bare spectrum() call with no surrounding form — extracts its channel and fft params", () => {
    // Arrange
    const code =
      'const s = spectrum("fork_velocity", { windowSize: 1024, hopSize: 512, window: "hann", detrend: "mean", scaling: "raw_magnitude", averaging: "mean" });';

    // Act
    const calls = extractCalls(code, spectrum);

    // Assert
    expect(calls).toEqual([
      ["fork_velocity", { windowSize: 1024, hopSize: 512, window: "hann", detrend: "mean", scaling: "raw_magnitude", averaging: "mean" }],
    ]);
  });

  it("extractCalls — a call missing a required fft_params key — is not extracted", () => {
    // Arrange
    const code = 'spectrum("fork_velocity", { windowSize: 1024, hopSize: 512, window: "hann", detrend: "mean", scaling: "raw_magnitude" });';

    // Act
    const calls = extractCalls(code, spectrum);

    // Assert
    expect(calls).toEqual([]);
  });

  it("extractCalls — no spectrum() calls at all — returns an empty array", () => {
    // Act
    const calls = extractCalls('const data = channel("fork_velocity");', spectrum);

    // Assert
    expect(calls).toEqual([]);
  });

  it("extractCalls — a call that never closes — is skipped, and a later call is still found", () => {
    // Act
    const calls = extractChannelCalls('spectrum("a", (; channel("b")');

    // Assert
    expect(calls.map((c) => c.channel)).toEqual(["b"]);
  });

  it("extractCalls — a parenthesis inside a string or comment — doesn't end the call", () => {
    // Act
    const calls = extractChannelCalls('channel("a)b") /* ) */ + channel("c")');

    // Assert
    expect(calls.map((c) => c.channel)).toEqual(["a)b", "c"]);
  });
});
