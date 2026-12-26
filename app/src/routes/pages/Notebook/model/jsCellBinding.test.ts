import { describe, expect, it } from "vitest";

import type { ChannelSummary, SessionDetail } from "../../../../ipc/catalog";
import type { SpectrogramParams } from "../../../../ipc/rasters";
import { bindingFor, bindingIdentity, unresolvedChannelId, type JsCellBinding, type TimeCellBinding } from "./jsCellBinding";

function channel(overrides: Partial<ChannelSummary> = {}): ChannelSummary {
  return {
    channel_id: "fork_velocity",
    nominal_rate_hz: 200,
    unit: "m/s",
    source_kind: "imu0",
    channel_kind: "fixed-rate",
    sample_count: 20_000,
    ...overrides,
  };
}

/** One lap of a fixture session, `start`..`end` session seconds. */
function lapDetail(lapNumber: number, start: number, end: number): SessionDetail["laps"][number] {
  return {
    lap_number: lapNumber,
    start_timestamp_ms: start * 1000,
    end_timestamp_ms: end * 1000,
    raw_elapsed_ms: (end - start) * 1000,
    lap_time_ms: (end - start) * 1000,
    start_time_secs: start,
    end_time_secs: end,
  } as SessionDetail["laps"][number];
}

function sessionDetail(channels: ChannelSummary[]): SessionDetail {
  return {
    session_id: "session-a",
    device_id: null,
    timestamp_utc_ms: 0,
    config_checksum: null,
    source_format: "idl0",
    blob_sha256: "a".repeat(64),
    channels,
    rider: "",
    bike: "",
    bike_comment: "",
    venue_name: "",
    event_name: "",
    event_session: "",
    short_comment: "",
    long_comment: "",
    tag: "",
    bike_profile_snapshot: null,
    laps: [],
    track_visits: [],
    reference_lap_number: null,
    ignored_lap_numbers: [],
    main_lap_number: null,
    overlay_lap_key: null,
    starred_lap_number: null,
    track_visits_library_hash: null,
  };
}

/** Empty by default -- most cases here don't involve a workbook definition. */
const noDefinitions: ReadonlySet<string> = new Set();

/** Narrows a binding to its time arm for assertions -- every fixture in
 *  this file below the FFT describe block is a time cell. */
function asTime(binding: JsCellBinding | null): TimeCellBinding {
  if (binding === null || binding.kind !== "time") throw new Error("expected a time binding");
  return binding;
}

const oneMarkCode = [
  "Plot.plot({",
  "  marks: [",
  '    Plot.lineY(channel("fork_velocity"), { x: "t", y: "v" })',
  "  ]",
  "})",
].join("\n");

const twoDistinctChannelsCode = [
  "Plot.plot({",
  "  marks: [",
  '    Plot.lineY(channel("fork_velocity"), { x: "t", y: "v" }),',
  '    Plot.lineY(channel("rear_wheel_speed"), { x: "t", y: "v" })',
  "  ]",
  "})",
].join("\n");

const twoMarksSameChannelCode = [
  "Plot.plot({",
  "  marks: [",
  '    Plot.lineY(channel("fork_velocity"), { x: "t", y: "v" }),',
  '    Plot.dot(channel("fork_velocity"), { x: "t", y: "v" })',
  "  ]",
  "})",
].join("\n");

const definitionMarkCode = [
  "Plot.plot({",
  "  marks: [",
  '    Plot.lineY(channel("avg_speed"), { x: "t", y: "v" })',
  "  ]",
  "})",
].join("\n");

const mixedMarkCode = [
  "Plot.plot({",
  "  marks: [",
  '    Plot.lineY(channel("fork_velocity"), { x: "t", y: "v" }),',
  '    Plot.lineY(channel("avg_speed"), { x: "t", y: "v" })',
  "  ]",
  "})",
].join("\n");

const twoDefinitionsCode = [
  "Plot.plot({",
  "  marks: [",
  '    Plot.lineY(channel("avg_speed"), { x: "t", y: "v" }),',
  '    Plot.lineY(channel("max_speed"), { x: "t", y: "v" })',
  "  ]",
  "})",
].join("\n");

const customCode = "const x = 1;\nreturn x + 1;";

