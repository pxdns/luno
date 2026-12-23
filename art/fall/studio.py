# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""The renderer of the falling film: a laptop, luno's windows as sheets of glass, a camera held by hand.

blender -b --python studio.py -- OUT WIDTH HEIGHT SAMPLES SHOT[,SHOT...] [PICTURE,...]

Every shot of cut.py becomes numbered pictures in OUT/SHOT. Pictures that are there already are kept, so it can
be stopped and started again. ASSETS says where fetch.py put its files. The 4K film: 2160 3840 4, SKYRES=16k."""
import bpy,sys,math,os,random,time
from mathutils import Vector,Euler,Matrix
HERE=os.path.dirname(os.path.abspath(__file__)); argv=sys.argv[sys.argv.index("--")+1:]
OUT,W,H,SAM=argv[0],int(argv[1]),int(argv[2]),int(argv[3]); CLIPS=argv[4].split(","); ONLY=[int(x) for x in argv[5].split(",")] if len(argv)>5 else None
TALL=H>W; FPS=30
lap=open(HERE+"/../advert/scene.py").read(); helpers=lap[lap.index("def mat("):lap.index("# --- wood")]; laptop=lap[lap.index("# --- laptop"):lap.index("# --- mug")].replace("(.56,.57,.59),.30,1","(.10,.105,.115),.32,1").replace("(.52,.53,.55),.36,1","(.085,.09,.10),.36,1")
G=globals(); exec(helpers,G); D2=math.radians
def ease(t,p=3): t=min(1,max(0,t)); return t**p/(t**p+(1-t)**p)
def mix(a,b,t): return tuple(x+(y-x)*t for x,y in zip(a,b)) if hasattr(a,"__len__") else a+(b-a)*t
def wob(f,k,a=1): return a*(math.sin(f*.071*k+k*7)+.5*math.sin(f*.163*k+k*3))/1.5
def bake(o,fn,n,rot=False,scale=False):
    for f in range(-1,n+2):
        r=fn(f/max(1,n-1)); o.location=r[0]
        o.keyframe_insert("location",frame=f+1)
        if len(r)>1 and r[1] is not None: o.rotation_mode="XYZ"; o.rotation_euler=r[1]; o.keyframe_insert("rotation_euler",frame=f+1)
        if len(r)>2: o.scale=(r[2],)*3 if not hasattr(r[2],"__len__") else r[2]; o.keyframe_insert("scale",frame=f+1)
def value(owner,prop,fn,n,index=-1):
    for f in range(-1,n+2): 
        setattr(owner,prop,fn(f/max(1,n-1))); owner.keyframe_insert(prop,frame=f+1)
def picture(src,strength=1.0,start=0,stop=None):
    """A lit picture, or a recording that plays; start in seconds"""
    m=bpy.data.materials.new("pic"); m.use_nodes=True; n,l=nodes(m); n.clear(); o=n.new("ShaderNodeOutputMaterial"); e=n.new("ShaderNodeEmission"); t=n.new("ShaderNodeTexImage"); t.extension="EXTEND"; im=bpy.data.images.load(src,check_existing=False); t.image=im
    if src.endswith(".mp4"): im.source="MOVIE"; u=t.image_user; u.frame_duration=round(stop*30) if stop else im.frame_duration; u.frame_start=1; u.frame_offset=round(start*30); u.use_auto_refresh=True
    l.new(t.outputs[0],e.inputs[0]); e.inputs[1].default_value=strength; l.new(e.outputs[0],o.inputs[0]); m["e"]=1; return m
def uvs(o): # the picture over the whole of it, seen from above
    me=o.data; uv=me.uv_layers.new(name="u") if not me.uv_layers else me.uv_layers[0]; xs=[v.co.x for v in me.vertices]; ys=[v.co.y for v in me.vertices]; a,b,c,d=min(xs),max(xs),min(ys),max(ys)
    for p in me.polygons:
        for li in p.loop_indices: v=me.vertices[me.loops[li].vertex_index].co; uv.data[li].uv=((v.x-a)/(b-a),(v.y-c)/(d-c))
def rounded(w,h,r,seg=14):
    import bmesh
    me=bpy.data.meshes.new("r"); o=bpy.data.objects.new("r",me); bpy.context.scene.collection.objects.link(o); bm=bmesh.new(); vs=[]
    for cx,cy,a0 in((w/2-r,h/2-r,0),(-w/2+r,h/2-r,90),(-w/2+r,-h/2+r,180),(w/2-r,-h/2+r,270)):
        for i in range(seg+1): a=D2(a0+90*i/seg); vs.append(bm.verts.new((cx+r*math.cos(a),cy+r*math.sin(a),0)))
    bm.faces.new(vs); bm.to_mesh(me); bm.free(); return o
def window(src,w=.32,**k):
    """One of luno's windows as a thin sheet of glass, facing +z"""
    h=w*10/16; e=bpy.data.objects.new("win",None); bpy.context.scene.collection.objects.link(e); f=rounded(w,h,w*.018); uvs(f); f.data.materials.append(src if not isinstance(src,str) else picture(src,**k)); f.parent=e; f.location=(0,0,.0012*w/.32)
    b=rounded(w*1.006,h*1.01,w*.021); s=b.modifiers.new("s","SOLIDIFY"); s.thickness=.004*w/.32; b.data.materials.append(EDGE); b.parent=e; return e
