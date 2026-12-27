"""Do the riding measures of style.py hold up on rides they were not chosen on?

    python study.py build   <extract dir>     Nov 21 rides only: reference lines, speed corrections, frozen.json
    python study.py heldout <extract dir>     the held-back Beacon rides, scored once against frozen.json
    python study.py stage1|stage2 <extract dir>   other bikes and tracks: many laps of one ground in a day

Three tests per measure, each against its own chance level:
  place    the measure rises and falls at the same places as in the build rides (chance: slide the pass along the trail)
  pass     with place, speed and roughness (each block's and the whole pass's) taken out, a pass that is high on one half of its 75 m stretches is high on
           the other half (chance: swap passes of the same trail between the halves). This is the riding-style test
  within   the same after each ride's own average is removed, so a sensor knocked out of line between rides cannot pass it
"""
import sys, os, glob, json, pickle, numpy as np, warnings
import style as S
warnings.filterwarnings('ignore', category=RuntimeWarning)
BUILD = ['d1f49dac', 'e49c621b']; HELD = ['173461a2', '2f63d813', '30f4b6b0', '93d9364b', '86d69bea']
GT = (np.array([0.2006384288553494, -0.009330468085738924, 0.9796209283349134]), np.array([-0.9794950936969689, -0.02055307124578998, 0.20041689720662784]))
NAMES = ['brake', 'brake_on', 'brake_peak', 'drive', 'corner', 'lean_out', 'brake_turn', 'pump', 'roll', 'pitch', 'steer', 'air', 'through']
L = 25; HALF = 3; SEG = 600; RNG = np.random.default_rng(1)       # block length m; blocks per alternating stretch

def ride(dirn, pre, calib=None):
    d = S.load(glob.glob(os.path.join(dirn, pre + '*.npz'))[0], calib); d['c'] = S.channels(d); d['s'] = np.cumsum(d['v']) / S.FS; d['id'] = pre; return d
def xy(g, o): return np.c_[(g[:, 2] - o[1]) * 111320 * np.cos(np.radians(o[0])), (g[:, 1] - o[0]) * 111132]
def along(d, t0, t1, o):
    """Samples and GPS place at each metre between two times."""
    i0, i1 = np.searchsorted(d['t'], [t0, t1]); s = d['s'][i0:i1]
    if len(s) < 200 or s[-1] - s[0] < 100: return None
    i = i0 + np.searchsorted(s, s[0] + np.arange(int(s[-1] - s[0]))); g = d['gps']; q = xy(g, o); tt = d['t'][i]
    return i, np.c_[np.interp(tt, g[:, 0], q[:, 0]), np.interp(tt, g[:, 0], q[:, 1])]
def curv(d, i): return S.G0 * d['c']['turn'][i] / np.maximum(d['v'][i], 1.5) ** 2
def reference(d, t0, t1):
    o = d['gps'][np.searchsorted(d['gps'][:, 0], t0).clip(0, len(d['gps']) - 1), 1:3]; r = along(d, t0, t1, o)
    return None if r is None else dict(o=o, P=r[1], k=curv(d, r[0]))
