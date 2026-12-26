import { useEffect, useState } from "react";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { showOccasional } from "@/shell/ribbonPrefs";
import { windowWidth } from "@/state/windowWidth";
import { prefsStore } from "@/state/prefs";
import { resolveRegister, themeAttribute, type OutputRegister, type PaperTheme, type ThemeChoice } from "@/state/theme";

function usePrefersLight(): boolean {
  const [prefersLight, setPrefersLight] = useState<boolean>(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: light)").matches,
  );

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => setPrefersLight(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return prefersLight;
}

/** The app's theme, the notebook paper's, its output register, and what else
 *  changes how this screen looks. */
export default function ThemeSection() {
  const { theme, output_register: outputRegister, paper_theme: paperTheme, graph_node_colour } = prefsStore.use().ui;
  const prefersLight = usePrefersLight();
  const widthPx = windowWidth.use();

  useEffect(() => {
    const attribute = themeAttribute(theme, prefersLight);
    if (attribute === null) {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.setAttribute("data-theme", attribute);
    }
  }, [theme, prefersLight]);

  const effectiveRegister = resolveRegister(outputRegister, widthPx);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <label htmlFor="idl1-settings-theme" className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">
          Appearance
        </label>
        <Select value={theme} onValueChange={(value) => prefsStore.setUi({ theme: value as ThemeChoice })}>
          <SelectTrigger id="idl1-settings-theme" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="dark">Dark</SelectItem>
            <SelectItem value="system">Follow OS</SelectItem>
          </SelectContent>
        </Select>
        <p className="font-mono text-xs text-fg-faint">
          Dark is the only styled palette today; Follow OS falls back to dark until a light theme lands.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="idl1-settings-paper-theme" className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">
          Paper view
        </label>
        <Select value={paperTheme} onValueChange={(value) => prefsStore.setUi({ paper_theme: value as PaperTheme })}>
          <SelectTrigger id="idl1-settings-paper-theme" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="app">Follow app</SelectItem>
            <SelectItem value="light">Light</SelectItem>
            <SelectItem value="dark">Dark</SelectItem>
          </SelectContent>
        </Select>
        <p className="font-mono text-xs text-fg-faint">
          The Notebook&apos;s paper view on a narrow screen. Light is for reading outdoors; it does not change the rest of the app.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <span className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">
          Notebook output register
        </span>
        <ToggleGroup
          type="single"
          value={effectiveRegister}
          onValueChange={(value) => value && prefsStore.setUi({ output_register: value as OutputRegister })}
        >
          <ToggleGroupItem value="paper">Paper</ToggleGroupItem>
          <ToggleGroupItem value="studio">Studio</ToggleGroupItem>
        </ToggleGroup>
        <p className="font-mono text-xs text-fg-faint">
          {outputRegister === null
            ? `No choice made yet — currently defaulting to ${effectiveRegister} for this window's width.`
            : "Also switchable from the worksheet bar in the Notebook."}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="idl1-settings-graph-node-colour" className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">
          Colour-code graph nodes
        </label>
        <Switch
          id="idl1-settings-graph-node-colour"
          checked={graph_node_colour}
          onCheckedChange={(checked) => prefsStore.setUi({ graph_node_colour: checked })}
        />
        <p className="font-mono text-xs text-fg-faint">
          Adds a coloured stripe per node kind on the Notebook&apos;s maths graph. Sources, derived values and charts are already
          told apart by card shape and glyph; this is an extra cue, not the encoding.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="idl1-settings-ribbon-occasional" className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">
          Show occasional commands as buttons
        </label>
        <Switch id="idl1-settings-ribbon-occasional" checked={showOccasional.use()} onCheckedChange={showOccasional.set} />
        <p className="font-mono text-xs text-fg-faint">
          The Notebook ribbon shows the commands you reach for constantly and keeps the rest behind each button&apos;s chevron. Turn
          this on to put Export report, Rescan library and Rebuild catalog on the row as small buttons too.
        </p>
      </div>
    </div>
  );
}
