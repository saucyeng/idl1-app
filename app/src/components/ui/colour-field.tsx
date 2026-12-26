import { ColourPicker } from "@/components/ui/colour-picker";
import { Field } from "@/components/ui/field";
import { colourValueFor, tokenInColourValue } from "@/components/ui/colourValue";
import { Input } from "@/components/ui/input";

/**
 * A labelled colour swatch picker, over the app's existing eight-token {@link ColourPicker}.
 *
 * The free text field is needed: a mark's `stroke` is a free string in `plotForm`'s types, so a workbook may already
 * hold `red`, a hex, or a Plot expression. The swatches write the eight brand tokens, and the field beside them accepts
 * and shows whatever is actually stored. Clearing the field sets the colour back to unset, which is Plot's own default,
 * not black.
 */
export function ColourField({
  label,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  /** The stored colour string, or `undefined` for "not set". */
  value: string | undefined;
  disabled?: boolean;
  /** Fires with the new colour string, or `undefined` when the field is
   *  emptied. Never fires with `""` — an empty field means unset. */
  onChange: (value: string | undefined) => void;
}) {
  const token = tokenInColourValue(value);

  return (
    <Field label={label} disabled={disabled}>
      {(id) => (
        <>
          <ColourPicker colour={token} label={`${label} swatches`} onChange={(next) => onChange(colourValueFor(next))} />
          <Input
            id={id}
            type="text"
            value={value ?? ""}
            disabled={disabled}
            placeholder="auto"
            title="Any CSS colour, or pick a swatch. Empty uses Plot's own default."
            onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
            className="w-28"
          />
        </>
      )}
    </Field>
  );
}
