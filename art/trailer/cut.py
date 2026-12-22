#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Cuts luno's trailer to its music.

usage: cut.py FRAMES MUSIC.mp3 OUT.mp4 [SMALL.mp4]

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
BEAT = 60 / 71.96  # three to a bar, as in trailer.js
START = .0464 + 43 * BEAT  # a new phrase, after a rest; the music swells on beat 21 and winds down from 45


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
    jobs = [(out, FPS, "medium", "17", "256k")] + ([(small, 30, "medium", "28", "160k")] if small else [])
    running = [subprocess.Popen(
        ["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", f"{frames}/%04d.jpg", "-i", music, "-af", f"{cut},{level},aresample=48000",
         "-r", str(fps), "-c:v", "libx264", "-preset", preset, "-crf", crf, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", rate,
         "-metadata", "title=luno", "-metadata", "comment=Music: The Field of Dreams by pauliuw (CC0)",
         "-movflags", "+faststart", "-t", str(SECONDS), file]) for file, fps, preset, crf, rate in jobs]
    if any(p.wait() for p in running):
        sys.exit("ffmpeg failed")


if __name__ == "__main__":
    join(*sys.argv[1:])
