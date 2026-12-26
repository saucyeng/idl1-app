import { describe, expect, it } from "vitest";

import { MAX_HISTOGRAM_BINS } from "../../../../ipc/histogram";
import type { ChannelSummary, SessionDetail } from "../../../../ipc/catalog";
import { generate } from "../plotForm/generate";
import { histogramKey } from "../plotForm/formats/histogram";
import type { HistogramParams, HistogramPlotProps } from "../plotForm/types";
import { bindingFor, unresolvedChannelId } from "./jsCellBinding";

const PARAMS: HistogramParams = { binMode: "count", binValue: 64, symmetric: true, normalise: "fraction" };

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
  } as unknown as SessionDetail;
}

function code(params: HistogramParams = PARAMS, channelId = "fork_velocity"): string {
  const props: HistogramPlotProps = { chart: "histogram", mark: { channel: channelId, histogram: params } };
  return generate(props);
}

const DETAIL = sessionDetail([channel()]);
const NO_DEFS: ReadonlySet<string> = new Set();

describe("bindingFor — histogram cell", () => {
  it("bindingFor — a histogram cell over a session channel — binds the histogram arm with the wire params", () => {
    // Act
    const binding = bindingFor(code(), DETAIL, NO_DEFS);

    // Assert
    expect(binding?.kind).toBe("histogram");
    if (binding?.kind === "histogram") {
      expect(binding.channels).toEqual(["fork_velocity"]);
      expect(binding.request).toEqual({
        channel: "fork_velocity",
        params: { bin_mode: "count", bin_value: 64, symmetric: true, normalise: "fraction" },
        unit: { state: "known", text: "m/s" },
      });
      expect(binding.hostVarName).toBe(histogramKey("fork_velocity", PARAMS));
      expect(binding.unrequestable).toBeNull();
    }
  });

  it("bindingFor — a histogram cell naming a channel this session lacks — is null, never a fetch", () => {
    // Act
    const binding = bindingFor(code(PARAMS, "not_a_channel"), DETAIL, NO_DEFS);

    // Assert
    expect(binding).toBeNull();
  });

  it("bindingFor — a histogram cell naming a workbook definition — is null (fetch_histogram takes a session channel)", () => {
    // Act — the name resolves as a definition for a *time* cell, but a
    // histogram slices `data.parquet`, which a definition has no column in.
    const binding = bindingFor(code(PARAMS, "my_def"), DETAIL, new Set(["my_def"]));

    // Assert
    expect(binding).toBeNull();
  });

  it("bindingFor — a bin count over the cap — is unrequestable with its reason, not a fetch", () => {
    // Act
    const binding = bindingFor(
      code({ ...PARAMS, binValue: MAX_HISTOGRAM_BINS + 1 }),
      DETAIL,
      NO_DEFS
    );

    // Assert
    expect(binding?.kind).toBe("histogram");
    if (binding?.kind === "histogram") {
      expect(binding.unrequestable).toContain(String(MAX_HISTOGRAM_BINS));
    }
  });

  it("bindingFor — a non-integer bin count — is unrequestable, never silently rounded", () => {
    // Act
    const binding = bindingFor(code({ ...PARAMS, binValue: 10.5 }), DETAIL, NO_DEFS);

    // Assert
    if (binding?.kind === "histogram") {
      expect(binding.unrequestable).not.toBeNull();
      expect(binding.request).toMatchObject({ params: { bin_value: 10.5 } });
    }
  });

  it("bindingFor — a non-positive bin width — is unrequestable with its own reason", () => {
    // Act
    const binding = bindingFor(code({ ...PARAMS, binMode: "width", binValue: -1 }), DETAIL, NO_DEFS);

    // Assert
    if (binding?.kind === "histogram") {
      expect(binding.unrequestable).toBe("Bin width must be greater than zero.");
    }
  });

  it("bindingFor — a fractional bin width — is requestable (only \"count\" mode requires an integer)", () => {
    // Act
    const binding = bindingFor(code({ ...PARAMS, binMode: "width", binValue: 0.25 }), DETAIL, NO_DEFS);

    // Assert
    if (binding?.kind === "histogram") {
      expect(binding.unrequestable).toBeNull();
    }
  });

  it("bindingFor — a cell making both a histogram() and a channel() call — binds the histogram arm", () => {
    // Arrange — a hand-written cell outside the grammar; the histogram call wins, mirroring the spectrum arm's
    // precedence over channel calls.
    const hand = `${code()}\n// also mentions channel("fork_velocity")`;

    // Act
    const binding = bindingFor(hand, DETAIL, NO_DEFS);

    // Assert
    expect(binding?.kind).toBe("histogram");
  });
});

describe("unresolvedChannelId — histogram cell", () => {
  it("unresolvedChannelId — a histogram cell naming a missing channel — names it", () => {
    // Assert
    expect(unresolvedChannelId(code(PARAMS, "nope"), DETAIL, NO_DEFS)).toBe("nope");
  });

  it("unresolvedChannelId — a histogram cell naming a definition — still names it (never a session channel)", () => {
    // Assert
    expect(unresolvedChannelId(code(PARAMS, "my_def"), DETAIL, new Set(["my_def"]))).toBe("my_def");
  });

  it("unresolvedChannelId — a histogram cell over a real channel — is null", () => {
    // Assert
    expect(unresolvedChannelId(code(), DETAIL, NO_DEFS)).toBeNull();
  });
});
