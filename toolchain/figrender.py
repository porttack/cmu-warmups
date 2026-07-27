"""figrender.py — render a figure spec string to a high-res PNG.

Geometry mirrors wblib.js parseFigure/drawFigure exactly so the Word, HTML,
and browser-canvas outputs match. Spec grammar (shapes separated by ';'):

    grid                      blank coordinate grid (drawn behind every figure)
    circle cx,cy,r[,gray]     gray = 0(black)..255(white) or a name
    rect   left,top,w,h[,gray]
    oval   cx,cy,w,h[,gray]
    star   cx,cy,r,points[,gray]
    line   x1,y1,x2,y2
    dot    x,y
    text   x,y,LABEL          LABEL uses _ for spaces; small bold sans face
    canvas=NNN   grid=off     options, anywhere in the spec

A spec whose first token is `robot` is a *robot grid* instead — a discrete
RxC cell grid for AP CSP robot/maze questions (see parse_robot below), mirrored
in wblib.js's parseRobot/robotSVG/drawRobot and in the `type=robot` MC item
renderer (parseRobotItem, shared by wblib.js and generate.py).

    robot RxC                 rows x cols cell grid (default 8x8)
    wall  r,c                 shade cell (r,c) solid black (repeatable)
    start r,c,dir              filled triangle robot marker; dir = up|down|left|right
    goal  r,c                 gray target square (no dir — candidates reuse `start`)
    labels=off                hide the r1..rR / c1..cC edge labels
"""
import math
import re
from PIL import Image, ImageDraw, ImageFont

GRAYNAME = {
    "black": 0, "dimgray": 105, "gray": 128, "grey": 128, "darkgray": 169,
    "silver": 192, "lightgray": 211, "lightgrey": 211, "gainsboro": 220, "white": 255,
}


def _gray(tok):
    if tok is None or tok == "":
        return None
    tok = str(tok).strip().lower()
    if tok in GRAYNAME:
        tok = GRAYNAME[tok]
    try:
        v = max(0, min(255, int(float(tok))))
    except (TypeError, ValueError):
        return None
    return (v, v, v)


def parse_figure(spec):
    out = {"canvas": 400, "grid": True, "shapes": []}
    if not spec:
        return out
    for raw in str(spec).split(";"):
        part = raw.strip()
        if not part:
            continue
        low = part.lower()
        if low.startswith("canvas"):
            try:
                out["canvas"] = int(part.split("=")[1])
            except Exception:
                pass
            continue
        if low.replace(" ", "").startswith("grid=off"):
            out["grid"] = False
            continue
        toks = part.split(None, 1)
        kw = toks[0].lower()
        args = [a.strip() for a in (toks[1].split(",") if len(toks) > 1 else []) if a.strip() != ""]
        def f(i):
            return float(args[i])
        if kw == "grid":
            continue
        if kw == "circle":
            out["shapes"].append({"t": "circle", "cx": f(0), "cy": f(1), "r": f(2),
                                  "fill": _gray(args[3]) if len(args) > 3 else None})
        elif kw == "rect":
            out["shapes"].append({"t": "rect", "x": f(0), "y": f(1), "w": f(2), "h": f(3),
                                  "fill": _gray(args[4]) if len(args) > 4 else None})
        elif kw == "oval":
            out["shapes"].append({"t": "oval", "cx": f(0), "cy": f(1), "w": f(2), "h": f(3),
                                  "fill": _gray(args[4]) if len(args) > 4 else None})
        elif kw == "star":
            out["shapes"].append({"t": "star", "cx": f(0), "cy": f(1), "r": f(2),
                                  "pts": int(f(3)) if len(args) > 3 else 5,
                                  "fill": _gray(args[4]) if len(args) > 4 else None})
        elif kw == "line":
            out["shapes"].append({"t": "line", "x1": f(0), "y1": f(1), "x2": f(2), "y2": f(3)})
        elif kw == "dot":
            out["shapes"].append({"t": "dot", "x": f(0), "y": f(1)})
        elif kw == "text":
            out["shapes"].append({"t": "text", "x": f(0), "y": f(1),
                                  "label": ",".join(args[2:]).replace("_", " ")})
    return out


DIRVEC = {"up": (0, -1), "down": (0, 1), "left": (-1, 0), "right": (1, 0)}


def is_robot_spec(spec):
    return bool(re.match(r"^\s*robot\b", str(spec or ""), re.I))


