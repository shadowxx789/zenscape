#!/usr/bin/env python3
"""
verify_journey.py — 「一程」第 3 步自动验收：网页引擎 renderOffline 实录 vs Python 定稿。

用法：python verify_journey.py <seed> <dur_sec>
文件（tools/verify/engine_out/）：
  j<分>_s<seed>_full.wav / _bed.wav / _tex.wav   引擎渲染（全混 / 纯床 / 床+新层无事件）
  j<分>_s<seed>_full_plan.json                   引擎 plan（renderOffline 原样 POST）
参考（ab-demo/journey/out/）：一程_<分>分_s<seed>_C_plan.json（第 8 批 C 定稿）

手机模拟与门槛语义照 jgates.py（phone_energy 域，jcommon.PHONE_SOS 过两遍）；
叠加 HANDOFF §5 第 3 步对齐门槛：段界 ≤2s、小窝/风歇位置 ≤5s（渲染 vs 自己的 plan）、
新层首末响度 ≤1.5dB、钟/琴头高出底 ≤1.5dB（vs Python 定稿数值）。
床的 2s/0.5s 抬升沿用第 8 批「软门槛」语义（2s≤7.5 / 0.5s≤3.0 算过；6/2 仅供参考打印）。
"""
import json, os, subprocess, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, 'ab-demo'))
sys.path.insert(0, os.path.join(ROOT, 'ab-demo', 'journey'))
import render_b as rb
from jcommon import SR, CR, phone_energy, edb

ENG = os.path.join(HERE, 'engine_out')
REFDIR = os.path.join(ROOT, 'ab-demo', 'journey', 'out')


def arr(o):
    """Float32Array 被 JSON.stringify 成 {"0":..} —— 还原成 ndarray。"""
    if isinstance(o, dict):
        return np.array([o[str(i)] for i in range(len(o))], dtype=np.float64)
    return np.asarray(o, dtype=np.float64)


def norm_engine_plan(p):
    bells = [dict(t=b['at'], kind=b['kind'], stage=b['stage']) for b in p['bells']]
    phrases = [dict(t=q['at'], stage=q['stage'], kind=q['kind'], nnotes=len(q['notes']),
                    onsets=[n['at'] for n in q['notes']]) for q in p['phrases']]
    lulls = [dict(start=l['start'], end=l['end'], depth=l['depth'], stage=l['stage']) for l in p['lulls']]
    pockets = [dict(start=k['start'], hold=k['hold'], up=k.get('up', 10.0), stage=k['stage'])
               for k in p['pockets']]
    layer_ids = {}
    for sg in p.get('segments', []):
        f = sg.get('file')
        if not f:
            continue
        cat = sg['layer']
        sid = int(f.replace('.mp3', '').rsplit('_', 1)[1])
        lst = layer_ids.setdefault(cat, [])
        if sid not in lst:
            lst.append(sid)
    return dict(seed=p['seed'], dur=p['dur'], ctrlRate=p['ctrlRate'], endBell=p['endBell'],
                bedRefDb=p['bedRefDb'], stages=p['stages'], lulls=lulls, pockets=pockets,
                bells=bells, phrases=phrases, layerClips=p['layerClips'], layerIds=layer_ids,
                bedPhoneDb=arr(p['bedPhoneDb']), bedOutDb=arr(p['bedOutDb']),
                refPhoneDb=arr(p['refPhoneDb']), ambPhoneDb=arr(p['ambPhoneDb']),
                pocketDb=arr(p['pocketDb']),
                layerPhoneDb={k: arr(v) for k, v in p['layerPhoneDb'].items()})


def lufs_peak(path):
    o = subprocess.run(['ffmpeg', '-v', 'info', '-i', path, '-af',
                        'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'],
                       capture_output=True, text=True).stderr
    I = [l for l in o.splitlines() if l.strip().startswith('I:')][-1].split()[1]
    P = [l for l in o.splitlines() if l.strip().startswith('Peak:')][-1].split()[1]
    return float(I), float(P)


