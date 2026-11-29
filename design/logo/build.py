"""Builds JEBI logo SVGs. Wordmark is Gabarito Black outlined to paths (no font dependency).
Run: python3 design/logo/build.py && node design/logo/export.js"""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

HERE = Path(__file__).parent
INK, CREAM, SEED = "#17140F", "#FBF7EE", "#E0A339"
TAG = "M3.2 0H37.6a1.6 1.6 0 0 1 1.3 2.5L33.6 10l5.3 7.5a1.6 1.6 0 0 1-1.3 2.5H3.2A3.2 3.2 0 0 1 0 16.8V3.2A3.2 3.2 0 0 1 3.2 0Z"

def tag(x, y, w, fill, seed=SEED):
    s = w / 40
    return (f'<g transform="translate({x} {y}) scale({s:g})"><path d="{TAG}" fill="{fill}"/>'
            f'<circle cx="7.4" cy="10" r="2.7" fill="{seed}"/></g>')

def mark(size=64, tag_w=40, sq=INK, rx=15):
    s = size / 64
    y = (64 - tag_w / 2) / 2
    return (f'<rect width="64" height="64" rx="{rx}" fill="{sq}"/>' + tag((64 - tag_w) / 2, y, tag_w, CREAM))

def wordmark(size, fill, x0, baseline, track=0.075):
    f = instantiateVariableFont(TTFont(HERE / "../fonts/gabarito-latin-wght-normal.woff2"), {"wght": 900})
    gs, cmap, upm = f.getGlyphSet(), f.getBestCmap(), f["head"].unitsPerEm
    cap = f["OS/2"].sCapHeight
    k = size / upm; x = x0; d = []
    for ch in "JEBI":
        g = cmap[ord(ch)]; pen = SVGPathPen(gs)
        gs[g].draw(TransformPen(pen, (k, 0, 0, -k, x, baseline)))
        d.append(pen.getCommands()); x += gs[g].width * k + track * size
    return f'<path d="{" ".join(d)}" fill="{fill}"/>', x - track * size, cap * k

def svg(w, h, body, title="JEBI"):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:g} {h:g}" width="{w:g}" height="{h:g}" role="img" aria-label="{title}">'
            f'<title>{title}</title>{body}</svg>\n')

out = {}
out["jebi-mark.svg"] = svg(64, 64, mark())
out["jebi-mark-square.svg"] = svg(64, 64, mark(rx=0))            # full-bleed, for app stores that mask the icon
out["favicon.svg"] = svg(64, 64, mark(tag_w=48, rx=14))          # larger tag so it survives 16px
out["jebi-tag-cream.svg"] = svg(40, 20, tag(0, 0, 40, CREAM))    # bare tag for dark backgrounds
out["jebi-tag-ink.svg"] = svg(40, 20, tag(0, 0, 40, INK))        # bare tag for light backgrounds

# Lockups. Wordmark cap-height is centred on the mark.
size = 42
_, _, cap = wordmark(size, INK, 0, 0)
wm, right, _ = wordmark(size, INK, 64 + 18, 32 + cap / 2)
out["jebi-lockup.svg"] = svg(right, 64, mark() + wm, "JEBI")
th = 34; tw = th * 2
wm, right, _ = wordmark(size, CREAM, tw + 18, 32 + cap / 2)
out["jebi-lockup-dark.svg"] = svg(right, 64, tag(0, (64 - th) / 2, tw, CREAM) + wm)
wm, right, _ = wordmark(size, INK, tw + 18, 32 + cap / 2)
out["jebi-lockup-ink.svg"] = svg(right, 64, tag(0, (64 - th) / 2, tw, INK) + wm)

for name, s in out.items():
    (HERE / name).write_text(s)
print("\n".join(sorted(out)))
