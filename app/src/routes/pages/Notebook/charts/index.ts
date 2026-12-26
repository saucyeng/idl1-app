import type { SessionDetail } from "../../../../ipc/catalog";
import type { Window } from "../../../../ipc/workbook";
import type { HostVarPayload } from "../host/protocol";
import type { ChartKind } from "../plotForm/types";
import type { ChartType, Definitions, WindowPart } from "./chartType";
import { fftChart } from "./fft";
import { histogramChart } from "./histogram";
import { lapChart } from "./lap";
import { mapChart } from "./map";
import { scatterChart } from "./scatter";
import { spectrogramChart } from "./spectrogram";

/** A cell's chart tied to one session: what to fetch, and how to draw it. */
export interface DataBinding<D = unknown> {
  kind: Exclude<ChartKind, "time">;
  hostVarName: string;
  /** Session channels the data comes from. */
  channels: string[];
  request: unknown;
  /** Why the request can't be made, for the person to read, or null. */
  unrequestable: string | null;
  fetch(window: Window, workbookId: string): Promise<D>;
  payload(parts: readonly WindowPart<D>[]): HostVarPayload;
}

/** A chart's binder: null when the cell isn't this kind, the name of the first
 *  channel the session lacks, or the binding. */
type Bind = (code: string, session: SessionDetail, definitions: Definitions) => null | { missing: string } | DataBinding;

function binder<A extends unknown[], Q, D>(type: ChartType<A, Q, D>): Bind {
  return (code, session, definitions) => {
    const args = type.argsOf(code);
    if (args === null) return null;
    const names = type.channels(...args);
    const channels = names.flatMap((name) => session.channels.find((c) => c.channel_id === name) ?? []);
    const missing = names.find((name) => !channels.some((c) => c.channel_id === name));
    if (missing !== undefined) return { missing };
    const request = type.request(args, channels, definitions);
    const binding: DataBinding<D> = {
      kind: type.kind as DataBinding["kind"],
      hostVarName: type.hostVar(...args),
      channels: names,
      request,
      unrequestable: type.refusal?.(request) ?? null,
      fetch: (window, workbookId) => type.fetch(request, window, workbookId),
      payload: (parts) => type.payload(request, parts),
    };
    return binding;
  };
}

/** Every chart that fetches its own data. A cell that makes several kinds'
 *  calls is the first of them here. */
const BINDERS: readonly Bind[] = [
  binder(mapChart),
  binder(spectrogramChart),
  binder(lapChart),
  binder(scatterChart),
  binder(histogramChart),
  binder(fftChart),
];

/** The first chart kind `code` is, tied to `session`. */
export const bindDataChart: Bind = (code, session, definitions) => {
  for (const bind of BINDERS) {
    const bound = bind(code, session, definitions);
    if (bound !== null) return bound;
  }
  return null;
};
