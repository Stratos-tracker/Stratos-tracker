"""Draws the airliners of the Ground page from above: simple models built from public overall dimensions, clear background.

    blender -b --factory-startup -P scripts/ground-aircraft.py -- app/images/ground [name ...]

Metres. x runs aft from the nose, y to the right, z up. The shapes of the A319neo, A321, A350-1000, A380, 737-800, 747-400, 757-200, 767,
777-300ER and 787-10 were measured on reference pictures; the others, and the small details of all of them, are approximate.
The A320neo picture is not made here: it comes from its own detailed model.
"""
import bpy, math, os, sys, tempfile
import numpy as np

OUT, *ONLY = sys.argv[sys.argv.index('--') + 1:]
WHITE, GREY, METAL, BLACK = range(4)

# span and length over all; body = length, width, height; wing and tail = (y, leading edge x, trailing edge x) from root to tip;
# tip = what bends up at the wing tip; engines = (y, front x, length, diameter); fin = root and tip edges, height; doors = x of each door row;
# shape = how the body narrows; tips = how far in, and how much, the tailplane's front corner is rounded; curl = where the wing starts to bend up, and how far.
TYPES = {
    'a319': dict(span=35.8, length=33.84, body=(33.5, 3.95, 4.14), wing=[(1.2, 10.4, 17.4), (1.95, 10.9, 17.4), (6.4, 13.4, 17.4), (17.0, 18.95, 20.35)], tip='blend',
                 tail=[(.5, 27.8, 31.45), (6.22, 31.6, 32.7)], tips=(.3, .3), fin=(25.2, 31.6, 30.9, 33.0, 5.9), engines=[(5.75, 9.5, 4.4, 2.3)], doors=(5.0, 25.8)),
    'a321': dict(span=34.1, length=44.5, body=(44.2, 3.95, 4.14), wing=[(1.2, 15.8, 22.9), (1.95, 16.6, 22.9), (6.2, 19.1, 23.0), (16.4, 24.1, 25.7), (16.85, 24.7, 25.9)], tip='fence',
                 tail=[(.5, 38.7, 42.2), (6.22, 42.15, 43.6)], tips=(.3, .3), fin=(35.6, 42.6, 41.8, 44.0, 5.9), engines=[(5.75, 15.4, 4.4, 2.2)], doors=(4.7, 13.5, 24.9, 36.3)),
    'b737': dict(span=35.8, length=39.5, body=(38.0, 3.76, 4.0), shape=dict(nose=1.85, round_=.7, tail=3.4, taper=1.4), tip='blend',
                 wing=[(1.2, 13.6, 20.0), (1.9, 14.1, 20.0), (5.3, 16.3, 20.05), (17.0, 22.35, 23.3)],
                 tail=[(.5, 32.7, 36.3), (7.17, 36.6, 37.8)], tips=(.3, .3), fin=(28.0, 36.6, 37.0, 39.4, 7.0), engines=[(4.83, 12.9, 4.3, 2.1)], doors=(5.0, 32.0)),
    'b757': dict(span=38.05, length=47.3, body=(46.9, 3.76, 4.0), shape=dict(tail=3.1, taper=2.2), wing=[(1.2, 17.3, 26.3), (1.9, 17.75, 26.3), (7.3, 20.85, 26.35), (18.8, 27.2, 29.2)], tip=None,
                 tail=[(.5, 39.7, 44.5), (7.6, 44.7, 46.4)], tips=(.4, .3), fin=(35.5, 45.4, 44.6, 47.2, 7.6), engines=[(6.52, 17.0, 5.6, 2.7)], doors=(5.3, 14.1, 29.5, 37.9)),
    # Measured on a 767-200 body with the 767-400's raked wing tips; the longer ones are made from it below.
    'b767': dict(span=51.9, length=48.5, body=(47.3, 5.03, 5.4), shape=dict(nose=1.4, round_=.72), tip=None,
                 wing=[(1.6, 15.0, 26.0), (2.5, 15.6, 26.05), (5.5, 17.7, 26.4), (8.5, 19.7, 26.95), (10.0, 20.75, 27.4), (16.0, 24.9, 29.6), (23.5, 30.05, 32.45), (24.6, 31.4, 33.1), (25.2, 32.2, 33.7), (25.9, 33.4, 34.1)],
                 tail=[(.7, 38.7, 45.3), (9.3, 45.6, 47.35)], tips=(.5, .3), fin=(35.0, 45.4, 44.6, 48.3, 8.6), engines=[(7.92, 15.7, 5.6, 2.75)], doors=(5.8, 35.7)),
    'b777': dict(span=64.8, length=73.9, body=(73.1, 6.2, 6.2), shape=dict(nose=1.53, round_=.66, tail=2.82, taper=1.45), tip=None,
                 wing=[(2.0, 26.0, 40.0), (3.1, 26.8, 40.0), (9.0, 30.85, 40.1), (11.4, 32.5, 40.6), (15.1, 35.0, 41.8), (22.5, 40.1, 44.4), (30.0, 45.2, 47.4), (31.2, 46.0, 48.1), (31.7, 46.9, 48.5), (32.4, 48.4, 49.0)],
                 tail=[(.8, 63.2, 70.5), (10.76, 71.35, 73.9)], tips=(.4, .2), fin=(60.0, 71.4, 69.8, 73.0, 9.6), engines=[(9.7, 25.2, 6.5, 4.1)], doors=(6.6, 17.0, 32.9, 46.4, 59.7)),
    'b78x': dict(span=60.1, length=68.3, body=(67.5, 5.77, 5.95), shape=dict(nose=1.5), tip=None,
                 wing=[(1.9, 24.3, 36.4), (2.9, 25.0, 36.5), (10.3, 30.1, 36.9), (13.0, 32.0, 37.7), (16.0, 34.15, 38.9), (22.0, 38.4, 41.5), (27.2, 42.1, 43.7), (28.5, 43.5, 44.5), (29.3, 44.5, 45.1), (30.05, 45.7, 46.0)],
                 tail=[(.8, 59.3, 64.6), (9.9, 66.5, 67.7)], tips=(.7, .4), fin=(54.5, 64.9, 64.7, 68.1, 9.0), engines=[(9.75, 23.5, 5.9, 3.5)], doors=(6.6, 19.85, 55.1)),
    'b747': dict(span=64.4, length=70.7, body=(68.6, 6.5, 6.9), wing=[(2.0, 19.6, 36.4), (3.25, 20.8, 36.5), (12.9, 29.4, 39.2), (31.0, 46.2, 49.5)], tip='canted',
                 tail=[(.9, 59.3, 67.4), (11.08, 67.5, 70.0)], tips=(.4, .2), fin=(53.0, 65.8, 66.0, 70.6, 9.8), engines=[(11.7, 23.9, 5.6, 2.86), (21.0, 32.9, 5.6, 2.86)], doors=(9.2, 18.9, 31.0, 41.6, 56.2)),
    'a220': dict(span=35.1, length=38.7, body=(38.0, 3.5, 3.7), wing=[(1.1, 12.9, 20.4), (1.75, 13.4, 20.5), (5.4, 15.5, 20.7), (16.6, 21.3, 22.9)], tip='blend',
                 tail=[(.45, 31.0, 35.8), (6.1, 34.6, 36.4)], fin=(28.2, 35.6, 35.6, 38.6, 6.4), engines=[(5.2, 11.6, 4.1, 2.25)], doors=(4.8, 31.0)),
    'a330': dict(span=60.3, length=63.7, body=(62.8, 5.64, 5.64), wing=[(1.8, 21.0, 33.4), (2.8, 21.7, 33.5), (9.4, 26.0, 34.3), (28.7, 38.2, 40.7)], tip='canted',
                 tail=[(.8, 53.0, 60.0), (9.7, 59.3, 61.8)], fin=(49.6, 60.4, 60.0, 63.6, 8.8), engines=[(9.37, 20.8, 6.5, 3.1)], doors=(6.6, 17.6, 51.4)),
    'a340': dict(span=60.3, length=63.7, body=(62.8, 5.64, 5.64), wing=[(1.8, 21.0, 33.4), (2.8, 21.7, 33.5), (9.4, 26.0, 34.3), (28.7, 38.2, 40.7)], tip='canted',
                 tail=[(.8, 53.0, 60.0), (9.7, 59.3, 61.8)], fin=(49.6, 60.4, 60.0, 63.6, 8.8), engines=[(9.37, 21.6, 4.9, 2.35), (19.25, 28.0, 4.9, 2.35)], doors=(6.6, 17.6, 51.4)),
    'a35k': dict(span=64.75, length=73.8, body=(72.05, 5.96, 6.09), shape=dict(nose=1.85, round_=.72, tail=2.77, taper=1.45), tip=None, curl=(28.6, 2.3),
                 wing=[(2.0, 25.6, 39.8), (3.0, 26.3, 39.8), (8.0, 30.05, 39.75), (10.4, 31.85, 39.95), (12.8, 33.6, 40.65), (20.1, 38.7, 43.5), (28.6, 44.6, 47.05), (29.9, 45.55, 47.6), (31.1, 46.55, 48.25), (31.8, 47.6, 48.95), (32.2, 48.7, 49.65), (32.37, 49.8, 50.25)],
                 tail=[(.8, 64.05, 70.6), (9.37, 70.75, 73.6)], tips=(1.1, .62), fin=(60.6, 71.2, 69.4, 72.2, 9.2), engines=[(10.43, 25.7, 7.0, 3.96)], doors=(6.8, 23.2, 42.3, 59.5)),
    'a380': dict(span=79.75, length=72.7, body=(69.6, 7.14, 8.4), shape=dict(nose=1.45, round_=.58, tail=3.4, taper=1.4), tip='fence',
                 wing=[(2.3, 16.2, 34.1), (3.6, 17.5, 34.1), (7.0, 20.4, 34.4), (10.0, 22.65, 35.1), (16.0, 26.9, 37.3), (38.0, 41.75, 45.9), (38.9, 42.7, 46.25), (39.5, 44.1, 46.5)],
                 tail=[(1.0, 53.0, 62.0), (15.18, 63.2, 67.0)], tips=(1.4, .5), fin=(48.8, 64.8, 66.5, 72.6, 14.0), engines=[(14.5, 20.6, 6.1, 3.55), (25.2, 27.7, 6.1, 3.55)], doors=(8.0, 18.9, 36.9, 45.2)),
    'e190': dict(span=28.7, length=36.2, body=(35.5, 3.01, 3.35), wing=[(.95, 12.3, 18.9), (1.5, 12.7, 19.0), (4.7, 14.6, 19.2), (13.5, 19.2, 20.7)], tip='blend',
                 tail=[(.4, 29.3, 33.4), (6.04, 32.8, 34.6)], fin=(26.6, 33.5, 33.2, 36.1, 5.8), engines=[(4.7, 11.4, 3.7, 1.85)], doors=(4.5, 29.0)),
    'at72': dict(span=27.05, length=27.2, body=(26.3, 2.87, 2.9), wing=[(0, 11.3, 13.9), (4.05, 11.3, 13.9), (13.5, 11.9, 13.5)], tip=None, high=True,
                 tail=[(0, 24.5, 26.5), (3.65, 25.2, 26.5)], fin=(20.6, 26.0, 24.4, 26.9, 4.2), engines=[(4.05, 9.0, 5.4, 1.1)], prop=3.93, doors=(4.6, 22.6)),
    'dh8d': dict(span=28.4, length=32.8, body=(31.8, 2.69, 2.7), wing=[(0, 14.2, 17.2), (4.4, 14.2, 17.2), (14.2, 14.9, 16.4)], tip=None, high=True,
                 tail=[(0, 30.1, 32.2), (4.6, 30.7, 32.1)], fin=(26.0, 31.6, 30.0, 32.6, 4.3), engines=[(4.4, 11.4, 8.2, 1.25)], prop=4.11, doors=(4.0, 25.6)),
}


