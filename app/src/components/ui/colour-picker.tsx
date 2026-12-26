/**
 * The eight chart token names a colour picker may offer, never a hex. `state/selection.ts` and
 * `Notebook/theme/series.ts` keep their own copies of this list; `tokenSheet.test.ts` pins all three to `tokens.css`.
 */
const CHART_TOKENS = ["--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5", "--chart-6", "--chart-7", "--chart-8"] as const;

/** Props for [[ColourPicker]]. */
interface ColourPickerProps {
  /** The window's current `colour` (a `--chart-N` token name). */
  colour: string;
  /** Fires with the clicked token name — the caller dispatches
   *  `SET_WINDOW_COLOUR`. */
  onChange: (token: string) => void;
  label: string;
}

/**
 * A row of eight swatch buttons, one per chart token, shared by [[DetailPane]] (a session window), [[LapTable]] (a lap
 * window) and the Notebook Properties form's own [[ColourField]]. Every swatch paints `var(--chart-N)`, never a literal
 * colour.
 */
export function ColourPicker({ colour, onChange, label }: ColourPickerProps) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1">
      {CHART_TOKENS.map((token) => (
        <button
          key={token}
          type="button"
          aria-label={token}
          aria-pressed={token === colour}
          onClick={(e) => {
            e.stopPropagation();
            onChange(token);
          }}
          className="size-4 shrink-0 rounded-full border border-rule outline-offset-2 aria-pressed:outline aria-pressed:outline-2 aria-pressed:outline-fg"
          style={{ backgroundColor: `var(${token})` }}
        />
      ))}
    </div>
  );
}
