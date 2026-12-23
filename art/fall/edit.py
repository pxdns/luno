# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Puts the edit together in Blender's video editor: pictures, flashes, sound.
blender -b --factory-startup --python edit.py -- PICTURES WIDTH HEIGHT SONG|none SOUNDS.wav OUT.mp4 [PROJECT.blend]"""
import bpy,sys,os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import cut
a=sys.argv[sys.argv.index("--")+1:]; DIR,W,H,SONG,FX,OUT=os.path.abspath(a[0]),int(a[1]),int(a[2]),a[3],os.path.abspath(a[4]),os.path.abspath(a[5]); HERE=os.path.dirname(os.path.abspath(__file__))
sc=bpy.context.scene; r=sc.render; r.resolution_x=W; r.resolution_y=H; r.resolution_percentage=100; r.fps=cut.FPS; sc.view_settings.view_transform="Standard"; sc.view_settings.look="None"
fr=cut.frames(); N=len(fr); sc.frame_start=1; sc.frame_end=N; se=sc.sequence_editor_create()
for s in list(se.strips): se.strips.remove(s)
new=se.strips
def key(o,prop,pts):
    for f,v in pts: setattr(o,prop,v); o.keyframe_insert(prop,frame=f)
def curve(s): # the grade: a little deeper, a little warmer
    m=s.modifiers.new("grade","COLOR_BALANCE"); b=m.color_balance; b.lift=(.985,.985,.995); b.gamma=(.95,.94,.93); b.gain=(1.03,1.0,.965)
    m=s.modifiers.new("contrast","BRIGHT_CONTRAST"); m.contrast=5
for c,a0,a1 in cut.shots():
    s=new.new_image(c,f"{DIR}/{c}/{a0:04d}.jpg",1,a0+1,fit_method="FIT"); [s.elements.append(f"{k:04d}.jpg") for k in range(a0+1,a1)]; s.frame_final_duration=a1-a0; curve(s)
def light(f,n,power): w=new.new_effect("light","COLOR",3,f+1,length=n); w.color=(1,.97,.93); w.blend_type="ALPHA_OVER"; return w
T=dict(cut.CUTS); q=T["land"]; w=light(q-7,7,1); key(w,"blend_alpha",[(q-6,0),(q,.95)]); w=light(q,5,1); key(w,"blend_alpha",[(q+1,.9),(q+5,0)]) # through the white of the cloud
w=light(cut.LAND,4,1); key(w,"blend_alpha",[(cut.LAND+1,.5),(cut.LAND+4,0)])
fx=new.new_sound("fx",FX,9,1); fx.frame_final_end=N+1
if SONG!="none":
    s=new.new_sound("song",SONG,8,1-round(cut.SONG_START*cut.FPS)); s.frame_offset_start=round(cut.SONG_START*cut.FPS); s.frame_final_end=N+1; key(s,"volume",[(1,.62),(cut.LAND-1,.62),(cut.LAND,.52),(N-20,.52),(N,.0)])
im_=r.image_settings; im_.media_type="VIDEO"; r.ffmpeg.format="MPEG4"; r.ffmpeg.codec="H264"; r.ffmpeg.constant_rate_factor="HIGH"; r.ffmpeg.ffmpeg_preset="GOOD"; r.ffmpeg.gopsize=30; r.ffmpeg.audio_codec="AAC"; r.ffmpeg.audio_bitrate=256; r.filepath=OUT; r.use_file_extension=False
if len(a)>6: bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(a[6]),relative_remap=True)
fx.volume=1.0; bpy.ops.render.render(animation=True); print("WROTE",OUT)