def resize(t, ahead, behind, **own):
    """The same aircraft with this much more body in front of the wing and behind it."""
    both = ahead + behind
    return {**t, 'length': t['length'] + both, 'body': (t['body'][0] + both, *t['body'][1:]), 'wing': [(y, a + ahead, b + ahead) for y, a, b in t['wing']], 'tail': [(y, a + both, b + both) for y, a, b in t['tail']],
            'fin': (*[x + both for x in t['fin'][:4]], t['fin'][4]), 'engines': [(y, x + ahead, size, d) for y, x, size, d in t['engines']], **own}


K = TYPES['b767']
TYPES['a350'] = resize(TYPES['a35k'], -3.8, -3.2, doors=(6.8, 19.4, 38.5, 52.5))
TYPES['b787'] = resize(TYPES['b78x'], -3.05, -2.45, doors=(6.6, 16.8, 49.6))
TYPES['b764'] = resize(K, 6.45, 6.45, doors=(6.0, 20.3, 48.6))
TYPES['b767'] = resize({**K, 'span': 47.6, 'wing': K['wing'][:6] + [(23.7, 30.2, 32.5)]}, 3.1, 3.3, doors=(5.9, 42.1))
# How each tip carries on from the last wing station: outward, aft, up, chord as a share of the tip's, and lean in degrees.
TIPS = {
    'blend': [(.25, .15, .06, .93, 15), (.5, .5, .4, .78, 50), (.68, 1.2, 1.3, .55, 74), (.86, 2.0, 2.3, .34, 78)],
    'canted': [(.3, .3, .1, .9, 25), (.6, .9, .7, .7, 52), (1.4, 2.6, 2.2, .36, 60)],
    'fence': [(.2, .1, 0, 1, 0)],
}