describe("bindingFor", () => {
  it("bindingFor — form-generated code, one mark, known channel — a non-null binding with one channels entry", () => {
    const detail = sessionDetail([channel()]);

    const binding = bindingFor(oneMarkCode, detail, noDefinitions);

    expect(binding).not.toBeNull();
    expect(asTime(binding).channels).toEqual([{ channelId: "fork_velocity", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "fork_velocity", fixedSpan: null, unit: { state: "known", text: "m/s" } }]);
    expect(asTime(binding).mountedChannelId).toBe("fork_velocity");
  });

  it("bindingFor — form-generated code, multiple marks on distinct channels — one channels entry per distinct channel", () => {
    const detail = sessionDetail([channel(), channel({ channel_id: "rear_wheel_speed", nominal_rate_hz: 50 })]);

    const binding = bindingFor(twoDistinctChannelsCode, detail, noDefinitions);

    expect(asTime(binding).channels).toEqual([
      { channelId: "fork_velocity", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "fork_velocity", fixedSpan: null, unit: { state: "known", text: "m/s" } },
      { channelId: "rear_wheel_speed", source: "session", sampleRateHz: 50, sampleCount: 20_000, hostKey: "rear_wheel_speed", fixedSpan: null, unit: { state: "known", text: "m/s" } },
    ]);
  });

  it("bindingFor — two marks on the same channel — exactly one channels entry for it, not two", () => {
    const detail = sessionDetail([channel()]);

    const binding = bindingFor(twoMarksSameChannelCode, detail, noDefinitions);

    expect(asTime(binding).channels).toHaveLength(1);
    expect(asTime(binding).channels).toEqual([{ channelId: "fork_velocity", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "fork_velocity", fixedSpan: null, unit: { state: "known", text: "m/s" } }]);
  });

  it("bindingFor — custom code — returns null", () => {
    const detail = sessionDetail([channel()]);

    const binding = bindingFor(customCode, detail, noDefinitions);

    expect(binding).toBeNull();
  });

  it("bindingFor — a mark's channel not present in sessionDetail.channels or definitionNames — returns null", () => {
    const detail = sessionDetail([channel({ channel_id: "unrelated_channel" })]);

    const binding = bindingFor(oneMarkCode, detail, noDefinitions);

    expect(binding).toBeNull();
  });

  it("bindingFor — sessionDetail is null — returns null for every cell, form-generated or not", () => {
    const boundFormGenerated = bindingFor(oneMarkCode, null, noDefinitions);
    const boundCustom = bindingFor(customCode, null, noDefinitions);

    expect(boundFormGenerated).toBeNull();
    expect(boundCustom).toBeNull();
  });


  it("bindingFor — a mark naming a workbook definition — one channels entry with source \"definition\" and no mounted channel", () => {
    const detail = sessionDetail([channel()]);
    const definitionNames = new Set(["avg_speed"]);

    const binding = bindingFor(definitionMarkCode, detail, definitionNames);

    expect(asTime(binding).channels).toEqual([{ channelId: "avg_speed", source: "definition", sampleRateHz: 0, sampleCount: 0, hostKey: "avg_speed", fixedSpan: null, unit: { state: "unknown", reason: "not evaluated yet" } }]);
    expect(asTime(binding).mountedChannelId).toBeNull();
  });

  it("bindingFor — a cell mixing a session channel and a definition — both resolve, the session channel is mounted", () => {
    const detail = sessionDetail([channel()]);
    const definitionNames = new Set(["avg_speed"]);

    const binding = bindingFor(mixedMarkCode, detail, definitionNames);

    expect(asTime(binding).channels).toEqual([
      { channelId: "fork_velocity", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "fork_velocity", fixedSpan: null, unit: { state: "known", text: "m/s" } },
      { channelId: "avg_speed", source: "definition", sampleRateHz: 0, sampleCount: 0, hostKey: "avg_speed", fixedSpan: null, unit: { state: "unknown", reason: "not evaluated yet" } },
    ]);
    expect(asTime(binding).mountedChannelId).toBe("fork_velocity");
  });

  it("bindingFor — a cell whose marks are all definitions — resolves with no mounted channel", () => {
    const detail = sessionDetail([channel()]);
    const definitionNames = new Set(["avg_speed", "max_speed"]);

    const binding = bindingFor(twoDefinitionsCode, detail, definitionNames);

    expect(binding).not.toBeNull();
    expect(asTime(binding).channels.map((c) => c.source)).toEqual(["definition", "definition"]);
    expect(asTime(binding).mountedChannelId).toBeNull();
  });

  it("bindingFor — session channel resolution is tried before a same-named definition — resolves as \"session\"", () => {
    const detail = sessionDetail([channel({ channel_id: "avg_speed" })]);
    const definitionNames = new Set(["avg_speed"]);

    const binding = bindingFor(definitionMarkCode, detail, definitionNames);

    expect(asTime(binding).channels).toEqual([{ channelId: "avg_speed", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "avg_speed", fixedSpan: null, unit: { state: "known", text: "m/s" } }]);
  });
});

