import { getSettings, setSettings, type AppSettings } from "../ipc/app";
import type { AppChannel } from "../ipc/appUpdate";
import type { FirmwareChannel } from "../ipc/device";
import { createStore, type Store } from "./createStore";
import { asBoolean, asRecord, savedValue, type SavedValue } from "./savedValue";
import type { OutputRegister, PaperTheme, ThemeChoice } from "./theme";

/** When the physics solver runs by itself. */
export type AutoSolve = "never" | "lap" | "import";

/** The settings of this screen, kept in the webview's storage. */
export interface UiPrefs {
  theme: ThemeChoice;
  /** `null` until chosen: the window's width then decides. */
  output_register: OutputRegister | null;
  paper_theme: PaperTheme;
  /** `"owner/name"` on GitHub; `""` uses idl1's own firmware. */
  firmware_repo: string;
  firmware_channel: FirmwareChannel;
  /** `null` follows the channel this build was made for. */
  app_channel: AppChannel | null;
  /** Download new rides while the logger is connected and not recording. */
  auto_download: boolean;
  auto_solve: AutoSolve;
  /** Colour the maths graph's nodes by kind. */
  graph_node_colour: boolean;
}

/** Every setting: the engine's (`settings.json`) and this screen's. */
export interface Prefs {
  engine: AppSettings;
  ui: UiPrefs;
}

/** What an unset or unreadable setting is. */
export const DEFAULT_PREFS: Prefs = {
  engine: { data_dir: null, rider_name: "", unit_system: "imperial", agent_command: "claude" },
  ui: {
    theme: "dark",
    output_register: null,
    paper_theme: "app",
    firmware_repo: "",
    firmware_channel: "stable",
    app_channel: null,
    auto_download: false,
    auto_solve: "never",
    graph_node_colour: false,
  },
};

/** A value's reader: `undefined` for one it can't use. */
type Readers<T> = { [K in keyof T]: (raw: unknown) => T[K] | undefined };

const text = (raw: unknown) => (typeof raw === "string" ? raw : undefined);
const oneOf =
  <T extends string>(...allowed: T[]) =>
  (raw: unknown) =>
    allowed.find((value) => value === raw);

const ENGINE_READERS: Readers<AppSettings> = {
  data_dir: text,
  rider_name: text,
  unit_system: oneOf("imperial", "metric"),
  agent_command: text,
};

const UI_READERS: Readers<UiPrefs> = {
  theme: oneOf("dark", "system"),
  output_register: oneOf("paper", "studio"),
  paper_theme: oneOf("app", "light", "dark"),
  firmware_repo: text,
  firmware_channel: oneOf("stable", "beta"),
  app_channel: oneOf("stable", "beta", "nightly"),
  auto_download: asBoolean,
  auto_solve: oneOf("never", "lap", "import"),
  graph_node_colour: asBoolean,
};

function parseHalf<T extends object>(raw: unknown, defaults: T, readers: Readers<T>): T {
  const record = asRecord(raw) ?? {};
  const half = { ...record } as T;
  for (const key of Object.keys(readers) as (keyof T & string)[]) {
    half[key] = readers[key](record[key]) ?? defaults[key];
  }
  return half;
}

/** A stored document as {@link Prefs}. Keys it doesn't know are kept, so an
 *  older app doesn't drop a newer one's settings when it saves. */
export function parsePrefs(raw: unknown): Prefs {
  const record = asRecord(raw) ?? {};
  return {
    ...record,
    engine: parseHalf(record.engine, DEFAULT_PREFS.engine, ENGINE_READERS),
    ui: parseHalf(record.ui, DEFAULT_PREFS.ui, UI_READERS),
  };
}

/** The document in the webview's storage, `null` when there is none. It holds
 *  the engine half too, for when `settings.json` can't be read. */
export const savedPrefs: SavedValue<Prefs | null> = savedValue<Prefs | null>("idl1.settings.prefs.v1", null, (raw) =>
  asRecord(raw) === undefined ? undefined : parsePrefs(raw),
);

/** The app's settings, one copy for every screen. */
export interface PrefsStore extends Pick<Store<Prefs>, "use" | "subscribe"> {
  /** Every setting, once `settings.json` has been read. `use` gives the last
   *  saved copy until then. */
  get: () => Promise<Prefs>;
  /** Changes this screen's settings, at once. */
  setUi: (patch: Partial<UiPrefs>) => void;
  /** Changes engine settings. Resolves to false when they couldn't be saved;
   *  the change still shows until the app closes. */
  setEngine: (patch: Partial<AppSettings>) => Promise<boolean>;
}

/** Builds a {@link PrefsStore}, reading `settings.json` straight away. */
export function createPrefsStore(io: {
  getSettings: () => Promise<AppSettings>;
  setSettings: (settings: AppSettings) => Promise<AppSettings>;
  saved: SavedValue<Prefs | null>;
}): PrefsStore {
  const { get, set, use, subscribe } = createStore(io.saved.read() ?? DEFAULT_PREFS);

  function setEngineHalf(patch: Partial<AppSettings>): AppSettings {
    const engine = { ...get().engine, ...patch };
    set({ ...get(), engine });
    return engine;
  }

  const loaded = io.getSettings().then(setEngineHalf, () => undefined);

  return {
    use,
    subscribe,
    get: () => loaded.then(get),
    setUi: (patch) => {
      set({ ...get(), ui: { ...get().ui, ...patch } });
      io.saved.write(get());
    },
    setEngine: async (patch) => {
      await loaded; // the engine is written whole
      const engine = setEngineHalf(patch);
      try {
        await io.setSettings(engine);
      } catch {
        return false;
      }
      io.saved.write(get());
      return true;
    },
  };
}

/** The app's {@link PrefsStore}. */
export const prefsStore = createPrefsStore({ getSettings, setSettings, saved: savedPrefs });
