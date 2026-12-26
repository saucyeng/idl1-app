//! Raster commands (C3 §3.6): `fetch_raster_v2` (binary pixels) and
//! `fetch_raster_meta_v2` (axis domains + colour scale, JSON) over
//! `crate::raster` spectrogram/histogram2d encoders.
//!
//! Same idiom as `commands/device.rs`/`commands/workbook.rs`: each
//! `#[tauri::command]` is a one-line wrapper over a `_via`-suffixed plain
//! function taking `data_dir: &Path` — this module's own tests exercise the
//! `_via` functions (`tauri::State`/`tauri::ipc::Response` cannot be
//! constructed outside a running app).

use std::path::Path;

use idl_rs::fft::{Averaging, Detrend, FftWindow, Scaling};
use crate::raster::{
    build_histogram2d_raster_bytes, build_spectrogram_raster_bytes, histogram2d_raster_meta,
    spectrogram_raster_meta, RasterMeta as CoreRasterMeta,
};
use idl_rs::session::ChannelSamples;

use crate::error::{IpcError, IpcErrorKind};
use crate::session_cache::SessionCache;
use crate::session_source::{resolve_window, session_dir, WindowDto};
use crate::state::DataDir;

/// `SpectrogramParams.window` (C3 §3.6) — `idl_rs::fft::FftWindow`'s three
/// tokens, snake_case on the wire.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WindowToken {
    Rectangular,
    Hann,
    Hamming,
}

impl From<WindowToken> for FftWindow {
    fn from(t: WindowToken) -> Self {
        match t {
            WindowToken::Rectangular => FftWindow::Rectangular,
            WindowToken::Hann => FftWindow::Hann,
            WindowToken::Hamming => FftWindow::Hamming,
        }
    }
}

/// `SpectrogramParams.detrend` (C3 §3.6) — `idl_rs::fft::Detrend`'s three
/// tokens, snake_case on the wire.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DetrendToken {
    None,
    Mean,
    Linear,
}

impl From<DetrendToken> for Detrend {
    fn from(t: DetrendToken) -> Self {
        match t {
            DetrendToken::None => Detrend::None,
            DetrendToken::Mean => Detrend::Mean,
            DetrendToken::Linear => Detrend::Linear,
        }
    }
}

/// `SpectrogramParams.scaling` (C3 §3.6) — the math language's three scaling
/// names (`"density"`, `"spectrum"`, `"raw_magnitude"`), one wire spelling per
/// computation. `RawMagnitude` also accepts `"magnitude"` (`#[serde(alias)]`),
/// the same un-normalised computation, because existing workbooks' `js` cells
/// embed `scaling: "magnitude"` (C2 §5.3).
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScalingToken {
    Density,
    Spectrum,
    #[serde(alias = "magnitude")]
    RawMagnitude,
}

impl From<ScalingToken> for Scaling {
    fn from(t: ScalingToken) -> Self {
        match t {
            ScalingToken::Density => Scaling::Density,
            ScalingToken::Spectrum => Scaling::Spectrum,
            ScalingToken::RawMagnitude => Scaling::Magnitude,
        }
    }
}

/// `ScalingToken`'s own wire spelling, for building
/// [`idl_rs::math::units::spectral_output_unit`]'s `scaling` argument from a
/// request's own token rather than re-deriving it from `Scaling` (which has
/// no wire vocabulary of its own — see [`ScalingToken`]'s doc comment).
fn scaling_token_wire_str(t: ScalingToken) -> &'static str {
    match t {
        ScalingToken::Density => "density",
        ScalingToken::Spectrum => "spectrum",
        ScalingToken::RawMagnitude => "raw_magnitude",
    }
}

/// `fetch_fft_v2`'s `averaging` argument (C3 §3.6) — `idl_rs::fft::Averaging`'s
/// four tokens, snake_case on the wire.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AveragingToken {
    None,
    Mean,
    Median,
    Max,
}

impl From<AveragingToken> for Averaging {
    fn from(t: AveragingToken) -> Self {
        match t {
            AveragingToken::None => Averaging::None,
            AveragingToken::Mean => Averaging::Mean,
            AveragingToken::Median => Averaging::Median,
            AveragingToken::Max => Averaging::Max,
        }
    }
}

/// `fetch_raster_v2`/`fetch_raster_meta_v2`'s `params` when `kind == "spectrogram"`
/// (C3 §3.6). `window_size`/`hop_size` are in **samples**.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct SpectrogramParams {
    /// `nperseg`, samples per FFT segment.
    pub window_size: u32,
    /// Samples between segment starts. `idl_rs::fft`'s own parameter is
    /// `noverlap`, converted as `window_size - hop_size`.
    pub hop_size: u32,
    pub window: WindowToken,
    pub detrend: DetrendToken,
    pub scaling: ScalingToken,
}

/// `fetch_raster_v2`/`fetch_raster_meta_v2`'s `params` when `kind == "histogram2d"`
/// (C3 §3.6). `x_bins`/`y_bins` must equal the command's own `width`/`height` — see
/// [`fetch_raster_via`]'s doc comment for why the fields are kept anyway.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct Histogram2dParams {
    /// The second channel; the command's own `channel` argument is the X channel.
    pub y_channel: String,
    pub x_bins: u32,
    pub y_bins: u32,
}

/// Converts `SpectrogramParams`' `window`/`detrend`/`scaling` tokens and
/// `window_size`/`hop_size` into `idl_rs::fft`'s own engine types plus a
/// `noverlap` sample count, rejecting `window_size == 0`, `hop_size == 0`,
/// and `hop_size > window_size` before any engine call (a channel with too
/// few samples to honour the request is the engine's own business — this
/// only rejects requests the engine cannot even be asked to run).
fn resolve_spectrogram_params(p: &SpectrogramParams) -> Result<(FftWindow, Detrend, Scaling, usize, usize), IpcError> {
    if p.window_size == 0 {
        return Err(IpcError::new(IpcErrorKind::InvalidArgument, "window_size must be nonzero"));
    }
    if p.hop_size == 0 {
        return Err(IpcError::new(IpcErrorKind::InvalidArgument, "hop_size must be nonzero"));
    }
    if p.hop_size > p.window_size {
        return Err(IpcError::with_detail(
            IpcErrorKind::InvalidArgument,
            format!("hop_size ({}) must not exceed window_size ({})", p.hop_size, p.window_size),
            serde_json::json!({ "hop_size": p.hop_size, "window_size": p.window_size }),
        ));
    }
    let noverlap = (p.window_size - p.hop_size) as usize;
    Ok((p.window.into(), p.detrend.into(), p.scaling.into(), p.window_size as usize, noverlap))
}

/// Deserialises `params` into [`SpectrogramParams`], mapping a bad shape to
/// `invalid_argument` with serde's own message in `detail` — deliberately
/// not an `#[serde(untagged)]` enum over both param shapes (an untagged
/// enum would turn a typo in one field into a silent match against the
/// *other* shape).
fn parse_spectrogram_params(params: &serde_json::Value) -> Result<SpectrogramParams, IpcError> {
    serde_json::from_value(params.clone()).map_err(|e| {
        IpcError::with_detail(
            IpcErrorKind::InvalidArgument,
            format!("invalid spectrogram params: {e}"),
            serde_json::json!({ "serde_error": e.to_string() }),
        )
    })
}

/// Deserialises `params` into [`Histogram2dParams`] — see
/// [`parse_spectrogram_params`] for why this is explicit dispatch, not an
/// untagged enum.
fn parse_histogram2d_params(params: &serde_json::Value) -> Result<Histogram2dParams, IpcError> {
    serde_json::from_value(params.clone()).map_err(|e| {
        IpcError::with_detail(
            IpcErrorKind::InvalidArgument,
            format!("invalid histogram2d params: {e}"),
            serde_json::json!({ "serde_error": e.to_string() }),
        )
    })
}

