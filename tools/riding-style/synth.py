"""Made-up rides with a known answer, to check study.py: a rider whose braking, lean and pump vary by pass, one line."""
import sys, os, json, numpy as np
from scipy.spatial.transform import Rotation as Rn
out, eff = sys.argv[1], float(sys.argv[2]); os.makedirs(out, exist_ok=True); rng = np.random.default_rng(int(sys.argv[3])); n = 1500; H = -.08 * np.arange(1500); s = np.arange(n); F = lambda w: np.convolve(np.random.default_rng(int(w * 10)).normal(size=n + 200), np.ones(int(w)) / w, 'same')[100:-100]
kap = F(20) * .25; sl = -.12 + F(60) * .3; rough = 1 + np.clip(F(30) * 3, -.7, 2); v0 = 7 + F(80) * 6; up = np.array([.2, -.0093, .98]); up /= np.linalg.norm(up); fw = np.array([-.98, -.02, .2]); fw -= up * (up @ fw); fw /= np.linalg.norm(fw); R = np.stack([fw, np.cross(up, fw), up])
for sid in ('d1f49dac', 'e49c621b', '173461a2', '2f63d813', '30f4b6b0', '93d9364b', '86d69bea', '4f3f3032', '3dc6ae65', '043c7d22', '7b3cf253'):
    W = []; laps = []; t = 0; off = rng.normal(0, .01, 3)
    for p in range(4):
        st = rng.normal(size=3) * eff; v = np.clip(v0 * (1 + .04 * rng.normal()), 2.5, 14); dt = 1 / v; T = t + np.cumsum(dt); g = np.arange(t, T[-1], .01); ss = np.interp(g, T, s); vv = np.interp(ss, s, v); th = np.interp(ss, s, sl); k = np.interp(ss, s, kap)
        fx = np.gradient(vv, .01) / 9.80665 + th * 0 + np.interp(ss, s, F(25)) * .5 - .1 - .04 * st[0] * np.sign(np.sin(ss / 9)); tr = vv ** 2 * k / 9.80665; fy = .06 * tr * (1 + st[1]) ; fz = np.sqrt(1 + tr ** 2) + (1 + .3 * st[2]) * .15 * np.sin(ss / 2)
        a = np.c_[fx, fy, fz] + off + rng.normal(size=(len(g), 3)) * .1; lean = np.arctan(tr); w = np.degrees(np.c_[np.gradient(lean, .01), vv * k * np.sin(lean), vv * k * np.cos(lean)]) + rng.normal(size=(len(g), 3))
        hd = np.cumsum(vv * k) * .01; x = np.cumsum(vv * np.cos(hd)) * .01; y = np.cumsum(vv * np.sin(hd)) * .01; W.append((a, w, x, y, vv, np.interp(ss, s, rough), np.interp(ss, s, H))); laps.append(dict(track='made-up', start=g[0] + 2, end=g[-1] - 1)); t = g[-1] + .01
        m = 1500; W.append((np.tile([0, 0, 1.], (m, 1)) + rng.normal(size=(m, 3)) * .01, rng.normal(size=(m, 3)), np.linspace(x[-1], 0, m), np.linspace(y[-1] + 60, 60, m), np.full(m, .5), np.full(m, .1), np.linspace(H[-1], 0, m))); t += 15
    a, w, x, y, v, r, hh = [np.concatenate(z) for z in zip(*W)]; N = len(a); tt = np.arange(N) * .01; AS, GS = 200 / 32767, 4000 / 32767; steer = rng.normal(size=N)[:, None] * 20 * np.array([[-.45, 0, .89]]); steer = np.apply_along_axis(lambda q: np.convolve(q, np.ones(10) / 10, 'same'), 0, steer)
    Rf = Rn.from_euler('xyz', [80, 20, 10], degrees=True).as_matrix(); hinge = np.convolve(rng.normal(size=N), np.ones(8) / 8, 'same')[:, None] * 60 * np.array([[0, 1., 0]]); A = np.stack([a @ R, a @ Rf, a @ Rf]); G = np.stack([w @ R, (w + steer) @ Rf, (w + hinge) @ Rf]); q = np.arange(0, N, 10); e = rng.normal(size=(2, len(q) // 50 + 2)) * 2.5
    e = np.stack([np.interp(np.arange(len(q)), np.arange(e.shape[1]) * 50, z) for z in e]); cum = np.cumsum(v) * .01
    np.savez(os.path.join(out, sid + 'x.npz'), t0=0., A=np.round(A / AS).astype(np.int16), G=np.round(G / GS).astype(np.int16), a_scale=AS, g_scale=GS, E=np.round(np.stack([r, 2 * r, 2 * r]) / AS).astype(np.int16), gap=np.zeros(N, bool),
             wf=np.interp(np.arange(0, cum[-1], .19), cum, tt), wr=np.zeros(0), gps=np.c_[tt[q], 41.5 + (y[q] + e[0]) / 111132, -73.9 + (x[q] + e[1]) / (111320 * np.cos(np.radians(41.5))), hh[q], v[q] * 3.6, 0 * q, 0 * q], hr=np.zeros((0, 2)), info=json.dumps(dict(laps=laps)))
