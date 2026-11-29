"""
Lily Tower time-lapse - asset preparation.

Reads the two approved reference images (never modified) and writes every
derived plate, matte, texture and geometry table used by the renderer into
studio/assets/.  All coordinates are in source pixels (1672 x 941), the
single locked camera shared by both references.

Run:  .venv/bin/python studio/prep/prep.py
"""
import json, os
import cv2
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "studio", "assets")
DBG = os.path.join(ROOT, "studio", "debug")
os.makedirs(OUT, exist_ok=True)
os.makedirs(DBG, exist_ok=True)

W0, H0 = 1672, 941
YH, FOC = 600.0, 1450.0            # horizon row and focal length (px) of the matched camera
TX0, TY0, TX1, TY1 = 370, 20, 840, 700   # tower working box

def load(name):
    im = cv2.imread(os.path.join(ROOT, name), cv2.IMREAD_COLOR)
    assert im is not None and im.shape[:2] == (H0, W0), name
    return im

def poly_mask(pts, shape=(H0, W0)):
    m = np.zeros(shape, np.uint8)
    cv2.fillPoly(m, [np.array(pts, np.int32)], 1)
    return m

def save(name, img):
    cv2.imwrite(os.path.join(OUT, name), img)

def save_dbg(name, img):
    cv2.imwrite(os.path.join(DBG, name), img)

D = load("01-empty-plot.png")
N = load("02-lily-tower-night.png")
Df, Nf = D.astype(np.float32) / 255, N.astype(np.float32) / 255

# ---------------------------------------------------------------- region polygons
WATER_POLY = [(1032, 634), (1100, 623), (1330, 624), (1420, 634), (1672, 646), (1672, 941),
              (1238, 941), (1172, 884), (1105, 822), (1052, 768), (1016, 722), (999, 690), (1008, 658)]
PROM_DAY = [(965, 650), (1003, 652), (996, 690), (1012, 728), (1048, 784), (1100, 850),
            (1170, 922), (1190, 941), (975, 941), (968, 880), (948, 790), (940, 700)]
PROM_NIGHT = [(950, 700), (1000, 690), (1012, 728), (1048, 784), (1100, 850), (1170, 922),
              (1190, 941), (1000, 941), (990, 880), (968, 800)]
PLAZA_NIGHT = [(95, 690), (130, 640), (430, 640), (440, 695), (660, 695), (680, 650), (940, 650),
               (975, 760), (1000, 941), (600, 941), (600, 840), (505, 838), (90, 760)]
# Foreground that never changes: parapet wall, chimney, pier, roof and skylight
FG_POLY = [(0, 700), (26, 700), (28, 688), (92, 688), (92, 765), (297, 809), (499, 851),
           (504, 834), (606, 836), (607, 878), (720, 941), (0, 941)]
# Everything the project changes (tower column + plot + fence + plaza edge)
CHANGED_POLY = [(92, 600), (380, 600), (380, 0), (860, 0), (860, 600), (950, 600), (962, 660),
                (952, 700), (980, 790), (1006, 880), (1016, 941), (606, 941), (606, 860),
                (505, 860), (300, 818), (92, 776)]

water = poly_mask(WATER_POLY)
fg = poly_mask(FG_POLY)
changed = poly_mask(CHANGED_POLY) & (1 - fg)

