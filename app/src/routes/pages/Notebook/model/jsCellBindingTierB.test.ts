import { describe, expect, it } from "vitest";

import type { ChannelSummary, SessionDetail } from "../../../../ipc/catalog";
import { gpsBudgetForWidth } from "../../../../ipc/gps";
import { generate } from "../plotForm/generate";
import { gpsKey } from "../plotForm/formats/map";
import { rasterKey } from "../plotForm/formats/spectrogram";
import type { FftParams, MapPlotProps, SpectrogramPlotProps } from "../plotForm/types";
import { NOMINAL_CELL_WIDTH_PX } from "../charts/chartType";
import { bindingFor, unresolvedChannelId } from "./jsCellBinding";

const FFT: FftParams = {
  windowSize: 1024,
  hopSize: 512,
  window: "hann",
  detrend: "mean",
  scaling: "raw_magnitude",
  averaging: "none",
};

function channel(overrides: Partial<ChannelSummary> = {}): ChannelSummary {
  return {
    channel_id: "IMU0_AccelZ",
    nominal_rate_hz: 400,
    unit: "m/s^2",
    source_kind: "imu0",
    channel_kind: "fixed-rate",
    sample_count: 40_000,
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

function mapCode(colourBy: string | null, trackUnderlay = true): string {
  const props: MapPlotProps = {
    chart: "map",
    marks: [{ mark: "line", colourBy }],
    ...(trackUnderlay ? { trackUnderlay: true as const } : {}),
  };
  return generate(props);
}

function spectrogramCode(channelId = "IMU0_AccelZ", fft: FftParams = FFT): string {
  const props: SpectrogramPlotProps = { chart: "spectrogram", mark: { channel: channelId, fft } };
  return generate(props);
}

const NO_DEFS = new Set<string>();

describe("bindingFor — the map arm", () => {
  it("bindingFor — a map cell coloured by a real channel — binds under that channel's gps key", () => {
    const detail = sessionDetail([channel({ channel_id: "Speed", unit: "m/s" })]);

    const binding = bindingFor(mapCode("Speed"), detail, NO_DEFS);

    expect(binding?.kind).toBe("map");
    expect(binding?.kind === "map" && binding.hostVarName).toBe(gpsKey("Speed"));
    expect(binding?.kind === "map" && binding.channels).toEqual(["Speed"]);
  });

  it("bindingFor — an uncoloured map cell — binds without needing any channel to resolve", () => {
    const binding = bindingFor(mapCode(null), sessionDetail([]), NO_DEFS);

    expect(binding?.kind).toBe("map");
    expect(binding?.kind === "map" && binding.channels).toEqual([]);
    expect(binding?.kind === "map" && binding.hostVarName).toBe(gpsKey(null));
  });

  it("bindingFor — a colour-by channel this session does not have — refuses to bind at all", () => {
    const binding = bindingFor(mapCode("Speed"), sessionDetail([channel()]), NO_DEFS);

    expect(binding).toBeNull();
  });

  it("bindingFor — a map cell at the default width — sizes its budget by C2 §5.3's four-per-pixel rule", () => {
    const binding = bindingFor(mapCode(null), sessionDetail([]), NO_DEFS);

    expect(binding?.kind === "map" && binding.request).toEqual({ colourBy: null, budget: gpsBudgetForWidth(NOMINAL_CELL_WIDTH_PX) });
  });

});

describe("bindingFor — the spectrogram arm", () => {
  it("bindingFor — a spectrogram cell over a real channel — binds under that channel's raster key", () => {
    const binding = bindingFor(spectrogramCode(), sessionDetail([channel()]), NO_DEFS);

    expect(binding?.kind).toBe("spectrogram");
    expect(binding?.kind === "spectrogram" && binding.hostVarName).toBe(rasterKey("IMU0_AccelZ", FFT));
  });

  it("bindingFor — a spectrogram cell — translates fft_params into C3 §3.6's wire spelling", () => {
    const binding = bindingFor(spectrogramCode(), sessionDetail([channel()]), NO_DEFS);

    expect(binding?.kind === "spectrogram" && binding.request).toMatchObject({
      params: { window_size: 1024, hop_size: 512, window: "hann", detrend: "mean", scaling: "raw_magnitude" },
    });
  });

  it("bindingFor — a spectrogram cell asking for all samples — resolves 'all' against the channel's own count", () => {
    const fft: FftParams = { ...FFT, windowSize: "all", hopSize: "all" };

    const binding = bindingFor(
      spectrogramCode("IMU0_AccelZ", fft),
      sessionDetail([channel({ sample_count: 2048 })]),
      NO_DEFS
    );

    expect(binding?.kind === "spectrogram" && binding.request).toMatchObject({ params: { window_size: 2048, hop_size: 2048 } });
  });

  it("bindingFor — a channel with fewer than two samples — refuses before any fetch", () => {
    const binding = bindingFor(spectrogramCode(), sessionDetail([channel({ sample_count: 1 })]), NO_DEFS);

    expect(binding?.kind === "spectrogram" && binding.unrequestable).toBe("This channel has too few samples for a spectrogram.");
  });

  it("bindingFor — a window size over the bin cap — refuses before any fetch", () => {
    const fft: FftParams = { ...FFT, windowSize: 1_048_576 };

    const binding = bindingFor(spectrogramCode("IMU0_AccelZ", fft), sessionDetail([channel()]), NO_DEFS);

    expect(binding?.kind === "spectrogram" && binding.unrequestable).toContain("reduce the window size");
  });

  it("bindingFor — a spectrogram channel this session does not have — refuses to bind at all", () => {
    const binding = bindingFor(spectrogramCode("missing"), sessionDetail([channel()]), NO_DEFS);

    expect(binding).toBeNull();
  });
});

describe("unresolvedChannelId — the tier B arms", () => {
  it("unresolvedChannelId — a map cell's missing colour channel — names it", () => {
    expect(unresolvedChannelId(mapCode("Speed"), sessionDetail([channel()]), NO_DEFS)).toBe("Speed");
  });

  it("unresolvedChannelId — an uncoloured map cell — names nothing, there being no channel to miss", () => {
    expect(unresolvedChannelId(mapCode(null), sessionDetail([]), NO_DEFS)).toBeNull();
  });

  it("unresolvedChannelId — a spectrogram cell's missing channel — names it", () => {
    expect(unresolvedChannelId(spectrogramCode("missing"), sessionDetail([channel()]), NO_DEFS)).toBe("missing");
  });

  it("unresolvedChannelId — a map cell's colour channel that does resolve — names nothing", () => {
    const detail = sessionDetail([channel({ channel_id: "Speed" })]);

    expect(unresolvedChannelId(mapCode("Speed"), detail, NO_DEFS)).toBeNull();
  });

  it("unresolvedChannelId — a map cell's colour channel is never resolved against definitions — names it even so", () => {
    const detail = sessionDetail([channel()]);

    expect(unresolvedChannelId(mapCode("Speed"), detail, new Set(["Speed"]))).toBe("Speed");
  });
});
