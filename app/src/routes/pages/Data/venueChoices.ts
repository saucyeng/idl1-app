/** The venue combobox's model (`VenueField.tsx`): the library's venues, and
 *  what the list under the field offers for what has been typed. A venue is
 *  a name on tracks and rides, not a record of its own, so "creating" one is
 *  only using a name no track or ride carries yet. */

/** The distinct, non-blank venue names on `tracks` and `sessions`, trimmed
 *  and sorted. Names differing only in case are one venue, spelt as its
 *  first occurrence (tracks before rides). */
export function libraryVenues(tracks: readonly { venue_name: string }[], sessions: readonly { venue_name: string }[]): string[] {
  const byKey = new Map<string, string>();
  for (const row of [...tracks, ...sessions]) {
    const name = row.venue_name.trim();
    if (name === "") continue;
    const key = name.toLocaleLowerCase();
    if (!byKey.has(key)) byKey.set(key, name);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

/** One entry in the list under the venue field. */
export type VenueChoice =
  /** The venue the location suggests (`hint` says why). */
  | { kind: "suggested"; value: string; hint: string }
  /** A venue already in the library. */
  | { kind: "venue"; value: string }
  /** The typed text, a name the library does not have yet. */
  | { kind: "create"; value: string };

/** The venue the location suggests, and why, for [[venueChoices]]. */
export interface VenueHint {
  venue: string;
  /** E.g. "Nearest track: Walden MX (300 m)". */
  hint: string;
}

/** What the list offers for `text` typed in the field: the suggested venue
 *  first when it matches, then the library's venues containing the text
 *  (case ignored), then "Create '<text>'" when nothing matches it exactly.
 *  Nothing is offered for a field that already holds exactly the one
 *  matching venue. */
export function venueChoices(options: readonly string[], text: string, suggested: VenueHint | null): VenueChoice[] {
  const typed = text.trim();
  const needle = typed.toLocaleLowerCase();
  const matches = (name: string) => name.toLocaleLowerCase().includes(needle);
  const same = (name: string) => name.toLocaleLowerCase() === needle;

  const choices: VenueChoice[] = [];
  const suggestedName = suggested?.venue.trim() ?? "";
  if (suggested !== null && suggestedName !== "" && matches(suggestedName)) {
    choices.push({ kind: "suggested", value: suggestedName, hint: suggested.hint });
  }
  for (const name of options) {
    if (!matches(name) || name.toLocaleLowerCase() === suggestedName.toLocaleLowerCase()) continue;
    choices.push({ kind: "venue", value: name });
  }
  const exact = choices.some((c) => same(c.value));
  if (typed !== "" && !exact) choices.push({ kind: "create", value: typed });
  if (choices.length === 1 && choices[0].kind !== "create" && same(choices[0].value)) return [];
  return choices;
}

/** The venue of the first track this ride crossed that has one (its visits
 *  in recorded order, idl0 §24.10's rule, as `trackRow.ts`'s
 *  `resolveDisplayVenue` reads it), with the track it came from; `null`
 *  when no visited track has a venue. A visit to a track no longer in
 *  `tracks` is skipped. */
export function visitedTrackVenue(
  visits: readonly { track_id: string }[],
  tracks: readonly { track_id: string; name: string; venue_name: string }[],
): VenueHint | null {
  const byId = new Map(tracks.map((t) => [t.track_id, t]));
  for (const visit of visits) {
    const track = byId.get(visit.track_id);
    if (track === undefined || track.venue_name.trim() === "") continue;
    return { venue: track.venue_name.trim(), hint: `Track ridden: ${track.name}` };
  }
  return null;
}

/** The hint for [[venueChoices]] from `suggest_venue`'s answer. */
export function nearbyTrackHint(suggestion: { venue_name: string; track_name: string; distance_m: number }): VenueHint {
  const km = suggestion.distance_m >= 1000;
  const where = km ? `${(suggestion.distance_m / 1000).toFixed(1)} km` : `${Math.round(suggestion.distance_m)} m`;
  return { venue: suggestion.venue_name, hint: `Nearest track: ${suggestion.track_name} (${where})` };
}