sc = bpy.context.scene
for o in list(bpy.data.objects): bpy.data.objects.remove(o)


def material(name, colour, rough, metal=0., coat=0.):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    for key, value in (('Base Color', (*colour, 1)), ('Roughness', rough), ('Metallic', metal), ('Coat Weight', coat)): b.inputs[key].default_value = value
    return m


MATERIALS = [material('white', (.93, .93, .93), .32, coat=.5), material('grey', (.33, .355, .375), .42, coat=.2),
             material('metal', (.70, .71, .72), .3, .85), material('black', (.03, .03, .032), .5)]


class Mesh:
    def __init__(self): self.v, self.f, self.m, self.n = [], [], [], 0

    def grid(self, points, paint):
        """points[i][j] is one sheet; paint is a material, or one per face"""
        a, b = points.shape[:2]; i = np.arange(a * b).reshape(a, b) + self.n
        self.v.append(points.reshape(-1, 3)); self.n += a * b
        self.f.append(np.stack([i[:-1, :-1], i[1:, :-1], i[1:, 1:], i[:-1, 1:]], -1).reshape(-1, 4))
        self.m.append(np.broadcast_to(paint, (a - 1, b - 1)).reshape(-1))

    def build(self, name, middle):
        v = np.concatenate(self.v); v = np.stack([-v[:, 1], v[:, 0] - middle, v[:, 2]], 1)
        me = bpy.data.meshes.new(name); me.from_pydata(v.tolist(), [], np.concatenate(self.f).tolist())
        for m in MATERIALS: me.materials.append(m)
        me.polygons.foreach_set('material_index', np.concatenate(self.m).astype(np.int32)); me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
        me.validate(); me.set_sharp_from_angle(angle=math.radians(40))
        o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); return o


