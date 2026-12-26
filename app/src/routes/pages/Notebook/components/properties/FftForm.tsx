import { ColourField } from "@/components/ui/colour-field";
import { Field, FieldGroup } from "@/components/ui/field";
import { NumberField } from "@/components/ui/number-field";
import { SelectField } from "@/components/ui/select-field";
import { fftScalingSelectOptions, overlapPercent, updateFftParams, updateFftXAxisType } from "../../model/propertiesForm";
import { spectrumAxisLabel } from "../../plotForm/formats/fft";
import {
  FFT_AVERAGINGS,
  FFT_DETRENDS,
  FFT_WINDOW_FUNCTIONS,
  SPECTRUM_MARK_NAMES,
  type FftParams,
  type FftPlotProps,
  type SpectrumMarkProps,
} from "../../plotForm/types";
import { AxisGroup, ChannelField, options, PixelField, PresetField, suggestLabel, type ChartFormProps } from "./controls";

const WINDOW_SIZES = [1024, 2048, 4096, 8192, 16384];
const WHOLE_RECORD = "all";
const WINDOW_LABELS = { rectangular: "Rect", hann: "Hann", hamming: "Hamming" };
const SCALING_LABELS = { density: "Density (PSD)", spectrum: "Spectrum", raw_magnitude: "Magnitude", magnitude: "Magnitude" };
const capitalised = (word: string) => word[0].toUpperCase() + word.slice(1);

/** A spectrum's controls: its channel, the FFT's parameters and its axes. */
export function FftForm({ props, channels, onChange }: ChartFormProps<FftPlotProps>) {
  const { mark } = props;
  const { fft } = mark;
  const singleSegment = fft.averaging === "none";
  const overlap = overlapPercent(fft.windowSize, fft.hopSize);
  const overlapHint = overlap !== null ? `Overlap: ${overlap.toFixed(0)}%` : undefined;

  const patchMark = (patch: Partial<SpectrumMarkProps>) => onChange({ ...props, mark: { ...mark, ...patch } });
  const patchFft = (patch: Partial<FftParams>) => onChange(updateFftParams(props, patch));
  /** Names the magnitude axis for the channel and scaling `next` has. */
  const changeNamed = (next: FftPlotProps) => {
    const channel = channels.find((c) => c.id === next.mark.channel);
    onChange(suggestLabel(next, "y", spectrumAxisLabel(channel, next.mark.fft.scaling)));
  };

  return (
    <>
      <FieldGroup title="Spectrum" className="properties-form-mark">
        <ChannelField value={mark.channel} channels={channels} onChange={(channel) => changeNamed({ ...props, mark: { ...mark, channel } })} />
        <SelectField
          label="Mark type"
          value={mark.mark}
          options={options(SPECTRUM_MARK_NAMES)}
          onChange={(value) => value !== undefined && patchMark({ mark: value as SpectrumMarkProps["mark"] })}
        />
        <ColourField label="Stroke colour" value={mark.stroke} onChange={(stroke) => patchMark({ stroke })} />
        <PixelField label="Stroke width" value={mark.strokeWidth} onChange={(strokeWidth) => patchMark({ strokeWidth })} />
      </FieldGroup>

      <FieldGroup title="FFT parameters" className="properties-form-fft-params">
        <SelectField
          label="Window function"
          value={fft.window}
          options={options(FFT_WINDOW_FUNCTIONS, (w) => WINDOW_LABELS[w])}
          onChange={(value) => value !== undefined && patchFft({ window: value as FftParams["window"] })}
        />
        <PresetField
          label="Window size"
          value={fft.windowSize}
          presets={WINDOW_SIZES}
          extra={[{ value: WHOLE_RECORD, label: "Whole record" }]}
          disabled={singleSegment}
          onChange={(value) => patchFft({ windowSize: value === WHOLE_RECORD ? "all" : Number(value) })}
        />
        {fft.windowSize !== "all" && (
          <NumberField
            label="Window size"
            unit="samples"
            min={1}
            step={1024}
            disabled={singleSegment}
            value={fft.windowSize}
            onChange={(windowSize) => windowSize !== null && patchFft({ windowSize })}
          />
        )}
        {fft.hopSize !== "all" ? (
          <NumberField
            label="Hop size"
            unit="samples"
            min={1}
            step={256}
            disabled={singleSegment}
            value={fft.hopSize}
            hint={overlapHint}
            onChange={(hopSize) => hopSize !== null && patchFft({ hopSize })}
          />
        ) : (
          <Field label="Hop size" hint={overlapHint}>
            {() => <span className="font-mono text-[length:var(--nb-text-label)] text-fg-faint">Whole record</span>}
          </Field>
        )}
        <SelectField
          label="Detrend"
          value={fft.detrend}
          options={options(FFT_DETRENDS, capitalised)}
          onChange={(value) => value !== undefined && patchFft({ detrend: value as FftParams["detrend"] })}
        />
        <SelectField
          label="Averaging"
          value={fft.averaging}
          options={options(FFT_AVERAGINGS, capitalised)}
          hint={singleSegment ? "A single-segment FFT covers the whole record." : undefined}
          onChange={(value) => value !== undefined && patchFft({ averaging: value as FftParams["averaging"] })}
        />
        <SelectField
          label="Scaling"
          value={fft.scaling}
          className="w-36"
          options={options(fftScalingSelectOptions(fft.scaling), (s) => SCALING_LABELS[s])}
          onChange={(value) => value !== undefined && changeNamed(updateFftParams(props, { scaling: value as FftParams["scaling"] }))}
        />
      </FieldGroup>

      <AxisGroup
        axis="x"
        title="Frequency axis"
        props={props}
        unit="Hz"
        onChange={onChange}
        before={
          <SelectField
            label="Scale"
            value={props.x.type}
            options={[
              { value: "linear", label: "Lin" },
              { value: "log", label: "Log" },
            ]}
            onChange={(value) => value !== undefined && onChange(updateFftXAxisType(props, value as "linear" | "log"))}
          />
        }
      />
      <AxisGroup axis="y" title="Magnitude axis" props={props} scale="non-negative" onChange={onChange} />
    </>
  );
}
