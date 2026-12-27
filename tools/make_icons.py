"""Generate the PWA icons with no third-party dependencies.

Usage: python tools/make_icons.py
Writes icons/icon-512.png, icons/icon-192.png and icons/apple-touch-icon.png.
"""

import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "icons")


def rounded_rect_sdf(px, py, cx, cy, hw, hh, r):
    qx = abs(px - cx) - hw + r
    qy = abs(py - cy) - hh + r
    return min(max(qx, qy), 0.0) + math.hypot(max(qx, 0.0), max(qy, 0.0)) - r


def color_at(u, v):
    # Background gradient: teal-600 -> teal-700
    bg = (13 + (15 - 13) * v, 148 + (118 - 148) * v, 136 + (110 - 136) * v)
    col = bg

    # Soft light circle top-right
    if math.hypot(u - 0.88, v - 0.08) < 0.30:
        col = (col[0] * 0.86 + 255 * 0.14, col[1] * 0.86 + 255 * 0.14, col[2] * 0.86 + 255 * 0.14)

    # Debit/credit card
    if rounded_rect_sdf(u, v, 0.5, 0.5, 0.32, 0.21, 0.055) < 0:
        col = (255, 255, 255)
        if 0.395 <= v <= 0.47:  # magnetic stripe
            col = (15, 118, 110)
        if rounded_rect_sdf(u, v, 0.305, 0.565, 0.055, 0.04, 0.018) < 0:  # chip
            col = (245, 158, 11)
        if rounded_rect_sdf(u, v, 0.57, 0.545, 0.10, 0.016, 0.016) < 0:  # number bar
            col = (203, 213, 225)
        if rounded_rect_sdf(u, v, 0.52, 0.605, 0.05, 0.016, 0.016) < 0:  # short bar
            col = (203, 213, 225)
    return col


def render(size, samples=2):
    n = samples * samples
    inv = 1.0 / (size * samples)
    rows = []
    for y in range(size):
        row = bytearray([0])  # filter type 0
        for x in range(size):
            r = g = b = 0.0
            for sy in range(samples):
                v = (y * samples + sy + 0.5) * inv
                for sx in range(samples):
                    u = (x * samples + sx + 0.5) * inv
                    c = color_at(u, v)
                    r += c[0]
                    g += c[1]
                    b += c[2]
            row += bytes((int(round(r / n)), int(round(g / n)), int(round(b / n))))
        rows.append(bytes(row))
    return b"".join(rows)


def chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def png_bytes(size):
    raw = render(size)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    targets = {
        "icon-512.png": 512,
        "icon-192.png": 192,
        "apple-touch-icon.png": 180,
    }
    for name, size in targets.items():
        path = os.path.join(OUT_DIR, name)
        with open(path, "wb") as fh:
            fh.write(png_bytes(size))
        print("wrote", os.path.relpath(path))


if __name__ == "__main__":
    main()