def centres(p): return (p[:-1, :-1] + p[1:, :-1] + p[1:, 1:] + p[:-1, 1:]) / 4


def ball(g, centre, radii, paint=WHITE):
    a, b = np.meshgrid(np.linspace(0, math.pi, 25), np.linspace(0, 2 * math.pi, 41), indexing='ij')
    g.grid(np.stack([centre[0] - radii[0] * np.cos(a), centre[1] + radii[1] * np.sin(a) * np.cos(b), centre[2] + radii[2] * np.sin(a) * np.sin(b)], -1), paint)


def lathe(g, x, y, z, rings):
    """rings = (x, radius, material up to the next ring)"""
    t = np.linspace(0, 2 * math.pi, 65); r = np.array([q[:2] for q in rings])
    g.grid(np.stack([np.repeat(x + r[:, :1], 65, 1), y + r[:, 1:] * np.cos(t), z + r[:, 1:] * np.sin(t)], -1), np.array([q[2] for q in rings[:-1]])[:, None])


def fuselage(g, x0, length, w, h, zc, nose=1.38, tail=3.25, round_=.56, taper=1.85):
    """Returns half the body's width at x."""
    Ln, Lt = nose * w, tail * w
    xs = np.unique(np.concatenate([np.linspace(0, 1, 60) ** 2 * Ln, np.linspace(Ln, length - Lt, 30), np.linspace(length - Lt, length, 70)]))

    def section(x):
        s, q = np.clip(x / Ln, 0, 1), np.clip((x - length + Lt) / Lt, 0, 1); tip = zc - .16 * h
        top = tip + (zc + h / 2 - tip) * (1 - (1 - s) ** 2.1) ** .82 - .12 * h * q ** 2; low = tip - (tip - zc + h / 2) * (1 - (1 - s) ** 2.6) ** .6 + .73 * h * q ** 1.4
        return w / 2 * (1 - (1 - s) ** 2) ** np.maximum(round_ - .16 * np.exp(-s / .08), .5) * (1 - .94 * q ** taper), top, low
    half, top, low = section(xs[:, None]); t = np.linspace(0, 2 * math.pi, 181)[None]
    p = np.stack(np.broadcast_arrays(x0 + xs[:, None], half * np.cos(t), (top + low) / 2 + (top - low) / 2 * np.sin(t)), -1)
    g.grid(p, np.where((centres(p)[..., 0] > length * .988) & (x0 == 0), BLACK, WHITE)); return lambda x: section(np.asarray(x, float) - x0)[0]


CHORD = np.unique(np.concatenate([(1 - np.cos(np.linspace(0, math.pi, 31))) / 2, [.045]]))


def wing(g, stations, ratio=.11, paint=None, sides=(1, -1)):
    """stations = (y, leading edge x, trailing edge x, z, lean); paint(y, chord share, top) gives each face its material"""
    s = np.array(stations, float); c = np.concatenate([CHORD[::-1], CHORD[1:]]); top = np.concatenate([np.ones(len(CHORD)), -np.ones(len(CHORD) - 1)])
    thick = 5 * (.2969 * np.sqrt(c) - .126 * c - .3516 * c ** 2 + .2843 * c ** 3 - .1036 * c ** 4) * top
    chord = (s[:, 2] - s[:, 1])[:, None]; off = thick * chord * ratio; lean = np.radians(s[:, 4])[:, None]
    p = np.stack([s[:, 1:2] + c * chord, s[:, :1] - np.sin(lean) * off, s[:, 3:4] + np.cos(lean) * off], -1)
    # A last sheet on the middle line closes the tip.
    p = np.concatenate([p, (p[-1] * (1, 0, 0) + np.stack([0 * c, 0 * c + s[-1, 0], 0 * c + s[-1, 3]], -1))[None]]); s = np.concatenate([s, s[-1:]])
    yc = np.broadcast_to(((s[:-1, 0] + s[1:, 0]) / 2)[:, None], (len(s) - 1, len(c) - 1)); cc = np.broadcast_to((c[:-1] + c[1:]) / 2, yc.shape)
    faces = paint(yc, cc) if paint else WHITE
    for side in sides: g.grid(p * (1, side, 1), faces)


