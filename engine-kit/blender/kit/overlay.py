"""Puts the caption and label pictures on a drawn frame. Written by the app, not by a film.

Works on the finished picture with numpy; places run from -1 to 1 across and up, as in kit.caption and kit.label."""
import numpy as np
import OpenImageIO as oiio

_cards = {}


def _read(path):
    buf = oiio.ImageBuf(path)
    px = buf.get_pixels(oiio.FLOAT)
    if px is None:
        raise RuntimeError(f"cannot read {path}: {buf.geterror()}")
    return buf, px


def _card(path, scale):
    """The card's colours and how solid it is, once, at the size this film is drawn in."""
    if (path, scale) not in _cards:
        buf, px = _read(path)
        if scale != 1:
            h, w = px.shape[:2]
            buf = oiio.ImageBufAlgo.resize(buf, roi=oiio.ROI(0, round(w * scale), 0, round(h * scale), 0, 1, 0, px.shape[2]))
            px = buf.get_pixels(oiio.FLOAT)
        alpha = np.clip(px[..., 3:4], 0, 1) if px.shape[2] == 4 else np.ones_like(px[..., :1])
        _cards[path, scale] = (np.clip(px[..., :3], 0, 1), alpha)  # the reader gives colours already multiplied by alpha
    return _cards[path, scale]


def _mark(px, cover, at, colour):
    y, x = at
    part = px[y:y + cover.shape[0], x:x + cover.shape[1]]
    part += (np.asarray(colour, np.float32) - part) * cover[..., None]


def _pointer(px, a, b, colour, scale):
    """A line from a to b (pixels) with a dot at b. A white one gets a soft dark edge, so it shows on a bright sky."""
    h, w = px.shape[:2]
    pad = 14 * scale
    x0, x1 = int(max(0, min(a[0], b[0]) - pad)), int(min(w, max(a[0], b[0]) + pad + 1))
    y0, y1 = int(max(0, min(a[1], b[1]) - pad)), int(min(h, max(a[1], b[1]) + pad + 1))
    if x1 <= x0 or y1 <= y0:
        return
    ys, xs = np.mgrid[y0:y1, x0:x1].astype(np.float32) + 0.5
    dx, dy = b[0] - a[0], b[1] - a[1]
    u = np.clip(((xs - a[0]) * dx + (ys - a[1]) * dy) / max(dx * dx + dy * dy, 1e-6), 0, 1)
    line, dot = np.hypot(xs - a[0] - u * dx, ys - a[1] - u * dy), np.hypot(xs - b[0], ys - b[1])
    inside = lambda d, r: np.clip(r * scale + 0.5 - d, 0, 1)
    if min(colour) > 0.6:
        _mark(px, 0.55 * np.maximum(inside(line, 4.6), inside(dot, 11.0)), (y0, x0), (0.04, 0.06, 0.09))
    _mark(px, np.maximum(inside(line, 2.6), inside(dot, 8.0)), (y0, x0), colour)


def lay(path, cards, lead, full_width):
    """cards: [(picture file, x, y, half height, pointed at or None), ...]; lead is the pointer lines' colour."""
    _, px = _read(path)
    px = np.ascontiguousarray(px[..., :3])
    h, w = px.shape[:2]
    scale = w / full_width
    to = lambda x, y: ((x + 1) / 2 * w, (1 - y) / 2 * h)
    colour = tuple(int(lead[i:i + 2], 16) / 255 for i in (0, 2, 4))
    for _, x, y, half, end in cards:  # lines first, so that no line crosses a card
        if end is not None:
            _pointer(px, to(x, y + (half if end[1] > y else -half)), to(*end), colour, scale)
    for file, x, y, _, _ in cards:
        rgb, alpha = _card(file, scale)
        cx, cy = to(x, y)
        left, top = round(cx - rgb.shape[1] / 2), round(cy - rgb.shape[0] / 2)
        part = px[max(0, top):top + rgb.shape[0], max(0, left):left + rgb.shape[1]]
        rgb, alpha = rgb[max(0, -top):, max(0, -left):][:part.shape[0], :part.shape[1]], alpha[max(0, -top):, max(0, -left):][:part.shape[0], :part.shape[1]]
        part *= 1 - alpha
        part += rgb
    out = oiio.ImageBuf(np.clip(px, 0, 1))
    out.specmod().attribute("oiio:ColorSpace", "sRGB")
    if not out.write(path, oiio.UINT8):
        raise RuntimeError(f"cannot write {path}: {out.geterror()}")