# ---------------------------------------------------------------- sky matte (from the day plate)
hsv_d = cv2.cvtColor(D, cv2.COLOR_BGR2HSV).astype(np.float32) / 255
b, g, r = Df[..., 0], Df[..., 1], Df[..., 2]
_gd = cv2.cvtColor(D, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
_grad = cv2.GaussianBlur(np.abs(cv2.Sobel(_gd, cv2.CV_32F, 1, 0)) + np.abs(cv2.Sobel(_gd, cv2.CV_32F, 0, 1)), (0, 0), 1.0)
skyish = ((b > r + 0.03) & (hsv_d[..., 2] > 0.45)) | ((b >= r - 0.02) & (hsv_d[..., 2] > 0.62) & (_grad < 0.06))
sky = np.zeros((H0, W0), np.uint8)
for x in range(W0):
    miss = 0
    for y in range(H0):
        if skyish[y, x]:
            sky[y, x] = 1; miss = 0
        else:
            miss += 1
            if miss >= 3:
                sky[y - 2:y, x] = 0
                break
sky = cv2.morphologyEx(sky, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
sky[650:] = 0

# ---------------------------------------------------------------- tower mattes (night image)
hsv_n = cv2.cvtColor(N, cv2.COLOR_BGR2HSV).astype(np.float32) / 255
bn, gn, rn = Nf[..., 0], Nf[..., 1], Nf[..., 2]
skyn = (bn > rn + 0.05) & (hsv_n[..., 2] < 0.5) & (hsv_n[..., 1] > 0.35)
tw = (~skyn).astype(np.uint8); tw[565:] = 0; tw[:, :TX0] = 0; tw[:, TX1:] = 0
tw = cv2.morphologyEx(tw, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
nl, lab, st, _ = cv2.connectedComponentsWithStats(tw)
tw = (lab == 1 + np.argmax(st[1:, 4])).astype(np.uint8)
tw = cv2.morphologyEx(tw, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
tw |= (poly_mask([(690, 50), (760, 34), (822, 24), (822, 60), (760, 66), (690, 90)]) & (~skyn) & (hsv_n[..., 2] > 0.30)).astype(np.uint8)
BASE_POLY = [(463, 540), (458, 562), (447, 620), (439, 668), (436, 693), (560, 698), (664, 693),
             (661, 620), (657, 562), (656, 540)]
tw |= poly_mask(BASE_POLY)
tw = cv2.morphologyEx(tw, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))

gray = cv2.cvtColor(N, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
gy = np.abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1))
T = cv2.GaussianBlur(gy, (0, 0), 2.5) / (cv2.GaussianBlur(gray, (0, 0), 2.5) + 0.05)
smooth_bright = ((T < 0.55) | ((hsv_n[..., 1] < 0.33) & (hsv_n[..., 2] > 0.5))) & (tw > 0)

# The ribbon spine, traced by hand from base to crown (three folds)
SPINE = [(438, 690), (480, 664), (530, 630), (580, 596), (622, 566), (650, 546), (663, 530),
         (646, 514), (620, 515), (600, 482), (570, 447), (530, 407), (495, 381), (455, 356),
         (428, 342), (431, 321), (449, 310), (484, 318), (525, 325), (580, 287), (630, 260),
         (667, 246), (659, 228), (638, 222), (616, 202), (608, 160)]
FOLD_BREAKS = [6, 14]          # spine vertex index where fold 2 and fold 3 begin
spine = np.array(SPINE, np.float32)
seg_len = np.linalg.norm(np.diff(spine, axis=0), axis=1)
cum = np.concatenate([[0], np.cumsum(seg_len)])
L = cum[-1]

ys, xs = np.mgrid[0:H0, 0:W0]
band = np.zeros((H0, W0), np.uint8)
for i in range(len(SPINE) - 1):
    rad = 13 if i < 4 else 17
    cv2.line(band, SPINE[i], SPINE[i + 1], 1, 2 * rad)
crown_region = ((ys < 150) & (tw > 0)).astype(np.uint8)
crown_region |= (poly_mask([(560, 150), (700, 60), (840, 20), (840, 0), (600, 0)]) & tw)
petal = (smooth_bright & ((band > 0) | (crown_region > 0))).astype(np.uint8)
petal = cv2.morphologyEx(petal, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
petal = cv2.morphologyEx(petal, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
petal &= tw

# ---- shaft profile (centre + half width per row) from glass extents
glass_like = (tw > 0) & (petal == 0)
rows = np.arange(130, 700)
lefts, rights = [], []
for y in rows:
    gx = np.where(glass_like[y, 380:720])[0] + 380
    if len(gx) > 10:
        lefts.append(np.percentile(gx, 2)); rights.append(np.percentile(gx, 98))
    else:
        lefts.append(np.nan); rights.append(np.nan)
lefts, rights = np.array(lefts), np.array(rights)
ok = ~np.isnan(lefts)
# robust fit: reject rows where petals hide the edge (large deviations), then polynomial
def robust_fit(y, v, deg=6, it=4):
    m = ~np.isnan(v)
    for _ in range(it):
        c = np.polyfit(y[m], v[m], deg)
        res = v - np.polyval(c, y)
        s = np.nanstd(res[m])
        m = m & (np.abs(res) < 1.8 * s + 1)
    return c
cl = robust_fit(rows, lefts); cr = robust_fit(rows, rights)
prof_y = np.arange(120, 700)
left_e = np.polyval(cl, prof_y); right_e = np.polyval(cr, prof_y)
center = (left_e + right_e) / 2; half = (right_e - left_e) / 2

def prof(y):
    i = np.clip(np.asarray(y) - 120, 0, len(prof_y) - 1).astype(int)
    return center[i], half[i]

# ---- floors (front-centre rows, spacing grows 13.8 -> 16.2 px with height)
NFL = 37
yF = [692.0]
for k in range(NFL):
    yF.append(yF[-1] - (13.8 + 2.4 * k / (NFL - 1)))
yF = np.array(yF)                    # 38 slab lines: 0 = ground slab, 37 = roof under crown
def slab_center_y(yfront):
    c, a = prof(yfront)
    return (yfront + a * YH / FOC) / (1 + a / FOC)
yC = np.array([slab_center_y(v) for v in yF])

# per-pixel floor and panel sector for the glass shaft
cc, hh = prof(ys)
nx = np.clip((xs - cc) / np.maximum(hh, 1), -1, 1)
shaft = (np.abs(xs - cc) <= hh) & (ys >= yF[-1] - 18) & (ys <= 694)
floor_idx = np.full((H0, W0), 255, np.uint8)
cos_t = np.sqrt(np.clip(1 - nx ** 2, 0, 1))
for k in range(NFL):
    a0 = prof(yC[k])[1]; a1 = prof(yC[k + 1])[1]
    y0 = yC[k] + a0 * (yC[k] - YH) / FOC * cos_t
    y1 = yC[k + 1] + a1 * (yC[k + 1] - YH) / FOC * cos_t
    sel = shaft & (ys <= y0) & (ys > y1)
    floor_idx[sel] = k
NSEC = 14
sector = np.clip(((np.arcsin(nx) + np.pi / 2) / np.pi * NSEC).astype(int), 0, NSEC - 1).astype(np.uint8)
glass = (shaft & (floor_idx < 255) & (cv2.dilate(tw, np.ones((3, 3), np.uint8)) > 0)).astype(np.uint8)
leftover = (tw > 0) & (glass == 0) & (petal == 0)
petal = (petal | leftover).astype(np.uint8)
tw_soft = np.clip(cv2.GaussianBlur(tw.astype(np.float32), (0, 0), 0.6) * 1.15, 0, 1)

# ---- petal sections: arc length along the spine (folds) + crown pieces
pp = np.stack([xs[petal > 0], ys[petal > 0]], 1).astype(np.float32)
best_d = np.full(len(pp), 1e9); best_s = np.zeros(len(pp)); best_i = np.zeros(len(pp), int)
for i in range(len(SPINE) - 1):
    a, bb = spine[i], spine[i + 1]
    ab = bb - a; t = np.clip(((pp - a) @ ab) / (ab @ ab), 0, 1)
    q = a + t[:, None] * ab; d = np.linalg.norm(pp - q, axis=1)
    upd = d < best_d
    best_d[upd] = d[upd]; best_s[upd] = cum[i] + t[upd] * seg_len[i]; best_i[upd] = i
in_crown = (pp[:, 1] < 150) | (crown_region[pp[:, 1].astype(int), pp[:, 0].astype(int)] > 0) & (pp[:, 1] < 200) & (best_d > 22)
SECT_PER_FOLD = [6, 6, 7]
fold_edges = [0, cum[FOLD_BREAKS[0]], cum[FOLD_BREAKS[1]], L + 1]
sect = np.zeros(len(pp), np.int32)
sid = 1
meta_sections = []
for f in range(3):
    lo, hi = fold_edges[f], fold_edges[f + 1]
    n_s = SECT_PER_FOLD[f]
    for j in range(n_s):
        s0 = lo + (hi - lo) * j / n_s; s1 = lo + (hi - lo) * (j + 1) / n_s
        m = (~in_crown) & (best_s >= s0) & (best_s < s1)
        sect[m] = sid
        meta_sections.append({"id": sid, "fold": f + 1, "kind": "fold"})
        sid += 1
# crown: first above fold 3 (x 590-700), then sweeping left, tip last
cx = pp[:, 0]
key = np.where(cx < 700, 700 - cx, 310 + (cx - 700))
cm = in_crown
qs = np.quantile(key[cm], np.linspace(0, 1, 9))
for j in range(8):
    m = cm & (key >= qs[j]) & (key <= qs[j + 1] + (1 if j == 7 else 0))
    sect[m & (sect == 0)] = sid
    meta_sections.append({"id": sid, "fold": 4, "kind": "crown"})
    sid += 1
sect_map = np.zeros((H0, W0), np.uint8)
sect_map[petal > 0] = sect.astype(np.uint8)
# section centroids (for crane targets)
for ms in meta_sections:
    m = sect_map == ms["id"]
    yy, xx = np.nonzero(m)
    ms["cx"], ms["cy"] = (float(xx.mean()), float(yy.mean())) if len(xx) else (545.0, 300.0)
    ms["px"] = int(m.sum())

# ---------------------------------------------------------------- span fill helpers
def span_fill(img, mask, gap=4):
    """Fill masked pixels row by row by tiling texture from both sides of each span."""
    out = img.copy().astype(np.float32)
    H, Wd = mask.shape
    for y in range(H):
        row = mask[y]
        if not row.any():
            continue
        x = 0
        while x < Wd:
            if row[x]:
                x0 = x
                while x < Wd and row[x]:
                    x += 1
                x1 = x
                w = x1 - x0
                for xi in range(x0, x1):
                    t = (xi - x0 + 0.5) / w
                    sl = xi - w - gap; sr = xi + w + gap
                    cl_ = out[y, sl] if 0 <= sl < Wd and not mask[y, sl] else None
                    cr_ = out[y, sr] if 0 <= sr < Wd and not mask[y, sr] else None
                    if cl_ is None and cr_ is None:
                        continue
                    if cl_ is None: out[y, xi] = cr_
                    elif cr_ is None: out[y, xi] = cl_
                    else: out[y, xi] = (1 - t) * cl_ + t * cr_
            else:
                x += 1
    return out

def row_interp(img, mask):
    out = img.copy().astype(np.float32)
    for y in range(mask.shape[0]):
        m = mask[y].astype(bool)
        if not m.any(): continue
        xs_ = np.arange(mask.shape[1])
        good = ~m
        for c in range(3):
            out[y, m, c] = np.interp(xs_[m], xs_[good], out[y, good, c])
    return out

def dark_blobs(img, region, ratio=0.80, min_h=4, max_h=46, max_w=22):
    v = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)[..., 2].astype(np.float32)
    bg = cv2.medianBlur(img, 21)
    vb = cv2.cvtColor(bg, cv2.COLOR_BGR2HSV)[..., 2].astype(np.float32)
    dark = ((v < ratio * vb) & (region > 0)).astype(np.uint8)
    nl, lab, st, _ = cv2.connectedComponentsWithStats(dark)
    m = np.zeros_like(dark)
    for i in range(1, nl):
        x, y, w, h, a = st[i]
        if min_h <= h <= max_h and w <= max_w and a >= 6 and h >= 0.9 * w:
            m[lab == i] = 1
    m = cv2.dilate(m, np.ones((3, 3), np.uint8), iterations=2)
    return m

# ---------------------------------------------------------------- clean the day plate
BOXES = json.load(open(os.path.join(os.path.dirname(__file__), "people_boxes.json")))
def box_mask(boxes):
    m = np.zeros((H0, W0), np.uint8)
    for x, y, w, h in boxes:
        m[y:y + h, x:x + w] = 1
    return m
people_d = box_mask(BOXES["day"])
surveyors = poly_mask([(443, 728), (508, 728), (508, 776), (443, 776)]).astype(bool)
boat_d = poly_mask([(1278, 664), (1372, 664), (1372, 702), (1278, 702)])
wake_zone = poly_mask([(1340, 682), (1560, 700), (1560, 742), (1340, 706)])
wake_d = ((hsv_d[..., 2] > 0.66) & (hsv_d[..., 1] < 0.30)).astype(np.uint8) & wake_zone
wake_d = cv2.dilate(wake_d, np.ones((3, 3), np.uint8), iterations=2)
Dc = D.astype(np.float32)
Dc = span_fill(Dc, (boat_d | wake_d).astype(bool), gap=6)
Dc = span_fill(Dc, surveyors, gap=3)
# person pixels only: darker than the local paving inside each box
_v = cv2.cvtColor(D, cv2.COLOR_BGR2HSV)[..., 2].astype(np.float32)
_vb = cv2.cvtColor(cv2.medianBlur(D, 31), cv2.COLOR_BGR2HSV)[..., 2].astype(np.float32)
pm_d = ((_v < 0.86 * _vb) & (people_d > 0)).astype(np.uint8)
pm_d = cv2.dilate(cv2.morphologyEx(pm_d, cv2.MORPH_CLOSE, np.ones((5, 3), np.uint8)), np.ones((3, 3), np.uint8), iterations=2) & people_d
people_d = pm_d
Dc = cv2.inpaint(np.clip(Dc, 0, 255).astype(np.uint8), pm_d, 3, cv2.INPAINT_TELEA).astype(np.float32)
grain = cv2.GaussianBlur(np.random.default_rng(11).normal(0, 5, (H0, W0)).astype(np.float32), (0, 0), 0.6)
Dc += (cv2.GaussianBlur(pm_d.astype(np.float32), (0, 0), 1.0) * grain)[..., None]
Dc = np.clip(Dc, 0, 255).astype(np.uint8)
save_dbg("mask_people_day.png", (people_d | boat_d | wake_d) * 255)

# ---------------------------------------------------------------- clean the night plate
people_n = box_mask(BOXES["night"])
boats_n = poly_mask([(1092, 650), (1128, 650), (1128, 674), (1092, 674)]) | \
          poly_mask([(1360, 636), (1400, 636), (1400, 656), (1360, 656)]) | \
          poly_mask([(1414, 680), (1522, 680), (1522, 734), (1414, 734)])
wz = poly_mask([(1300, 690), (1440, 700), (1672, 760), (1672, 800), (1420, 735), (1300, 706)])
wake_n = ((hsv_n[..., 1] < 0.40) & (hsv_n[..., 2] > 0.42) & (bn >= rn - 0.02)).astype(np.uint8) & wz
wake_n = cv2.dilate(wake_n, np.ones((3, 3), np.uint8), iterations=2)
Nc = span_fill(N.astype(np.float32), (boats_n | wake_n).astype(bool), gap=10)
Nc = np.clip(span_fill(Nc, people_n.astype(bool), gap=2), 0, 255).astype(np.uint8)
save_dbg("mask_people_night.png", (people_n | boats_n | wake_n) * 255)

# ---------------------------------------------------------------- day -> night transfer for unchanged geometry
def lab_stats(img, m):
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
    v = lab[m > 0]
    return v.mean(0), v.std(0)
ref = np.zeros((H0, W0), np.uint8)
ref[520:700, 0:90] = 1; ref[560:640, 1000:1672] = 1
ref &= (1 - sky) & (1 - water)
md, sd = lab_stats(D, ref); mn, sn = lab_stats(N, ref)
labd = cv2.cvtColor(Dc, cv2.COLOR_BGR2LAB).astype(np.float32)
labn = (labd - md) / (sd + 1e-3) * sn + mn
Dn = cv2.cvtColor(np.clip(labn, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR).astype(np.float32)
# a scatter of warm windows on the buildings behind the plot (deterministic)
rng = np.random.default_rng(7)
win = np.zeros((H0, W0), np.float32)
bld = (1 - sky).astype(bool) & (ys > 540) & (ys < 690)
bld &= cv2.erode((1 - sky).astype(np.uint8), np.ones((15, 15), np.uint8)) > 0
dval = cv2.cvtColor(Dc, cv2.COLOR_BGR2HSV)[..., 2]
for _ in range(500):
    x = int(rng.integers(90, 960)); y = int(rng.integers(560, 675))
    if bld[y, x] and dval[y, x] < 150 and rng.random() < 0.6:
        win[y:y + 3, x:x + 2] = rng.uniform(0.25, 0.7)
win = cv2.GaussianBlur(win, (0, 0), 0.7)
Dn += win[..., None] * np.array([60, 150, 230], np.float32)  # BGR warm
# plot dirt at night: much darker than buildings
plot_area = poly_mask([(92, 690), (940, 676), (990, 890), (606, 890), (505, 836), (92, 752)])
Dn[plot_area > 0] = ((Dc.astype(np.float32) / 255)[plot_area > 0] ** 1.4) * np.array([60, 52, 50], np.float32)
Dn = np.clip(Dn, 0, 255)

# ---------------------------------------------------------------- tower-free night background
tw_d = cv2.dilate(tw, np.ones((11, 11), np.uint8))
def row_interp_from(img, fill, good):
    out = img.copy().astype(np.float32)
    xs_ = np.arange(img.shape[1])
    for y in range(img.shape[0]):
        m = fill[y]
        if not m.any(): continue
        g_ = good[y] & ~m
        if g_.sum() < 2: continue
        for c in range(3):
            out[y, m, c] = np.interp(xs_[m], xs_[g_], out[y, g_, c])
    return out
sky_fill = row_interp_from(Nc.astype(np.float32), (tw_d > 0) & (ys < 640), skyn & (sky > 0))
sky_fill = cv2.GaussianBlur(sky_fill, (0, 0), sigmaX=3, sigmaY=9)
noise = rng.normal(0, 1.0, (H0, W0, 1)).astype(np.float32)
Nbg = Nc.astype(np.float32).copy()
_vd = cv2.cvtColor(Dc, cv2.COLOR_BGR2HSV)[..., 2]
sky_ext = (cv2.dilate(sky, np.ones((5, 5), np.uint8)) > 0) & ((_vd > 150) | (sky > 0)) & (ys < 615)
sky_ext = sky_ext.astype(np.uint8)
msk = (tw_d > 0) & (sky_ext > 0)
Nbg[msk] = sky_fill[msk] + noise[msk]
msk2 = (tw_d > 0) & (sky_ext == 0)
Nbg[msk2] = Dn[msk2]

# Night version of the *construction-era* site: changed area comes from the night-graded day plate
feather = cv2.GaussianBlur(poly_mask(CHANGED_POLY).astype(np.float32), (0, 0), 6)[..., None]
Nsite = Nbg * (1 - feather) + Dn * feather
Nsite[sky_ext > 0] = Nbg[sky_ext > 0]
fgs = cv2.GaussianBlur(fg.astype(np.float32), (0, 0), 0.8)[..., None]
Nsite = Nsite * (1 - fgs) + Nbg * fgs

# Night final (finished world, minus tower which is rendered separately)
Nfinal = Nbg

# Sky plates: day sky straight from D; night sky from N (tower removed)
cv2.imwrite(os.path.join(OUT, "plate_day.png"), Dc)
cv2.imwrite(os.path.join(OUT, "plate_night_site.png"), np.clip(Nsite, 0, 255).astype(np.uint8))
cv2.imwrite(os.path.join(OUT, "plate_night_final.png"), np.clip(Nfinal, 0, 255).astype(np.uint8))

# dusk-day version of the finished plaza (used only while it fades in at dusk)
lab_f = cv2.cvtColor(np.clip(Nfinal, 0, 255).astype(np.uint8), cv2.COLOR_BGR2LAB).astype(np.float32)
lab_f[..., 0] = np.clip(lab_f[..., 0] * 1.25 + 18, 0, 255)
lab_f[..., 1:] = (lab_f[..., 1:] - 128) * 0.6 + 128
plaza_day = cv2.cvtColor(lab_f.astype(np.uint8), cv2.COLOR_LAB2BGR)
cv2.imwrite(os.path.join(OUT, "plate_plaza_dusk.png"), plaza_day)

def save_mask(name, m, blur=0.0):
    m = m.astype(np.float32)
    if blur: m = cv2.GaussianBlur(m, (0, 0), blur)
    cv2.imwrite(os.path.join(OUT, name), np.clip(m * 255, 0, 255).astype(np.uint8))

save_mask("mask_sky.png", sky, 0.7)
water_m = water.astype(np.float32)
save_mask("mask_water.png", water_m, 1.0)
save_mask("mask_fg.png", fg, 0.8)
save_mask("mask_changed.png", changed, 4)
# reveal order for the landscaped plaza: radial from tower base (0 = first)
dx = (xs - 548) / 1.0; dy = (ys - 700) / 0.42
dist = np.sqrt(dx ** 2 + dy ** 2)
noise2 = cv2.GaussianBlur(rng.random((H0, W0)).astype(np.float32), (0, 0), 6)
noise2 = (noise2 - noise2.min()) / (noise2.max() - noise2.min())
order = dist / 520 + 0.18 * noise2
order = np.clip(order, 0, 1)
order[changed == 0] = 1
cv2.imwrite(os.path.join(OUT, "map_plaza_order.png"), (order * 255).astype(np.uint8))

# ---------------------------------------------------------------- tower textures (in the tower box)
sl = (slice(TY0, TY1), slice(TX0, TX1))
tex_n = N.astype(np.float32)
# glass texture continued under the ribbon by row interpolation (keeps floor banding)
glass_hidden = (shaft & (petal > 0))
tex_glass = row_interp(tex_n, glass_hidden | ((tw == 0) & shaft))
tex_glass[~shaft] = 0
lum = cv2.cvtColor(np.clip(tex_glass, 0, 255).astype(np.uint8), cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
loc = cv2.GaussianBlur(lum, (0, 0), 6) + 1e-3
struct = np.clip(lum / loc * 0.5, 0, 1)        # 0.5 = average, >0.5 = window, <0.5 = mullion/spandrel
pet_l = gray
pet_detail = np.clip(0.5 + (pet_l - cv2.GaussianBlur(pet_l, (0, 0), 4)) * 2.5, 0, 1)

def crop(a): return a[sl]
cv2.imwrite(os.path.join(OUT, "tower_glass_night.png"), np.clip(crop(tex_glass), 0, 255).astype(np.uint8))
pet_rgba = np.dstack([crop(N), crop(petal) * 255]).astype(np.uint8)
cv2.imwrite(os.path.join(OUT, "tower_petal_night.png"), pet_rgba)
# maps: R = floor index (255 none), G = sector, B = petal section, A = 255
maps = np.dstack([crop(sect_map), crop(np.where(glass > 0, sector, 255).astype(np.uint8)),
                  crop(np.where(glass > 0, floor_idx, 255).astype(np.uint8)), np.full(crop(sky).shape, 255, np.uint8)])
cv2.imwrite(os.path.join(OUT, "tower_maps.png"), maps)   # BGR order on disk: B=section, G=sector, R=floor
aux = np.dstack([crop((nx * 0.5 + 0.5) * 255), crop(struct * 255), crop(pet_detail * 255),
                 crop(tw_soft * 255)]).astype(np.uint8)
cv2.imwrite(os.path.join(OUT, "tower_aux.png"), aux)     # B=nx, G=glass structure, R=petal detail

geom = {
    "W0": W0, "H0": H0, "YH": YH, "FOC": FOC,
    "towerBox": [TX0, TY0, TX1, TY1],
    "profileY0": int(prof_y[0]),
    "center": [round(float(v), 2) for v in center],
    "half": [round(float(v), 2) for v in half],
    "floorsFront": [round(float(v), 2) for v in yF],
    "floorsCenter": [round(float(v), 2) for v in yC],
    "nSectors": NSEC,
    "sections": meta_sections,
    "spine": SPINE,
    "waterPoly": WATER_POLY, "promDay": PROM_DAY, "promNight": PROM_NIGHT,
    "fgPoly": FG_POLY, "plotPoly": [(92, 690), (940, 676), (990, 890), (606, 890), (505, 836), (92, 752)],
}
with open(os.path.join(OUT, "geometry.json"), "w") as f:
    json.dump(geom, f)

# ---------------------------------------------------------------- debug overlays
vis = N.copy()
gl = glass > 0
vis[gl] = (vis[gl] * 0.5 + np.array([200, 60, 0]) * 0.5).astype(np.uint8)
pal = (np.random.default_rng(3).random((64, 3)) * 255).astype(np.uint8)
pm = sect_map > 0
vis[pm] = (vis[pm] * 0.3 + pal[sect_map[pm]] * 0.7).astype(np.uint8)
for k in range(NFL + 1):
    c, a = prof(yC[k])
    bb = a * (yC[k] - YH) / FOC
    cv2.ellipse(vis, (int(c), int(yC[k])), (int(a), int(abs(bb))), 0, 0 if bb > 0 else 180, 180 if bb > 0 else 360, (255, 255, 255), 1)
save_dbg("tower_segmentation.png", vis[0:720, 360:860])
dbg = np.concatenate([Dc, Nc], 0)
save_dbg("cleaned_plates.jpg", dbg)
save_dbg("night_site.jpg", np.clip(Nsite, 0, 255).astype(np.uint8))
print("sections:", len(meta_sections), "petal px:", int(petal.sum()), "glass px:", int(glass.sum()))
print("profile at y=150,300,450,600,690:", [tuple(np.round(prof(v), 1)) for v in (150, 300, 450, 600, 690)])