def fill(rows, rise, z0):
    """more stations between the given ones, closest together at the root and the tip"""
    r = np.array(rows, float); a, b = r[0, 0], r[-1, 0]; ys = np.unique(np.concatenate([np.linspace(a, b, 40), np.linspace(a, a + 2.5, 14), np.linspace(b - 1.2, b, 14), r[:, 0]]))
    return [(y, np.interp(y, r[:, 0], r[:, 1]), np.interp(y, r[:, 0], r[:, 2]), z0 + (y - a) * rise, 0) for y in ys]


def aircraft(name, t):
    g = Mesh(); length, w, h = t['body']; high = t.get('high'); semi = t['wing'][-1][0]; jumbo = name == 'b747'
    zc = (1.0 if high else 1.6 if w < 4.5 else 2.3) + h / 2
    # The 747's cockpit is on its upper deck: a second, narrower body on top of the first.
    half = fuselage(g, 0, length, w, h, zc, **t.get('shape', dict(round_=.46) if jumbo else {}))
    if jumbo: fuselage(g, 1.9, 29, 5.2, 4.9, zc + 2.45, nose=1.3, tail=3.2, round_=.48, taper=3.4)
    if name == 'a380': fuselage(g, 2.6, 58, 6.3, 5.0, zc + 2.3, nose=1.5, tail=3.6)
    crown = zc + h / 2 + (2.4 if jumbo else 0)
    if w > 5 and name != 'a380': ball(g, (length * .37, 0, crown), (1.9, .5, .26))
    for k in (.21, .6): ball(g, (length * k, 0, zc + h / 2 + (2.3 if name == 'a380' or jumbo and k < .3 else 0)), (.32, .05, .35))
    # wing
    root, tip = t['wing'][0], t['wing'][-1]; z0 = zc + h * .52 if high else zc - h * .27; rise = 0 if high else .095
    rows = fill(t['wing'], rise, z0); bend, lift = t.get('curl', (tip[0], 0)); chord = tip[2] - tip[1]

    def paint(y, c): return np.where(y > bend, WHITE, np.where(c < .045, METAL, GREY))
    if not high: rows = [(y, a - .8 * math.exp(-max(y - w / 2, 0) / .5), b, z, lean) for y, a, b, z, lean in rows]  # the front edge runs into the body in a curve
    if lift: rows = [(y, a, b, z + lift * max((y - bend) / (semi - bend), 0) ** 2, math.degrees(math.atan(2 * lift * max(y - bend, 0) / (semi - bend) ** 2))) for y, a, b, z, _ in rows]
    if t['tip']:
        y, x, z = rows[-1][0], rows[-1][1], rows[-1][3]
        rows += [(y + dy, x + dx, x + dx + chord * k, z + dz, lean) for dy, dx, dz, k, lean in TIPS[t['tip']]]
    if t['tip'] == 'fence': wing(g, [(tip[0] + .15, tip[1] + .9 + abs(k) * 1.5, tip[2] + .3 + abs(k) * .5, rows[-1][3] + k * 1.2, 90) for k in np.linspace(-1, 1, 9)], .06)
    wing(g, rows, .13 if high else .115, paint)
    if not high:
        # the white fairing where the wing meets the body: a long box with round corners
        s, a = np.meshgrid(np.linspace(0, 1, 60), np.linspace(0, 2 * math.pi, 81), indexing='ij'); plan = np.maximum(1 - np.abs(2 * s - 1) ** 5, 0) ** .45
        bulge = lambda v: np.sign(v) * np.abs(v) ** .45
        g.grid(np.stack([root[1] - .9 + s * (root[2] - root[1] + 3), (w / 2 + .42) * plan * bulge(np.cos(a)), zc - h * .3 + h * .27 * plan * bulge(np.sin(a))], -1), WHITE)
        for k in (.24, .39, .53) if semi > 20 else (.3, .46, .64):
            y = semi * k; edge = np.interp(y, [r[0] for r in t['wing']], [r[2] for r in t['wing']]); size = .55 + .035 * semi
            for side in (1, -1): ball(g, (edge - .35 * size, side * y, z0 + y * .095 - .30), (size, .15 + .003 * semi, .28), GREY)
    # tail
    fin = t['fin']; zf = zc + h * .32; tee = zf + fin[4] if high else zc + h * .22

    def elevator(y, c): return np.where(c < .045, METAL, GREY)
    inset, cut = t.get('tips', (.14 * t['tail'][-1][0], .5)); edge = t['tail'][-1][0] - inset
    wing(g, [(y, a + (b - a) * cut * (1 - math.sqrt(1 - min(max((y - edge) / inset, 0), 1) ** 2)), b, z, lean) for y, a, b, z, lean in fill(t['tail'], 0 if high else .1, tee)], .09, elevator)
    wing(g, [(0, fin[0] + (fin[2] - fin[0]) * k, fin[1] + (fin[3] - fin[1]) * k, zf + fin[4] * k, 90) for k in np.linspace(0, 1, 12)], .1, sides=(1,))
    # engines
    for y, x, size, d in t['engines']:
        lead = np.interp(y, [r[0] for r in t['wing']], [r[1] for r in t['wing']]); r = d / 2
        for side in (1, -1):
            if high:
                z = z0 - .25; lathe(g, x, side * y, z, [(-.55, .01, WHITE), (-.35, .17, WHITE), (0, .27, WHITE), (.12, r * .72, WHITE), (1.0, r, WHITE), (size * .6, r, WHITE), (size * .85, r * .7, WHITE), (size, .05, WHITE)])
                for k in range(6):
                    a = k * math.pi / 3 + .3; q = np.linspace(.12, t['prop'] / 2, 12); c = .15 * np.sin(np.linspace(.5, 2.7, 12))
                    p = np.stack([np.stack([x - .12 + s * c, side * y + q * math.cos(a) - s * c * .5 * math.sin(a), z + q * math.sin(a) + s * c * .5 * math.cos(a)], -1) for s in (-1, 1)], 1)
                    g.grid(p, np.where(np.arange(11) < 10, BLACK, WHITE)[:, None])
            else:
                z = z0 + y * .095 - d * .52
                lathe(g, x, side * y, z, [(.5, r * .66, BLACK), (.08, r * .76, METAL), (0, r * .84, METAL), (.075 * size, r * .945, WHITE), (.14 * size, r * .98, WHITE), (.28 * size, r, WHITE), (.5 * size, r * .985, WHITE), (.7 * size, r * .9, WHITE), (.86 * size, r * .76, BLACK), (.85 * size, r * .56, METAL), (.95 * size, r * .42, METAL), (.945 * size, r * .3, METAL), (1.03 * size, r * .05, METAL)])
                wing(g, [(side * y, x + size * (.22 + .1 * k), lead + size * .3, z + r * (.7 + .55 * k), 90) for k in (0, .5, 1)], .11, sides=(1,))
    return g.build(name, t['length'] / 2), half


