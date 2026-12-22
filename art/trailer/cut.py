#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Cuts luno's trailer to its music.

usage: cut.py times                              the moment of trailer.js each frame shows, for render.cjs
       cut.py join FRAMES MUSIC.mp3 OUT.mp4 [SMALL.mp4]

The music is "The Field of Dreams" by pauliuw, given to the public domain (CC0 1.0):
https://opengameart.org/content/the-field-of-dreams
"""
import hashlib
import json
import re
import subprocess
import sys

SHA256 = "103a7032a49be7e8399c5cb771f7759eac9ac1a0d2bf227f41fff42ad8d78194"
FPS, SECONDS = 60, 48
BEAT = 60 / 71.96  # three to a bar
START = .0464 + 43 * BEAT  # a new phrase, after a rest
# Seconds in trailer.js, and the beat each one falls on. The music swells on beat 21 and winds down from 45.
CUTS = [(0, 0), (6, 6), (12, 12), (13.5, 14), (15, 16), (16.5, 18), (18, 21), (22.5, 27), (25.5, 30), (28.5, 33), (31.5, 36), (36, 42),
        (40.5, 48), (48, SECONDS / BEAT)]


def moment(t):
    for (a, x), (b, y) in zip(CUTS, CUTS[1:]):
        if t <= y * BEAT or b == CUTS[-1][0]:
            return a + (b - a) * (t / BEAT - x) / (y - x)


def join(frames, music, out, small=None):
    with open(music, "rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != SHA256:
            sys.exit(f"{music} is not the recording this cut was made for")
    cut = f"atrim={START}:{START + SECONDS},asetpts=PTS-STARTPTS,afade=t=in:d=0.05,afade=t=out:st={SECONDS - 1.5}:d=1.5"
    level = "loudnorm=I=-16:TP=-1.5:LRA=20"
    seen = subprocess.run(["ffmpeg", "-hide_banner", "-i", music, "-af", f"{cut},{level}:print_format=json", "-f", "null", "-"],
                          capture_output=True, text=True, check=True).stderr
    m = json.loads(re.search(r"\{[^{}]*\}\s*$", seen)[0])
    level += (f":measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
              f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true")
    jobs = [(out, FPS, "medium", "17", "256k")] + ([(small, 30, "slow", "23", "160k")] if small else [])
    running = [subprocess.Popen(
        ["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", f"{frames}/%04d.jpg", "-i", music, "-af", f"{cut},{level},aresample=48000",
         "-r", str(fps), "-c:v", "libx264", "-preset", preset, "-crf", crf, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", rate,
         "-metadata", "title=luno", "-metadata", "comment=Music: The Field of Dreams by pauliuw (CC0)",
         "-movflags", "+faststart", "-t", str(SECONDS), file]) for file, fps, preset, crf, rate in jobs]
    if any(p.wait() for p in running):
        sys.exit("ffmpeg failed")


if __name__ == "__main__":
    if sys.argv[1] == "times":
        print(",".join(f"{moment(i / FPS):.6f}" for i in range(FPS * SECONDS)))
    else:
        join(*sys.argv[2:])
