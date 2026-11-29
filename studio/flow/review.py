"""Review one Flow take.  usage: review.py <clip.mp4> <start_ref.png> <end_ref.png> <outdir>
Writes: sheet_1s.jpg (contact sheet, 1 s apart), ends.jpg (first/last vs references),
and prints landmark alignment, similarity and motion numbers."""
import sys, os, subprocess, json
import cv2, numpy as np
clip, ref0, ref1, out = sys.argv[1:5]
os.makedirs(out, exist_ok=True)
cap = cv2.VideoCapture(clip)
fps = cap.get(cv2.CAP_PROP_FPS); n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
frames = []
while True:
    ok, f = cap.read()
    if not ok: break
    frames.append(f)
H, W = frames[0].shape[:2]
print(f"clip {os.path.basename(clip)}: {W}x{H}, {fps:.2f} fps, {len(frames)} frames, {len(frames)/fps:.2f} s")
def lab(img, s):
    img = img.copy(); cv2.rectangle(img, (0, 0), (150, 30), (0, 0, 0), -1)
    cv2.putText(img, s, (6, 22), 0, 0.7, (0, 255, 255), 2); return img
# contact sheet at 1 s
idx = [min(len(frames) - 1, int(round(i * fps))) for i in range(int(len(frames) / fps) + 1)]
if idx[-1] != len(frames) - 1: idx.append(len(frames) - 1)
tw = 560; th = int(tw * H / W)
tiles = [lab(cv2.resize(frames[i], (tw, th)), f"{i / fps:.1f}s") for i in idx]
while len(tiles) % 3: tiles.append(np.zeros_like(tiles[0]))
rows = [np.hstack(tiles[i:i + 3]) for i in range(0, len(tiles), 3)]
cv2.imwrite(os.path.join(out, "sheet_1s.jpg"), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 85])
# compare ends with references (references scaled to clip size)
def ref(p): r = cv2.imread(p); return cv2.resize(r, (W, H), interpolation=cv2.INTER_AREA)
R0, R1 = ref(ref0), ref(ref1)
def edges(a):
    g = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY).astype(np.float32)
    m = np.hypot(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)); return m / (m.max() + 1e-6)
sx, sy = W / 1672, H / 941
REG = {"Tower Bridge": (1120, 550, 1300, 640), "Shard": (40, 430, 120, 545), "Gherkin": (1540, 515, 1625, 600), "Parapet pier": (490, 830, 620, 941)}
def align(a, b, tag):
    ea, eb = edges(a), edges(b); res = {}
    for k, (x0, y0, x1, y1) in REG.items():
        X0, Y0, X1, Y1 = int(x0 * sx), int(y0 * sy), int(x1 * sx), int(y1 * sy)
        win = cv2.createHanningWindow((X1 - X0, Y1 - Y0), cv2.CV_32F)
        (dx, dy), r = cv2.phaseCorrelate(ea[Y0:Y1, X0:X1], eb[Y0:Y1, X0:X1], win)
        res[k] = (round(dx / sx, 1), round(dy / sy, 1))
    diff = np.abs(cv2.GaussianBlur(a, (0, 0), 2).astype(float) - cv2.GaussianBlur(b, (0, 0), 2).astype(float)).mean()
    print(f"  {tag}: mean abs diff {diff:.1f}/255; landmark shift (source px): {res}")
align(frames[0], R0, "first frame vs start ref")
align(frames[-1], R1, "last frame vs end ref")
ends = np.vstack([np.hstack([lab(cv2.resize(frames[0], (tw, th)), "clip first"), lab(cv2.resize(R0, (tw, th)), "start ref")]),
                  np.hstack([lab(cv2.resize(frames[-1], (tw, th)), "clip last"), lab(cv2.resize(R1, (tw, th)), "end ref")])])
cv2.imwrite(os.path.join(out, "ends.jpg"), ends, [cv2.IMWRITE_JPEG_QUALITY, 88])
# camera stability: shift of the Tower Bridge / parapet region over time vs frame 0
e0 = edges(frames[0]); worst = 0
for i in range(0, len(frames), max(1, int(fps // 2))):
    ei = edges(frames[i])
    for k in ("Parapet pier", "Tower Bridge"):
        x0, y0, x1, y1 = REG[k]; X0, Y0, X1, Y1 = int(x0 * sx), int(y0 * sy), int(x1 * sx), int(y1 * sy)
        (dx, dy), r = cv2.phaseCorrelate(e0[Y0:Y1, X0:X1], ei[Y0:Y1, X0:X1])
        worst = max(worst, abs(dx), abs(dy))
print(f"  camera: max landmark drift vs frame 0 = {worst / sx:.1f} source px (sampled every 0.5 s)")
# motion on quay and river between consecutive frames
QUAY = (950, 690, 1190, 941); RIVER = (1040, 630, 1672, 860)
for name, (x0, y0, x1, y1) in (("quay", QUAY), ("river", RIVER)):
    X0, Y0, X1, Y1 = int(x0 * sx), int(y0 * sy), int(x1 * sx), int(y1 * sy)
    m = [float((np.abs(frames[i][Y0:Y1, X0:X1].astype(int) - frames[i - 1][Y0:Y1, X0:X1].astype(int)).max(2) > 30).mean() * 100) for i in range(1, len(frames))]
    secs = [round(np.mean(m[int(s * fps):int((s + 1) * fps)]), 2) for s in range(int(len(m) / fps))]
    print(f"  {name}: % pixels changing per frame, by second: {secs}")