INK, PALE, RED = (.12, .125, .135), (.55, .56, .57), (.42, .06, .06)
# The windscreen's edge on one side, (x, y) from the middle and back, for a wide body and for a narrow one, and the same for the 777's.
SCREENS = {'wide': (5.96, [(1.88, 0), (2.42, .86), (2.62, 1.26), (3.1, 1.56), (3.66, 1.73), (3.84, 1.58), (3.42, 1.0), (3.0, .72), (2.5, 0)]),
           'narrow': (3.95, [(1.33, 0), (1.52, .6), (1.9, 1.1), (2.45, 1.42), (3.15, 1.64), (3.22, 1.5), (2.75, 1.12), (2.2, .7), (1.95, 0)]),
           'b777': (6.2, [(1.13, 0), (1.27, .42), (1.7, .95), (2.0, 1.33), (2.66, 1.74), (3.0, 1.6), (2.66, 1.33), (2.28, .95), (1.62, 0)])}


class Pen:
    """Thin lines and small marks, inked on the finished picture. Points are (x, y) in metres; both sides are drawn."""
    def __init__(self, px, scale): self.px, self.scale = px, scale

    def ink(self, points, pad, cover, strength, colour):
        h, w = self.px.shape[:2]
        for side in (1, -1):
            p = np.array([(w / 2 + side * y * self.scale, h - (x + 1.7) * self.scale) for x, y in points]); a = np.maximum(np.floor(p.min(0) - pad), 0).astype(int); b = np.minimum(np.ceil(p.max(0) + pad), (w, h)).astype(int)
            gx, gy = np.meshgrid(np.arange(a[0], b[0]) + .5, np.arange(a[1], b[1]) + .5); rgb = self.px[a[1]:b[1], a[0]:b[0], :3]
            rgb += (np.array(colour) - rgb) * (cover(p, gx, gy) * strength)[..., None]
            if not any(y for _, y in points): break

    def line(self, points, strength=.4, width=.05, colour=INK):
        thick = width * self.scale; reach = max(thick, 1) / 2

        def cover(p, gx, gy):
            near = np.full(gx.shape, 1e9)
            for (ax, ay), (bx, by) in zip(p, p[1:]):
                dx, dy = bx - ax, by - ay; k = np.clip(((gx - ax) * dx + (gy - ay) * dy) / (dx * dx + dy * dy + 1e-9), 0, 1); near = np.minimum(near, np.hypot(gx - ax - k * dx, gy - ay - k * dy))
            return np.clip(reach + .5 - near, 0, 1) * min(thick, 1)
        self.ink(points, reach + 1, cover, strength, colour)

    def fill(self, points, strength=.9, colour=INK):
        def cover(p, gx, gy):
            total = np.zeros(gx.shape)
            for ox in (-.375, -.125, .125, .375):
                for oy in (-.375, -.125, .125, .375):
                    inside = np.zeros(gx.shape, bool)
                    for (ax, ay), (bx, by) in zip(p, np.roll(p, -1, 0)):
                        if ay != by: inside ^= ((ay > gy + oy) != (by > gy + oy)) & (gx + ox < (bx - ax) * (gy + oy - ay) / (by - ay) + ax)
                    total += inside
            return total / 16
        self.ink(points, 1, cover, strength, colour)