def match(d, ref, t0, t1):
    """Sample index at each reference metre, or None. GPS first, then the shape of the turns."""
    r = along(d, t0, t1, ref['o'])
    if r is None: return None
    i, Q = r; P = ref['P']; n, m = len(P), len(Q)
    if not .8 < m / n < 1.25: return None
    p, q = P[::4], Q[::4]; D = np.linalg.norm(p[:, None] - q[None], axis=2); C = np.full(D.shape, 1e12); C[0, :8] = D[0, :8]; K = np.zeros(D.shape, int)
    for a in range(1, len(p)):                                    # step 0..3 along the pass per reference step, favouring 1
        o = np.stack([np.r_[np.full(k, 1e12), C[a - 1][:len(q) - k]] + w for k, w in ((0, 3.), (1, 0.), (2, 3.), (3, 8.))]); K[a] = o.argmin(0); C[a] = o.min(0) + D[a]
    b = np.zeros(len(p), int); b[-1] = max(len(q) - 8, 0) + C[-1][max(len(q) - 8, 0):].argmin()
    for a in range(len(p) - 1, 0, -1): b[a - 1] = b[a] - K[a][b[a]]
    if np.percentile(D[np.arange(len(p)), b], 85) > 12: return None
    j = np.interp(np.arange(n), np.arange(len(p)) * 4, np.convolve(np.pad(b * 4., 5, mode='edge'), np.ones(11) / 11, 'valid'))
    kq = curv(d, i); lags = np.arange(-14, 15); F = lambda x: S.np.convolve(x, np.ones(5) / 5, 'same'); kr = F(ref['k']); kq = F(kq); cs, ls = [], []
    for a in range(0, n, 25):
        w = np.arange(max(a - 40, 0), min(a + 40, n)); e = [np.mean(np.minimum(np.abs(np.interp(j[w] + l, np.arange(m), kq) - kr[w]), .1)) + 2e-4 * abs(l) for l in lags]; cs.append(a); ls.append(lags[int(np.argmin(e))])
    ls = np.array([np.median(ls[max(k - 1, 0):k + 2]) for k in range(len(ls))]); j = np.maximum.accumulate(j + np.interp(np.arange(n), cs, ls))
    return i[np.clip(np.round(j).astype(int), 0, m - 1)]
def find(d, ref):
    """Every pass of a ride over a reference line: leaves its start, reaches its end, stays within GPS error of it."""
    T = np.arange(d['t'][0] + 3, d['t'][-1] - 3, 1.); g = d['gps']; q = xy(g, ref['o']); X = np.c_[np.interp(T, g[:, 0], q[:, 0]), np.interp(T, g[:, 0], q[:, 1])]
    a = np.linalg.norm(X - ref['P'][0], axis=1) < 14; b = np.linalg.norm(X - ref['P'][-1], axis=1) < 14; s = np.interp(T, d['t'], d['s']); n = len(ref['P']); out = []; last = -1
    for i in np.flatnonzero(a[:-1] & ~a[1:]):
        if i <= last: continue
        j = np.flatnonzero(b & (s > s[i] + .85 * n) & (s < s[i] + 1.2 * n))
        if not len(j): continue
        x = match(d, ref, T[i] - 1, T[j[0]] + 1)
        if x is not None: out.append(x); last = j[0]
    return out
def offset(d, i):
    """Force along the bike, averaged over the metres of a pass, less what its change of speed explains, g. The rest is the
    drop in height, the same for every pass of one piece of ground, so a pass that differs has a tilted or drifting sensor."""
    v = d['v'][[i[0], i[-1]]]; return d['c']['fx'][i].mean() - (v[1] ** 2 - v[0] ** 2) / (2 * S.G0 * len(i))
def tables(x):
    o = np.array([offset(d, i) for d, i in x]); return np.array([table(d, i, f) for (d, i), f in zip(x, o - o.mean())])
def table(d, idx, fx0=0.):
    """[block, measure] with speed, shake first, then NAMES. Blocks with a filled gap or a stop are blank."""
    out = []
    for a in range(0, len(idx) - L, L):
        i, j = idx[a], idx[a + L]
        if j - i < 30 or (j - i) / S.FS > L / 1.2: out.append([np.nan] * (len(NAMES) + 2)); continue
        o = S.blocks(d['c'], i, j, fx0); out.append([np.nan] * (len(NAMES) + 2) if o['gap'] > .02 else [o['speed'], o['shake']] + [o[k] for k in NAMES])
    return np.array(out)

