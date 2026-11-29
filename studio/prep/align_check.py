import cv2, numpy as np, sys
a = cv2.imread(sys.argv[1]); b = cv2.imread(sys.argv[2])
def edges(img):
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    gx = cv2.Sobel(g, cv2.CV_32F, 1, 0); gy = cv2.Sobel(g, cv2.CV_32F, 0, 1)
    m = np.sqrt(gx*gx+gy*gy); return m/(m.max()+1e-6)
ea, eb = edges(a), edges(b)
regions = {"Tower Bridge":(1120,550,1300,640), "Near quay corner + parapet chimney":(0,670,140,830),
           "Parapet front pier":(490,830,620,941), "Shard":(50,440,110,540), "Gherkin":(1550,520,1620,600)}
for name,(x0,y0,x1,y1) in regions.items():
    win = cv2.createHanningWindow((x1-x0,y1-y0), cv2.CV_32F)
    (dx,dy),resp = cv2.phaseCorrelate(ea[y0:y1,x0:x1]*1.0, eb[y0:y1,x0:x1]*1.0, win)
    print(f"{name:38s} shift dx={dx:+.2f}px dy={dy:+.2f}px  confidence={resp:.2f}")
