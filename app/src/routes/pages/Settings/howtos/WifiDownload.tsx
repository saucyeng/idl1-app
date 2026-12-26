import { HOWTO_ARTICLE_CLASSES } from "./proseClasses";

/** "Downloading rides": what happens over WiFi, and what to do when it fails. */
export default function WifiDownload() {
  return (
    <article className={HOWTO_ARTICLE_CLASSES}>
      <h3>Downloading rides</h3>
      <p>
        Rides are too big for Bluetooth, so the logger makes its own WiFi network for a download. The app turns that
        network on, asks to join it, fetches the rides, imports them and turns it off again.
      </p>

      <h4>During a download</h4>
      <ul>
        <li>Your phone or computer may warn that the network has no internet. That is expected; stay on it.</li>
        <li>Bluetooth to the logger pauses, and comes back when the download ends.</li>
        <li>Keep the logger close. An hour of riding is roughly 155&nbsp;MB at default settings.</li>
      </ul>

      <h4>If it stops</h4>
      <p>
        Tap <strong>Download</strong> again. It carries on from where it stopped, and nothing is deleted from the logger.
        To fetch an older ride, open the logger&apos;s menu and choose <strong>Sessions on logger</strong>.
      </p>
    </article>
  );
}
