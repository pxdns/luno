# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Shows how the film was put together, inside Blender itself, one step after the other, to be recorded.

blender --factory-startup [--app-template Video_Editing | SCENE.blend] --python making_of.py -- PART PICTURES SOUNDS.wav
The template is for every part but the scene.

PART: scene (the landing, needs SCENE.blend), cut (the six shots on the beat), light (flashes and colour),
sound (the effects, then the whole film). A script presses the buttons, in the real program. It ends by itself."""
import bpy,sys,os,time
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import cut
a=sys.argv[sys.argv.index("--")+1:]; PART,DIR,FX=a[0],os.path.abspath(a[1]),os.path.abspath(a[2]); N=cut.END; T=dict(cut.CUTS); L=cut.LAND
P=bpy.context.preferences; P.view.show_splash=False; P.view.ui_scale=1.15; P.view.show_tooltips=False; P.view.smooth_view=600
def areas(kind): return [(w,x) for w in bpy.context.window_manager.windows for x in w.screen.areas if x.type==kind]
def within(kind,view=None):
    for w,x in areas(kind):
        if view and x.spaces.active.view_type!=view: continue
        return dict(window=w,area=x,region=[r for r in x.regions if r.type=="WINDOW"][0])
def goto(f): bpy.context.scene.frame_set(f)
def walk(f0,f1,secs): # the playhead goes from one picture to another
    k=max(1,round(secs*20))
    for i in range(k+1): goto(round(f0+(f1-f0)*i/k)); yield .05
def fit():
    with bpy.context.temp_override(**within("SEQUENCE_EDITOR","SEQUENCER")): bpy.ops.sequencer.view_all()
def shots(one_by_one):
    for c,a0,a1 in cut.shots():
        s=se.strips.new_image(c,f"{DIR}/{c}/{a0:04d}.jpg",1,a0+1,fit_method="FIT"); [s.elements.append(f"{k:04d}.jpg") for k in range(a0+1,a1)]; s.frame_final_duration=a1-a0; s.color_tag=f"COLOR_0{1+len(made)}"; made.append(s); se.active_strip=s
        if one_by_one: fit(); goto(a0+1); yield 1.2; yield from walk(a0+1,a1,1.8)
def light(f,n,keys):
    w=se.strips.new_effect("light","COLOR",3,f+1,length=n); w.color=(1,.97,.93); w.blend_type="ALPHA_OVER"; se.active_strip=w
    for k,v in keys: w.blend_alpha=v; w.keyframe_insert("blend_alpha",frame=k)
def lights(): light(T["land"]-7,7,[(T["land"]-6,0),(T["land"],.95)]); light(T["land"],5,[(T["land"]+1,.9),(T["land"]+5,0)]); light(L,4,[(L+1,.5),(L+4,0)])
def grade(s):
    m=s.modifiers.new("grade","COLOR_BALANCE"); b=m.color_balance; b.lift=(.985,.985,.995); b.gamma=(.95,.94,.93); b.gain=(1.03,1.0,.965); m=s.modifiers.new("contrast","BRIGHT_CONTRAST"); m.contrast=5
def marks():
    for n,f in [("LAND",L)]+[(f"beat {i+1}",h) for i,h in enumerate(cut.HITS)]: bpy.context.scene.timeline_markers.new(n,frame=f+1)
made=[]
def editor():
    global se
    w=bpy.context.window_manager.windows[0]; yield 1
    sc=bpy.context.scene; w.workspace.sequencer_scene=sc; sc.render.resolution_x=720; sc.render.resolution_y=1280; sc.render.fps=cut.FPS; sc.view_settings.view_transform="Standard"; sc.frame_end=N; se=sc.sequence_editor_create()
    marks(); goto(1)
    for w_,x in areas("SEQUENCE_EDITOR"): x.spaces.active.timeline_overlay.show_strip_source=False
    yield 1
def panel(kind): # the strip's own settings, on the right
    for w_,x in areas("PROPERTIES"):
        try: x.spaces.active.context=kind
        except TypeError as e: print(e)
def part_scene():
    goto(1); w=within("VIEW_3D"); s=w["area"].spaces.active; r=s.region_3d; s.shading.type="SOLID"; s.shading.color_type="TEXTURE"; s.overlay.show_relationship_lines=False; mist=[o for o in bpy.data.objects if o.constraints]; [o.hide_set(True) for o in mist]; [o.select_set(False) for o in bpy.data.objects if o.visible_get()]; a0,a1=[(x,y) for c,x,y in cut.shots() if c=="land"][0]; k=L-a0+1
    r.view_perspective="CAMERA"
    with bpy.context.temp_override(**w): bpy.ops.view3d.view_center_camera()
    yield 2; yield from walk(1,k+30,6); yield 1
    r.view_perspective="PERSP"; r.view_location=(0,.2,.35); r.view_distance=4.2; yield 1
    from mathutils import Euler
    for i in range(110): r.view_rotation=Euler((1.18-.25*i/110,0,-.7+1.5*i/110)).to_quaternion(); goto(round(k-6+52*i/110)); yield .06
    [o.hide_set(False) for o in mist]; yield 1.5
    for i in range(30): r.view_distance=4.2+i*.05; yield .06 # the dust: pictures of clouds, always turned to the camera
    [o.hide_set(True) for o in mist]; yield 1; r.view_perspective="CAMERA"; yield from walk(k+4,a1-a0,4); yield 1
def part_cut(): yield from editor(); yield from shots(True); fit(); goto(1); yield 1; yield from walk(1,N,8); yield 1
def part_light():
    yield from editor(); list(shots(False)); fit(); goto(T["land"]-14); yield 2; lights(); yield .3; panel("STRIP"); yield 1.2
    yield from walk(T["land"]-14,T["land"]+10,4); yield from walk(L-6,L+10,3)
    se.active_strip=made[0]; yield .3; panel("STRIP_MODIFIER")
    for s,f in zip(made,(20,80,110,150,L+30,N-20)): se.active_strip=s; [setattr(x,"select",x==s) for x in se.strips]; goto(f); yield 1; grade(s); yield 1.1
    yield 1
def part_sound():
    yield from editor(); list(shots(False)); lights(); [grade(s) for s in made]; fit(); goto(1); yield 1.5
    s=se.strips.new_sound("sounds",FX,2,1); s.frame_final_end=N+1; s.show_waveform=True; se.active_strip=s; fit(); yield .3; panel("STRIP"); yield 2.2
    yield from walk(1,N,N/30*1.6); yield 1.5
steps=None
def tick():
    global steps
    if steps is None: steps=globals()["part_"+PART]()
    try: return next(steps)
    except StopIteration: print("PART DONE",flush=True); os._exit(0)
    except Exception: import traceback; traceback.print_exc(); os._exit(1)
bpy.app.timers.register(tick,first_interval=3,persistent=True)
