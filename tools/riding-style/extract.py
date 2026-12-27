"""Shrink rides for the riding-style study: every pod at 100 Hz, plus wheel pulses, GPS and heart rate.

    python extract.py <library data dir> <out dir> <id prefix> [<id prefix> ...]

Reads the library only. The rider's notes are never copied: from session.json it takes the bike, the
rider field, and the laps' tracks and times, nothing else. One .npz per ride:
  t0, fs         start of the 100 Hz grid, s on the session clock, and its rate
  A, G           [pod, sample, axis] int16; multiply by a_scale (g) or g_scale (deg/s). Low-passed at 40 Hz
  E              [pod, sample] int16 * a_scale: 25-150 Hz vibration of each pod, RMS over 0.05 s, g
  gap            samples inside a filled gap of any pod, for gaps of 20 ms or more
  wf, wr         wheel pulse times, s;  gps [n, 7] t lat lon alt speed_kmh heading hdop;  hr [n, 2] t bpm
  info           JSON: session_id, bike_id, rider, laps, channels
"""
import json, os, sys, time
for k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"): os.environ[k] = "1"
import numpy as np, pyarrow as pa, pyarrow.parquet as pq
from scipy.signal import butter, sosfiltfilt
pa.set_cpu_count(1); pa.set_io_thread_count(1)
FS, FI = 100., 500.

def column(p, name):
    """(times s, values) of one channel, nulls dropped and its stored scale applied."""
    m = p.schema_arrow.field(name).metadata or {}; T, V = [], []
    for g in range(p.metadata.num_row_groups):
        b = p.read_row_group(g, columns=['t', name], use_threads=False)
        c = b.column(name).combine_chunks(); k = np.asarray(c.is_valid())
        T.append(b.column('t').to_numpy()[k]); V.append(np.asarray(c.drop_null().to_numpy(zero_copy_only=False), float))
    return np.concatenate(T) / 1e6, np.concatenate(V) * float(m.get(b'scale', b'1')) + float(m.get(b'offset', b'0')), m

def extract(data, sid, out):
    p = pq.ParquetFile(os.path.join(data, 'sessions', sid, 'data.parquet')); names = p.schema_arrow.names
    pods = [i for i in range(3) if f'IMU{i}_AccelX' in names]
    s = json.load(open(os.path.join(data, 'sessions', sid, 'session.json'), encoding='utf-8'))
    laps = [dict(track=v.get('track_id'), start=l.get('start_time_secs'), end=l.get('end_time_secs'))
            for v in s.get('track_visits') or [] for l in v.get('laps') or []]
    info = dict(session_id=sid, bike_id=s.get('bike_id'), rider=s.get('rider'), laps=laps, pods=pods, channels=names)
    if not pods: return 'no motion sensors'
    raw = {(i, k, x): column(p, f'IMU{i}_{k}{x}') for i in pods for k in ('Accel', 'Gyro') for x in 'XYZ' if f'IMU{i}_{k}{x}' in names}
    raw = {k: v for k, v in raw.items() if len(v[0]) > 1000}
    if not raw: return 'no motion samples'
    t0 = max(v[0][0] for v in raw.values()); t1 = min(v[0][-1] for v in raw.values())
    f = np.arange(t0, t1, 1 / FI); n = len(f) // 5; f = f[:n * 5]; g = f[::5]
    lp = butter(4, 40, fs=FI, output='sos'); bp = butter(3, [25, 150], 'band', fs=FI, output='sos')
    A = np.zeros((3, n, 3), np.int16); G = np.zeros_like(A); E = np.zeros((3, n), np.float32); gap = np.zeros(n, bool); rate = {}
    AS, GS = 200 / 32767, 4000 / 32767
    for (i, k, x), (tt, v, m) in raw.items():
        y = np.interp(f, tt, v); j = 'XYZ'.index(x)
        q = np.round(sosfiltfilt(lp, y)[::5] / (AS if k == 'Accel' else GS)); (A if k == 'Accel' else G)[i, :, j] = np.clip(q, -32767, 32767)
        if k == 'Accel':
            z = sosfiltfilt(bp, y) ** 2; c = np.r_[0, np.cumsum(z)]; a = np.maximum(np.arange(n) * 5 - 12, 0); b = np.minimum(a + 25, len(z))
            E[i] += (c[b] - c[a]) / (b - a)
            if x == 'X':
                rate[i] = [round(1 / np.median(np.diff(tt)), 1), round(float(np.abs(v).max()), 1)]
                for r in json.loads(m.get(b'gaps', b'[]')):
                    if r['len'] * np.median(np.diff(tt)) < .02: continue       # a few filled samples vanish at 100 Hz
                    e = min(r['start'] + r['len'], len(tt) - 1); gap[np.searchsorted(g, tt[min(r['start'], len(tt) - 1)] - .02):np.searchsorted(g, tt[e] + .02)] = True
    info['rate_and_peak_g'] = rate
    def col(c): return column(p, c)[:2] if c in names else (np.zeros(0), np.zeros(0))
    gt = col('GPS_Latitude')[0]
    gps = np.stack([gt] + [np.interp(gt, *q) if len(q[0]) else np.full(len(gt), np.nan) for q in (col('GPS_' + c) for c in ('Latitude', 'Longitude', 'Altitude', 'SpeedKmh', 'Heading', 'Hdop'))], 1)
    np.savez_compressed(os.path.join(out, sid + '.npz'), t0=t0, fs=FS, A=A, G=G, a_scale=AS, g_scale=GS,
                        E=np.clip(np.sqrt(E) / AS, 0, 32767).astype(np.int16), gap=gap, wf=col('WheelFront')[0], wr=col('WheelRear')[0],
                        gps=gps, hr=np.stack(col('HR_BPM'), 1), info=json.dumps(info))
    return f'{n / FS / 60:.0f} min, pods {pods}, {rate}'

if __name__ == '__main__':
    data, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True); ids = sorted(os.listdir(os.path.join(data, 'sessions')))
    for pre in sys.argv[3:]:
        for sid in [i for i in ids if i.startswith(pre)]:
            if os.path.exists(os.path.join(out, sid + '.npz')): continue
            a = time.time()
            try: r = extract(data, sid, out)
            except Exception as e: r = f'FAILED {type(e).__name__}: {e}'
            print(sid[:8], r, f'{time.time() - a:.0f} s', flush=True)
