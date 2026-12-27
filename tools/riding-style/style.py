"""Raw-sensor riding measures on an extracted ride (extract.py). Bike axes: x forward, y left, z up. No solver.

What an accelerometer on the frame reads is force per unit mass other than gravity, in g. So:
  x  braking and drag (negative) or drive (positive), whatever the slope
  y  zero in a balanced turn; not zero when the bike is leaned more or less than rider and bike together
  z  1/cos(lean) in a balanced turn, near 0 in the air
"""
import json, numpy as np
from scipy.signal import butter, sosfiltfilt
FS = 100.; G0 = 9.80665
def lp(x, f, n=2): return sosfiltfilt(butter(n, f, fs=FS, output='sos'), x, axis=0)
def bp(x, a, b, n=2): return sosfiltfilt(butter(n, [a, b], 'band', fs=FS, output='sos'), x, axis=0)
def runs(m, mn=1, gap=0):
    o = []
    for a, b in np.flatnonzero(np.diff(np.r_[0, np.asarray(m, int), 0])).reshape(-1, 2):
        if o and a - o[-1][1] < gap: o[-1][1] = b
        else: o.append([a, b])
    return [x for x in o if x[1] - x[0] >= mn]
def debounce(t, f=.45):
    while len(t) > 20:
        dt = np.diff(t); p = np.pad(dt, 6, mode='edge'); m = np.median(np.lib.stride_tricks.sliding_window_view(p, 13), axis=1)
        bad = np.zeros(len(t), bool); bad[np.where(dt < f * m)[0] + 1] = True; bad[1:] &= ~bad[:-1]
        if not bad.any(): break
        t = t[~bad]
    return t
def kabsch(P, Q):
    """Rotation R with R @ P ~ Q, rows are samples."""
    U, _, V = np.linalg.svd(P.T @ Q); D = np.diag([1, 1, np.sign(np.linalg.det(V.T @ U.T))]); return V.T @ D @ U.T

def own_axes(paths):
    """(up, forward) of the frame pod from the rides themselves: up is the usual force, sideways is the hinge the swingarm
    turns about, and the wheels' or GPS speed-ups say which way is forward. Rides of one day share one answer."""
    ups, ys = [], []; vote = 0.
    for p in paths:
        z = np.load(p); t = float(z['t0']) + np.arange(len(z['gap'])) / FS; g = z['gps']; g = g[np.isfinite(g[:, :6]).all(1)]; v = lp(np.interp(t, g[:, 0], g[:, 4] / 3.6), .3)
        k = v > 3
        if k.sum() < 3000: continue
        a = z['A'][0] * float(z['a_scale']); G = [lp(z['G'][i] * float(z['g_scale']), 8)[k][::3] for i in (0, 2)]; up = np.median(a[k], 0); up /= np.linalg.norm(up)
        s = (np.linalg.norm(G[0], axis=1) < 150) & (np.linalg.norm(G[1], axis=1) < 300); R = kabsch(G[1][s], G[0][s])
        for _ in range(3):                                        # the hinge motion itself biases the first fit, so take it out
            e = G[1] @ R.T - G[0]; y = np.linalg.eigh(e[s].T @ e[s])[1][:, -1]; q = np.eye(3) - np.outer(y, y); q = s & (np.abs(e @ y) < 25); R = kabsch(G[1][q], G[0][q])
        ups.append(up); y = y - up * (y @ up); y /= np.linalg.norm(y); ys.append(y if not ys or y @ ys[0] > 0 else -y)
        vote += np.corrcoef(lp(a, .3)[k] @ np.cross(ys[-1], up), np.gradient(v, 1 / FS)[k])[0, 1]
    up = np.mean(ups, 0); up /= np.linalg.norm(up); y = np.mean(ys, 0); y -= up * (y @ up); y /= np.linalg.norm(y); fw = np.cross(y, up)
    return up, fw if vote > 0 else -fw