def soft(points, closed=True):
    """the same outline with its corners rounded"""
    for _ in range(2):
        pairs = list(zip(points, points[1:] + points[:1] if closed else points[1:])); cut = [tuple(a[i] + (b[i] - a[i]) * k for i in (0, 1)) for a, b in pairs for k in (.22, .78)]
        points = cut if closed else [points[0], *cut, points[-1]]
    return points


def details(pen, name, t, half):
    length, w, _ = t['body']; high = t.get('high'); rows = np.array(t['wing']); semi = rows[-1][0]; wide = w > 5; jumbo = name == 'b747'
    under = (rows[0][1] - .3, rows[0][2] + .3) if high else (0, 0)  # what a high wing hides
    # windscreen
    size, screen = SCREENS['b777' if name == 'b777' else 'wide' if wide else 'narrow']; k = (5.4 if jumbo else w) / size; screen = [(x * k + (1.9 if jumbo else 0), y * k) for x, y in screen]
    pen.fill([screen[0], *soft(screen[1:-1], False), screen[-1]])
    pen.line([screen[0], screen[-1]], .5, .05, PALE)
    for i, j in ((2 if name == 'b777' else 1, 7), (3, 6)): pen.line([screen[i], screen[j]], .6, .06, PALE)
    # body: skin joints, windows, doors, beacon
    for x in np.arange(w * 1.5, length - w * 1.2, w * 1.35):
        if not under[0] < x < under[1]: pen.line([(x, y) for y in np.linspace(0, half(x) * .98, 2)], .1, .04)
    for k in (.42, .8): pen.line([(x, half(x) * k) for x in np.linspace(w * 1.5, under[0] or length - w * 1.4, 20)], .05, .04)
    for x in np.arange(t['doors'][0] + 1.3, t['doors'][-1] - .9, .55):
        if min(abs(x - d) for d in t['doors']) > .95 and not under[0] < x < under[1]:
            y = half(x) * .985; pen.fill([(x - .13, y), (x + .13, y), (x + .13, y - .13), (x - .13, y - .13)], .6)
    deep = .66 if wide else .56
    for d in t['doors']:
        a, b = half(d - .58) - .03, half(d + .58) - .03; pen.line([(d - .58, a), *soft([(d - .58, a - .1), (d - .55, a - deep), (d + .55, b - deep), (d + .58, b - .1)], False), (d + .58, b)], .55)
        pen.fill([(d - .1, a - .22), (d + .1, a - .22), (d + .1, a - .34), (d - .1, a - .34)], .5); pen.line([(d + .3, b - .3), (d + .42, b - .3)], .6, .06)
    pen.fill([(length * .47 + .15 * math.cos(a), .15 * math.sin(a)) for a in np.linspace(0, 6, 12)], 0 if high else .95, RED)
    # wing
    lead, trail = (lambda y: np.interp(y, rows[:, 0], rows[:, 1])), (lambda y: np.interp(y, rows[:, 0], rows[:, 2]))

    def at(y, c): return lead(y) + (trail(y) - lead(y)) * c, y

    def span(a, b, c, **ink): pen.line([at(y, c(y) if callable(c) else c) for y in np.linspace(a, b, 24)], **ink)

    def across(y, a, b, **ink): pen.line([at(y, a), at(y, b)], **ink)

    def flap(y, spoiler=0): size = semi / 32; long = trail(y) - lead(y); return 1 - np.minimum(.24, 1.1 * size / long) - spoiler * np.minimum(.11, .9 * size / long)
    base = w / 2 + (.5 if not high else .1); out = t.get('curl', (semi * .95,))[0]; first = t['engines'][0][0]
    span(base + .8, first - .5, .12, strength=.3); span(first + .5, out, .14, strength=.3)
    for k in np.linspace(first + .6, out, 6): across(k, .0, .14, strength=.35)
    span(base, out, flap, strength=.45); span(base + .3, semi * .63, lambda y: flap(y, 1), strength=.38)
    for k in np.linspace(base + .3, semi * .63, 8): across(k, flap(k, 1), flap(k), strength=.38)
    for k in (semi * .34, semi * .64, semi * .78, out): across(k, flap(k), 1, strength=.5)
    for y in np.arange(base + 1.4, out - 1, .95): pen.fill([(at(y, .36)[0] + .16 * math.cos(a), y + .3 * math.sin(a)) for a in np.linspace(0, 6, 12)], .035)
    for y in np.arange(first + 1, out - 1, semi * .11): pen.line([at(y - .28, .5), at(y + .28, .5)], .45, .05)
    if not high:
        step = base + .11 * semi + .8; pen.line([at(base, .19), at(step, .19), at(step, .6), at(base, .6)], .6, .06)
    # tailplane
    lead, trail = [(lambda y, i=i: np.interp(y, [q[0] for q in t['tail']], [q[i] for q in t['tail']])) for i in (1, 2)]; a, b = t['tail'][0][0] + (.1 if high else w * .16), t['tail'][-1][0] * .955
    span(a, b, .7, strength=.45); across(b, .7, 1, strength=.45); across((a + b) / 2, .7, 1, strength=.2)
    # engines
    for y, x, size, d in t['engines']:
        for k, strength in () if high else ((.075, .3), (.36, .35), (.62, .3)):
            r = d / 2 * np.interp(k, (.04, .14, .28, .5, .7, .86), (.9, .97, .99, .975, .89, .75)); [pen.line([(x + size * k, y + i * r), (x + size * k, y + i * d * (.12 if k > .3 else 0))], strength) for i in (-1, 1)]
        if not high:
            for i in (-1, 1): pen.line([(x + size * .2, y + i * d * .27), (x + size * .34, y + i * d * .29)], .45, .06)


