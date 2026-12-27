# Riding-style study: rules fixed before any held-back ride was opened (2026-12-27)

One rider, so this cannot show that a measure tells two riders apart. It can show whether a measure is real, comes back,
and describes the riding rather than the ground, the speed or the sensor mounting.

- **Build rides** (Beacon, GT Force): `d1f49dac`, `e49c621b`. Methods may be changed while looking at these.
- **Held-back rides**: `173461a2`, `2f63d813`, `30f4b6b0`, `93d9364b`, `86d69bea`. Scored once, after freezing. The
  2026-12-22 ride lab used three of them to score other detectors; `173461a2` and `2f63d813` have not been scored before.
- **Stage 1**: Bromont and Mont-Sainte-Anne (GT Fury), Walden MX (GasGas). **Stage 2**: Sugarloaf (GT Fury), Empire 47
  (GT Force), Broome-Tioga (GasGas). Each is one day of repeated runs, never used by the ride lab except Walden.

## Changed after the first look at the build rides, before any other ride was opened

The build rides hold only 2 or 3 passes of each trail, so Beacon cannot carry the *within* test. The days of repeated runs
carry it instead, and Beacon keeps the *place* test. Also changed: trails are cut into 600 m pieces of ground so no timed
lap is needed; the bike's axes come from the swingarm hinge (the first method was 15 to 18 deg off); and each pass's
offset along the bike is removed, using that the total energy lost on one piece of ground is fixed by its drop in height.
So the braking measures ask *how* that energy was shed (short and hard, or dragged), not how much.

A measure **holds up** when all of these are true:
1. *Place*, held-back Beacon rides: p < 0.05.
2. *Within*, stage 1 together: p < 0.05 after Holm's correction over the measures. "Within" compares 75 m stretches of one
   pass after place, speed, roughness and the day's average (moto: the recording's average) are removed.
3. *Within*, stage 2 together, unchanged: p < 0.05, same sign.

Place without the rest means "reads the ground". Results per place are reported too, so one venue cannot carry a claim.

**Frozen** after the second look at the build rides (5 pieces of ground, 11 passes). `drive` is dropped: it is zero on over 90 %
of descending blocks. Holm's correction is over the other 12. The energy rule held: the offset of a pass from the others on
the same ground was 0.004 g (median spread), against 0.1 to 0.2 g of average drag and braking.

**Changed after freezing, before any stage score existed.** The first stage runs scored nothing: the extraction flagged 20 ms
each side of every filled sample, and those rides lose one sample in every few hundred, so every block was thrown out.
Only gaps of 20 ms or more are flagged now. GPS rows are kept when only their accuracy figure is missing. Bromont,
Mont-Sainte-Anne and Empire 47 turned out to have too few repeats of any one piece of ground, so stage 1 is Walden and
stage 2 is Broome-Tioga with a little Sugarloaf. That makes the *within* test nearly all motocross, on one bike.
**Stage 3**, Argyle (GasGas), is added as one more unseen day and is reported whatever it shows.

`synth.py` makes rides with a known answer. With no style in them, about 5 % of tests at p < 0.05 fire, as they should;
with style in braking, lean and pump, brake_peak, lean_out and pump are found and steer is not.

Expected before looking: braking, drive and pump pass; air passes place only; corner, steer, roll and pitch fail once speed
is removed; lean_out is the least certain, since a rolled sensor mount imitates it.