/// One channel's samples, through the session cache — the single lookup every
/// raster and FFT path in this module uses.
///
/// A raster or a spectrum is one channel's question (histogram2d's two are
/// still two named channels, not a session), so nothing here decodes a
/// whole `data.parquet`. `not_found` names an unknown session or channel;
/// `resource_exhausted` refuses a decode too large for the budget before
/// it is attempted.
fn raster_channel(
    cache: &SessionCache,
    data_dir: &Path,
    session_id: &str,
    channel: &str,
) -> Result<std::sync::Arc<ChannelSamples>, IpcError> {
    match cache.channel(&session_dir(data_dir, session_id), session_id, channel) {
        // A ride's derived channels (physics solves, a linked video's motion)
        // live in `derived/`, not `data.parquet`; spectra, spectrograms and
        // histograms read them too.
        Err(e) if e.kind == IpcErrorKind::NotFound => match idl_library::estimated::estimated_channel(data_dir, session_id, channel) {
            Some(m) => Ok(std::sync::Arc::new(ChannelSamples {
                channel_id: m.name,
                t_us: std::sync::Arc::from(m.t_us),
                t_recorded_us: None,
                nominal_rate_hz: m.rate_hz,
                column: idl_rs::session::column::RawColumn::F64(m.values),
                source_kind: "derived".to_string(),
                unit: String::new(),
                gaps: Vec::new(),
            })),
            None => Err(e),
        },
        other => other,
    }
}

/// One channel's samples over `span`, or all of them when there is no window.
///
/// The nominal rate is deliberately *not* recomputed from the slice: a window
/// narrows which samples a raster covers, not how fast they were recorded, and
/// re-deriving a rate from a short slice would make the same channel's
/// spectrogram shift frequency with the selection.
fn windowed_samples(ch: &ChannelSamples, span: Option<(f64, f64)>) -> Vec<f64> {
    match span {
        Some((t0, t1)) => ch.slice_by_time(t0, t1),
        None => ch.materialize(),
    }
}

/// Rejects `x_bins`/`y_bins` that disagree with the command's own
/// `width`/`height` — see [`fetch_raster_via`]'s doc comment.
fn check_bins_match_pixels(p: &Histogram2dParams, width: u16, height: u16) -> Result<(), IpcError> {
    if p.x_bins != width as u32 || p.y_bins != height as u32 {
        return Err(IpcError::with_detail(
            IpcErrorKind::InvalidArgument,
            "x_bins/y_bins must equal width/height: the landed histogram2d encoder builds one bin per pixel and does not rebin, so the two argument pairs must describe one grid",
            serde_json::json!({ "x_bins": p.x_bins, "y_bins": p.y_bins, "width": width, "height": height }),
        ));
    }
    Ok(())
}

/// Spectrogram axis labels (C3 §3.6's `fetch_raster_meta_v2`) — fixed strings,
/// not derived from any channel: a spectrogram's axes are always time and
/// frequency regardless of the source channel's own unit (the engine's own
/// axes, `SpectrogramResult.times_secs`/`freqs_hz`, `core/src/spectrogram.rs`).
const SPECTROGRAM_X_LABEL: &str = "time (s)";
const SPECTROGRAM_Y_LABEL: &str = "frequency (Hz)";

/// Builds a histogram2d axis label as `"<channel> (<unit>)"`, omitting the
/// parenthesised unit when `unit` is empty.
fn histogram_axis_label(channel_id: &str, unit: &str) -> String {
    if unit.is_empty() {
        channel_id.to_string()
    } else {
        format!("{channel_id} ({unit})")
    }
}

/// C3 §3.6's `RasterMeta.scale` — `vmin`/`vmax` copied verbatim from core's
/// flat `RasterMeta` (resolution-independent, scanned over the full pre-rebin
/// matrix), `kind` fixed at `"linear"` (the only colour-scale kind).
#[derive(Debug, Clone, serde::Serialize)]
pub struct RasterMetaScale {
    pub vmin: f64,
    pub vmax: f64,
    pub kind: String,
}

/// `fetch_raster_meta_v2`'s return (C3 §3.6). Nests core's flat `vmin`/`vmax`
/// inside `scale`, and fills `x_label`/`y_label` here — core has no
/// session/catalog context to derive them from (`core/src/raster.rs`
/// module doc).
#[derive(Debug, Clone, serde::Serialize)]
pub struct RasterMetaOut {
    pub x_domain: (f64, f64),
    pub y_domain: (f64, f64),
    pub x_label: String,
    pub y_label: String,
    pub scale: RasterMetaScale,
    pub transparent_zero: bool,
    /// The colour scale's unit — `Some` for a spectrogram, computed by
    /// [`idl_rs::math::units::spectral_output_unit`] from the source channel's
    /// unit and the request's scaling, the same function that infers a
    /// `math`-cell definition's unit. `None` for a histogram2d, whose colour
    /// scale is a bin count.
    pub magnitude_unit: Option<crate::commands::workbook::UnitLabel>,
    /// The colour ramp this raster's pixels were encoded with, sampled at
    /// evenly spaced `t` including both endpoints (C3 §3.6): stop `i` of `n`
    /// is the ramp at `t = i / (n - 1)`. Each stop is opaque RGBA8 `[r, g, b,
    /// a]`; the ramp's transparent non-finite case is not a stop (see
    /// `transparent_zero`). Both raster kinds encode with the same Turbo ramp
    /// (`crate::colormap`), so this is [`crate::colormap::turbo_stops`] at
    /// [`RAMP_STOP_COUNT`] for either.
    ///
    /// Carried per raster rather than by a one-time command so a legend can
    /// only ever describe the encoder that produced the pixels beside it: the
    /// app builds a CSS gradient from these stops and never reimplements
    /// Turbo in TypeScript.
    pub ramp_stops: Vec<[u8; 4]>,
}

/// How many stops `RasterMetaOut.ramp_stops` carries. C3 §3.6 requires `n >=
/// 16`; sixteen is visually continuous for a legend bar and costs ~100 bytes
/// of JSON per meta call.
const RAMP_STOP_COUNT: usize = 16;

impl RasterMetaOut {
    fn from_core(
        meta: CoreRasterMeta,
        x_label: String,
        y_label: String,
        magnitude_unit: Option<crate::commands::workbook::UnitLabel>,
    ) -> Self {
        Self {
            x_domain: meta.x_domain,
            y_domain: meta.y_domain,
            x_label,
            y_label,
            scale: RasterMetaScale { vmin: meta.vmin, vmax: meta.vmax, kind: "linear".to_string() },
            transparent_zero: meta.transparent_zero,
            magnitude_unit,
            ramp_stops: crate::colormap::turbo_stops(RAMP_STOP_COUNT),
        }
    }
}