describe("bindingIdentity", () => {
  it("bindingIdentity — two calls with the same channels — produce the same identity", () => {
    const detail = sessionDetail([channel()]);
    const a = bindingFor(oneMarkCode, detail, noDefinitions);
    const b = bindingFor(oneMarkCode, detail, noDefinitions);

    expect(bindingIdentity(asTime(a))).toBe(bindingIdentity(asTime(b)));
  });


  it("bindingIdentity — the same name resolving as a definition, then as a session channel — produces a different identity", () => {
    const detailWithoutChannel = sessionDetail([channel({ channel_id: "unrelated_channel" })]);
    const detailWithChannel = sessionDetail([channel({ channel_id: "avg_speed" })]);
    const definitionNames = new Set(["avg_speed"]);

    const asDefinition = bindingFor(definitionMarkCode, detailWithoutChannel, definitionNames);
    const asSession = bindingFor(definitionMarkCode, detailWithChannel, definitionNames);

    expect(bindingIdentity(asTime(asDefinition))).not.toBe(bindingIdentity(asTime(asSession)));
  });
});

describe("unresolvedChannelId", () => {
  it("unresolvedChannelId — custom code — returns null", () => {
    const detail = sessionDetail([channel()]);

    expect(unresolvedChannelId(customCode, detail, noDefinitions)).toBeNull();
  });

  it("unresolvedChannelId — form-generated code naming an unresolvable channel — names it", () => {
    const detail = sessionDetail([channel({ channel_id: "unrelated_channel" })]);

    expect(unresolvedChannelId(oneMarkCode, detail, noDefinitions)).toBe("fork_velocity");
  });

  it("unresolvedChannelId — every referenced channel resolves — returns null", () => {
    const detail = sessionDetail([channel()]);

    expect(unresolvedChannelId(oneMarkCode, detail, noDefinitions)).toBeNull();
  });

  it("unresolvedChannelId — a mark naming a workbook definition — is not reported as unresolved", () => {
    const detail = sessionDetail([channel()]);
    const definitionNames = new Set(["avg_speed"]);

    expect(unresolvedChannelId(definitionMarkCode, detail, definitionNames)).toBeNull();
  });
});

