import { HOWTO_ARTICLE_CLASSES } from "./proseClasses";

/** "Tracks and laps": how a ride gets its laps. */
export default function GpsLapGate() {
  return (
    <article className={HOWTO_ARTICLE_CLASSES}>
      <h3>Tracks and laps</h3>
      <p>
        A track is a set of gates: short lines across the trail, drawn on a map. The app finds each time a ride crosses
        them and times the laps between.
      </p>

      <h4>Make a track</h4>
      <p>
        Open a ride in the <strong>Data</strong> tab and create a track from it. The ride&apos;s path is drawn on the map.
        Place the start gate across the trail where laps begin.
      </p>
      <ul>
        <li><strong>A loop:</strong> only the start gate. Each crossing ends one lap and starts the next.</li>
        <li><strong>Top to bottom:</strong> add a finish gate at the end of the run.</li>
        <li><strong>Sectors:</strong> add gates in riding order to time parts of the lap.</li>
      </ul>
      <p>
        Put gates where you ride at speed, away from places the trail passes close to itself or you stop to talk. On a
        top-to-bottom track, passing up to 5 m beyond the end of a gate still counts, because GPS is a few metres out.
      </p>

      <h4>After that</h4>
      <p>
        New rides at that place find their laps on import. The way out and the way back are marked and never count as the
        fastest lap.
      </p>
    </article>
  );
}