def align_shift(model, meas, lo, hi, span=12.0, step=0.5, grid=0.5):
    """model/meas：同网格的 dB 数组（grid 秒/格）。窗口 [lo,hi] 秒。
    返回 (最优平移秒, 峰值相关)。模型在窗口内几乎无起伏时返回 (None, 0)。"""
    a, b = int(lo / grid), int(hi / grid)
    a = max(0, a); b = min(len(model), len(meas), b)
    if b - a < 16:
        return None, 0.0
    mm = model[a:b] - model[a:b].mean()
    if mm.std() < 0.25:
        return None, 0.0
    nm = np.sqrt((mm ** 2).sum())
    best_d, best_c = None, -2.0
    n = int(span / step)
    for k in range(-n, n + 1):
        d = k * step
        aa, bb = a + int(round(d / grid)), b + int(round(d / grid))
        if aa < 0 or bb > len(meas):
            continue
        ee = meas[aa:bb] - meas[aa:bb].mean()
        den = np.sqrt((ee ** 2).sum())
        if den < 1e-9:
            continue
        c = float((mm * ee).sum() / (nm * den))
        if c > best_c:
            best_d, best_c = d, c
    return best_d, best_c


def half_db(e_ctrl):
    """控制率能量 → 0.5s 窗 dB（jgates 底上升口径）。"""
    n = (len(e_ctrl) // 10) * 10
    return edb(e_ctrl[:n].reshape(-1, 10).mean(1))


def main():
    seed = int(sys.argv[1])
    dur = float(sys.argv[2])
    ref_tag = sys.argv[3] if len(sys.argv) > 3 else '_C'
    m = int(dur // 60)
    pre = f'j{m}_s{seed}'
    full_p = os.path.join(ENG, pre + '_full.wav')
    bed_p = os.path.join(ENG, pre + '_bed.wav')
    tex_p = os.path.join(ENG, pre + '_tex.wav')
    plan_p = os.path.join(ENG, pre + '_full_plan.json')
    ref_plan_p = os.path.join(REFDIR, f'一程_{m}分_s{seed}{ref_tag}_plan.json')
    ref_wav_p = os.path.join(REFDIR, f'一程_{m}分_s{seed}{ref_tag}.wav')
    for p in (full_p, bed_p, tex_p, plan_p, ref_plan_p):
        if not os.path.exists(p):
            print('缺文件:', p)
            sys.exit(2)
    ep = norm_engine_plan(json.load(open(plan_p)))
    rp = json.load(open(ref_plan_p))

    xf = rb.load(full_p)
    xb = rb.load(bed_p)
    xt = rb.load(tex_p)
    e_f = phone_energy(xf)
    e_b = phone_energy(xb)
    e_t = phone_energy(xt)
    G = []          # [name, value, need, pass, note]
    INFO = []

    def sec(a, b, e=None):
        e = e_f if e is None else e
        a = max(0, int(a * CR)); b = max(a + 1, int(b * CR))
        return float(edb(np.array([e[a:b].mean()]))[0])

    # ── A/B. 钟与琴（jgates 语义，全混实录） ─────────────────────────────
    bell_rows, qin_rows = [], []
    for b in ep['bells']:
        need = 8.0 if b['kind'] in ('main', 'end') else 5.0
        v = round(sec(b['t'], b['t'] + 3) - sec(b['t'] - 5, b['t'] - 0.2), 1)
        bell_rows.append((b, v, need))
        G.append([f"bell_{b['kind']}@{b['t']:.0f}s", v, need, v >= need, ''])
    for q in ep['phrases']:
        v = round(sec(q['t'], q['t'] + 1.5) - sec(q['t'] - 5, q['t'] - 0.2), 1)
        qin_rows.append((q, v))
        G.append([f"qin@{q['t']:.0f}s[{q['stage']}]", v, 5.0, v >= 5.0, ''])
    near = sum(any(abs(q['t'] - b['t']) <= 18 for b in ep['bells']) for q in ep['phrases'])
    G.append(['qin_clear_of_bells', near, 0, near == 0, ''])
    evts = [(b['t'], b['t'], b['kind']) for b in ep['bells']]
    for q in ep['phrases']:
        evts.append((q['t'], q['t'] + 3.4 * (q['nnotes'] - 1), 'qin'))
    evts.sort()
    gaps = [(round(b0 - a1, 1), f'{ka}@{a0:.0f}s→{kb}@{b0:.0f}s')
            for (a0, a1, ka), (b0, _, kb) in zip(evts, evts[1:])]
    g0 = min(gaps) if gaps else (999.0, '')
    G.append([f"instrument_gap>=40s {g0[1]}", g0[0], 40.0, g0[0] >= 40.0, ''])
    zhong = [s for s in ep['stages'] if s['name'] == '闻钟']
    k_main = sum(1 for b in ep['bells'] if b['stage'] == '闻钟' and b['kind'] in ('main', 'end')) if zhong else 1
    if zhong:
        G.append(['闻钟_main_bell>=1', k_main, 1, k_main >= 1, ''])

    end_bell = ep['endBell']
    # ── C. 床的上升（纯床实录；第 8 批软门槛） ─────────────────────────
    eb = half_db(e_b)
    lo, hi = 10, int((end_bell - 1) * 2)
    seg = np.maximum(eb[lo:hi], -70.0)
    r2 = round(float(np.max(seg[4:] - seg[:-4])), 2)
    r05 = round(float(np.max(seg[1:] - seg[:-1])), 2)
    G.append([f'bed_rise_2s<=7.5(参考6dB)', r2, 7.5, r2 <= 7.5, f'硬门槛6: {"PASS" if r2 <= 6.0 else "FAIL"}'])
    G.append([f'bed_jump_0.5s<=3.0(参考2dB)', r05, 3.0, r05 <= 3.0, f'硬门槛2: {"PASS" if r05 <= 2.0 else "FAIL"}'])
    # 模型包络上升（对应 Python env_rise_2s，硬门槛）
    bed_model_ctrl = ep['bedPhoneDb'] + ep['bedOutDb']
    em = half_db(10 ** (bed_model_ctrl / 10))
    hi_i = int((end_bell - 1) * 2)
    ee = np.maximum(em[10:hi_i], -70.0)
    er2 = round(float(np.max(ee[4:] - ee[:-4])), 2)
    er05 = round(float(np.max(ee[1:] - ee[:-1])), 2)
    G.append(['env_rise_2s<=6dB', er2, 6.0, er2 <= 6.0, ''])
    G.append(['env_jump_0.5s<=2dB', er05, 2.0, er05 <= 2.0, ''])

    # ── D. 安住安静占比（全混实录） ────────────────────────────────────
    s1 = edb(e_f[:(len(e_f) // CR) * CR].reshape(-1, CR).mean(1))
    p90 = float(np.percentile(s1[35:int(end_bell)], 90))
    st = {s['name']: s for s in ep['stages']}
    if '安住' in st:
        a_, b_ = int(st['安住']['start']), int(st['安住']['end'])
        q = round(float(np.mean(s1[a_:b_] <= p90 - 10)), 2)
        G.append(['安住_quiet_frac>=0.40', q, 0.40, q >= 0.40, f'p90={p90:.1f}'])
        sb = edb(e_b[:(len(e_b) // CR) * CR].reshape(-1, CR).mean(1))
        INFO.append(('安住_bed_only_quiet_frac', round(float(np.mean(sb[a_:b_] <= p90 - 10)), 2)))

    # ── E. 结尾静音、爆音 ───────────────────────────────────────────────
    dur_eff = min(len(xf) / SR, ep['dur'])
    tail = round(sec(dur_eff - 1, dur_eff - 0.05), 1)
    G.append(['tail_silent_last_1s<=-60', tail, -60, tail <= -60, ''])
    clicks = int((np.abs(np.diff(xf.mean(1))) > 0.25).sum())
    G.append(['clicks', clicks, 0, clicks == 0, ''])

    # ── F. 新层不高于此刻的底（plan 曲线，jgates 同口径） ───────────────
    w5 = 5 * CR
    Bs = edb(np.convolve(10 ** (ep['refPhoneDb'] / 10), np.ones(w5) / w5, mode='same'))
    used_e = set()
    for cat, le in ep['layerPhoneDb'].items():
        if ep['layerClips'].get(cat, -1) < 0:
            continue
        used_e.add(cat)
        Ls = edb(np.convolve(10 ** (le / 10), np.ones(w5) / w5, mode='same'))
        on = Ls > -85
        over = round(float(np.max((Ls - Bs[:len(Ls)])[on])), 1) if on.any() else -99.0
        G.append([f'{cat}_below_bed', over, 0.0, over <= 0.0, ''])
    # 音频域同门槛：tex−bed = 新层实录（峰值 < -1dBFS，限幅器未介入，图线性）。
    # 参照底与 jgates 的 e_cmp 一致：入山前半场有 -54dB 下限（空气先进，设计如此）。
    n_min = min(len(xt), len(xb))
    xl = xt[:n_min] - xb[:n_min]
    e_l = phone_energy(xl)
    La = edb(np.convolve(e_l, np.ones(w5) / w5, mode='same'))
    Ba = edb(np.convolve(e_b, np.ones(w5) / w5, mode='same'))
    if ep['stages'][0]['name'] == '入山':
        s0 = ep['stages'][0]
        t_half = s0['end'] + s0.get('xfade', 0) / 2   # jgates e_cmp：入山整段 + 半个交叉淡化
        k = int(t_half * CR)
        Ba[:k] = np.maximum(Ba[:k], -54.0)
    on_a = La > -85
    _ = (La - Ba[:len(La)])[on_a]   # 新层总和可高于床（每类各自压底、多类相加，Python 同设计）；只记录
    G.append([f'layers_sum_over_bed_audio(max)', round(float(_.max()), 1) if len(_) else -99.0,
              None, True, '多类相加可高于底；逐类压底见上'])

    # ── G. 段界 / 风歇 / 小窝：渲染实录 vs 自己的 plan（对齐平移） ──────
    bed_m = half_db(10 ** (bed_model_ctrl / 10))
    lay_pow = sum(10 ** (le / 10) for le in ep['layerPhoneDb'].values())
    tex_m = half_db(10 ** (bed_model_ctrl / 10) + lay_pow[:len(bed_model_ctrl)])
    bed_h = half_db(e_b)
    tex_h = half_db(e_t)
    for s in ep['stages'][1:]:
        b = s['start']
        d, c = align_shift(tex_m, tex_h, b - 30, b + 30)
        if d is None:
            G.append([f"stage_edge@{b:.0f}s({s['name']})", '无标记', 2.0, True, '窗口内模型平坦，跳过'])
        else:
            G.append([f"stage_edge@{b:.0f}s({s['name']})", round(d, 1), 2.0, abs(d) <= 2.0, f'corr={c:.2f}'])
    for l in ep['lulls']:
        d, c = align_shift(bed_m, bed_h, l['start'] - 25, l['end'] + 25)
        if d is None:
            G.append([f"lull@{l['start']:.0f}s", '无标记', 5.0, True, ''])
        else:
            ok = abs(d) <= 5.0 and c >= 0.5
            G.append([f"lull@{l['start']:.0f}s[{l['stage']}]", round(d, 1), 5.0, ok, f'corr={c:.2f}'])
    for pk in ep['pockets']:
        d, c = align_shift(bed_m, bed_h, pk['start'] - 15, pk['start'] + pk['hold'] + pk['up'] + 15)
        if d is None:
            G.append([f"pocket@{pk['start']:.0f}s", '无标记', 5.0, True, ''])
        else:
            ok = abs(d) <= 5.0 and c >= 0.4
            G.append([f"pocket@{pk['start']:.0f}s[{pk['stage']}]", round(d, 1), 5.0, ok, f'corr={c:.2f}'])

    # ── H. 新层首末响度 vs Python（plan 层模型，段平均） ────────────────
    def stage_levels(curves, clips=None):
        out = {}
        for cat, le in curves.items():
            if clips is not None and clips.get(cat, -1) < 0:
                out[cat] = {s['name']: None for s in ep['stages']}
                continue
            per = {}
            for s in ep['stages']:
                a_, b_ = int(s['start'] * CR), int(s['end'] * CR)
                x = 10 ** (le[a_:b_] / 10)
                per[s['name']] = round(float(edb(np.array([x.mean()]))[0]), 1) if x.mean() > 1e-11 else None
            out[cat] = per
        return out

    e_levels = stage_levels(ep['layerPhoneDb'], ep['layerClips'])
    used_p = {c for c, v in rp['levels'].items() if c != 'bed' and any(x is not None for x in v.values())}
    G.append(['layers_used_match', f'{sorted(used_e)}', f'{sorted(used_p)}', used_e == used_p, ''])
    for cat in sorted(used_e | used_p):
        pv = rp['levels'].get(cat, {})
        ev = e_levels.get(cat, {})
        act_p = [s['name'] for s in ep['stages'] if pv.get(s['name']) is not None]
        act_e = [s['name'] for s in ep['stages'] if ev.get(s['name']) is not None]
        for tag, st_ in (('首', act_p[0] if act_p else None), ('末', act_p[-1] if act_p else None)):
            if st_ is None:
                continue
            pvv, evv = pv.get(st_), ev.get(st_)
            if evv is None:
                G.append([f'{cat}_{tag}({st_})', None, 1.5, False, f'引擎该段无 {cat}'])
                continue
            diff = round(abs(evv - pvv), 1)
            G.append([f'{cat}_{tag}({st_})', f'{evv} vs {pvv}', 1.5, diff <= 1.5, f'diff={diff}dB'])
    # 新层实录每段总和 vs Python 总和（音频域；逐类无法从混音分离，总和可）
    for s in ep['stages']:
        a_, b_ = int(s['start'] * CR), int(s['end'] * CR)
        b_ = min(b_, len(e_l))
        au = float(edb(np.array([e_l[a_:b_].mean()]))[0])
        py_pow = sum(10 ** (rp['levels'][c][s['name']] / 10) for c in rp['levels']
                     if c != 'bed' and rp['levels'][c][s['name']] is not None)
        pyv = 10 * np.log10(py_pow) if py_pow > 0 else None
        if pyv is None:
            continue
        d_ = round(abs(au - pyv), 1)
        G.append([f"layers_audio_sum({s['name']})", f'{au:.1f} vs {pyv:.1f}', 1.5, d_ <= 1.5, f'diff={d_}dB'])
    # 床段电平（信息）
    bed_e_levels = {}
    for s in ep['stages']:
        a_, b_ = int(s['start'] * CR), int(s['end'] * CR)
        x = 10 ** (bed_model_ctrl[a_:b_] / 10)
        bed_e_levels[s['name']] = round(float(edb(np.array([x.mean()]))[0]), 1)
    INFO.append(('bed_levels(引擎模型)', bed_e_levels))
    INFO.append(('bed_levels(Python)', rp['levels'].get('bed', {})))
    INFO.append(('clips(引擎)', ep['layerIds']))
    INFO.append(('clips(Python)', rp.get('layers_used', {})))
    jforce_str = ','.join(f"{c}:{'+'.join(map(str, ids))}" for c, ids in sorted(ep['layerIds'].items()))
    INFO.append(('JFORCE(对齐命令)', jforce_str))

    # ── I. 钟/琴头高出底 vs Python（均值按 kind） ───────────────────────
    py_main = [g['value'] for g in rp['gates'] if g['name'].startswith('bell_main')]
    py_end = [g['value'] for g in rp['gates'] if g['name'].startswith('bell_end')]
    py_b2 = [g['value'] for g in rp['gates'] if g['name'].startswith('bell_') and
             g['name'].split('@')[0][5:] not in ('main', 'end')]
    py_qin = [g['value'] for g in rp['gates'] if g['name'].startswith('qin@')]
    e_main = [v for b, v, _ in bell_rows if b['kind'] in ('main', 'end') and b['kind'] == 'main']
    e_end = [v for b, v, _ in bell_rows if b['kind'] == 'end']
    e_b2 = [v for b, v, _ in bell_rows if b['kind'] not in ('main', 'end')]
    e_qin = [v for _, v in qin_rows]
    for name, ev, pv in (('bell_head_main_mean', e_main, py_main), ('bell_head_end', e_end, py_end),
                         ('bell2_head_mean', e_b2, py_b2), ('qin_head_mean', e_qin, py_qin)):
        if not ev or not pv:
            G.append([name, f'{ev} vs {pv}', 1.5, True, '一侧无该类事件（种子差异），仅记录'])
            continue
        dm = abs(round(float(np.mean(ev) - np.mean(pv)), 1))
        G.append([name, f'均值 {np.mean(ev):.1f} vs {np.mean(pv):.1f}', 1.5, dm <= 1.5, f'逐事件: 引擎{ev} / Py{pv}'])

    # ── 表格输出 ────────────────────────────────────────────────────────
    LI, PI = lufs_peak(full_p)
    rLI, rPI = lufs_peak(ref_wav_p)
    print(f'== 一程 s{seed} {int(dur)}s  引擎实录 vs Python 定稿 (C) ==')
    print(f'LUFS  引擎 {LI}  参考 {rLI}   Peak  引擎 {PI}  参考 {rPI}   时长 {dur_eff:.1f}s')
    print()
    print('钟（引擎实录）:', [(f"{b['kind']}@{b['t']:.0f}s", v, f'need≥{n}') for b, v, n in bell_rows])
    print('钟（Python）  :', [(g['name'], g['value']) for g in rp['gates'] if g['name'].startswith('bell')])
    print('琴（引擎实录）:', [(f"@{q['t']:.0f}s", v) for q, v in qin_rows])
    print('琴（Python）  :', [(g['name'], g['value']) for g in rp['gates'] if g['name'].startswith('qin@')])
    print()
    fails = 0
    for name, v, need, ok, note in G:
        tag = 'PASS' if ok else 'FAIL'
        if not ok:
            fails += 1
        print(f'{tag}  {name:34s} → {v}  (need {need})' + (f'   [{note}]' if note else ''))
    for name, v in INFO:
        print(f'INFO  {name}: {v}')
    print()
    print('ALL PASS' if fails == 0 else f'SOME FAIL ({fails})')
    out = dict(seed=seed, dur=dur, gates=[dict(name=n, value=v, need=nd, ok=ok, note=nt)
                                          for n, v, nd, ok, nt in G],
               LUFS=LI, peak=PI, ref_LUFS=rLI, ref_peak=rPI,
               engine_levels=e_levels, engine_bed_levels=bed_e_levels,
               engine_bells=[(b['kind'], b['t'], v) for b, v, _ in bell_rows],
               engine_qin=[(q['t'], v) for q, v in qin_rows])
    json.dump(out, open(os.path.join(ENG, pre + '_verify.json'), 'w'), ensure_ascii=False, indent=1, default=float)
    sys.exit(0 if fails == 0 else 3)


if __name__ == '__main__':
    main()
