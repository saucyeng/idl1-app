import { useState } from "react";

import { NoteBlock } from "@/components/brand/NoteBlock";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup } from "@/components/ui/field";
import { SwitchField, TextField } from "@/components/ui/select-field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { advanceFormState, chartTypeChannel, INITIAL_FORM_STATE, newChart, resetToFormCode, setChartType, setColorLegend, setPlotTitle } from "../model/propertiesForm";
import { defaultReadout, readoutChannel } from "../model/readoutForm";
import { chartFormat, CHART_KINDS } from "../plotForm/formats";
import type { ChannelOption } from "../plotForm/formats/format";
import { generate } from "../plotForm/generate";
import { generateReadout, parseReadout, READOUT_KINDS, type ReadoutProps } from "../plotForm/readout";
import type { ChartKind, PlotProps } from "../plotForm/types";
import type { DisplayUnits } from "../readout/units";
import { METRIC_DISPLAY_UNITS } from "../readout/useDisplayUnits";
import { FftForm } from "./properties/FftForm";
import { HistogramForm } from "./properties/HistogramForm";
import { ScatterForm } from "./properties/ScatterForm";
import { TimeForm } from "./properties/TimeForm";
import { ReadoutPropertiesForm } from "./ReadoutPropertiesForm";

type ReadoutKind = ReadoutProps["readout"];
type CellKind = ChartKind | ReadoutKind;

const READOUT_LABELS: Record<ReadoutKind, string> = { gauge: "Gauge", number: "Number", gg: "g-g" };
const isReadout = (kind: CellKind): kind is ReadoutKind => kind in READOUT_LABELS;

export interface PropertiesFormProps {
  /** The cell's current source. */
  code: string;
  /** Channels and definitions a mark can draw. */
  channels: readonly ChannelOption[];
  /** Laps a mark can be limited to, by 1-based number. */
  laps: readonly { number: number }[];
  /** The units a gauge's range is typed in; metric when absent. */
  displayUnits?: DisplayUnits;
  onChange: (nextCode: string) => void;
}

/** Edits a chart or readout cell's code through controls instead of text. */
export default function PropertiesForm({ code, channels, laps, displayUnits, onChange }: PropertiesFormProps) {
  const [prevCode, setPrevCode] = useState(code);
  const [state, setState] = useState(() => advanceFormState(INITIAL_FORM_STATE, code));
  if (code !== prevCode) {
    setPrevCode(code);
    setState((prev) => advanceFormState(prev, code));
  }

  const { props } = state;
  const readout = props === null ? parseReadout(code) : null;
  const commit = (next: PlotProps) => onChange(generate(next));

  if (readout !== null) {
    const carried = readoutChannel(readout);
    return (
      <div className="properties-form idl-dense flex flex-col gap-[var(--space-4)] p-[var(--nb-gap)]">
        <KindControl
          kind={readout.readout}
          onChange={(next) => {
            if (next === readout.readout) return;
            if (isReadout(next)) onChange(generateReadout(defaultReadout(next, carried, channels)));
            else commit(newChart(next, channels, carried));
          }}
        />
        <ReadoutPropertiesForm
          props={readout}
          channels={channels}
          display={displayUnits ?? METRIC_DISPLAY_UNITS}
          onChange={(next) => onChange(generateReadout(next))}
        />
      </div>
    );
  }

  if (props === null) return <CustomCode onReset={() => onChange(resetToFormCode(state.lastKnownProps, channels))} />;

  return (
    <div className="properties-form idl-dense flex flex-col gap-[var(--space-4)] p-[var(--nb-gap)]">
      <KindControl
        kind={props.chart}
        onChange={(next) =>
          isReadout(next) ? onChange(generateReadout(defaultReadout(next, chartTypeChannel(props, channels), channels))) : commit(setChartType(props, next, channels))
        }
      />
      <div className="properties-form-title">
        <TextField label="Title" value={props.title ?? ""} placeholder="the cell's # label: line" onChange={(title) => commit(setPlotTitle(props, title))} />
      </div>
      <ChartControls props={props} channels={channels} laps={laps} onChange={commit} />
    </div>
  );
}

/** The controls of the chart kinds that have any; the rest are edited as code. */
function ChartControls({ props, channels, laps, onChange }: { props: PlotProps; onChange: (next: PlotProps) => void } & Pick<PropertiesFormProps, "channels" | "laps">) {
  const common = { channels, onChange };
  let controls;
  switch (props.chart) {
    case "time":
      controls = <TimeForm {...common} props={props} laps={laps} />;
      break;
    case "fft":
      controls = <FftForm {...common} props={props} />;
      break;
    case "histogram":
      controls = <HistogramForm {...common} props={props} />;
      break;
    case "scatter":
      controls = <ScatterForm {...common} props={props} />;
      break;
    default:
      return null;
  }
  return (
    <>
      {controls}
      <FieldGroup title="Legend" className="properties-form-color">
        <SwitchField label="Show colour legend" checked={props.color !== undefined} onChange={(checked) => onChange(setColorLegend(props, checked))} />
      </FieldGroup>
    </>
  );
}

/** Picks what the cell draws. */
function KindControl({ kind: current, onChange }: { kind: CellKind; onChange: (next: CellKind) => void }) {
  const row = (label: string, kinds: readonly CellKind[]) => (
    <Field label={label}>
      {() => (
        <ToggleGroup
          type="single"
          density="tight"
          className="w-auto max-w-full flex-wrap"
          value={kinds.includes(current) ? current : ""}
          aria-label={label}
          // Pressing the selected item reports "", which changes nothing.
          onValueChange={(next) => next !== "" && onChange(next as CellKind)}
        >
          {kinds.map((kind) => (
            <ToggleGroupItem key={kind} value={kind}>
              {isReadout(kind) ? READOUT_LABELS[kind] : chartFormat(kind).label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
    </Field>
  );
  return (
    <div className="properties-form-chart-type flex flex-col gap-[var(--nb-pad)]">
      {row("Chart type", CHART_KINDS)}
      {row("Readout", READOUT_KINDS)}
    </div>
  );
}

/** Stands in for the form when the code is outside what it can edit. */
function CustomCode({ onReset }: { onReset: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="properties-form idl-dense properties-form-custom flex flex-col gap-[var(--nb-gap)] p-[var(--nb-gap)]" aria-disabled="true">
      <NoteBlock>
        <p className="properties-form-custom-label font-mono text-[length:var(--nb-text-body)] text-fg">Custom code</p>
        <p className="properties-form-custom-hint font-mono text-[length:var(--nb-text-label)] text-fg-dim">
          This cell&rsquo;s code is outside the form&rsquo;s supported subset, so it can&rsquo;t be edited here.
        </p>
      </NoteBlock>
      {!confirming ? (
        <Button type="button" size="sm" emphasis="normal" onClick={() => setConfirming(true)}>
          Reset to form
        </Button>
      ) : (
        <div className="properties-form-reset-confirm flex flex-col gap-[var(--nb-pad)]">
          <p className="font-mono text-[length:var(--nb-text-label)] text-fg-dim">Resetting to form will discard this custom code. This can&rsquo;t be undone.</p>
          <div className="flex gap-[var(--nb-gap)]">
            <Button type="button" size="sm" emphasis="accent" onClick={onReset}>
              Discard custom code and reset
            </Button>
            <Button type="button" size="sm" emphasis="normal" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
