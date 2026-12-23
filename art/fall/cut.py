# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""The falling film: when everything happens. The song is STRUCT (Slowed); its hardest hit, at 83.47 s, is the landing."""
import math
FPS=30; LAND=195; SONG_START=83.47-LAND/FPS; END=345
at=lambda s: round((s-SONG_START)*FPS)       # a moment of the song as a film frame
HITS=[at(s) for s in (84.26,84.78,85.30,86.35,86.87,87.39)]; ROLL=[at(s) for s in (82.72,82.84,82.96,83.09,83.22,83.35)]
CUTS=[("roof",0),("jet",at(78.81)),("close",at(80.38)),("down",at(81.42)),("land",at(82.45)),("home",HITS[2])]
def shots(): return [(c,a,b) for (c,a),b in zip(CUTS,[x[1] for x in CUTS[1:]]+[END])]
def frames(): return [(c,f-a) for c,a,b in shots() for f in range(a,b)]
if __name__=="__main__": print(shots(),"hits",HITS,"roll",ROLL,"song from",round(SONG_START,2))