describe("bindingFor — hand-written code", () => {
  it("bindingFor — a Plot.plot call with an extra key — still binds", () => {
    const detail = sessionDetail([channel()]);
    const code = [
      "Plot.plot({",
      "  height: 300,",
      "  marks: [",
      '    Plot.lineY(channel("fork_velocity"), { x: "t", y: "v" })',
      "  ]",
      "})",
    ].join("\n");

    const binding = bindingFor(code, detail, noDefinitions);

    expect(asTime(binding).channels).toEqual([{ channelId: "fork_velocity", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "fork_velocity", fixedSpan: null, unit: { state: "known", text: "m/s" } }]);
  });

  it("bindingFor — a statement before the plot call — still binds", () => {
    const detail = sessionDetail([channel()]);
    const code = ['const data = channel("fork_velocity");', "Plot.plot({ marks: [Plot.lineY(data, { x: \"t\", y: \"v\" })] })"].join("\n");

    const binding = bindingFor(code, detail, noDefinitions);

    expect(asTime(binding).channels).toEqual([{ channelId: "fork_velocity", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "fork_velocity", fixedSpan: null, unit: { state: "known", text: "m/s" } }]);
  });

  it("bindingFor — a channel(...) call with a { lap } option — binds that lap's own recorded span, under a scoped key", () => {
    // Arrange — lap 3 runs 20–35 s.
    const detail = { ...sessionDetail([channel()]), laps: [lapDetail(3, 20, 35)] };
    const code = 'const data = channel("fork_velocity", { lap: 3 });\nrenderSomethingCustom(data);';

    // Act
    const binding = bindingFor(code, detail, noDefinitions);

    // Assert — fixed to the lap, and never the mounted (panned) channel.
    expect(asTime(binding).channels).toEqual([
      { channelId: "fork_velocity", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "fork_velocity@lap:3", fixedSpan: { startUs: 20_000_000, endUs: 35_000_000 }, unit: { state: "known", text: "m/s" } },
    ]);
    expect(asTime(binding).mountedChannelId).toBeNull();
  });

  it("bindingFor — a { lap } the session doesn't have — unbound, like an unknown channel", () => {
    // Act
    const binding = bindingFor('channel("fork_velocity", { lap: 9 })', sessionDetail([channel()]), noDefinitions);

    // Assert
    expect(binding).toBeNull();
  });

  it("bindingFor — the same channel unscoped and at a { from, to } range — two channels, the range fixed and keyed apart", () => {
    // Arrange
    const code = 'const a = channel("fork_velocity");\nconst b = channel("fork_velocity", { from: 12.5, to: 14 });';

    // Act
    const binding = bindingFor(code, sessionDetail([channel()]), noDefinitions);

    // Assert
    const channels = asTime(binding).channels;
    expect(channels.map((c) => c.hostKey)).toEqual(["fork_velocity", "fork_velocity@12.5..14"]);
    expect(channels[1].fixedSpan).toEqual({ startUs: 12_500_000, endUs: 14_000_000 });
    expect(asTime(binding).mountedChannelId).toBe("fork_velocity");
  });

  it("bindingFor — a channel(...) call named inside a comment — is not extracted", () => {
    const detail = sessionDetail([channel()]);
    const code = ['// channel("fork_velocity")', "Plot.plot({ marks: [] })"].join("\n");

    const binding = bindingFor(code, detail, noDefinitions);

    expect(binding).toBeNull();
  });

  it("bindingFor — a channel(...) call named inside a string literal — is not extracted", () => {
    const detail = sessionDetail([channel()]);
    const code = 'const label = \'channel("fork_velocity")\';\nPlot.plot({ marks: [] })';

    const binding = bindingFor(code, detail, noDefinitions);

    expect(binding).toBeNull();
  });

  it("bindingFor — a .channel(...) property access — is not treated as the channel_call grammar", () => {
    const detail = sessionDetail([channel()]);
    const code = 'someOtherObject.channel("fork_velocity");';

    const binding = bindingFor(code, detail, noDefinitions);

    expect(binding).toBeNull();
  });

  it("bindingFor — two hand-written channel(...) calls for distinct channels — both bind, in source order", () => {
    const detail = sessionDetail([channel(), channel({ channel_id: "rear_wheel_speed" })]);
    const code = [
      'const a = channel("fork_velocity");',
      'const b = channel("rear_wheel_speed");',
      "renderTwoSeries(a, b);",
    ].join("\n");

    const binding = bindingFor(code, detail, noDefinitions);

    expect(asTime(binding).channels).toEqual([
      { channelId: "fork_velocity", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "fork_velocity", fixedSpan: null, unit: { state: "known", text: "m/s" } },
      { channelId: "rear_wheel_speed", source: "session", sampleRateHz: 200, sampleCount: 20_000, hostKey: "rear_wheel_speed", fixedSpan: null, unit: { state: "known", text: "m/s" } },
    ]);
  });

  it("bindingFor — a hand-written spectrum(...) call — binds as an FFT cell", () => {
    const detail = sessionDetail([channel()]);
    const code = [
      "const s = spectrum(\"fork_velocity\", {",
      '  windowSize: 1024, hopSize: 512, window: "hann", detrend: "mean", scaling: "raw_magnitude", averaging: "mean"',
      "});",
      "renderMyOwnSpectrumPlot(s);",
    ].join("\n");

    const binding = bindingFor(code, detail, noDefinitions);

    expect(asFft(binding).channels).toEqual(["fork_velocity"]);
  });
});

describe("unresolvedChannelId — hand-written code", () => {
  it("unresolvedChannelId — a hand-written channel(...) call naming an unresolvable channel — names it", () => {
    const detail = sessionDetail([channel({ channel_id: "unrelated_channel" })]);
    const code = 'const data = channel("fork_velocity");\nrenderSomethingCustom(data);';

    expect(unresolvedChannelId(code, detail, noDefinitions)).toBe("fork_velocity");
  });
});