/// Transport-agnostic core of `fetch_raster_v2`. Every validation happens
/// before any bytes are built (C3 §1's binary-transport rule): unknown
/// session/channel(s) → `not_found`; `width == 0 || height == 0`, unknown
/// `kind`, bad `params`, an event-driven channel requested for a
/// spectrogram, mismatched `x_bins`/`y_bins`, or mismatched channel lengths
/// for a histogram2d → `invalid_argument`.
///
/// **`x_bins`/`y_bins` vs `width`/`height`:** the
/// `build_histogram2d_raster_bytes` builds exactly one bin per pixel and does
/// not rebin (unlike the spectrogram path) — so the two argument pairs
/// describe one grid, and a mismatch is rejected rather than silently
/// preferring one. The fields are kept (not deleted) because bins < pixels —
/// an upsampled display of a coarse histogram — is the intended future
/// extension.
pub fn fetch_raster_via(
    cache: &SessionCache,
    data_dir: &Path,
    session_id: &str,
    window: Option<&WindowDto>,
    channel: &str,
    kind: &str,
    width: u16,
    height: u16,
    params: &serde_json::Value,
) -> Result<Vec<u8>, IpcError> {
    if width == 0 || height == 0 {
        return Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("width/height must be nonzero, got {width}x{height}")));
    }

    // The window resolves before any sample is read, so an unknown lap or a
    // bad range is `invalid_argument` rather than an empty raster. `None` is
    // the deprecated session_id form's whole-session behaviour, unchanged.
    let span = match window {
        Some(w) => Some(resolve_window(data_dir, w)?),
        None => None,
    };

    match kind {
        "spectrogram" => {
            let ch = raster_channel(cache, data_dir, session_id, channel)?;
            if ch.nominal_rate_hz == 0.0 {
                return Err(IpcError::new(
                    IpcErrorKind::InvalidArgument,
                    format!("channel '{channel}' is event-driven (nominal_rate_hz = 0); a spectrogram needs a fixed-rate channel"),
                ));
            }
            let p = parse_spectrogram_params(params)?;
            let (window, detrend, scaling, window_size, noverlap) = resolve_spectrogram_params(&p)?;
            let samples = windowed_samples(&ch, span);
            Ok(build_spectrogram_raster_bytes(&samples, ch.nominal_rate_hz, width, height, window, window_size, noverlap, detrend, scaling))
        }
        "histogram2d" => {
            let p = parse_histogram2d_params(params)?;
            check_bins_match_pixels(&p, width, height)?;
            // Both axes at once, on the decode pool: a histogram2d cannot draw
            // a pixel until it has both, so paying for them back to back buys
            // nothing.
            cache.prefetch(&session_dir(data_dir, session_id), session_id, &[channel, p.y_channel.as_str()]);
            let x_ch = raster_channel(cache, data_dir, session_id, channel)?;
            let y_ch = raster_channel(cache, data_dir, session_id, &p.y_channel)?;
            let xs = windowed_samples(&x_ch, span);
            let ys = windowed_samples(&y_ch, span);
            if xs.len() != ys.len() {
                // TODO: resampling one channel onto the other's recorded time
                // axis so mismatched-length pairs can still be histogrammed is a
                // wave-2 decision — no contract fixes it yet (C1: every channel
                // keeps its own recorded time axis).
                return Err(IpcError::with_detail(
                    IpcErrorKind::InvalidArgument,
                    format!(
                        "histogram2d requires equal-length channels: '{channel}' has {} samples, '{}' has {}",
                        xs.len(),
                        p.y_channel,
                        ys.len()
                    ),
                    serde_json::json!({
                        "x_channel": channel, "x_len": xs.len(),
                        "y_channel": p.y_channel, "y_len": ys.len(),
                    }),
                ));
            }
            Ok(build_histogram2d_raster_bytes(&xs, &ys, width, height, None, None))
        }
        other => Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("unknown raster kind '{other}'"))),
    }
}

/// Transport-agnostic core of `fetch_raster_meta_v2`. Same argument validation
/// as [`fetch_raster_via`] — see its doc comment. `vmin`/`vmax` come from the
/// meta functions, never from encoded pixel bytes; `width`/ `height` are never
/// passed into the meta functions (they take none, deliberately —
/// `core/src/raster.rs:192-206`/`:217-…`).
pub fn fetch_raster_meta_via(
    cache: &SessionCache,
    data_dir: &Path,
    session_id: &str,
    window: Option<&WindowDto>,
    channel: &str,
    kind: &str,
    width: u16,
    height: u16,
    params: &serde_json::Value,
) -> Result<RasterMetaOut, IpcError> {
    if width == 0 || height == 0 {
        return Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("width/height must be nonzero, got {width}x{height}")));
    }

    // The window resolves before any sample is read, so an unknown lap or a
    // bad range is `invalid_argument` rather than an empty raster. `None` is
    // the deprecated session_id form's whole-session behaviour, unchanged.
    let span = match window {
        Some(w) => Some(resolve_window(data_dir, w)?),
        None => None,
    };

    match kind {
        "spectrogram" => {
            let ch = raster_channel(cache, data_dir, session_id, channel)?;
            if ch.nominal_rate_hz == 0.0 {
                return Err(IpcError::new(
                    IpcErrorKind::InvalidArgument,
                    format!("channel '{channel}' is event-driven (nominal_rate_hz = 0); a spectrogram needs a fixed-rate channel"),
                ));
            }
            let p = parse_spectrogram_params(params)?;
            let (window, detrend, scaling, window_size, noverlap) = resolve_spectrogram_params(&p)?;
            let samples = windowed_samples(&ch, span);
            let meta = spectrogram_raster_meta(&samples, ch.nominal_rate_hz, window, window_size, noverlap, detrend, scaling);
            let magnitude_unit = idl_rs::math::units::spectral_output_unit(&ch.unit, scaling_token_wire_str(p.scaling));
            Ok(RasterMetaOut::from_core(
                meta,
                SPECTROGRAM_X_LABEL.to_string(),
                SPECTROGRAM_Y_LABEL.to_string(),
                Some(crate::commands::workbook::UnitLabel::from(&magnitude_unit)),
            ))
        }
        "histogram2d" => {
            let p = parse_histogram2d_params(params)?;
            check_bins_match_pixels(&p, width, height)?;
            // Both axes at once, on the decode pool: a histogram2d cannot draw
            // a pixel until it has both, so paying for them back to back buys
            // nothing.
            cache.prefetch(&session_dir(data_dir, session_id), session_id, &[channel, p.y_channel.as_str()]);
            let x_ch = raster_channel(cache, data_dir, session_id, channel)?;
            let y_ch = raster_channel(cache, data_dir, session_id, &p.y_channel)?;
            let xs = windowed_samples(&x_ch, span);
            let ys = windowed_samples(&y_ch, span);
            if xs.len() != ys.len() {
                // TODO: see fetch_raster_via — same deferred resampling decision.
                return Err(IpcError::with_detail(
                    IpcErrorKind::InvalidArgument,
                    format!(
                        "histogram2d requires equal-length channels: '{channel}' has {} samples, '{}' has {}",
                        xs.len(),
                        p.y_channel,
                        ys.len()
                    ),
                    serde_json::json!({
                        "x_channel": channel, "x_len": xs.len(),
                        "y_channel": p.y_channel, "y_len": ys.len(),
                    }),
                ));
            }
            let meta = histogram2d_raster_meta(&xs, &ys, width as usize, height as usize, None, None);
            let x_label = histogram_axis_label(channel, &x_ch.unit);
            let y_label = histogram_axis_label(&p.y_channel, &y_ch.unit);
            Ok(RasterMetaOut::from_core(meta, x_label, y_label, None))
        }
        other => Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("unknown raster kind '{other}'"))),
    }
}

/// Largest raster a `_v2` request renders (C2 §5.3's spectrogram budget).
/// Above it the request is **clamped, not refused**: a window wider than the
/// screen is a picture slightly coarser than the screen, not an error. A
/// `width` or `height` of `0` is still `invalid_argument` — zero pixels is a
/// malformed request, not a coarse one.
pub const MAX_RASTER_WIDTH: u16 = 2048;
/// See [`MAX_RASTER_WIDTH`].
pub const MAX_RASTER_HEIGHT: u16 = 1024;

