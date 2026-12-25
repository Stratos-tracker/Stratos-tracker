"""Writes update-window/logo.js, the logo the update window fills. Run it again only if the logo changes (needs Pillow).

FIELD is a picture of how far light travels through the wing, from its root, to reach each point: R,G = that distance
(16 bit), B = the logo itself. REACH = how far the light has to be for each percent of the logo's area."""
import base64, heapq, io, json, math, pathlib, re
from PIL import Image, ImageDraw
D = 'M99.2 322C108 301 117 280 124.3 260C131.5 238 143.5 218.5 166 213.5L440.5 165.2Q446.6 164.5 444.4 169.2L425 186.4C407 201 386 212 359 214.6L177 235.2L367.5 234.4Q372.8 234.8 371 238.4C358 256 340 268.5 312 267.4L177 264L306.5 289.5Q311.8 291 309.6 294.9C298 308.5 280 315.6 258 311.3L166 291.6L255.5 331Q260.4 333.6 257 336.3C240 346 217 347 201 338.3L153 311.8C135 302 118 306.5 99.2 322Z'
X0, Y0, W, H, S = 84, 148, 384, 216, 2
def points():
    P = []
    for c, a in re.findall(r'([MLCQ])([^MLCQZ]*)', D):
        n = [float(v) for v in a.split()]; p = [(n[i], n[i + 1]) for i in range(0, len(n), 2)]
        if c in 'ML': P += p; continue
        q = [P[-1]] + p
        if c == 'Q': q = [q[0], *(tuple(e[k] + 2 / 3 * (p[0][k] - e[k]) for k in (0, 1)) for e in (q[0], p[1])), p[1]]
        for i in range(1, 25):
            t = i / 24; u = 1 - t
            P.append(tuple(u**3 * q[0][k] + 3 * u * u * t * q[1][k] + 3 * u * t * t * q[2][k] + t**3 * q[3][k] for k in (0, 1)))
    return P
w, h = W * S, H * S
big = Image.new('L', (w * 4, h * 4)); ImageDraw.Draw(big).polygon([((x - X0) * S * 4, (y - Y0) * S * 4) for x, y in points()], fill=255)
cover = big.resize((w, h), Image.BOX); c = cover.load()
inside = [[c[x, y] > 0 for x in range(w)] for y in range(h)]
INF = 1e9; T = [[INF] * w for _ in range(h)]; done = [[False] * w for _ in range(h)]
start = min(((x, y) for y in range(h) for x in range(w) if inside[y][x]), key=lambda p: math.dist(p, ((99.2 - X0) * S, (322 - Y0) * S)))
T[start[1]][start[0]] = 0; heap = [(0, *start)]; order = []
at = lambda x, y: T[y][x] if 0 <= x < w and 0 <= y < h else INF
while heap:  # fast marching: a smooth wave spreading through the shape
    t, x, y = heapq.heappop(heap)
    if done[y][x]: continue
    done[y][x] = True; order.append(t)
    for i, j in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
        if 0 <= i < w and 0 <= j < h and inside[j][i] and not done[j][i]:
            a, b = min(at(i - 1, j), at(i + 1, j)), min(at(i, j - 1), at(i, j + 1))
            n = min(a, b) + 1 if abs(a - b) >= 1 else (a + b + math.sqrt(2 - (a - b) ** 2)) / 2
            if n < T[j][i]: T[j][i] = n; heapq.heappush(heap, (n, i, j))
far = order[-1]
src = [(x, y) for y in range(h) for x in range(w) if done[y][x]]  # carry the distance outside the logo for the glow
near = {p: p for p in src}; layer = src
while layer:
    nxt = []
    for x, y in layer:
        for i, j in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= i < w and 0 <= j < h and (i, j) not in near: near[i, j] = near[x, y]; T[j][i] = T[near[x, y][1]][near[x, y][0]]; nxt.append((i, j))
    layer = nxt
out = Image.new('RGB', (w, h)); o = out.load()
for y in range(h):
    for x in range(w): v = round(T[y][x] / far * 65535); o[x, y] = (v >> 8, v & 255, c[x, y])
N = 96; lut = [order[min(len(order) - 1, round(i / N * (len(order) - 1)))] / S for i in range(N + 1)]
for _ in range(6): lut = [lut[0]] + [(lut[i - 1] + 2 * lut[i] + lut[i + 1]) / 4 for i in range(1, N)] + [lut[-1]]  # no sudden speed changes where a feather ends
png = io.BytesIO(); out.save(png, 'PNG', optimize=True)
(pathlib.Path(__file__).parent.parent / 'update-window' / 'logo.js').write_text(
    '/* Made by scripts/build-update-logo.py. */\n'
    f'const LOGO = {json.dumps(D)};\nconst REACH = {json.dumps([round(v, 2) for v in lut])};\n'
    f"const FIELD = 'data:image/png;base64,{base64.b64encode(png.getvalue()).decode()}';\n", 'utf-8')