def demean(M, ref=None): return M - np.nanmean(M if ref is None else ref, axis=0, keepdims=True)
def slopes(tabs):
    """How each measure moves with speed and roughness at a fixed place; fitted on the build rides."""
    X = np.concatenate([demean(M).reshape(-1, M.shape[2]) for M in tabs]); B = []
    for k in range(len(NAMES)):
        q = np.isfinite(X[:, [0, 1, k + 2]]).all(1); B.append(np.linalg.lstsq(X[q][:, :2], X[q][:, k + 2], rcond=None)[0].tolist())
    return B
def place(M, base, k, n=2000):
    """Mean correlation of passes with the build profile, and how often a slid profile does as well."""
    b = base[:, k + 2]; N = len(b); sh = np.arange(4, N - 4)
    def score(x, y):
        q = np.isfinite(x) & np.isfinite(y); return np.corrcoef(x[q], y[q])[0, 1] if q.sum() > 8 and x[q].std() > 0 and y[q].std() > 0 else np.nan
    return [score(p[:, k + 2], b) for p in M], [[score(np.roll(p[:, k + 2], s), b) for s in sh] for p in M]
def halves(tabs, ids, B, k, within):
    """Per pass: mean leftover on even and odd 75 m stretches, in units of the leftover's spread; grouped by trail."""
    G = []
    for M, I in zip(tabs, ids):
        if len(M) < 3: continue
        R = demean(M); r = R[:, :, k + 2] - R[:, :, 0] * B[k][0] - R[:, :, 1] * B[k][1]; r = r - np.nanmean(r, 0, keepdims=True)
        e = (np.arange(r.shape[1]) // HALF) % 2 == 0; h = np.c_[np.nanmean(r[:, e], 1), np.nanmean(r[:, ~e], 1)] / (np.nanstd(r) + 1e-12); I = np.array(I)
        h = np.c_[h, np.nanmean(R[:, :, 0], 1), np.nanmean(R[:, :, 1], 1)]          # the pass's own speed and roughness
        if within:
            keep = np.array([(I == i).sum() > 1 for i in I]); h, I = h[keep], I[keep]
            for i in set(I): h[I == i] -= h[I == i].mean(0)
            G += [h[I == i] for i in set(I)]
        else: G.append(h - h.mean(0))
    return [h[np.isfinite(h).all(1)] for h in G]
def split(G, n=5000):
    G = [h for h in G if len(h) > 1]
    if sum(map(len, G)) < 6: return np.nan, np.nan, 0
    f = lambda a, b: float((a * b).sum() / np.sqrt((a * a).sum() * (b * b).sum())); a = np.concatenate([h[:, 0] for h in G]); b = np.concatenate([h[:, 1] for h in G]); X = np.concatenate([h[:, 2:] for h in G]); q = np.concatenate([h[:, 2] ** 2 - (h[:, 2] ** 2).mean() for h in G]); X = np.c_[X, q]
    # a faster pass is faster everywhere, which alone would link the halves: take the pass's speed and roughness out of both
    a, b = (y - X @ np.linalg.lstsq(X, y, rcond=None)[0] for y in (a, b)); r = f(a, b); e = np.cumsum([0] + [len(h) for h in G])
    if not np.isfinite(r): return np.nan, np.nan, len(a)
    nul = [f(np.concatenate([RNG.permutation(a[i:j]) for i, j in zip(e, e[1:])]), b) for _ in range(n)]; return r, (1 + sum(x >= r for x in nul)) / (n + 1), len(a)
def checks(rides, passes, refs):
    """Independent sensors: frame force against wheel-speed change (slope cancels at one place), and turn load against turn rate."""
    a, b = [], []
    for t in passes:
        X = []
        for d, i in passes[t]:
            q = i[::L]; v = d['v'][q]; X.append(np.c_[(v[1:] ** 2 - v[:-1] ** 2) / (2 * S.G0 * L), [d['c']['fx'][q[k]:q[k + 1] + 1].mean() for k in range(len(q) - 1)]])
        if len(X) > 1: X = np.array(X); X = X - X.mean(0); a.append(X.reshape(-1, 2))
    if a: a = np.concatenate(a); print('brake check: force per wheel-speed change %.2f (1 is exact), r %.2f, %d blocks' % ((a[:, 0] @ a[:, 1]) / (a[:, 0] @ a[:, 0]), np.corrcoef(a.T)[0, 1], len(a)))
    for d in rides:
        if d['wheel']:
            k = d['v'] > 3; u, w = S.bp(d['a'][:, 0], .15, .6)[k], S.bp(np.gradient(d['v'], 1 / S.FS), .15, .6)[k] / S.G0; print(d['id'], 'force along the bike against wheel acceleration, 0.15-0.6 Hz: r %.2f' % np.corrcoef(u, w)[0, 1], end='; ')
        c = d['c']; k = (d['v'] > 4) & (np.abs(c['turn']) > .25) & ~S.np.convolve(c['air'], np.ones(200), 'same').astype(bool); m = np.sqrt(c['fx'] ** 2 + c['fy'] ** 2 + c['fz'] ** 2)[k]; e = np.sqrt(1 + c['turn'][k] ** 2)
        s = np.sign(c['turn'][k]); print(d['id'], 'wheel ok' if d['wheel'] else 'GPS speed', 'turn load r %.2f slope %.2f;' % (np.corrcoef(m, e)[0, 1], np.polyfit(e, m, 1)[0]), 'tilt into left / right turns %.1f / %.1f deg' % (c['tilt'][k][s > 0].mean(), -c['tilt'][k][s < 0].mean()), 'steer axis', np.round(d['steer_axis'], 2))

def score(sets, base=None):
    """sets: list of (tables, ids, slopes). Prints one line per measure over all sets together."""
    print('%-11s %22s %24s %24s' % ('measure', 'place r (chance95) p', 'pass r  p  n', 'within r  p  n'))
    for k, nm in enumerate(NAMES):
        pr = (np.nan,) * 3
        if base is not None:
            s, z = [], []
            for M, b in zip(sets[0][0], base):
                a, c = place(M, b, k); s += a; z += c
            z = [np.array([x for x in c if np.isfinite(x)]) for c in z]; q = [i for i in range(len(s)) if np.isfinite(s[i]) and len(z[i])]
            if q: m = np.mean([s[i] for i in q]); nul = np.mean([RNG.choice(z[i], 2000) for i in q], 0); pr = (m, np.percentile(nul, 95), (1 + (nul >= m).sum()) / 2001)
        r = [split(sum((halves(T, I, B, k, w) for T, I, B in sets), [])) for w in (False, True)]
        print('%-11s %8.2f (%5.2f) %6.4f %8.2f %7.4f %4d %10.2f %7.4f %4d' % (nm, *pr, *r[0], *r[1]))
def lines(rides, downhill, most=40):
    """Reference lines: 600 m pieces of continuous riding, each piece of ground once."""
    R = {}; o = rides[0]['gps'][0, 1:3]; seen = np.zeros((0, 2))
    for d in rides:
        for a, b in S.runs(np.interp(d['t'], d['t'], S.lp(d['v'], .1)) > 2.5, 3000):
            s0 = d['s'][a] + 10
            while s0 + SEG < d['s'][b - 1] and len(R) < most:
                i, j = np.searchsorted(d['s'], [s0, s0 + SEG]); s0 += SEG / 4; g = d['gps']; h = np.interp(d['t'][[i, j]], g[:, 0], g[:, 3])
                if d['t'][j] - d['t'][i] > SEG / 2.5 or np.sqrt((d['c']['ew'][i:j] ** 2).mean()) < .35 or (downhill and h[0] - h[1] < .04 * SEG): continue
                r = reference(d, d['t'][i], d['t'][j])
                if r is None: continue
                P = xy(np.c_[r['P'][:, 0] * 0, r['P'][:, 1] / 111132 + r['o'][0], r['P'][:, 0] / (111320 * np.cos(np.radians(r['o'][0]))) + r['o'][1]], o)[::10]
                if len(seen) and np.mean(np.min(np.linalg.norm(P[:, None] - seen[None], axis=2), 1) < 12) > .15: continue
                seen = np.r_[seen, P]; R['%s-%d' % (d['id'][:4], len(R))] = r; s0 += SEG * .75
    return R
def group(rides, refs, least, day):
    P = {t: [(d, i) for d in rides for i in find(d, r)] for t, r in refs.items()}; P = {t: x for t, x in P.items() if len(x) >= least}
    for t, x in P.items(): print(t, 'passes', ' '.join(d['id'][:4] for d, _ in x))
    return P, [tables(P[t]) for t in P], [['day' if day else d['id'] for d, _ in P[t]] for t in P]
SETS = dict(bromont=['96d10edc', 'e594cce4', 'be921e21', '5d75ecc3', '9b7dc730', 'c25532f7', '7405419b', 'c464b68a', 'a8e143e0', '04cc4f36', '76f119d6', '2d9d9409', 'df80ebdb'],
            walden=['4f3f3032', '3dc6ae65', '043c7d22', '7b3cf253'], msa=['332da8aa', '41139201', '22cd1329', '49d41181', 'dcd3d4d6', '0e51d08f', '2676b870'],
            sugarloaf=['4b43c264', 'bb8a05b6', 'b1a0e540', '75dcf292', '034fbef9', '583923bd', '1d4f0296', 'fa55837b', '524ce334', 'fbaf9d52', 'bd7883e4', '31cf094a', 'c0b174fb'],
            broome=['1a5d2cdb', 'cb5662da', '1995bf54', '103bc2bf'], empire=['779387be', 'f7afe880', '6ecd8494', '63f7e2d4', '52e97f9f', 'b364d972', '60cab7d2', 'e6b2da01'],
            argyle=['388740a1', 'ed9a4fa1', '4df7fef6', '9cc2b31a', '9b351991'])
MOTO = ('walden', 'broome', 'argyle'); STAGE = dict(stage1=['bromont', 'walden', 'msa'], stage2=['sugarloaf', 'broome', 'empire'], stage3=['argyle'])
def files(dirn, names): return [glob.glob(os.path.join(dirn, n + '*.npz'))[0] for n in names]
if __name__ == '__main__':
    mode, dirn = sys.argv[1:3]
    if mode == 'build':
        rides = [ride(dirn, n, GT) for n in BUILD]; up, fw = S.own_axes(files(dirn, BUILD)); R = rides[0]['R']; print('own axes against the calibration, deg: up %.1f, sideways %.1f' % tuple(np.degrees(np.arccos([up @ R[2], np.cross(up, fw) @ R[1]]))))
        refs = lines(rides, True); P, T, I = group(rides, refs, 2, False); checks(rides, P, refs); B = slopes(T); score([(T, I, B)])
        pickle.dump(dict(refs={t: refs[t] for t in P}, B=B, base={t: np.nanmean(M, 0) for t, M in zip(P, T)}), open('frozen.pkl', 'wb'))
    elif mode == 'heldout':
        Z = pickle.load(open('frozen.pkl', 'rb')); rides = [ride(dirn, n, GT) for n in HELD]; P, T, I = group(rides, Z['refs'], 1, False); checks(rides, P, Z['refs']); score([(T, I, Z['B'])], [Z['base'][t] for t in P])
    else:
        out = {}
        for nm in STAGE[mode]:
            print('\n==', nm); cal = S.own_axes(files(dirn, SETS[nm])); rides = [ride(dirn, n, cal) for n in SETS[nm]]; refs = lines(rides, nm not in MOTO); P, T, I = group(rides, refs, 4, nm not in MOTO)
            if P: checks(rides, P, refs); out[nm] = (T, I, slopes(T)); score([out[nm]])
        print('\n==', mode, 'together'); score(list(out.values()))