def parse_robot(spec):
    out = {"rows": 8, "cols": 8, "labels": True, "walls": [], "start": None, "goal": None}
    for raw in str(spec or "").split(";"):
        part = raw.strip()
        if not part:
            continue
        if re.match(r"^labels\s*=\s*off$", part, re.I):
            out["labels"] = False
            continue
        toks = part.split(None, 1)
        kw = toks[0].lower()
        args = [a.strip() for a in (toks[1].split(",") if len(toks) > 1 else []) if a.strip() != ""]
        if kw == "robot":
            m = re.match(r"(\d+)x(\d+)", args[0]) if args else None
            if m:
                out["rows"], out["cols"] = int(m.group(1)), int(m.group(2))
        elif kw == "wall" and len(args) >= 2:
            out["walls"].append((int(args[0]), int(args[1])))
        elif kw == "start" and len(args) >= 3:
            out["start"] = (int(args[0]), int(args[1]), args[2].strip().lower())
        elif kw == "goal" and len(args) >= 2:
            out["goal"] = (int(args[0]), int(args[1]))
    return out


def render_robot(spec, px=1500):
    """Render a `robot ...` grid spec (see module docstring) to a PIL Image."""
    g = parse_robot(spec)
    rows, cols = g["rows"], g["cols"]
    C = 400.0
    m = C * 0.14 if g["labels"] else 0
    cell = (C - m) / max(rows, cols)
    k = px / C

    def X(c):
        return (m + (c - 1) * cell) * k

    def Y(r):
        return (m + (r - 1) * cell) * k

    img = Image.new("RGB", (px, px), "white")
    d = ImageDraw.Draw(img)
    gx0, gy0 = X(1), Y(1)
    gx1, gy1 = m * k + cols * cell * k, m * k + rows * cell * k
    for r in range(rows + 1):
        y = gy0 + r * cell * k
        d.line([(gx0, y), (gx1, y)], fill=(163, 163, 163), width=max(1, int(1 * k)))
    for c in range(cols + 1):
        x = gx0 + c * cell * k
        d.line([(x, gy0), (x, gy1)], fill=(163, 163, 163), width=max(1, int(1 * k)))
    for (r, c) in g["walls"]:
        d.rectangle([X(c), Y(r), X(c) + cell * k, Y(r) + cell * k], fill=(0, 0, 0))
    if g["goal"]:
        gr, gc = g["goal"]
        pad = cell * k * 0.18
        d.rectangle([X(gc) + pad, Y(gr) + pad, X(gc) + cell * k - pad, Y(gr) + cell * k - pad], fill=(179, 179, 179))
    d.rectangle([gx0, gy0, gx1 - 1, gy1 - 1], outline=(51, 51, 51), width=max(1, int(1.5 * k)))
    if g["labels"]:
        fnt = _font(int(max(14, C * 0.05) * k))
        for c in range(1, cols + 1):
            lbl = "c%d" % c
            tw = d.textlength(lbl, font=fnt)
            d.text((X(c) + cell * k / 2 - tw / 2, (m * 0.28) * k), lbl, fill=(85, 85, 85), font=fnt)
        for r in range(1, rows + 1):
            lbl = "r%d" % r
            tw = d.textlength(lbl, font=fnt)
            d.text((m * k - tw - 4, Y(r) + cell * k / 2 - fnt.size / 2), lbl, fill=(85, 85, 85), font=fnt)
    if g["start"]:
        sr, sc, sdir = g["start"]
        dx, dy = DIRVEC.get(sdir, (0, -1))
        cx, cy = X(sc) + cell * k / 2, Y(sr) + cell * k / 2
        s = cell * k * 0.32
        px_, py_ = -dy, dx
        apex = (cx + dx * s, cy + dy * s)
        base = (cx - dx * s * 0.6, cy - dy * s * 0.6)
        a = (base[0] + px_ * s * 0.7, base[1] + py_ * s * 0.7)
        b = (base[0] - px_ * s * 0.7, base[1] - py_ * s * 0.7)
        d.polygon([apex, a, b], fill=(17, 17, 17), outline=(0, 0, 0))
    return img


def _star_points(cx, cy, r, pts):
    inner = r * 0.42
    p = []
    for k in range(pts * 2):
        rr = r if k % 2 == 0 else inner
        ang = -math.pi / 2 + k * math.pi / pts
        p.append((cx + rr * math.cos(ang), cy + rr * math.sin(ang)))
    return p