/** Narrows a binding to its FFT arm for assertions. */
function asFft(binding: JsCellBinding | null) {
  if (binding === null || binding.kind !== "fft") throw new Error("expected an FFT binding");
  return { ...binding, request: binding.request as { sampleCount: number; params: SpectrogramParams } };
}

function fftCode(channelId: string, windowSize: number | "all" = 1024, hopSize: number | "all" = 512, averaging = "mean"): string {
  return [
    "Plot.plot({",
    '  x: { type: "log" },',
    "  marks: [",
    `    Plot.lineY(spectrum(${JSON.stringify(channelId)}, { windowSize: ${JSON.stringify(windowSize)}, hopSize: ${JSON.stringify(hopSize)}, window: "hann", detrend: "mean", scaling: "raw_magnitude", averaging: ${JSON.stringify(averaging)} }), { x: "f", y: "m" })`,
    "  ]",
    "})",
  ].join("\n");
}

describe("bindingFor — FFT arm", () => {
  it("bindingFor — an FFT cell naming a real session channel — binds with kind fft", () => {
    const detail = sessionDetail([channel()]);

    const binding = bindingFor(fftCode("fork_velocity"), detail, noDefinitions);

    expect(asFft(binding).channels).toEqual(["fork_velocity"]);
    expect(asFft(binding).kind).toBe("fft");
  });

  it("bindingFor — an FFT cell with windowSize/hopSize \"all\" — resolves both to the channel's sample_count", () => {
    const detail = sessionDetail([channel({ sample_count: 12_345 })]);

    const binding = bindingFor(fftCode("fork_velocity", "all", "all", "none"), detail, noDefinitions);

    expect(asFft(binding).request.sampleCount).toBe(12_345);
    expect(asFft(binding).request.params.window_size).toBe(12_345);
    expect(asFft(binding).request.params.hop_size).toBe(12_345);
  });

  it("bindingFor — a channel with fewer than two samples — unrequestable with a note, request still built", () => {
    const detail = sessionDetail([channel({ sample_count: 1 })]);

    const binding = bindingFor(fftCode("fork_velocity"), detail, noDefinitions);

    expect(asFft(binding).unrequestable).toBe("This channel has too few samples for an FFT.");
    expect(asFft(binding).request).not.toBeNull();
  });

  it("bindingFor — a resolved window over MAX_FFT_BINS — unrequestable with a note", () => {
    const detail = sessionDetail([channel({ sample_count: 100_000 })]);

    const binding = bindingFor(fftCode("fork_velocity", 20_000, 10_000), detail, noDefinitions);

    expect(asFft(binding).unrequestable).toBe("This spectrum has more bins than the chart can draw — reduce the window size.");
  });

  it("bindingFor — a window at or under MAX_FFT_BINS with enough samples — requestable (unrequestable is null)", () => {
    const detail = sessionDetail([channel({ sample_count: 100_000 })]);

    const binding = bindingFor(fftCode("fork_velocity", 2048, 1024), detail, noDefinitions);

    expect(asFft(binding).unrequestable).toBeNull();
  });

  it("bindingFor — an FFT cell naming a channel this session doesn't have — returns null, and unresolvedChannelId names it", () => {
    const detail = sessionDetail([channel({ channel_id: "unrelated_channel" })]);

    const binding = bindingFor(fftCode("fork_velocity"), detail, noDefinitions);

    expect(binding).toBeNull();
    expect(unresolvedChannelId(fftCode("fork_velocity"), detail, noDefinitions)).toBe("fork_velocity");
  });

  it("bindingFor — a custom-code cell calling spectrum(...) outside the grammar — binds nothing", () => {
    const detail = sessionDetail([channel()]);
    const custom = 'const s = spectrum("fork_velocity", { windowSize: 1024 });\nreturn s;';

    const binding = bindingFor(custom, detail, noDefinitions);

    expect(binding).toBeNull();
  });

  it("bindingFor — hostVarName matches spectrumKey(channelId, fft) exactly", () => {
    const detail = sessionDetail([channel()]);

    const binding = asFft(bindingFor(fftCode("fork_velocity", 1024, 512, "mean"), detail, noDefinitions));

    expect(binding.hostVarName).toBe("fork_velocity | 1024 | 512 | hann | mean | raw_magnitude | mean");
  });
});
