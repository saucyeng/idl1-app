import { useEffect, useId, useMemo, useState } from "react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { listSessions, listTracks } from "@/ipc/catalog";
import { suggestVenue } from "@/ipc/trackEditor";
import { useCatalogRevision } from "@/state/catalogRevision";
import { libraryVenues, nearbyTrackHint, venueChoices, type VenueChoice, type VenueHint } from "./venueChoices";

/** The library's venue names (tracks and rides), on mount and on every
 *  `catalog_changed`. Empty until the first list arrives, and left as it was
 *  when a list fails: the field still takes a typed name. */
export function useLibraryVenues(): string[] {
  const catalogRev = useCatalogRevision();
  const [venues, setVenues] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    Promise.all([listTracks(), listSessions()])
      .then(([tracks, sessions]) => {
        if (!cancelled) setVenues(libraryVenues(tracks, sessions));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [catalogRev]);
  return venues;
}

/** The venue of the nearest named track within 2 km of (`lat`, `lon`)
 *  (`suggest_venue`, C3 §3.14), leaving out `excludeTrackId`; `null` with no
 *  point, no such track, or a failed call. Asked again when the point moves
 *  (a gate placed: a click, never a drag) or the library changes; only the
 *  newest answer is kept. */
export function useNearbyVenue(lat: number | null, lon: number | null, excludeTrackId: string | null): VenueHint | null {
  const catalogRev = useCatalogRevision();
  const [hint, setHint] = useState<VenueHint | null>(null);
  useEffect(() => {
    if (lat === null || lon === null) {
      setHint(null);
      return;
    }
    let cancelled = false;
    suggestVenue(lat, lon, excludeTrackId)
      .then((s) => {
        if (!cancelled) setHint(s === null ? null : nearbyTrackHint(s));
      })
      .catch(() => {
        if (!cancelled) setHint(null);
      });
    return () => {
      cancelled = true;
    };
  }, [lat, lon, excludeTrackId, catalogRev]);
  return hint;
}

/** The text one list entry shows. */
function choiceLabel(choice: VenueChoice): string {
  return choice.kind === "create" ? `Create "${choice.value}"` : choice.value;
}

/**
 * The venue combobox (Isaac, 2026-11-08 and 2026-12-05): a text field whose
 * list, while it has focus, offers the venue the location suggests, then the
 * library's venues matching what has been typed, then "Create '<text>'" for
 * a new name. Arrow keys move through the list, Enter takes the highlighted
 * entry, Escape closes it; typing a name and leaving the field keeps it.
 * Choosing is `onChange` with the venue's name, exactly as typing it.
 */
export function VenueField({
  value,
  onChange,
  options,
  suggested = null,
  className,
}: {
  value: string;
  onChange: (venue: string) => void;
  /** The library's venues ([[useLibraryVenues]]). */
  options: readonly string[];
  /** The venue the location suggests, shown first. */
  suggested?: VenueHint | null;
  className?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const choices = useMemo(() => venueChoices(options, value, suggested), [options, value, suggested]);
  const shown = open && choices.length > 0;

  const take = (choice: VenueChoice) => {
    onChange(choice.value);
    setOpen(false);
  };

  return (
    <div className={cn("relative", className)}>
      <Input
        type="text"
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        value={value}
        placeholder={suggested?.venue ?? undefined}
        onFocus={() => {
          setOpen(true);
          setActive(0);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (!shown) {
            if (e.key === "ArrowDown") setOpen(true);
            return;
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((i) => (i + step + choices.length) % choices.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            take(choices[Math.min(active, choices.length - 1)]);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {shown && (
        <ul
          id={listId}
          role="listbox"
          className="absolute top-full right-0 left-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-[var(--radius-card)] border border-rule bg-surface-2 p-1 text-fg"
        >
          {choices.map((choice, i) => (
            <li
              key={`${choice.kind}-${choice.value}`}
              role="option"
              aria-selected={i === active}
              // mousedown, not click: the field's blur would close the list first.
              onMouseDown={(e) => {
                e.preventDefault();
                take(choice);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn(
                "flex cursor-default flex-col rounded-[var(--radius-structural)] px-2 py-1.5 font-mono text-sm select-none",
                i === active && "bg-control-active",
                choice.kind === "create" && "text-fg-dim",
              )}
            >
              <span>{choiceLabel(choice)}</span>
              {choice.kind === "suggested" && <span className="text-xs text-fg-dim">{choice.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