def load(path, calib=None):
    """calib: (up, forward) of the frame pod from a bike file or own_axes; without it, own_axes of this ride."""
    z = np.load(path); d = dict(info=json.loads(str(z['info'])), gap=z['gap'], hr=z['hr'])
    n = len(z['gap']); d['t'] = t = float(z['t0']) + np.arange(n) / FS
    A = z['A'].astype(np.float32) * float(z['a_scale']); G = z['G'].astype(np.float32) * float(z['g_scale']); d['E'] = z['E'] * float(z['a_scale'])
    g = z['gps']; g = g[np.isfinite(g[:, :6]).all(1)]; d['gps'] = g
    gv = np.interp(t, g[:, 0], g[:, 4] / 3.6)
    wf = debounce(z['wf']); d['wheel'] = len(wf) > 500
    if d['wheel']:
        # GPS gives metres per pulse, robustly, where moving; a dead pickup falls back to GPS speed
        c = np.interp(t, wf, np.arange(len(wf))); r = np.gradient(lp(c, .5), 1 / FS); k = (gv > 3) & (r > 1)
        d['m_per_pulse'] = m = float(np.median(gv[k] / r[k])) if k.sum() > 1000 else np.nan
        # differencing over 12 pulses (one turn) cancels uneven magnet spacing at speed
        w = (np.interp(t + .15, wf, np.arange(len(wf))) - np.interp(t - .15, wf, np.arange(len(wf)))) / .3 * m
        d['v_agree'] = float(np.mean(np.abs(lp(w, .3)[k] - gv[k]) < 1)) if k.any() else 0.
        v = w if d['v_agree'] > .8 else gv; d['wheel'] = d['v_agree'] > .8
    else: v = gv
    d['v'] = np.maximum(lp(v, 2), 0); mov = d['v'] > 3
    a = A[0]
    up, fw = map(np.asarray, own_axes([path]) if calib is None else calib)
    fw = fw - up * (fw @ up); fw /= np.linalg.norm(fw); R = np.stack([fw, np.cross(up, fw), up]); d['R'] = R
    d['a'] = a @ R.T; d['w'] = G[0] @ R.T; d['A'] = A
    P = lp(G[1], 5)[mov][::10]; Q = lp(d['w'], 5)[mov][::10]; k = np.linalg.norm(Q, axis=1) < 150; R1 = kabsch(P[k], Q[k])
    rel = G[1] @ R1.T - d['w']; d['rel'] = rel
    C = bp(rel, .5, 8)[mov]; ax = np.linalg.eigh(C.T @ C)[1][:, -1]; ax *= np.sign(ax[2]); d['steer_axis'] = ax; d['steer_rate'] = rel @ ax
    return d

def channels(d):
    """Per-sample signals the block measures are made from."""
    a, w, v = d['a'], np.radians(d['w']), d['v']; c = {}
    s = lp(a, 1.); c['fx'], c['fy'], c['fz'] = s.T
    # the turn rate about the vertical: the frame's rates along the slow specific-force direction
    f = lp(a, .7); n = f / np.linalg.norm(f, axis=1, keepdims=True); c['turn'] = lp((w * n).sum(1), 1.) * v / G0
    c['tilt'] = np.degrees(np.arctan2(c['fy'], np.maximum(c['fz'], .3)))
    c['pump'] = bp(a[:, 2], .5, 3); c['roll'] = bp(d['w'][:, 0], .3, 5); c['pitch'] = bp(d['w'][:, 1], .3, 5); c['steer'] = bp(d['steer_rate'], 1, 8)
    m = [np.sqrt(sum(np.convolve(d['A'][i][:, j], np.ones(5) / 5, 'same') ** 2 for j in range(3))) for i in range(3)]
    c['air'] = np.zeros(len(v), bool)
    for i, j in runs((m[0] < .6) & (m[1] < .9) & (m[2] < .9) & (v > 3), 18, 3): c['air'][i:j] = True
    c['v'] = v; c['ew'] = np.sqrt((d['E'][1] ** 2 + d['E'][2] ** 2) / 2); c['ef'] = d['E'][0]; c['gap'] = d['gap']; return c

def blocks(c, i0, i1, fx0=0.):
    """Measures of the samples i0:i1 of `channels`; fx0 is this pass's offset along the bike, g."""
    s = slice(i0, i1); x = {k: q[s] for k, q in c.items()}; o = {}; x['fx'] = x['fx'] - fx0; br = np.maximum(-x['fx'] - .15, 0); on = x['fx'] < -.25; T = np.abs(x['turn']); tn = T > .3
    o['speed'] = np.log(max(x['v'].mean(), .5)); o['brake'] = br.mean(); o['brake_on'] = on.mean()
    o['brake_peak'] = np.percentile(-x['fx'], 95); o['drive'] = np.maximum(x['fx'] - .05, 0).mean()
    o['corner'] = np.sqrt((x['turn'] ** 2).mean())
    o['lean_out'] = (x['tilt'] * x['turn']).sum() / max((x['turn'] ** 2).sum() ** .5 * len(T) ** .5, 1e-6) if tn.mean() > .2 else np.nan
    o['brake_turn'] = (br * tn).sum() / br.sum() if br.mean() > .01 else np.nan
    o['pump'] = x['pump'].std(); o['roll'] = x['roll'].std(); o['pitch'] = x['pitch'].std(); o['steer'] = x['steer'].std()
    o['air'] = x['air'].sum() / FS; o['shake'] = np.log(np.sqrt((x['ew'] ** 2).mean()) + .01); o['through'] = np.log(np.sqrt((x['ef'] ** 2).mean()) + .01) - o['shake']
    for k in ('corner', 'pump', 'roll', 'pitch', 'steer'): o[k] = np.log(o[k] + 1e-3)   # these scale with speed, so work in ratios
    o['gap'] = x['gap'].mean(); return o