/// Fetches and encodes one raster over a [`WindowDto`] rather than a whole
/// session (C3 §3.6): C2 §5.3's spectrogram cell fetches one raster per
/// selected window and facets them.
#[tauri::command(async)]
pub fn fetch_raster_v2(
    window: WindowDto,
    channel: String,
    kind: String,
    width: u16,
    height: u16,
    params: serde_json::Value,
    data_dir: tauri::State<'_, DataDir>,
    cache: tauri::State<'_, SessionCache>,
) -> Result<tauri::ipc::Response, IpcError> {
    let (w, h) = (width.min(MAX_RASTER_WIDTH), height.min(MAX_RASTER_HEIGHT));
    let bytes =
        fetch_raster_via(&cache, &data_dir.0, &window.session_id, Some(&window), &channel, &kind, w, h, &params)?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// One windowed raster's axis domains and colour scale, without decoding pixel
/// bytes (C3 §3.6). Same arguments and same clamping as [`fetch_raster_v2`].
#[tauri::command(async)]
pub fn fetch_raster_meta_v2(
    window: WindowDto,
    channel: String,
    kind: String,
    width: u16,
    height: u16,
    params: serde_json::Value,
    data_dir: tauri::State<'_, DataDir>,
    cache: tauri::State<'_, SessionCache>,
) -> Result<RasterMetaOut, IpcError> {
    let (w, h) = (width.min(MAX_RASTER_WIDTH), height.min(MAX_RASTER_HEIGHT));
    fetch_raster_meta_via(&cache, &data_dir.0, &window.session_id, Some(&window), &channel, &kind, w, h, &params)
}

/// Maps [`idl_rs::fft::FftError`] to the IPC `invalid_argument` shape. Both
/// variants are checked before `welch()` runs, so no partial or
/// `NaN`/`Infinity` bytes are ever produced on this path.
fn map_fft_error(e: idl_rs::fft::FftError) -> IpcError {
    match e {
        idl_rs::fft::FftError::NoneRequiresOneSegment { segments } => IpcError::with_detail(
            IpcErrorKind::InvalidArgument,
            format!("averaging \"none\" requires exactly one segment, got {segments}"),
            serde_json::json!({ "segments": segments }),
        ),
        idl_rs::fft::FftError::InvalidSampleRate => IpcError::new(
            IpcErrorKind::InvalidArgument,
            "channel has too few samples or duplicate timestamps to derive a sample rate",
        ),
    }
}

/// Transport-agnostic core of `fetch_fft_v2` (C3 §3.6). Resolves its span
/// through [`resolve_window`]: [`WindowDto`]'s three span kinds (`session`,
/// `lap`, `range`), where `SpanDto::Session` names "the whole recording". A
/// single-spectrum FFT consumes the time axis, so it is an *aggregation* over
/// the window, unlike a `[t]`-series definition, which stays session-wide.
///
/// Slice first, then guard: [`resolve_window`] resolves the span
/// (`no_overlap`/`invalid_range_order` for a degenerate `range`, [`unknown_lap`] for a `lap`), then
/// `ChannelSamples::slice_by_time`/`slice_t_us_by_time` slice the channel and its `t_us` to that
/// window, then `check_none_averaging_segments` and `effective_rate_hz_from_t_us` run against the
/// *sliced* window — so a window of one or two samples, including a degenerate `lap`, fails the
/// rate guard instead of reaching `welch()`.
///
/// `not_found`: unknown `session_id` (via [`raster_channel`], `session` and
/// `range` spans) or `channel`. `invalid_argument`: an unknown `lap` number, a
/// `range` [`resolve_window`] rejects, `params` that fail
/// [`resolve_spectrogram_params`]'s validation, `averaging: none` with more
/// than one segment, or a window with too few samples/duplicate timestamps to
/// derive a sample rate.
pub fn fetch_fft_v2_via(
    cache: &SessionCache,
    data_dir: &Path,
    window: &WindowDto,
    channel: &str,
    params: &SpectrogramParams,
    averaging: Averaging,
) -> Result<Vec<u8>, IpcError> {
    let ch = raster_channel(cache, data_dir, &window.session_id, channel)?;
    let (fft_window, detrend, scaling, window_size, noverlap) = resolve_spectrogram_params(params)?;
    let (t0_secs, t1_secs) = resolve_window(data_dir, window)?;
    let samples = ch.slice_by_time(t0_secs, t1_secs);
    let window_t_us = ch.slice_t_us_by_time(t0_secs, t1_secs);
    idl_rs::fft::check_none_averaging_segments(&averaging, window_size, noverlap, samples.len())
        .map_err(map_fft_error)?;
    let sample_rate_hz = idl_rs::fft::effective_rate_hz_from_t_us(&window_t_us).map_err(map_fft_error)?;
    let result = idl_rs::fft::welch(samples, sample_rate_hz, fft_window, window_size, noverlap, detrend, averaging, scaling);
    Ok(crate::fft_wire::encode_fft_idlf(&result.values, sample_rate_hz))
}

/// Fetches one channel's FFT spectrum as `IDLF` v1 bytes, resolving its span
/// through a [`WindowDto`] (C3 §3.6); see [`fetch_fft_v2_via`] for resolution
/// and error mapping.
#[tauri::command(async)]
pub fn fetch_fft_v2(
    window: WindowDto,
    channel: String,
    params: SpectrogramParams,
    averaging: AveragingToken,
    data_dir: tauri::State<'_, DataDir>,
    cache: tauri::State<'_, SessionCache>,
) -> Result<tauri::ipc::Response, IpcError> {
    let bytes = fetch_fft_v2_via(&cache, &data_dir.0, &window, &channel, &params, averaging.into())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    use idl_rs::session::{Channel, RawColumn, Session, SourceFormat, TimestampSource};
    use idl_rs::store::parquet::write_session_parquet;
    use idl_rs::store::session_json::{empty_session_json, write_session_json, LapJson};
    use uuid::Uuid;

    use crate::session_source::{load_lazy_session_handle, SpanDto};

    fn temp_root() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("idl1-bridge-rasters-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Seeds a session with `session_id` = "s1", holding a fixed-rate sine
    /// channel "Speed" and a second fixed-rate channel "Cadence" of equal
    /// length, plus an event-driven ("rate 0") channel "Lap".
    fn seed_session(root: &std::path::Path) {
        let n = 128usize;
        let fs = 64.0;
        let sine: Vec<f64> = (0..n).map(|i| (2.0 * std::f64::consts::PI * 8.0 * i as f64 / fs).sin()).collect();
        let cosine: Vec<f64> = (0..n).map(|i| (2.0 * std::f64::consts::PI * 8.0 * i as f64 / fs).cos()).collect();
        let session = Session {
            session_id: "s1".to_string(),
            device_id: None,
            timestamp_utc_ms: 0,
            timestamp_source: TimestampSource::SourceFile,
            config_checksum: None,
            source_format: SourceFormat::Fit,
            blob_sha256: "a".repeat(64),
            channels: vec![
                Channel {
                    channel_id: "Speed".to_string(),
                    t_us: (0..n).map(|i| (i as f64 * 1_000_000.0 / fs) as i64).collect(),
                    t_recorded_us: None,
                    nominal_rate_hz: fs,
                    column: RawColumn::F64(sine),
                    source_kind: "wheel".to_string(),
                    unit: "m/s".to_string(),
                    gaps: Vec::new(),
                },
                Channel {
                    channel_id: "Cadence".to_string(),
                    t_us: (0..n).map(|i| (i as f64 * 1_000_000.0 / fs) as i64).collect(),
                    t_recorded_us: None,
                    nominal_rate_hz: fs,
                    column: RawColumn::F64(cosine),
                    source_kind: "cadence".to_string(),
                    unit: "rpm".to_string(),
                    gaps: Vec::new(),
                },
                Channel {
                    channel_id: "Lap".to_string(),
                    t_us: vec![0, 1_000_000],
                    t_recorded_us: None,
                    nominal_rate_hz: 0.0,
                    column: RawColumn::F64(vec![1.0, 2.0]),
                    source_kind: "event".to_string(),
                    unit: String::new(),
                    gaps: Vec::new(),
                },
            ],
        };
        write_session_parquet(root, &session, "0.1.0").unwrap();
    }

    fn spectrogram_params_json() -> serde_json::Value {
        serde_json::json!({ "window_size": 32, "hop_size": 16, "window": "hann", "detrend": "mean", "scaling": "density" })
    }

    fn histogram2d_params_json(x_bins: u32, y_bins: u32) -> serde_json::Value {
        serde_json::json!({ "y_channel": "Cadence", "x_bins": x_bins, "y_bins": y_bins })
    }

    #[test]
    fn window_detrend_scaling_tokens_convert_to_engine_types() {
        // Arrange / Act / Assert — one representative each; conversion is total.
        assert!(matches!(FftWindow::from(WindowToken::Hann), FftWindow::Hann));
        assert!(matches!(FftWindow::from(WindowToken::Rectangular), FftWindow::Rectangular));
        assert!(matches!(FftWindow::from(WindowToken::Hamming), FftWindow::Hamming));
        assert!(matches!(Detrend::from(DetrendToken::Linear), Detrend::Linear));
        assert!(matches!(Detrend::from(DetrendToken::None), Detrend::None));
        assert!(matches!(Detrend::from(DetrendToken::Mean), Detrend::Mean));
        assert!(matches!(Scaling::from(ScalingToken::Density), Scaling::Density));
        assert!(matches!(Scaling::from(ScalingToken::Spectrum), Scaling::Spectrum));
        assert!(matches!(Scaling::from(ScalingToken::RawMagnitude), Scaling::Magnitude));
    }

    #[test]
    fn scaling_token_wire_vocabulary_is_the_language_s_three_names_and_the_old_magnitude_token_still_parses() {
        // Arrange — `density`/`spectrum`/`raw_magnitude` on the wire, plus
        // `magnitude`, an alias of `RawMagnitude` that keeps a workbook's
        // stored `js` cell (C2 §5.3) deserializing.

        // Act
        let density: ScalingToken = serde_json::from_str("\"density\"").unwrap();
        let spectrum: ScalingToken = serde_json::from_str("\"spectrum\"").unwrap();
        let raw_magnitude: ScalingToken = serde_json::from_str("\"raw_magnitude\"").unwrap();
        let legacy_magnitude: ScalingToken = serde_json::from_str("\"magnitude\"").unwrap();

        // Assert
        assert!(matches!(density, ScalingToken::Density));
        assert!(matches!(spectrum, ScalingToken::Spectrum));
        assert!(matches!(raw_magnitude, ScalingToken::RawMagnitude));
        assert!(matches!(legacy_magnitude, ScalingToken::RawMagnitude));
    }

    #[test]
    fn resolve_spectrogram_params_computes_noverlap_from_window_size_minus_hop_size() {
        // Arrange
        let p = SpectrogramParams { window_size: 64, hop_size: 16, window: WindowToken::Hann, detrend: DetrendToken::Mean, scaling: ScalingToken::Density };

        // Act
        let (_, _, _, window_size, noverlap) = resolve_spectrogram_params(&p).unwrap();

        // Assert
        assert_eq!(window_size, 64);
        assert_eq!(noverlap, 48);
    }

    #[test]
    fn resolve_spectrogram_params_hop_size_larger_than_window_size_invalid_argument() {
        // Arrange
        let p = SpectrogramParams { window_size: 16, hop_size: 32, window: WindowToken::Hann, detrend: DetrendToken::Mean, scaling: ScalingToken::Density };

        // Act
        let result = resolve_spectrogram_params(&p);

        // Assert — engine types (`FftWindow`/`Detrend`/`Scaling`) carry no
        // `Debug` impl, so this matches rather than `unwrap_err()`s.
        match result {
            Err(err) => assert_eq!(err.kind, IpcErrorKind::InvalidArgument),
            Ok(_) => panic!("expected invalid_argument, got Ok"),
        }
    }

    #[test]
    fn resolve_spectrogram_params_zero_hop_size_invalid_argument() {
        // Arrange
        let p = SpectrogramParams { window_size: 16, hop_size: 0, window: WindowToken::Hann, detrend: DetrendToken::Mean, scaling: ScalingToken::Density };

        // Act / Assert
        match resolve_spectrogram_params(&p) {
            Err(err) => assert_eq!(err.kind, IpcErrorKind::InvalidArgument),
            Ok(_) => panic!("expected invalid_argument, got Ok"),
        }
    }

    #[test]
    fn resolve_spectrogram_params_zero_window_size_invalid_argument() {
        // Arrange
        let p = SpectrogramParams { window_size: 0, hop_size: 0, window: WindowToken::Hann, detrend: DetrendToken::Mean, scaling: ScalingToken::Density };

        // Act / Assert
        match resolve_spectrogram_params(&p) {
            Err(err) => assert_eq!(err.kind, IpcErrorKind::InvalidArgument),
            Ok(_) => panic!("expected invalid_argument, got Ok"),
        }
    }

    #[test]
    fn fetch_raster_spectrogram_64x32_header_fields_and_total_length_match_c3_formula() {
        // Arrange
        let root = temp_root();
        seed_session(&root);

        // Act
        let bytes = fetch_raster_via(&SessionCache::new(), &root, "s1", None, "Speed", "spectrogram", 64, 32, &spectrogram_params_json()).unwrap();

        // Assert — C3 §3.6: 16 + width*height*4 = 16 + 64*32*4 = 8208.
        assert_eq!(bytes.len(), 8208);
        assert_eq!(&bytes[0..4], b"IDLR");
        assert_eq!(u16::from_le_bytes(bytes[4..6].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(bytes[6..8].try_into().unwrap()), 64);
        assert_eq!(u16::from_le_bytes(bytes[8..10].try_into().unwrap()), 32);
        assert_eq!(u16::from_le_bytes(bytes[10..12].try_into().unwrap()), 0);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_via_a_window_narrows_the_spectrogram_to_that_span_not_the_whole_session() {
        // Arrange — the same channel, once session-wide and once over the
        // first half of the recording.
        //
        // `seed_session` records **128 samples at 64 Hz**, so the session
        // spans 0 .. 127/64 s = 1_984_375 us, not 64 s. A half-session
        // window is therefore ~1_000_000 us; the 32_000_000 us this test
        // first asked for was sixteen times the whole recording, so the
        // "windowed" request resolved to the entire session and the two
        // domains were identical by construction. 1_000_000 us keeps 64
        // samples, which is still four window_size=32 / hop_size=16 frames.
        let root = temp_root();
        seed_session(&root);
        let window = WindowDto {
            session_id: "s1".to_string(),
            span: SpanDto::Range { t0_us: 0, t1_us: 1_000_000 },
            colour: "--chart-1".to_string(),
        };

        // Act
        let whole =
            fetch_raster_meta_via(&SessionCache::new(), &root, "s1", None, "Speed", "spectrogram", 64, 32, &spectrogram_params_json())
                .unwrap();
        let part = fetch_raster_meta_via(
            &SessionCache::new(),
            &root,
            "s1",
            Some(&window),
            "Speed",
            "spectrogram",
            64,
            32,
            &spectrogram_params_json(),
        )
        .unwrap();

        // Assert — a spectrogram of one window covers less time than the
        // session's own; without this the cell would draw the same heatmap for
        // every selected lap (C3 §3.6).
        assert!(part.x_domain.1 < whole.x_domain.1, "windowed x domain {:?} vs session {:?}", part.x_domain, whole.x_domain);
        assert_eq!(part.y_domain, whole.y_domain, "the frequency axis is a property of the rate, not the window");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_via_a_window_that_resolves_to_no_lap_is_invalid_argument_before_any_pixel() {
        // Arrange
        let root = temp_root();
        seed_session(&root);
        let window =
            WindowDto { session_id: "s1".to_string(), span: SpanDto::Lap { lap_number: 99 }, colour: "--chart-1".to_string() };

        // Act
        let err = fetch_raster_via(
            &SessionCache::new(),
            &root,
            "s1",
            Some(&window),
            "Speed",
            "spectrogram",
            64,
            32,
            &spectrogram_params_json(),
        )
        .unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_histogram2d_x_bins_y_bins_equal_width_height_well_formed_bytes() {
        // Arrange
        let root = temp_root();
        seed_session(&root);

        // Act
        let bytes = fetch_raster_via(&SessionCache::new(), &root, "s1", None, "Speed", "histogram2d", 16, 8, &histogram2d_params_json(16, 8)).unwrap();

        // Assert
        assert_eq!(bytes.len(), 16 + 16 * 8 * 4);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_histogram2d_x_bins_mismatch_invalid_argument_with_both_in_detail() {
        // Arrange
        let root = temp_root();
        seed_session(&root);

        // Act
        let err = fetch_raster_via(&SessionCache::new(), &root, "s1", None, "Speed", "histogram2d", 16, 8, &histogram2d_params_json(4, 8)).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);
        let detail = err.detail.unwrap();
        assert_eq!(detail["x_bins"], 4);
        assert_eq!(detail["y_bins"], 8);
        assert_eq!(detail["width"], 16);
        assert_eq!(detail["height"], 8);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_width_zero_invalid_argument_no_bytes_produced() {
        // Arrange
        let root = temp_root();
        seed_session(&root);

        // Act
        let err = fetch_raster_via(&SessionCache::new(), &root, "s1", None, "Speed", "spectrogram", 0, 32, &spectrogram_params_json()).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_unknown_channel_not_found() {
        // Arrange
        let root = temp_root();
        seed_session(&root);

        // Act
        let err = fetch_raster_via(&SessionCache::new(), &root, "s1", None, "NopeChannel", "spectrogram", 8, 8, &spectrogram_params_json()).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::NotFound);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_event_driven_channel_requesting_spectrogram_invalid_argument() {
        // Arrange
        let root = temp_root();
        seed_session(&root);

        // Act
        let err = fetch_raster_via(&SessionCache::new(), &root, "s1", None, "Lap", "spectrogram", 8, 8, &spectrogram_params_json()).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_hop_size_larger_than_window_size_invalid_argument() {
        // Arrange
        let root = temp_root();
        seed_session(&root);
        let bad_params = serde_json::json!({ "window_size": 16, "hop_size": 32, "window": "hann", "detrend": "mean", "scaling": "density" });

        // Act
        let err = fetch_raster_via(&SessionCache::new(), &root, "s1", None, "Speed", "spectrogram", 8, 8, &bad_params).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_meta_spectrogram_scale_kind_linear_and_bounds_match_direct_call() {
        // Arrange
        let root = temp_root();
        seed_session(&root);
        let ch = idl_rs::store::parquet::read_channel(&root.join("sessions").join("s1"), "Speed").unwrap();
        let samples = ch.materialize();
        let direct = spectrogram_raster_meta(&samples, ch.nominal_rate_hz, FftWindow::Hann, 32, 16, Detrend::Mean, Scaling::Density);

        // Act
        let meta = fetch_raster_meta_via(&SessionCache::new(), &root, "s1", None, "Speed", "spectrogram", 64, 32, &spectrogram_params_json()).unwrap();

        // Assert — same bounds as calling the core meta function directly,
        // regardless of width/height.
        assert_eq!(meta.scale.kind, "linear");
        assert_eq!(meta.scale.vmin, direct.vmin);
        assert_eq!(meta.scale.vmax, direct.vmax);
        assert_eq!(meta.x_domain, direct.x_domain);
        assert_eq!(meta.y_domain, direct.y_domain);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_meta_spectrogram_magnitude_unit_matches_spectral_output_unit_for_the_request_s_scaling() {
        // Arrange — `RasterMetaOut.magnitude_unit` is computed by
        // `spectral_output_unit`, never a second table, so it must always
        // equal that function's own answer for the same source unit/scaling.
        let root = temp_root();
        seed_session(&root);
        let want = idl_rs::math::units::spectral_output_unit("m/s", "density");

        // Act
        let meta = fetch_raster_meta_via(&SessionCache::new(), &root, "s1", None, "Speed", "spectrogram", 64, 32, &spectrogram_params_json()).unwrap();

        // Assert
        assert_eq!(meta.magnitude_unit, Some(crate::commands::workbook::UnitLabel::from(&want)));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_meta_histogram2d_magnitude_unit_is_none() {
        // Arrange — a histogram2d's colour scale is a bin count, which has
        // no unit rule (only a spectrogram's scaling does).
        let root = temp_root();
        seed_session(&root);

        // Act
        let meta = fetch_raster_meta_via(&SessionCache::new(), &root, "s1", None, "Speed", "histogram2d", 16, 8, &histogram2d_params_json(16, 8)).unwrap();

        // Assert
        assert_eq!(meta.magnitude_unit, None);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_meta_histogram2d_labels_carry_channel_names_and_units() {
        // Arrange
        let root = temp_root();
        seed_session(&root);

        // Act
        let meta = fetch_raster_meta_via(&SessionCache::new(), &root, "s1", None, "Speed", "histogram2d", 16, 8, &histogram2d_params_json(16, 8)).unwrap();

        // Assert
        assert_eq!(meta.x_label, "Speed (m/s)");
        assert_eq!(meta.y_label, "Cadence (rpm)");
        assert!(meta.transparent_zero);

        let _ = std::fs::remove_dir_all(&root);
    }

    // Every opaque (alpha 255) pixel of a raster's byte payload, deduplicated.
    // The 16-byte C3 §3.6 header is skipped; transparent pixels (the ramp's
    // non-finite case) are not ramp colours and are excluded.
    fn opaque_pixels(bytes: &[u8]) -> Vec<[u8; 4]> {
        let mut seen: Vec<[u8; 4]> = Vec::new();
        for px in bytes[16..].chunks_exact(4) {
            let px = [px[0], px[1], px[2], px[3]];
            if px[3] == 255 && !seen.contains(&px) {
                seen.push(px);
            }
        }
        seen
    }

    #[test]
    fn fetch_raster_meta_spectrogram_ramp_stops_are_sixteen_turbo_samples() {
        // Arrange
        let root = temp_root();
        seed_session(&root);

        // Act
        let meta = fetch_raster_meta_via(&SessionCache::new(), &root, "s1", None, "Speed", "spectrogram", 64, 32, &spectrogram_params_json()).unwrap();

        // Assert — C3 §3.6: n >= 16, endpoints included, every stop opaque,
        // and the stops are core's ramp, never a second table here.
        assert_eq!(meta.ramp_stops, crate::colormap::turbo_stops(16));
        assert!(meta.ramp_stops.len() >= 16);
        assert_eq!(meta.ramp_stops[0], crate::colormap::turbo_rgba8(0.0));
        assert_eq!(*meta.ramp_stops.last().unwrap(), crate::colormap::turbo_rgba8(1.0));
        assert!(meta.ramp_stops.iter().all(|s| s[3] == 255));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_raster_meta_histogram2d_ramp_stops_match_the_spectrograms() {
        // Arrange — both kinds encode with the same Turbo ramp, so a legend
        // built from either kind's stops describes the other's pixels too.
        let root = temp_root();
        seed_session(&root);

        // Act
        let hist = fetch_raster_meta_via(&SessionCache::new(), &root, "s1", None, "Speed", "histogram2d", 16, 8, &histogram2d_params_json(16, 8)).unwrap();
        let spec = fetch_raster_meta_via(&SessionCache::new(), &root, "s1", None, "Speed", "spectrogram", 64, 32, &spectrogram_params_json()).unwrap();

        // Assert
        assert_eq!(hist.ramp_stops, spec.ramp_stops);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn ramp_stops_describe_the_pixels_a_histogram2d_raster_actually_encodes() {
        // Arrange — bins == pixels for a histogram2d, so the vmax bin survives
        // into the payload and must carry the ramp's t = 1.0 colour.
        let root = temp_root();
        seed_session(&root);
        let meta = fetch_raster_meta_via(&SessionCache::new(), &root, "s1", None, "Speed", "histogram2d", 16, 8, &histogram2d_params_json(16, 8)).unwrap();

        // Act
        let bytes = fetch_raster_via(&SessionCache::new(), &root, "s1", None, "Speed", "histogram2d", 16, 8, &histogram2d_params_json(16, 8)).unwrap();
        let pixels = opaque_pixels(&bytes);

        // Assert — the legend's top end is a colour the picture really uses.
        assert!(!pixels.is_empty());
        assert!(pixels.contains(meta.ramp_stops.last().unwrap()), "no pixel carries the last ramp stop");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn ramp_stops_describe_the_pixels_a_spectrogram_raster_actually_encodes() {
        // Arrange — a fine sampling of the same ramp the stops come from;
        // every opaque pixel the encoder emits must be a colour on it.
        let root = temp_root();
        seed_session(&root);
        let ramp: Vec<[u8; 4]> = (0..=4096).map(|i| crate::colormap::turbo_rgba8(i as f64 / 4096.0)).collect();

        // Act
        let bytes = fetch_raster_via(&SessionCache::new(), &root, "s1", None, "Speed", "spectrogram", 64, 32, &spectrogram_params_json()).unwrap();
        let pixels = opaque_pixels(&bytes);

        // Assert — Turbo, not some other ramp, encoded these pixels.
        assert!(!pixels.is_empty());
        for px in &pixels {
            assert!(ramp.contains(px), "pixel {px:?} is not a Turbo colour");
        }

        let _ = std::fs::remove_dir_all(&root);
    }

    fn fft_params() -> SpectrogramParams {
        SpectrogramParams { window_size: 32, hop_size: 16, window: WindowToken::Hann, detrend: DetrendToken::Mean, scaling: ScalingToken::Density }
    }

    /// `fetch_fft_v2_via` over the whole recording of `session_id`.
    fn fft_whole(root: &std::path::Path, session_id: &str, channel: &str, params: &SpectrogramParams, averaging: Averaging) -> Result<Vec<u8>, IpcError> {
        let window = WindowDto { session_id: session_id.to_string(), span: SpanDto::Session, colour: "--chart-1".to_string() };
        fetch_fft_v2_via(&SessionCache::new(), root, &window, channel, params, averaging)
    }

    /// `fetch_fft_v2_via` over lap `lap` of `session_id`.
    fn fft_lap(root: &std::path::Path, session_id: &str, channel: &str, lap: u32, params: &SpectrogramParams, averaging: Averaging) -> Result<Vec<u8>, IpcError> {
        let window = WindowDto { session_id: session_id.to_string(), span: SpanDto::Lap { lap_number: lap }, colour: "--chart-1".to_string() };
        fetch_fft_v2_via(&SessionCache::new(), root, &window, channel, params, averaging)
    }

    /// Writes `s1`'s `session.json` with three contiguous, non-overlapping
    /// laps over the 128-sample/64 Hz `Speed` channel `seed_session` writes:
    /// lap 1 is samples 0..=63, lap 2 is samples 64..=73 (10 samples —
    /// deliberately fewer than `fft_params()`'s `window_size: 32`, so its
    /// spectrum has a visibly smaller `bin_count`), lap 3 is 74..=127.
    fn seed_laps_for_s1(root: &std::path::Path) {
        let dt = 1.0 / 64.0;
        let lap = |n: u32, start_idx: usize, end_idx: usize| LapJson {
            lap_number: n,
            kind: Default::default(),
            start_timestamp_ms: (start_idx as f64 * dt * 1000.0).round() as i64,
            end_timestamp_ms: (end_idx as f64 * dt * 1000.0).round() as i64,
            raw_elapsed_ms: ((end_idx - start_idx) as f64 * dt * 1000.0).round() as i64,
            lap_time_ms: ((end_idx - start_idx) as f64 * dt * 1000.0).round() as i64,
            start_time_secs: start_idx as f64 * dt,
            end_time_secs: end_idx as f64 * dt,
            sectors: Vec::new(),
            neutral_zone_visits: Vec::new(),
        };
        let mut doc = empty_session_json("s1");
        doc.laps = vec![lap(1, 0, 63), lap(2, 64, 73), lap(3, 74, 127)];
        write_session_json(root, "s1", &doc, None).unwrap();
    }

    #[test]
    fn fetch_fft_v2_via_lap_some_known_lap_bin_count_differs_from_whole_channel() {
        // Arrange — averaging: mean sidesteps the one-segment rule; lap 2's 10
        // samples are fewer than fft_params()'s window_size: 32, so
        // idl_rs::fft::resolve_seg clamps its segment to the slice's own
        // length, shrinking bin_count relative to the whole 128-sample
        // channel's.
        let root = temp_root();
        seed_session(&root);
        seed_laps_for_s1(&root);

        // Act
        let whole = fft_whole(&root, "s1", "Speed", &fft_params(), Averaging::Mean).unwrap();
        let lap2 = fft_lap(&root, "s1", "Speed", 2, &fft_params(), Averaging::Mean).unwrap();

        // Assert
        let bin_count = |bytes: &[u8]| u32::from_le_bytes(bytes[8..12].try_into().unwrap());
        assert_eq!(bin_count(&whole), 17); // 32 / 2 + 1
        assert_eq!(bin_count(&lap2), 6); // 10 / 2 + 1 (resolve_seg clamps to the 10-sample slice)
        assert_ne!(bin_count(&whole), bin_count(&lap2));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_lap_unknown_number_invalid_argument_with_detail_lap() {
        // Arrange
        let root = temp_root();
        seed_session(&root);
        seed_laps_for_s1(&root);

        // Act
        let err = fft_lap(&root, "s1", "Speed", 99, &fft_params(), Averaging::Mean).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);
        assert_eq!(err.detail, Some(serde_json::json!({ "lap": 99 })));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_lap_none_byte_identical_whether_or_not_session_json_has_laps() {
        // Arrange — `lap: None` must ignore `session.json` entirely: with no
        // `session.json` and with one that has real `laps[]`, the bytes must
        // be identical.
        let root = temp_root();
        seed_session(&root);

        // Act
        let before = fft_whole(&root, "s1", "Speed", &fft_params(), Averaging::Mean).unwrap();
        seed_laps_for_s1(&root);
        let after = fft_whole(&root, "s1", "Speed", &fft_params(), Averaging::Mean).unwrap();

        // Assert
        assert_eq!(before, after);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_lap_window_multi_segment_under_none_averaging_invalid_argument_with_sliced_segment_count() {
        // Arrange — lap 3 is samples 74..=127 (54 samples). Under
        // `fft_params()`'s window_size: 32/hop_size: 16 (noverlap 16), that
        // slice segments into 2 windows (segment_count(32, 16, 54) == 2) —
        // more than averaging: none allows. Proves ordering: the check runs
        // against the *lap-sliced* length (2 segments), not the whole
        // 128-sample channel's (7, the pre-existing whole-channel
        // multi-segment test's count).
        let root = temp_root();
        seed_session(&root);
        seed_laps_for_s1(&root);

        // Act
        let err = fft_lap(&root, "s1", "Speed", 3, &fft_params(), Averaging::None).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);
        assert_eq!(err.detail, Some(serde_json::json!({ "segments": 2 })));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_lap_window_healthy_multi_sample_output_unchanged_by_r85() {
        // Arrange — lap 2 of `seed_laps_for_s1` (10 samples, 64 Hz uniform
        // spacing): its own `t_us` yields the same 64 Hz rate as the whole
        // channel's, so slicing the rate guard's input must not move this
        // healthy window's bytes at all. Cross-checked against a manual
        // `welch()` call built directly from the handle's own slice and the
        // window's own derived rate, not just re-run through
        // `fetch_fft_v2_via` (which would not catch a rate regression).
        let root = temp_root();
        seed_session(&root);
        seed_laps_for_s1(&root);

        // Act
        let got = fft_lap(&root, "s1", "Speed", 2, &fft_params(), Averaging::Mean).unwrap();

        let handle = load_lazy_session_handle(&root, "s1", &SessionCache::new()).unwrap().0;
        let (t0, t1) = resolve_window(&root, &WindowDto { session_id: "s1".to_string(), span: SpanDto::Lap { lap_number: 2 }, colour: String::new() }).unwrap();
        let window_samples = handle.slice_by_time("Speed", t0, t1);
        let want_rate_hz = 64.0;
        let want = idl_rs::fft::welch(
            window_samples, want_rate_hz, FftWindow::Hann, 32, 16, Detrend::Mean, Averaging::Mean, Scaling::Density,
        );
        let want_bytes = crate::fft_wire::encode_fft_idlf(&want.values, want_rate_hz);

        // Assert
        assert_eq!(got, want_bytes);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_unknown_session_not_found() {
        // Arrange
        let root = temp_root();

        // Act
        let err = fft_whole(&root, "nope", "Speed", &fft_params(), Averaging::Mean).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::NotFound);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_unknown_channel_not_found() {
        // Arrange
        let root = temp_root();
        seed_session(&root);

        // Act
        let err = fft_whole(&root, "s1", "NopeChannel", &fft_params(), Averaging::Mean).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::NotFound);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_averaging_none_full_record_window_and_max_succeed_and_produce_well_formed_idlf_bytes() {
        // Arrange — "Speed" has 128 samples; None needs a window covering the
        // whole record so window_size/hop_size = 128 here, distinct from Max's
        // window_size: 32 (Max has no segment-count limit).
        let root = temp_root();
        seed_session(&root);
        let none_params = SpectrogramParams { window_size: 128, hop_size: 128, window: WindowToken::Hann, detrend: DetrendToken::Mean, scaling: ScalingToken::Density };

        // Act
        let none_bytes = fft_whole(&root, "s1", "Speed", &none_params, Averaging::None).unwrap();
        let max_bytes = fft_whole(&root, "s1", "Speed", &fft_params(), Averaging::Max).unwrap();

        // Assert — well-formed IDLF header on both.
        for bytes in [&none_bytes, &max_bytes] {
            assert_eq!(&bytes[0..4], b"IDLF");
            assert_eq!(u16::from_le_bytes(bytes[4..6].try_into().unwrap()), 1);
            let bin_count = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
            assert_eq!(bytes.len(), 16 + bin_count * 4);
        }

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_averaging_none_with_multi_segment_window_invalid_argument_with_segment_count() {
        // Arrange — "Speed" has 128 samples; fft_params()'s window_size: 32,
        // hop_size: 16 (noverlap 16) segments it into 7 windows, so averaging:
        // none must be rejected rather than silently keeping only the first
        // segment's power.
        let root = temp_root();
        seed_session(&root);

        // Act
        let err = fft_whole(&root, "s1", "Speed", &fft_params(), Averaging::None).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);
        assert_eq!(err.detail, Some(serde_json::json!({ "segments": 7 })));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_channel_with_one_sample_invalid_argument() {
        // Arrange — a single-sample channel has no gap to derive a rate from
        let root = temp_root();
        let session = Session {
            session_id: "s2".to_string(),
            device_id: None,
            timestamp_utc_ms: 0,
            timestamp_source: TimestampSource::SourceFile,
            config_checksum: None,
            source_format: SourceFormat::Fit,
            blob_sha256: "b".repeat(64),
            channels: vec![Channel {
                channel_id: "Speed".to_string(),
                t_us: vec![0],
                t_recorded_us: None,
                nominal_rate_hz: 64.0,
                column: RawColumn::F64(vec![1.0]),
                source_kind: "wheel".to_string(),
                unit: "m/s".to_string(),
                gaps: Vec::new(),
            }],
        };
        write_session_parquet(&root, &session, "0.1.0").unwrap();

        // Act
        let err = fft_whole(&root, "s2", "Speed", &fft_params(), Averaging::Mean).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_channel_with_duplicate_timestamps_invalid_argument() {
        // Arrange — every sample stamped at the same t_us => every gap is 0
        let root = temp_root();
        let n = 4usize;
        let session = Session {
            session_id: "s3".to_string(),
            device_id: None,
            timestamp_utc_ms: 0,
            timestamp_source: TimestampSource::SourceFile,
            config_checksum: None,
            source_format: SourceFormat::Fit,
            blob_sha256: "c".repeat(64),
            channels: vec![Channel {
                channel_id: "Speed".to_string(),
                t_us: vec![0; n],
                t_recorded_us: None,
                nominal_rate_hz: 64.0,
                column: RawColumn::F64(vec![1.0; n]),
                source_kind: "wheel".to_string(),
                unit: "m/s".to_string(),
                gaps: Vec::new(),
            }],
        };
        write_session_parquet(&root, &session, "0.1.0").unwrap();

        // Act
        let err = fft_whole(&root, "s3", "Speed", &fft_params(), Averaging::Mean).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_malformed_params_zero_window_size_invalid_argument() {
        // Arrange
        let root = temp_root();
        seed_session(&root);
        let bad_params = SpectrogramParams { window_size: 0, hop_size: 0, window: WindowToken::Hann, detrend: DetrendToken::Mean, scaling: ScalingToken::Density };

        // Act
        let err = fft_whole(&root, "s1", "Speed", &bad_params, Averaging::Mean).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_range_window_and_lap_window_over_the_same_span_produce_identical_bytes() {
        // Arrange — lap 2 of `seed_laps_for_s1` is `start_time_secs: 1.0`,
        // `end_time_secs: 1.140625` (indices 64..=73 at 64 Hz, dt = 1/64 is
        // exact in binary, so the round-trip through microseconds loses no
        // precision). A `range` window naming the identical span in µs must
        // resolve to the same seconds bounds and so slice to the same samples
        // — the two span kinds are two ways of naming one interval and must
        // not diverge.
        let root = temp_root();
        seed_session(&root);
        seed_laps_for_s1(&root);
        let lap_window = WindowDto { session_id: "s1".to_string(), span: SpanDto::Lap { lap_number: 2 }, colour: "--chart-1".to_string() };
        let range_window = WindowDto { session_id: "s1".to_string(), span: SpanDto::Range { t0_us: 1_000_000, t1_us: 1_140_625 }, colour: "--chart-1".to_string() };

        // Act
        let lap_bytes = fetch_fft_v2_via(&SessionCache::new(), &root, &lap_window, "Speed", &fft_params(), Averaging::Mean).unwrap();
        let range_bytes = fetch_fft_v2_via(&SessionCache::new(), &root, &range_window, "Speed", &fft_params(), Averaging::Mean).unwrap();

        // Assert
        assert_eq!(lap_bytes, range_bytes);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_range_wholly_outside_session_invalid_argument() {
        // Arrange — a non-overlapping range is a typed error, never a spectrum
        // computed from one edge sample.
        let root = temp_root();
        seed_session(&root);
        let window = WindowDto { session_id: "s1".to_string(), span: SpanDto::Range { t0_us: 10_000_000, t1_us: 11_000_000 }, colour: "--chart-1".to_string() };

        // Act
        let err = fetch_fft_v2_via(&SessionCache::new(), &root, &window, "Speed", &fft_params(), Averaging::Mean).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_fft_v2_via_unknown_lap_invalid_argument_with_detail_lap() {
        // Arrange
        let root = temp_root();
        seed_session(&root);
        seed_laps_for_s1(&root);
        let window = WindowDto { session_id: "s1".to_string(), span: SpanDto::Lap { lap_number: 99 }, colour: "--chart-1".to_string() };

        // Act
        let err = fetch_fft_v2_via(&SessionCache::new(), &root, &window, "Speed", &fft_params(), Averaging::Mean).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);
        assert_eq!(err.detail, Some(serde_json::json!({ "lap": 99 })));

        let _ = std::fs::remove_dir_all(&root);
    }
}
