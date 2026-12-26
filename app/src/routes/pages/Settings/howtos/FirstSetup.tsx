import { HOWTO_ARTICLE_CLASSES } from "./proseClasses";

/** "First setup": from switching the logger on to seeing the ride's laps. */
export default function FirstSetup() {
  return (
    <article className={HOWTO_ARTICLE_CLASSES}>
      <h3>First setup</h3>

      <h4>1. Connect the logger</h4>
      <p>
        Switch the logger on and open the <strong>Device</strong> tab. Tap <strong>Find logger</strong> and pick yours
        from the list. After the first time, the app connects to it by itself whenever it is on and nearby.
      </p>

      <h4>2. Check its settings</h4>
      <p>
        Each part of the logger has a tile: motion sensors, GPS, wheel speed. Tap one to change it, then
        {" "}
        <strong>Send to logger</strong>. The logger restarts to apply the change.
      </p>

      <h4>3. Record a ride</h4>
      <p>
        Tap <strong>Start recording</strong>, wait for the GPS to have a fix, and ride. Tap <strong>Stop</strong> when
        you are done. The logger saves to its own card, so the phone can stay in your pocket or in the car.
      </p>

      <h4>4. Get the ride</h4>
      <p>
        The Device tab says when the logger has new rides. Tap <strong>Download</strong> and the app fetches and imports
        them. Say which bike you rode when it asks: that is what lets rides on the same setup be compared.
      </p>

      <h4>5. Look at it</h4>
      <p>
        The ride is in the <strong>Data</strong> tab with its laps. Open it in a workbook to compare them. If it shows no
        laps, the app doesn&apos;t know the track yet: see <strong>Tracks and laps</strong>.
      </p>
    </article>
  );
}