def _font(size):
    for name in ("DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    return ImageFont.load_default()


def _font_bold(size):
    for name in ("DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    return _font(size)


def render(spec, px=1500):
    """Return a PIL Image of the spec at `px` square (high-res)."""
    if is_robot_spec(spec):
        return render_robot(spec, px)
    f = parse_figure(spec)
    C = f["canvas"]
    m = C * 0.1 if f["grid"] else 0  # margin reserved for axis numbers, in canvas units
    k = px / (C + m)
    ox = oy = m * k

    def X(x):
        return ox + x * k

    def Y(y):
        return oy + y * k

    img = Image.new("RGB", (px, px), "white")
    d = ImageDraw.Draw(img)
    d.rectangle([ox, oy, ox + C * k - 1, oy + C * k - 1], outline=(51, 51, 51), width=max(1, int(1.5 * k)))
    step = 50
    if f["grid"]:
        g = step
        while g < C:
            major = g % 200 == 0
            quarter = not major and g % 100 == 0
            color = (122, 122, 122) if major else (163, 163, 163) if quarter else (226, 226, 226)
            width = 3 if major else 2 if quarter else 1
            d.line([(X(g), oy), (X(g), oy + C * k)], fill=color, width=max(1, int(width * k)))
            d.line([(ox, Y(g)), (ox + C * k, Y(g))], fill=color, width=max(1, int(width * k)))
            g += step
        fnt = _font(int(max(14, C * 0.05) * k))
        gap = m * 0.5 * k
        t = 100
        while t < C:
            tw = d.textlength(str(t), font=fnt)
            d.text((X(t) - tw / 2, oy - gap * 1.1), str(t), fill=(85, 85, 85), font=fnt)
            d.text((ox - gap * 1.1 - tw, Y(t) - gap * 0.5), str(t), fill=(85, 85, 85), font=fnt)
            t += 100
    ink = (17, 17, 17)
    lw = max(1, int(2 * k))
    text_fnt = _font_bold(int(max(14, C * 0.045) * k))
    for sh in f["shapes"]:
        fill = sh.get("fill")
        if sh["t"] == "circle":
            x, y, r = X(sh["cx"]), Y(sh["cy"]), sh["r"] * k
            d.ellipse([x - r, y - r, x + r, y + r], fill=fill, outline=ink, width=lw)
        elif sh["t"] == "rect":
            d.rectangle([X(sh["x"]), Y(sh["y"]), X(sh["x"] + sh["w"]), Y(sh["y"] + sh["h"])],
                        fill=fill, outline=ink, width=lw)
        elif sh["t"] == "oval":
            cx, cy, w, h = X(sh["cx"]), Y(sh["cy"]), sh["w"] * k / 2, sh["h"] * k / 2
            d.ellipse([cx - w, cy - h, cx + w, cy + h], fill=fill, outline=ink, width=lw)
        elif sh["t"] == "star":
            pts = [(X(x), Y(y)) for (x, y) in _star_points(sh["cx"], sh["cy"], sh["r"], sh["pts"])]
            d.polygon(pts, fill=fill, outline=ink)
            d.line(pts + [pts[0]], fill=ink, width=lw)
        elif sh["t"] == "line":
            d.line([(X(sh["x1"]), Y(sh["y1"])), (X(sh["x2"]), Y(sh["y2"]))], fill=ink, width=max(1, int(2.5 * k)))
        elif sh["t"] == "dot":
            r = 5 * k
            d.ellipse([X(sh["x"]) - r, Y(sh["y"]) - r, X(sh["x"]) + r, Y(sh["y"]) + r], fill=ink)
        elif sh["t"] == "text":
            d.text((X(sh["x"]), Y(sh["y"])), sh["label"], fill=ink, font=text_fnt, anchor="ls")
    return img


def render_to(spec, path, px=1500):
    render(spec, px).save(path, "PNG")
    return path


if __name__ == "__main__":
    import sys
    render_to(sys.argv[1] if len(sys.argv) > 1 else "grid",
              sys.argv[2] if len(sys.argv) > 2 else "fig.png",
              int(sys.argv[3]) if len(sys.argv) > 3 else 1500)
    print("wrote", sys.argv[2] if len(sys.argv) > 2 else "fig.png")
