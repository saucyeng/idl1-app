# Riding-style study: results (2026-12-27)

**No measure passed the rules in PROTOCOL.md, so none is called a riding-style measure and no detector went into the engine.**
What the sensors do read reliably is where things happen on the ground: braking, corners, jumps.

## Score card

*Place*: average correlation of 20 held-back Beacon passes (5 rides) with the profile from the two build rides; sliding a pass along
the trail gives 0.13 or less, 95 % of the time. *Within*: does a pass that is high on half its 75 m stretches read high on the other half, after
place, speed, roughness and the recording's average are removed? Correlation, with its chance p.

| Measure | Place | Within, stage 1 (22 passes) | Within, stage 2 (93) | Within, stage 3 (58) |
|---|---|---|---|---|
| Braking, average | 0.94 | 0.07, p 0.36 | -0.28, p 0.97 | -0.20, p 0.94 |
| Braking, share of time | 0.93 | 0.03, p 0.45 | -0.31, p 0.99 | -0.38, p 1.00 |
| Braking, peak | 0.92 | 0.31, p 0.07 | -0.03, p 0.60 | -0.13, p 0.83 |
| Braking in turns | 0.65 | 0.06, p 0.39 | 0.18, p 0.17 | 0.09, p 0.26 |
| Corner load | 0.78 | -0.42, p 0.97 | 0.03, p 0.39 | -0.20, p 0.93 |
| Bike lean against balance | 0.63 | -0.08, p 0.63 | 0.20, p 0.04 | -0.07, p 0.69 |
| Pumping (0.5-3 Hz load) | 0.74 | -0.03, p 0.56 | 0.32, p 0.002 | 0.03, p 0.41 |
| Roll activity | 0.56 | -0.02, p 0.55 | 0.11, p 0.16 | -0.04, p 0.61 |
| Pitch activity | 0.85 | -0.55, p 0.99 | 0.09, p 0.22 | -0.12, p 0.79 |
| Steering activity | 0.65 | 0.16, p 0.29 | 0.31, p 0.003 | -0.19, p 0.92 |
| Airtime | 0.55 | 0.35, p 0.08 | 0.04, p 0.36 | 0.06, p 0.34 |
| Frame shake for the wheels' shake | 0.40 | 0.66, p 0.005 | 0.60, p 0.0002 | 0.44, p 0.001 |

Place p was 0.0005 for every measure, the smallest the test can give. Stage 1 needed p 0.0042 for its best measure.

- **Frame shake for the wheels' shake** missed that by a hair (0.0048) and repeated on both later stages. It is a lead, not a
  result. On the motocross bike engine vibration sits in the same band (25 to 150 Hz), so it may be reading gear and
  throttle. Suspension warming up or a sensor mount working loose would also move it. None of these was tested.
- Pumping and steering passed stage 2 only.

## What this can and cannot say

- **It is one rider.** A rider who always brakes the same way shows nothing here, and would still differ from someone else. So
  failing means "does not vary from pass to pass in a steady way", not "useless for comparing riders".
- **It is nearly all motocross.** Stage 1 is Walden, stage 3 Argyle, and 85 of stage 2's 93 passes are Broome-Tioga; the
  other 8 are Sugarloaf. Mountain bike style is close to untested, because those rides rarely repeat a piece of trail.
- Laps got faster through each motocross day (rank correlation of lap time with order -0.64 to -0.90), so changes with
  speed cannot be separated from changes with time of day.

## What did hold up

- **Jumps are found from raw sensors.** Flights of 0.25 s or more start within 5 m of a flight on another recording 89 % of
  the time at Beacon (sliding: 17 %) and 98 to 99 % on the motocross tracks (sliding: 22 to 42 %). This check was added after
  the scores, with the flight limits already fixed. The engine already has a detector, `airborne` in the physics solver, so
  a second one would be a duplicate; today it only runs with a solve.
- **Braking places can be compared between days**, best of all measures. Averaged over a trail, though, the loss per metre is set
  by the drop in height: on the build rides passes agreed to about 0.004 g. A rider chooses where and how hard to brake, not how much
  energy to shed in total.
- **A bike difference worth following** (seen afterwards, so not a tested result): in turns the motocross bike is leaned
  3.3 to 4.5 deg further than balance needs (left and right averaged), on both sides in all 13 recordings, and usually more
  the harder the turn. On the mountain bikes the bike is leaned about as far as balance needs, to 1.7 deg less. The motocross figure fits pushing the bike down
  under an upright body. Lean against balance is a
  plausible way to tell two riders apart, once each sensor's own roll is removed by averaging left and right turns.

## The test that would settle it

Two riders, one bike, one trail, one day, at least four runs each, taking turns. With a small addition, these scripts could then ask whether a run can be given to
its rider from half of its stretches. Taking turns matters: it keeps the trail drying out or the shock warming up from looking like a rider.

## Problems met

- The first scoring of stages 1 and 2 produced nothing, because the extraction flagged 20 ms around every lost sample and the summer rides
  lose one in every few hundred. That rule was changed before any stage score existed.
- Bromont, Mont-Sainte-Anne and Empire 47 were planned but have at most 2 passes of any one piece of ground.
- Rides without wheel pulses use 1 Hz GPS speed; at Sugarloaf that failed the braking check (0.08 where 1 is exact).
