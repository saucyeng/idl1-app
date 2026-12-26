import { HOWTO_ARTICLE_CLASSES } from "./proseClasses";

/** "Math channels": writing definitions in a workbook. */
export default function MathChannels() {
  return (
    <article className={HOWTO_ARTICLE_CLASSES}>
      <h3>Math channels</h3>
      <p>
        Math channels let you create derived signals by writing expressions over the raw sensor channels.
        Results are computed on demand and can be charted alongside raw data in the notebook.
      </p>

      <h4>Where they live</h4>
      <p>
        A math channel is a math cell in the session&apos;s notebook document — a fenced block of
        {" "}
        <code>name = expression</code> lines, interleaved with prose and charts rather than kept in a separate
        editor screen.
      </p>

      <h4>Writing an expression</h4>
      <p>
        Raw channels are referenced by name in square brackets, for example <code>[IMU0_AccelZ]</code>. A cell
        can define more than one named channel; definitions across the whole notebook share one namespace, so a
        cell can reference a channel defined in another cell.
      </p>

      <h4>Example expressions</h4>
      <table>
        <thead>
          <tr>
            <th>Expression</th>
            <th>What it computes</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><code>{'speed = [GPS_SpeedKmh]'}</code></td>
            <td>GPS speed, km/h</td>
          </tr>
          <tr>
            <td><code>{'smooth = butter(2, 5, "low", [IMU0_AccelZ])'}</code></td>
            <td>The frame sensor&apos;s Z axis with everything above 5 Hz filtered out</td>
          </tr>
          <tr>
            <td><code>{'top = max([GPS_SpeedKmh])'}</code></td>
            <td>One number: the highest speed in the lap</td>
          </tr>
          <tr>
            <td><code>{'fork_p95 = percentile([Front travel (mm)], 95)'}</code></td>
            <td>Fork travel exceeded 5 % of the time, mm, once the ride is solved</td>
          </tr>
        </tbody>
      </table>

      <h4>Using math channels in charts</h4>
      <p>
        Once a math cell evaluates, its named outputs appear in the channel picker when adding a chart, the same
        way raw session channels do. Math channels are evaluated lazily — the expression is stored, not the
        computed values, so a chart updates automatically if you edit the expression later.
      </p>
    </article>
  );
}