def reset():
    global sc,EDGE,cam
    bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; G["sc"]=sc; random.seed(4)
    EDGE=mat("edge",(.03,.032,.036),.22,1)
    w=bpy.data.worlds.new("w"); sc.world=w; w.use_nodes=True; w.node_tree.nodes["Background"].inputs[0].default_value=(.012,.016,.026,1); w.node_tree.nodes["Background"].inputs[1].default_value=.35
    cam=bpy.data.objects.new("cam",bpy.data.cameras.new("cam")); sc.collection.objects.link(cam); sc.camera=cam; cam.data.clip_start=.004; cam.data.sensor_fit="VERTICAL" if TALL else "HORIZONTAL"
    r=sc.render; r.engine="CYCLES"; r.resolution_x=W; r.resolution_y=H; r.fps=FPS; r.image_settings.file_format="JPEG"; r.image_settings.quality=96; r.use_motion_blur=True; r.motion_blur_shutter=.5; r.use_persistent_data=True
    cy=sc.cycles; cy.device="CPU"; cy.samples=SAM; cy.use_adaptive_sampling=False; cy.use_denoising=True; cy.denoiser="OPENIMAGEDENOISE"; cy.denoising_input_passes="RGB_ALBEDO"; cy.denoising_prefilter="NONE"; cy.denoising_quality="FAST"; cy.max_bounces=4; cy.diffuse_bounces=1; cy.glossy_bounces=3; cy.transmission_bounces=2; cy.caustics_reflective=cy.caustics_refractive=False; cy.sample_clamp_indirect=3; cy.sample_clamp_direct=12; cy.use_light_tree=True
    sc.view_settings.view_transform="Khronos PBR Neutral"
def make_laptop(src,strength=1.15,**k):
    N=dict(G); exec(laptop,N); scr,hinge=N["scr"],N["hinge"]; scr.visible_camera=True; scr.data.materials.clear(); scr.data.materials.append(picture(src,strength,**k)); uvs(scr)
    root=bpy.data.objects.new("lap",None); sc.collection.objects.link(root)
    for o in list(sc.objects):
        if o.parent is None and o not in(root,cam) and o.type=="MESH" and not o.name.startswith("Plane.floor") and not o.get("keep"): o.parent=root
    hinge.parent=root; return root,hinge
def fly(path,look,lens,n,fstop=None,focus=None,shake=1,roll=lambda t:0):
    c=cam.data
    for f in range(-1,n+2):
        t=f/max(1,n-1); p=Vector(path(t)); q=Vector(look(t)); k=(q-p).length; p+=Vector((wob(f,1),wob(f,1.7),wob(f,2.3)))*.0022*k*shake; q+=Vector((wob(f,2.1),wob(f,1.3),wob(f,.9)))*.003*k*shake
        cam.location=p; cam.rotation_euler=((q-p).to_track_quat("-Z","Y").to_matrix().to_4x4()@Matrix.Rotation(roll(t),4,"Z")).to_euler("XYZ",cam.rotation_euler); cam.keyframe_insert("location",frame=f+1); cam.keyframe_insert("rotation_euler",frame=f+1); c.lens=lens(t) if callable(lens) else lens; c.keyframe_insert("lens",frame=f+1)
        if fstop: c.dof.use_dof=True; c.dof.aperture_fstop=fstop; c.dof.focus_distance=(Vector(focus(t))-p).length if focus else k; c.dof.keyframe_insert("focus_distance",frame=f+1)
ASSETS=os.path.abspath(os.environ.get("ASSETS",HERE+"/assets")); R=ASSETS+"/pages/"
def lid(h,fn,n): bake(h,lambda t:(h.location[:],(-D2(fn(t)),0,0)),n)
def sticker(h):
    f=rounded(.062,.062,.031,40); uvs(f); m=mat("sticker",(.8,.8,.8),.35); n,l=nodes(m); t=n.new("ShaderNodeTexImage"); t.image=bpy.data.images.load(R+"mark.png",check_existing=True); b=n["Principled BSDF"]; l.new(t.outputs[0],b.inputs["Base Color"]); l.new(t.outputs[0],b.inputs["Emission Color"]); b.inputs["Emission Strength"].default_value=.25; f.data.materials.append(m); f.parent=h; f.location=(0,-.106,.0025); return f
sys.path.insert(0,HERE); import cut; clipno=0; exec(open(HERE+"/fall.py").read())
def blur(k):
    """More light for the last, still pictures; the shutter is open for most of a picture"""
    sc.cycles.samples=max(1,round(SAM*((1.5 if k>=278 else 1) if H>3000 else 1.5))); sc.render.motion_blur_shutter=.7; sc.world.cycles.sampling_method="MANUAL"; sc.world.cycles.sample_map_resolution=1024
for name in CLIPS:
    clipno=G.get("clipno",0)+1; reset(); n=globals()["clip_"+name](); d=f"{OUT}/{name}"; os.makedirs(d,exist_ok=True)
    for o in sc.objects:
        for a in (o,o.data):
            ad=getattr(a,"animation_data",None)
            if ad and ad.action:
                for lay in ad.action.layers:
                    for st in lay.strips:
                        for bag in st.channelbags:
                            for fc in bag.fcurves:
                                for kp in fc.keyframe_points: kp.interpolation="LINEAR"
    if not ONLY and not os.path.exists(f"{OUT}/{name}.blend"): bpy.ops.wm.save_as_mainfile(filepath=f"{OUT}/{name}.blend",compress=True)
    jobs=[(k,at) for k,(c,at) in enumerate(cut.frames()) if c==name and (not ONLY or k in ONLY)]
    for k,at in jobs:
        p=f"{d}/{k:04d}.jpg"
        if os.path.exists(p): continue
        t=time.time(); blur(k); sc.frame_set(at+1); sc.render.filepath=p+".part.jpg"; bpy.ops.render.render(write_still=True); os.replace(p+".part.jpg",p); print("FRAME",name,k,round(time.time()-t,1),flush=True)
