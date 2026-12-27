# Riding-style study: rules fixed before any held-back ride was opened (2026-12-27)

One rider, so this cannot show that a measure tells two riders apart. It can show whether a measure is real, comes back,
and describes the riding rather than the ground, the speed or the sensor mounting.

- **Build rides** (Beacon, GT Force): `d1f49dac`, `e49c621b`. Methods may be changed while looking at these.
- **Held-back rides**: `173461a2`, `2f63d813`, `30f4b6b0`, `93d9364b`, `86d69bea`. Scored once, after freezing. The
  2026-12-22 ride lab used three of them to score other detectors; `173461a2` and `2f63d813` have not been scored before.
- **Transfer rides**: other bikes and tracks, scored after that with nothing changed.

A measure **holds up** when, on the held-back rides, all of these are true:
1. *Place:* p < 0.05, so the detector reads something repeatable.
2. *Within a ride:* a pass that is high on half its 100 m stretches is high on the other half, after place, speed,
   roughness and each ride's average are removed. p < 0.05 after Holm's correction over the measures scored.
3. The *within* result has the same sign and p < 0.05 on at least one transfer set.

If only the *between-ride* result ("pass") is significant, it is reported as "day or sensor mounting, cannot say which".

`synth.py` makes rides with a known answer. With no style in them, 5 % of the tests at p < 0.05 fire (10 of 208), as they
should; with style in braking, lean and pump, those measures are found and steer is not.

Expected before looking: braking, drive and pump pass; air passes place only; corner, steer, roll and pitch fail once speed
is removed; lean_out is the least certain, since a rolled sensor mount imitates it.