# ---- light, camera and shadow: the same as the A320neo picture
r = sc.render; r.engine = 'CYCLES'; r.film_transparent = True; r.resolution_percentage = 100
r.image_settings.file_format = 'PNG'; r.image_settings.color_mode = 'RGBA'
P = bpy.context.preferences.addons['cycles'].preferences
try:
    P.compute_device_type = 'CUDA'; P.get_devices(); sc.cycles.device = 'GPU'
    for d in P.devices: d.use = d.type == 'CUDA'
except Exception as error: print('No graphics card, using the processor:', error)
sc.cycles.samples = 160; sc.cycles.use_denoising = True; sc.cycles.denoiser = 'OPENIMAGEDENOISE'; sc.cycles.max_bounces = 5
sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'; sc.view_settings.exposure = -.62
world = bpy.data.worlds.new('sky'); world.use_nodes = True; n = world.node_tree; n.nodes.clear()
at, xyz, ramp, back, out = [n.nodes.new('ShaderNode' + k) for k in ('TexCoord', 'SeparateXYZ', 'MapRange', 'Background', 'OutputWorld')]; mix = n.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'
ramp.inputs['From Min'].default_value = -1; ramp.inputs['From Max'].default_value = .9; mix.inputs[6].default_value = (.22, .23, .24, 1); mix.inputs[7].default_value = (1.25, 1.27, 1.3, 1)
for a, b in ((at.outputs['Generated'], xyz.inputs[0]), (xyz.outputs[2], ramp.inputs[0]), (ramp.outputs[0], mix.inputs[0]), (mix.outputs[2], back.inputs[0]), (back.outputs[0], out.inputs[0])): n.links.new(a, b)
sc.world = world
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sun.data.energy = 1.1; sun.data.angle = .35; sun.rotation_euler = (math.radians(24), math.radians(18), 0)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); cam.data.type = 'ORTHO'; cam.data.clip_end = 500; cam.location = (0, 0, 200); cam.rotation_euler = (0, 0, math.pi); sc.camera = cam
floor = bpy.data.objects.new('floor', bpy.data.meshes.new('floor')); floor.data.from_pydata([(-200, -200, 0), (200, -200, 0), (200, 200, 0), (-200, 200, 0)], [], [(0, 1, 2, 3)]); floor.is_shadow_catcher = True
for o in (sun, cam, floor): sc.collection.objects.link(o)

for name, t in TYPES.items():
    if ONLY and name not in ONLY: continue
    o, half = aircraft(name, t); wide, tall = t['span'] + 3.2, t['length'] + 3.4; scale = min(24, 1400 / max(wide, tall))
    r.resolution_x, r.resolution_y = round(wide * scale), round(tall * scale); cam.data.ortho_scale = max(wide, tall)
    r.filepath = os.path.join(tempfile.gettempdir(), 'ground-aircraft.png'); bpy.ops.render.render(write_still=True); bpy.data.objects.remove(o)
    # The faint shadow that reaches the picture's edge would show as a box: take it away and fade the border.
    im = bpy.data.images.load(r.filepath); px = np.empty(len(im.pixels), np.float32); im.pixels.foreach_get(px); px = px.reshape(im.size[1], im.size[0], 4); a = px[..., 3]
    faint = min(.43, np.percentile(np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]]), 97)); y, x = np.mgrid[:a.shape[0], :a.shape[1]]
    border = np.minimum(np.minimum(x, a.shape[1] - 1 - x), np.minimum(y, a.shape[0] - 1 - y)); px[..., 3] = np.clip((a - faint) / (1 - faint), 0, 1) * np.clip(border / 20, 0, 1)
    details(Pen(px, scale), name, t, half); im.pixels.foreach_set(px.ravel()); im.file_format = 'WEBP'; path = os.path.abspath(os.path.join(OUT, name + '.webp')); im.save(filepath=path, quality=76); bpy.data.images.remove(im)
    print('DONE', name, os.path.getsize(path), flush=True)
