# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Writes the edit for other editors, from the same cutting list as Blender's:

  fall.otio     OpenTimelineIO: DaVinci Resolve 18.5 and later, and others
  fall.fcpxml   DaVinci Resolve and Final Cut Pro: File > Import > Timeline
  fall.jsx      After Effects: File > Scripts > Run Script File

usage: timelines.py OUT_DIR     needs opentimelineio 0.18; clips/SHOT.mp4 and sounds.wav stay in OUT_DIR"""
import sys,opentimelineio as otio
import cut
OUT=sys.argv[1]; N=cut.END; FPS=cut.FPS; SHOTS=cut.shots(); MARKS=[("landing, on the drop",cut.LAND)]+[(f"beat {i+1}",h) for i,h in enumerate(cut.HITS)]
SONG=f"The song is not here, its owners decide who may use it. STRUCT (Slowed) by UdieNnx, from {cut.SONG_START:.2f} s on, puts the drop on the landing."
# OpenTimelineIO
o=otio.schema; tm=lambda f:otio.opentime.RationalTime(f,FPS); span=lambda f,n:otio.opentime.TimeRange(tm(f),tm(n)); line=o.Timeline("luno, falling",global_start_time=tm(0)); v=o.Track("picture",kind="Video"); s=o.Track("sounds",kind="Audio"); line.tracks.extend([v,s]); line.metadata["luno"]={"song":SONG}
for c,a,b in SHOTS:
    k=o.Clip(c,o.ExternalReference(f"clips/{c}.mp4",span(0,b-a)),span(0,b-a)); v.append(k)
    for n,f in MARKS:
        if a<=f<b: k.markers.append(o.Marker(n,span(f-a,1),"RED" if f==cut.LAND else "YELLOW"))
s.append(o.Clip("sounds",o.ExternalReference("sounds.wav",span(0,N)),span(0,N))); otio.adapters.write_to_file(line,OUT+"/fall.otio")
# Final Cut Pro XML
t=lambda f:f"{f*100}/{FPS*100}s"
x=['<?xml version="1.0" encoding="UTF-8"?>','<!DOCTYPE fcpxml>',f'<!-- {SONG} -->','<fcpxml version="1.9">','  <resources>','    <format id="r1" name="FFVideoFormatVertical1080x1920p30" frameDuration="100/3000s" width="1080" height="1920" colorSpace="1-1-1 (Rec. 709)"/>']
x+=[f'    <asset id="c{k}" name="{c}" start="0s" duration="{t(b-a)}" hasVideo="1" format="r1"><media-rep kind="original-media" src="./clips/{c}.mp4"/></asset>' for k,(c,a,b) in enumerate(SHOTS)]
x+=[f'    <asset id="s" name="sounds" start="0s" duration="{t(N)}" hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"><media-rep kind="original-media" src="./sounds.wav"/></asset>','  </resources>','  <library><event name="luno"><project name="luno, falling">',f'    <sequence format="r1" duration="{t(N)}" tcStart="0s" tcFormat="NDF"><spine>']
for k,(c,a,b) in enumerate(SHOTS):
    x+=[f'      <asset-clip ref="c{k}" name="{c}" offset="{t(a)}" start="0s" duration="{t(b-a)}" format="r1" tcFormat="NDF">']+([f'        <asset-clip ref="s" name="sounds" lane="-1" offset="0s" start="0s" duration="{t(N)}" audioRole="effects"/>'] if k==0 else [])
    x+=[f'        <marker start="{t(f-a)}" duration="{t(1)}" value="{n}"/>' for n,f in MARKS if a<=f<b]+['      </asset-clip>']
open(OUT+"/fall.fcpxml","w").write("\n".join(x+['    </spine></sequence>','  </project></event></library>','</fcpxml>'])+"\n")
# After Effects
j=['// luno, falling: for After Effects, File > Scripts > Run Script File. Written by timelines.py.','(function () {','  var here = File($.fileName).parent, FPS = 30;','  function load(name) { return app.project.importFile(new ImportOptions(File(here.fsName + "/" + name))); }','  app.beginUndoGroup("luno, falling");',f'  var comp = app.project.items.addComp("luno, falling", 1080, 1920, 1, {N} / FPS, FPS);',
 '  function shot(name, from, to) {','    var layer = comp.layers.add(load("clips/" + name + ".mp4"));','    layer.name = name; layer.startTime = from / FPS; layer.inPoint = from / FPS; layer.outPoint = to / FPS;','  }','  comp.layers.add(load("sounds.wav"));']
j+=[f'  shot("{c}", {a}, {b});' for c,a,b in SHOTS]+[f'  comp.markerProperty.setValueAtTime({f} / FPS, new MarkerValue("{n}"));' for n,f in MARKS]
j+=[f'  // {SONG}','  var song = File.openDialog("STRUCT (Slowed) by UdieNnx, your own copy. Cancel for none.");',f'  if (song) {{ var music = comp.layers.add(app.project.importFile(new ImportOptions(song))); music.startTime = -{cut.SONG_START:.3f}; music.inPoint = 0; music.outPoint = {N} / FPS; }}','  comp.openInViewer();','  app.endUndoGroup();','})();']
open(OUT+"/fall.jsx","w").write("\n".join(j)+"\n"); print(len(SHOTS),"shots",N,"pictures")
