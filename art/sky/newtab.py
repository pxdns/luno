# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Makes the new tab's day and night skies from clouds-photo.jpg, a photograph of real clouds,
and the seal (stills.cjs) that swims in them, lit by the sky and partly behind its clouds.

usage: newtab.py OUT_DIR        writes sky-day.jpg and sky-night.jpg, and the seals to lay over
                                them, seal-day.webp and seal-night.webp, of the same size
       newtab.py OUT_DIR empty  writes the same skies without the seal, for the website
"""
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
W, H = 2560, 1850
EMPTY = len(sys.argv) > 2
photo = Image.open(os.path.join(HERE, "clouds-photo.jpg")).convert("RGB").resize((W, H), Image.LANCZOS)
photo = np.asarray(photo.filter(ImageFilter.UnsharpMask(2.2, 90, 1)), np.float32) / 255
y, x = np.mgrid[:H, :W].astype(np.float32) / H


def smooth(a, b, v):
    v = np.clip((v - a) / (b - a), 0, 1)
    return v * v * (3 - 2 * v)


def mix(a, b, k):
    return a + (np.asarray(b, np.float32) - a) * k


red, green, blue = np.moveaxis(photo, 2, 0)
light = photo @ np.float32([.3, .55, .15])
# How much cloud covers each point: clear sky is blue, cloud is grey or white.
cloud = smooth(.50, .93, red / np.maximum(blue, .02))[..., None]


def seal(name, size, cx, cy, turn=0):
    """The seal from stills.cjs on an empty picture: its colour, and how much it covers."""
    art = Image.open(os.path.join(HERE, "seal", name + ".webp")).convert("RGBa").resize((size, size), Image.LANCZOS)
    art = art.rotate(turn, Image.BICUBIC)
    page = Image.new("RGBa", (W, H))
    page.paste(art, (int(cx * W - size / 2), int(cy * H - size / 2)))
    page = np.asarray(page.filter(ImageFilter.GaussianBlur(1.1)), np.float32) / 255  # as soft as the photograph
    return page[..., :3], page[..., 3:]


def blur(picture, radius):
    small = [Image.fromarray(np.clip(c * 255, 0, 255).astype("uint8")).resize((W // 4, H // 4)).filter(ImageFilter.GaussianBlur(radius / 4)).resize((W, H), Image.BICUBIC)
             for c in np.moveaxis(picture, 2, 0)]
    return np.stack([np.asarray(c, np.float32) for c in small], 2) / 255


def wisp(x0, y0, x1, y1, to_x, to_y, strength):
    """A piece of cloud from elsewhere in the photograph, moved in front of the seal."""
    x0, x1, to_x = (int(v * W) for v in (x0, x1, to_x))
    y0, y1, to_y = (int(v * H) for v in (y0, y1, to_y))
    h, w = y1 - y0, x1 - x0
    b, a = np.mgrid[:h, :w].astype(np.float32)
    fade = smooth(1, .45, np.hypot(a / w * 2 - 1, b / h * 2 - 1))[..., None]
    out = np.zeros((H, W, 1), np.float32)
    out[to_y:to_y + h, to_x:to_x + w] = cloud[y0:y1, x0:x1] * fade * strength
    source = np.zeros((H, W, 1), np.float32)
    source[to_y:to_y + h, to_x:to_x + w] = tone[y0:y1, x0:x1]
    return out, source


def place(picture, colour, cover, front, cloud_colour, wrap, haze):
    """Puts the seal into the sky: air in front of it, light from around it on its edges, clouds before it."""
    around = blur(picture, 60)
    edge = np.clip(blur(1 - np.repeat(cover, 3, 2), 34), 0, 1)
    colour = colour + (around * cover - colour) * (haze + wrap * edge)
    picture = picture * (1 - cover) + colour
    for amount, source in front:
        amount = blur(np.repeat(amount, 3, 2), 9)[..., :1]  # soft, like the sky it will lie on
        picture = mix(picture, cloud_colour(source), amount)
        cover = cover * (1 - amount)
    return np.concatenate([picture, cover], 2)


def save(name, picture, quality):
    if picture.shape[2] == 4:
        Image.fromarray((np.clip(picture, 0, 1) * 255 + .5).astype("uint8"), "RGBA").save(os.path.join(sys.argv[1], name), quality=quality, method=6)
        return
    if EMPTY:  # soft, like the background of a photograph
        soft = Image.fromarray((np.clip(picture, 0, 1) * 255 + .5).astype("uint8")).filter(ImageFilter.GaussianBlur(6))
        soft.save(os.path.join(sys.argv[1], name.replace("jpg", "webp")), quality=quality - 8, method=6)
        return
    noise = np.random.default_rng(3).normal(0, .0028, (H, W, 1))  # keeps the smooth sky from showing bands
    Image.fromarray((np.clip(picture + noise, 0, 1) * 255 + .5).astype("uint8")).save(os.path.join(sys.argv[1], name), quality=quality, optimize=True, progressive=True)


# Day: a clear sky blue behind the clouds, which are lifted from grey to white.
sky = mix(np.float32([.22, .52, .90]), [.56, .79, .98], smooth(-.1, 1.15, y)[..., None])
tone = np.clip((light - .27) / .60, 0, 1.03)[..., None] ** .85
white = mix(np.float32([.55, .66, .81]), [1., .998, .99], tone)
day = mix(sky, white, cloud ** .85)
if EMPTY:  # one loose cloud, for the website to drift in front of its seal
    amount, source = wisp(.56, .66, .92, .97, .3, .3, 1)
    loose = np.concatenate([mix(np.float32([.62, .73, .88]), [1., .998, .99], source), amount], 2)
    loose = loose[int(.3 * H):int(.61 * H), int(.3 * W):int(.66 * W)]
    Image.fromarray((np.clip(loose, 0, 1) * 255).astype("uint8"), "RGBA").save(os.path.join(sys.argv[1], "cloud.webp"), quality=82, method=6)
colour, cover = seal("day", 1180, .478, .315, 4)
behind = (cloud ** .8) * smooth(.452, .385, x * H / W)[..., None]  # the tail is still inside the cloud on the left
front = [(behind, tone), wisp(.60, .70, .86, .92, .405, .325, .92), wisp(.20, .52, .36, .70, .50, .345, .55)]
save("sky-day.jpg", day, 86)
if not EMPTY:
    save("seal-day.webp", place(day, colour, cover, front, lambda t: mix(np.float32([.55, .66, .81]), [1., .998, .99], t), .42, .05), 86)

# Night: stars, a faint band of the Milky Way, and the same clouds with only the moon on them.
rng = np.random.default_rng(11)
sky = mix(np.float32([.012, .026, .075]), [.070, .125, .255], smooth(.05, 1.1, y)[..., None])
small = Image.fromarray((rng.random((26, 36)) * 255).astype("uint8")).resize((W, H), Image.BICUBIC)
fine = Image.fromarray((rng.random((150, 208)) * 255).astype("uint8")).resize((W, H), Image.BICUBIC)
dust = (np.asarray(small, np.float32) * .65 + np.asarray(fine, np.float32) * .35)[..., None] / 255
band = np.exp(-(((x - .28 - .55 * y) / .24) ** 2))[..., None]
sky = sky + band * (.25 + dust) * np.float32([.040, .046, .066])
stars = np.zeros((H, W, 3), np.float32)
for _ in range(7500):
    px, py = rng.uniform(4, W - 5), rng.uniform(4, H - 5)
    if rng.random() > .55 + .45 * np.exp(-(((px / H - .28 - .55 * py / H) / .24) ** 2)):
        continue
    bright = min(1.7, .10 * rng.pareto(1.25) + .11)
    r = .62 + .62 * min(bright, 1)
    ix, iy = int(px), int(py)
    yy, xx = np.mgrid[iy - 4:iy + 5, ix - 4:ix + 5]
    spot = np.exp(-((xx - px) ** 2 + (yy - py) ** 2) / (2 * r * r)) * bright
    warm = rng.normal(0, .10)
    stars[iy - 4:iy + 5, ix - 4:ix + 5] += spot[..., None] * np.float32([1 + warm, 1, 1 - warm])
tone = np.clip((light - .25) / .55, 0, 1)[..., None] ** 1.25
moonlit = mix(np.float32([.026, .042, .092]), [.235, .285, .415], tone)
night = mix(sky + stars * (1 - cloud) ** 2, moonlit, cloud ** 1.35 * .94)
size, cx, cy = 1240, .478, .33
colour, cover = seal("night", size, cx, cy)
far = np.hypot(x - (cx * W + (.4667 - .5) * size) / H, y - (cy * H + (.401 - .5) * size) / H)[..., None]  # from the moon
glow = np.exp(-far * 5.2) * .30 + np.exp(-far * 17) * .34
if not EMPTY:
    night = night + glow * np.float32([.50, .60, .86]) * (.55 + 1.5 * cloud * tone)
lit = 1 + 2.6 * np.exp(-far * 5)
front = [wisp(.60, .70, .86, .92, .36, .37, .85), wisp(.20, .52, .36, .70, .50, .40, .5)]
save("sky-night.jpg", night, 88)
if not EMPTY:
    save("seal-night.webp", place(night, colour, cover, front, lambda t: mix(np.float32([.026, .042, .092]), [.235, .285, .415], t) * lit, .35, .06), 88)
