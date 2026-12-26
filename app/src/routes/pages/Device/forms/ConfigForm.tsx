import type { ReactNode } from "react";

import type { DeviceConfig } from "../config/model";
import { validateConfig } from "../config/validate";

/** What every form that edits part of the logger's config takes. */
export interface ConfigFormProps {
  config: DeviceConfig;
  /** Called with the whole next config after every edit. */
  onConfigChange: (next: DeviceConfig) => void;
  onClose: () => void;
}

/** The problems `validateConfig` finds at `path` or below it. */
export function Issues({ config, path }: { config: DeviceConfig; path: string }) {
  const issues = validateConfig(config).filter((issue) => issue.path === path || issue.path.startsWith(`${path}.`));
  if (issues.length === 0) return null;
  return (
    <ul className="device-form__issues">
      {issues.map((issue) => (
        <li key={issue.path + issue.message} data-severity={issue.severity}>
          {issue.severity === "error" ? "Error: " : "Warning: "}
          {issue.message}
        </li>
      ))}
    </ul>
  );
}

/** The frame around a form: its title, its fields, and its buttons. */
export function ConfigForm({ title, actions, closeLabel = "Done", onClose, children }: {
  title: string;
  /** Buttons beside the closing one. */
  actions?: ReactNode;
  closeLabel?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="device-form" role="dialog" aria-label={title}>
      <h3>{title}</h3>
      {children}
      {actions}
      <button type="button" onClick={onClose}>
        {closeLabel}
      </button>
    </div>
  );
}

export function TextField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label>
      {label}
      <input type="text" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function NumberField({ label, value, min, onChange }: { label: string; value: number; min?: number; onChange: (value: number) => void }) {
  return (
    <label>
      {label}
      <input type="number" min={min} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function CheckField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** What a pin field's text means: a whole number from 0 up, else unassigned. */
export function parsePin(text: string): number | null {
  const pin = Number(text);
  return text !== "" && Number.isInteger(pin) && pin >= 0 ? pin : null;
}

/** A pin number. Which pins are valid isn't known here: the user types the one
 *  they wired, and `validateConfig` catches one used twice or not at all. */
export function PinField({ label, value, onChange }: { label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <label>
      {label}
      <input type="number" min={0} step={1} value={value ?? ""} placeholder="unassigned" onChange={(e) => onChange(parsePin(e.target.value))} />
    </label>
  );
}
