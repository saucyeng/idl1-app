import { useEffect, useMemo, useRef } from "react";

import type { SessionDetail } from "../../../../ipc/catalog";
import { fetchGpsTraceMeta } from "../../../../ipc/gps";
import { fetchHostChannelV2, type CellOutput, type UnitLabel } from "../../../../ipc/workbook";
import { sessionLabel } from "../../../../state/selection";
import type { Definitions } from "../charts/chartType";
import { channelPayload, type HostVarPayload } from "../host/protocol";
import type { SandboxHost } from "../host/SandboxHost";
import { hostCursor, hostLaps, hostSession, referencedDefinitionNames, runDefinitionBind, type DefinitionBinding } from "../model/definitionBind";
import type { JsCellBinding } from "../model/jsCellBinding";
import type { NotebookWindow } from "../model/notebookWindow";
import { workbookConstants } from "../model/sourcePalette";
import { UNIT_NOT_YET_EVALUATED } from "../model/unitLabel";

/** Points per window of a definition bound by name. */
const DEFINITION_BUDGET = 4096;

export interface HostVariablesInput {
  host: SandboxHost;
  markdown: string | null;
  cells: readonly { id: string; code: string }[];
  /** The `${...}` expressions in the notebook's prose. */
  spans: readonly { id: string; expr: string }[];
  windows: readonly NotebookWindow[];
  workbookId: string | null;
  /** The primary window's evaluated cells; null until it has evaluated. */
  outputs: ReadonlyMap<string, CellOutput> | null;
  definitions: Definitions;
  bindings: ReadonlyMap<string, JsCellBinding | null>;
  /** Session time, µs; null with no cursor. */
  cursorTUs: bigint | null;
  playing: boolean;
}

/** Binds the names cells and prose can use without a data call: `laps`,
 *  `session`, `cursor`, `constants`, `trackGeometry` and every definition. */
export function useHostVariables({ host, markdown, cells, spans, windows, workbookId, outputs, definitions, bindings, cursorTUs, playing }: HostVariablesInput): void {
  const detail = windows[0]?.detail ?? null;

  useEffect(() => {
    host.setHostVar("laps", { kind: "json", value: hostLaps(detail) });
    host.setHostVar("session", { kind: "json", value: hostSession(detail, detail === null ? "" : sessionLabel(detail)) });
  }, [host, detail]);

  useEffect(() => {
    host.setHostVar("cursor", { kind: "json", value: hostCursor(cursorTUs, playing) });
  }, [host, cursorTUs, playing]);

  useEffect(() => {
    host.setHostVar("constants", { kind: "json", value: markdown === null ? {} : workbookConstants(markdown) });
  }, [host, markdown]);

  useTrackGeometry(host, detail);

  useEffect(() => host.setSpans(spans), [host, spans]);

  // Joined, so an edit that uses the same names fetches nothing. What a time
  // chart already draws is bound by its own `channel(...)` call.
  const names = useMemo(() => {
    const charted = new Set([...bindings.values()].flatMap((b) => (b?.kind === "time" ? b.channels.filter((c) => c.source === "definition").map((c) => c.channelId) : [])));
    const evaluated = [...(outputs?.values() ?? [])].flatMap((o) => (o.kind === "math" ? o.defs : [])).filter((d) => d.value !== null && !charted.has(d.name));
    return referencedDefinitionNames(evaluated.map((d) => d.name), [...spans, ...cells].map((source) => ("expr" in source ? source.expr : source.code))).join(",");
  }, [outputs, bindings, spans, cells]);

  const bound = useRef(new Map<string, { binding: DefinitionBinding; unit: UnitLabel }>());
  useEffect(
    () =>
      host.addTableSender(() => {
        for (const [name, { binding, unit }] of bound.current) sendDefinition(host, name, binding, unit);
      }),
    [host]
  );
  useEffect(() => {
    if (workbookId === null || names === "" || windows.length === 0) return;
    let stale = false;
    const fetchHostChannel = (window: Parameters<typeof fetchHostChannelV2>[1], name: string, budget: number) => fetchHostChannelV2(workbookId, window, name, budget);
    void (async () => {
      // One at a time: each may evaluate a whole session per window.
      for (const name of names.split(",")) {
        await runDefinitionBind(
          { fetchHostChannel },
          windows,
          name,
          DEFINITION_BUDGET,
          ({ binding }) => {
            const unit = definitions.units.get(name) ?? UNIT_NOT_YET_EVALUATED;
            bound.current.set(name, { binding, unit });
            sendDefinition(host, name, binding, unit);
          },
          () => stale
        );
        if (stale) return;
      }
      host.evalSpans();
    })();
    return () => {
      stale = true;
    };
  }, [host, workbookId, names, windows, definitions]);
}

function sendDefinition(host: SandboxHost, name: string, binding: DefinitionBinding, unit: UnitLabel): void {
  const payload: HostVarPayload | null =
    binding.kind === "scalar" ? { kind: "json", value: binding.value } : binding.kind === "series" ? channelPayload(binding, unit, binding.axisKind) : null;
  if (payload !== null) host.setHostVar(name, payload);
}

/** Binds the primary session's track outline and gates, for map charts. */
function useTrackGeometry(host: SandboxHost, detail: SessionDetail | null): void {
  const sessionId = detail?.session_id ?? null;
  const trackId = detail?.track_visits[0]?.track_id ?? null;
  useEffect(() => {
    if (sessionId === null) return;
    let stale = false;
    fetchGpsTraceMeta(sessionId, trackId).then(
      ({ polyline, gates, origin }) => {
        if (!stale) host.setHostVar("trackGeometry", { kind: "json", value: { polyline, gates, origin } });
      },
      (error: unknown) => console.warn(`[notebook] fetching the track of session ${sessionId} failed:`, error)
    );
    return () => {
      stale = true;
    };
  }, [host, sessionId, trackId]);
}
