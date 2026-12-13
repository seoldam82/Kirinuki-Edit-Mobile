import math, os, sys
from PIL import Image, ImageDraw, ImageFilter

out = sys.argv[1]; os.makedirs(out, exist_ok=True)
S = 300


def outlined(draw_fn, ow=10, fill=(255, 217, 59, 255), line=(20, 20, 20, 255)):
    im = Image.new("RGBA", (S, S)); d = ImageDraw.Draw(im)
    draw_fn(d, line, ow); draw_fn(d, fill, 0)
    return im


def exclaim(d, c, g):
    for cx, tilt in ((110, -12), (190, -12)):
        a = math.radians(tilt)
        def rot(x, y): return (cx + (x - cx) * math.cos(a) - (y - 140) * math.sin(a), 140 + (x - cx) * math.sin(a) + (y - 140) * math.cos(a))
        bar = [rot(cx - 26 - g, 30 - g), rot(cx + 26 + g, 30 - g), rot(cx + 14 + g, 190 + g), rot(cx - 14 - g, 190 + g)]
        d.polygon(bar, fill=c)
        bx, by = rot(cx, 238)
        d.ellipse([bx - 22 - g, by - 22 - g, bx + 22 + g, by + 22 + g], fill=c)


def sparkle(d, c, g):
    pts = []
    for i in range(8):
        r = (120 + g) if i % 2 == 0 else (28 + g)
        a = math.pi / 4 * i - math.pi / 2
        pts.append((150 + r * math.cos(a), 150 + r * math.sin(a)))
    d.polygon(pts, fill=c)


def sweat(d, c, g):
    d.ellipse([80 - g, 120 - g, 220 + g, 260 + g], fill=c)
    d.polygon([(150, 25 - 2 * g), (86 - g, 168), (214 + g, 168)], fill=c)


FONT = sys.argv[2] if len(sys.argv) > 2 else None


def question(d, c, g):
    from PIL import ImageFont
    f = ImageFont.truetype(FONT, 270)
    d.text((150, 158), "?", font=f, fill=c, anchor="mm", stroke_width=g, stroke_fill=c)


def lines(d, c, g):
    for x0, y0, x1, y1 in ((60, 60, 120, 150), (140, 40, 155, 140), (230, 60, 185, 150)):
        d.line([(x0, y0), (x1, y1)], fill=c, width=22 + 2 * g)


def anger(d, c, g):
    for k in range(4):
        sx, sy = (1, 1, -1, -1)[k], (1, -1, 1, -1)[k]
        cx, cy = 150 + sx * 95, 150 + sy * 95
        start = math.degrees(math.atan2(-sy, -sx)) - 50
        d.arc([cx - 70 - g, cy - 70 - g, cx + 70 + g, cy + 70 + g], start, start + 100, fill=c, width=30 + 2 * g)


def save(im, name, shadow=True):
    if shadow:
        sh = Image.new("RGBA", im.size); sh.putalpha(im.getchannel("A").filter(ImageFilter.GaussianBlur(6)).point(lambda v: v * 0.4))
        base = Image.new("RGBA", im.size); base.alpha_composite(sh, (4, 6)); base.alpha_composite(im); im = base
    im.save(os.path.join(out, name))


save(outlined(exclaim), "exclaim.png")
save(outlined(sparkle, 8, (255, 255, 255, 255), (255, 214, 64, 255)), "sparkle.png", shadow=False)
save(outlined(sweat, 9, (150, 215, 255, 255), (30, 60, 110, 255)), "sweat.png")
save(outlined(question, 10, (255, 255, 255, 255)), "question.png")
save(outlined(lines, 6, (25, 25, 25, 255), (255, 255, 255, 255)), "lines.png")
save(outlined(anger, 8, (235, 40, 50, 255), (255, 255, 255, 255)), "anger.png")


def chat_icon():
    im = Image.new("RGBA", (S, S)); g = Image.new("RGBA", (S, S))
    for yy in range(S):
        k = yy / S; c = (int(157 + 28 * k), int(184 - 16 * k), int(250 - 12 * k), 255)
        ImageDraw.Draw(g).line([(0, yy), (S, yy)], fill=c)
    m = Image.new("L", (S, S)); ImageDraw.Draw(m).rounded_rectangle([0, 0, S - 1, S - 1], 56, fill=255)
    im.paste(g, (0, 0), m); d = ImageDraw.Draw(im)
    wedge = [(70, 140), (205, 85), (235, 150), (235, 215), (70, 215)]
    d.polygon([(x, y) for x, y in wedge], fill=(250, 204, 44, 255), outline=(150, 105, 20, 255), width=6)
    d.polygon([(70, 140), (205, 85), (235, 150)], fill=(255, 226, 110, 255), outline=(150, 105, 20, 255), width=6)
    for cx, cy, r in ((120, 180, 16), (190, 190, 12), (165, 165, 9)):
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(225, 170, 30, 255))
    for cx, cy, r in ((45, 50, 14), (255, 255, 12), (40, 255, 9)):
        d.polygon([(cx, cy - r), (cx + r / 4, cy - r / 4), (cx + r, cy), (cx + r / 4, cy + r / 4), (cx, cy + r), (cx - r / 4, cy + r / 4), (cx - r, cy), (cx - r / 4, cy - r / 4)], fill=(255, 255, 255, 230))
    im.save(os.path.join(out, "chat_icon.png"))


chat_icon()
print("7 marks ->", out)
