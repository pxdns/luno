# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""The room of the advert: a desk, a laptop, a window. Made and rendered with Blender's Python module (pip install bpy).

usage: scene.py OUT WIDTH SAMPLES SHOT[,SHOT...] [KEYS]

Every camera move becomes a few finished pictures along its way, each light on its own, and how far away
everything in them is. room.py makes all the pictures in between. The advert used 1440 and 24."""
import bpy,os,sys,math,random,json
from mathutils import Vector,Matrix
out,width,samples,shots=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),sys.argv[4].split(",")
PH=os.path.join(os.path.dirname(os.path.abspath(__file__)),"../../ui/assets/newtab/")
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; random.seed(3)
def mat(name,color=(.8,.8,.8),rough=.5,metal=0,**k):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value=(*color,1); b.inputs["Roughness"].default_value=rough; b.inputs["Metallic"].default_value=metal
    for n,v in k.items(): b.inputs[n.replace("_"," ")].default_value=v
    return m
def add(o,m,smooth=False):
    o.data.materials.append(m)
    if smooth:
        for p in o.data.polygons: p.use_smooth=True
    return o
def box(size,loc,m,bevel=0,seg=4,rot=(0,0,0),parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc,rotation=rot); o=bpy.context.object; o.scale=size
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if bevel:
        b=o.modifiers.new("b","BEVEL"); b.width=bevel; b.segments=seg; b.limit_method="ANGLE"
        for p in o.data.polygons: p.use_smooth=True
        o.modifiers.new("n","WEIGHTED_NORMAL")
    if parent: o.parent=parent
    return add(o,m)
def slab(w,d,h,r,m,parent=None,loc=(0,0,0),bevel=.0012): # a plate with round corners, lying down
    bpy.ops.mesh.primitive_plane_add(size=1); o=bpy.context.object; o.scale=(w,d,1); bpy.ops.object.transform_apply(scale=True)
    b=o.modifiers.new("c","BEVEL"); b.affect="VERTICES"; b.width=r; b.segments=12
    s=o.modifiers.new("s","SOLIDIFY"); s.thickness=h; s.offset=-1 if False else 1
    e=o.modifiers.new("e","BEVEL"); e.width=bevel; e.segments=4; e.limit_method="ANGLE"; e.angle_limit=math.radians(60)
    o.modifiers.new("n","WEIGHTED_NORMAL")
    for p in o.data.polygons: p.use_smooth=True
    o.location=loc
    if parent: o.parent=parent
    return add(o,m)
def nodes(m): return m.node_tree.nodes,m.node_tree.links
# --- wood
wood=mat("wood",rough=.42); n,l=nodes(wood); b=n["Principled BSDF"]
tc=n.new("ShaderNodeTexCoord"); mp=n.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value=(1.1,14,14); l.new(tc.outputs["Object"],mp.inputs[0])
no=n.new("ShaderNodeTexNoise"); no.inputs["Scale"].default_value=2.2; no.inputs["Detail"].default_value=12; no.inputs["Distortion"].default_value=.9; l.new(mp.outputs[0],no.inputs[0])
rp=n.new("ShaderNodeValToRGB"); e=rp.color_ramp.elements; e[0].position=.30; e[0].color=(.17,.083,.036,1); e[1].position=.72; e[1].color=(.44,.255,.125,1); l.new(no.outputs[0],rp.inputs[0]); l.new(rp.outputs[0],b.inputs["Base Color"])
n2=n.new("ShaderNodeTexNoise"); n2.inputs["Scale"].default_value=9; n2.inputs["Detail"].default_value=8; mp2=n.new("ShaderNodeMapping"); mp2.inputs["Scale"].default_value=(1,40,40); l.new(tc.outputs["Object"],mp2.inputs[0]); l.new(mp2.outputs[0],n2.inputs[0])
bu=n.new("ShaderNodeBump"); bu.inputs["Strength"].default_value=.10; bu.inputs["Distance"].default_value=.002; l.new(n2.outputs[0],bu.inputs["Height"]); l.new(bu.outputs[0],b.inputs["Normal"])
mr=n.new("ShaderNodeMapRange"); mr.inputs["To Min"].default_value=.32; mr.inputs["To Max"].default_value=.55; l.new(n2.outputs[0],mr.inputs[0]); l.new(mr.outputs[0],b.inputs["Roughness"])
box((2.2,.95,.04),(0,.10,-.02),wood,.004)
# --- laptop. The keyboard half lies on the desk, its middle at the origin; the hinge is at the back
W,D,H=.3126,.2212,.0085; alu=mat("alu",(.56,.57,.59),.30,1); dark=mat("dark",(.012,.012,.014),.42); keym=mat("key",(.018,.018,.021),.48); rub=mat("rub",(.01,.01,.01),.8)
body=slab(W,D,H,.012,alu,loc=(0,0,.0016)); top=.0016+H
well=slab(.276,.108,.0005,.004,dark,loc=(0,.037,top-.0001),bevel=.0001)
def key(x,y,w,h): slab(w,h,.0011,.0018,keym,loc=(x,y,top+.0004),bevel=.0003)
P=.01905; kw=.0162; x0=-.1335; rows=[(.0,14),(.0,14),(.0,13),(.0,12)]
y=.037+.0445
for i in range(14): key(x0+.0092+i*(.267/14),y,.0162,.0082)
y-=.0155
def row(y,first,count,last):
    x=x0; key(x+first/2,y,first-.0028,kw); x+=first
    for _ in range(count): key(x+P/2,y,kw,kw); x+=P
    w=x0+.267-x; key(x+w/2,y,w-.0028,kw)
row(y,P,12,0); y-=P; row(y,P*1.5,12,0); y-=P; row(y,P*1.78,11,0); y-=P; row(y,P*2.3,10,0); y-=P
x=x0
for w in (P,P,P,P*1.25,P*5.1,P*1.25,P): key(x+w/2,y,w-.0028,kw); x+=w
for i,(a,bb) in enumerate(((0,-.0043),(1,-.0043),(1,.0043),(2,-.0043))): key(x+P*(a+.5),y+bb,kw,.0074)
pad=mat("pad",(.52,.53,.55),.36,1); slab(.128,.079,.0002,.005,pad,loc=(0,-.0645,top-.00005),bevel=.00005)
box((.05,.004,.0012),(0,-D/2+.001,top),dark,.0005)
hinge=bpy.data.objects.new("hinge",None); sc.collection.objects.link(hinge); hinge.location=(0,D/2-.003,top+.0012)
LH=.212; ang=math.radians(108)
lid=slab(W,LH,.0042,.012,alu,parent=hinge,loc=(0,-LH/2,-.0021)) # closed: over the keys; opened by turning
glass=mat("glass",(.004,.004,.005),.06,0); n,l=nodes(glass); n["Principled BSDF"].inputs["Specular IOR Level"].default_value=.42
slab(W-.003,LH-.004,.0004,.0105,glass,parent=hinge,loc=(0,-LH/2,-.0025),bevel=.0001)
SW,SH=.2966,.1854; SY=-LH/2-.0012 # the lit part
em=bpy.data.materials.new("screen"); em.use_nodes=True; n,l=nodes(em); n.clear(); o=n.new("ShaderNodeOutputMaterial"); ee=n.new("ShaderNodeEmission"); l.new(ee.outputs[0],o.inputs[0])
bpy.ops.mesh.primitive_plane_add(size=1); scr=bpy.context.object; scr.scale=(SW,SH,1); bpy.ops.object.transform_apply(scale=True); scr.parent=hinge; scr.location=(0,SY,-.00262); scr.rotation_euler=(math.pi,0,0); add(scr,em); scr.visible_camera=False
hinge.rotation_euler=(-ang,0,0)
box((.2,.008,.007),(0,D/2-.002,top-.002),dark,.003)
# --- mug with coffee
cer=mat("ceramic",(.80,.79,.76),.24); cer.node_tree.nodes["Principled BSDF"].inputs["Coat Weight"].default_value=.4; cof=mat("coffee",(.045,.018,.006),.07)
def lathe(pts,m,loc,seg=72):
    import bmesh
    me=bpy.data.meshes.new("l"); o=bpy.data.objects.new("l",me); sc.collection.objects.link(o); bm=bmesh.new(); rings=[[bm.verts.new((r*math.cos(a*2*math.pi/seg),r*math.sin(a*2*math.pi/seg),z)) for a in range(seg)] for r,z in pts]
    for p,q in zip(rings,rings[1:]):
        for a in range(seg): bm.faces.new((p[a],p[(a+1)%seg],q[(a+1)%seg],q[a]))
    bm.normal_update(); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(me); bm.free(); o.location=loc; s=o.modifiers.new("s","SUBSURF"); s.levels=s.render_levels=2; return add(o,m,True)
MX,MY=.262,.045
lathe([(.0005,.001),(.030,.001),(.034,.004),(.0395,.030),(.041,.085),(.0415,.0925),(.0405,.094),(.039,.0925),(.038,.085),(.0365,.032),(.031,.009),(.0005,.008)],cer,(MX,MY,0))
lathe([(.0005,.0800),(.030,.0800),(.0372,.0803)],cof,(MX,MY,0))
bpy.ops.mesh.primitive_torus_add(major_radius=.024,minor_radius=.0052,location=(MX+.047,MY-.012,.050),rotation=(math.pi/2,0,-.25)); add(bpy.context.object,cer,True); bpy.context.object.scale=(.95,1.15,1)
# --- notebook and pencil
box((.148,.21,.011),(-.285,-.015,.0055),mat("cloth",(.035,.075,.16),.8),.003,rot=(0,0,.16)); box((.144,.206,.0075),(-.2845,-.0155,.0058),mat("paper",(.78,.75,.68),.9),.001,rot=(0,0,.16))
bpy.ops.mesh.primitive_cylinder_add(radius=.0036,depth=.165,vertices=6,location=(-.275,-.01,.0146),rotation=(math.pi/2,0,.42)); add(bpy.context.object,mat("pencil",(.72,.36,.05),.4))
# --- a plant
pot=mat("pot",(.50,.47,.43),.75); PX,PY=-.36,.36
lathe([(.0005,.001),(.052,.001),(.058,.006),(.070,.105),(.071,.110),(.066,.110),(.064,.100),(.0005,.098)],pot,(PX,PY,0))
leaf=mat("leaf",(.045,.13,.035),.38); leaf.node_tree.nodes["Principled BSDF"].inputs["Transmission Weight"].default_value=.0
import bmesh
for i in range(30):
    a=i*2.39996; ln=random.uniform(.11,.23); up=random.uniform(.35,1.15); me=bpy.data.meshes.new("f"); o=bpy.data.objects.new("f",me); sc.collection.objects.link(o); bm=bmesh.new(); prev=None; N=9
    stem=ln*random.uniform(.35,.8)
    for k in range(N+1):
        t=k/N; w=.030*ln/.16*math.sin(math.pi*t**.75)*(1-.15*t)+.0008; r=stem*.6+ln*t*math.cos(up*.6+t*.5); z=stem*1.0*math.sin(up)+ln*(t*math.sin(up)-.55*t*t); q=[bm.verts.new((r,s*w,z+abs(s)*w*.35)) for s in(-1,0,1)]
        if prev:
            for j in (0,1): bm.faces.new((prev[j],prev[j+1],q[j+1],q[j]))
        prev=q
    q0=bm.verts.new((0,-.0012,0)); q1=bm.verts.new((0,.0012,0)); r0=stem*.6; z0=stem*math.sin(up); q2=bm.verts.new((r0,.0012,z0)); q3=bm.verts.new((r0,-.0012,z0)); bm.faces.new((q0,q1,q2,q3))
    bm.to_mesh(me); bm.free(); o.location=(PX,PY,.098); o.rotation_euler=(0,0,a); s=o.modifiers.new("s","SUBSURF"); s.levels=s.render_levels=2; add(o,leaf,True)
# --- wall with a window behind and to the left; the user's own photo is the view
wall=mat("wall",(.62,.60,.57),.92); WY=.98
box((6,.08,.62),(0,WY,-.36),wall); box((6,.08,1.2),(0,WY,1.95),wall); box((2.6,.08,1.4),(2.42,WY,.65),wall); box((2.0,.08,1.4),(-2.45,WY,.65),wall)
fr=mat("frame",(.72,.71,.69),.45)
for x in (-1.45,1.12): box((.05,.12,1.34),(x,WY-.01,.66),fr,.004)
for x in (-.60,.27): box((.028,.07,1.34),(x,WY+.01,.66),fr,.003)
box((2.66,.17,.035),(-.165,WY-.05,-.02),fr,.004); box((2.62,.10,.05),(-.165,WY-.01,1.35),fr,.004)
view=bpy.data.materials.new("view"); view.use_nodes=True; n,l=nodes(view); n.clear(); o=n.new("ShaderNodeOutputMaterial"); ve=n.new("ShaderNodeEmission"); im=n.new("ShaderNodeTexImage"); im.image=bpy.data.images.load(PH+"moraine-lake.jpg"); l.new(im.outputs[0],ve.inputs[0]); l.new(ve.outputs[0],o.inputs[0])
bpy.ops.mesh.primitive_plane_add(size=1,location=(-.65,4.2,-.05),rotation=(math.pi/2,0,0)); vo=bpy.context.object; vo.scale=(8.4,5.6,1); add(vo,view); vo.visible_shadow=False
floor=mat("floor",(.20,.17,.15),.6); box((8,8,.05),(0,-1,-.75),floor); box((.05,8,3.5),(3.4,-1,1),wall); box((.05,8,3.5),(-3.4,-1,1),wall); box((8,8,.05),(0,-1,2.5),wall); box((8,.05,3.5),(0,-4.5,1),wall)
# --- lights
sun=bpy.data.objects.new("sun",bpy.data.lights.new("sun","SUN")); sc.collection.objects.link(sun); sun.data.angle=math.radians(1.4); sun.rotation_euler=Vector((.62,-1.0,-.62)).to_track_quat("-Z","Y").to_euler(); sun.data.color=(1,.84,.66)
def area(name,loc,to,size,color,sy=None):
    d=bpy.data.lights.new(name,"AREA"); d.size=size; d.color=color
    if sy: d.shape="RECTANGLE"; d.size_y=sy
    o=bpy.data.objects.new(name,d); o.location=loc; o.rotation_euler=(Vector(to)-Vector(loc)).to_track_quat("-Z","Y").to_euler(); sc.collection.objects.link(o); o.visible_camera=False; return o
sky=area("sky",(-.17,WY+.12,.68),(-.1,0,.1),2.5,(.72,.85,1),1.3); fill=area("fill",(1.2,-2.2,1.9),(0,.1,0),2.2,(1,.95,.88))
lamp=area("lamp",(.75,.35,.85),(.05,0,0),.16,(1,.60,.28)); nightsky=area("nightsky",(-.17,WY+.12,.68),(-.1,0,.1),2.5,(.20,.35,1),1.3)
def light(p):
    for o,e in ((sun,3.4),(sky,34),(fill,16)): o.data.energy=e if p=="day" else 0
    lamp.data.energy=5.5 if p=="lamp" else 0; nightsky.data.energy=4 if p=="lamp" else 0
    ve.inputs[1].default_value={"day":1.75,"lamp":.018,"screen":0}[p]; ee.inputs[1].default_value=3.0 if p=="screen" else 0
# --- cameras: a move from one place to another. (from, to, lens) (from, to, lens) f-stop, keys, lights
SHOTS={
 "dawn":(((0,-.60,.120),(0,.1,.118),42),((0,-.74,.150),(0,.1,.112),42),1.8,4,"day,lamp,screen"),
 "keys":(((-.30,-.34,.115),(-.01,.05,.080),46),((-.20,-.34,.105),(.01,.05,.080),46),1.6,4,"day,screen"),
 "mug":(((.56,-.40,.20),(.12,.09,.080),55),((.46,-.38,.17),(.10,.09,.085),55),1.4,4,"day,screen"),
 "wide":(((.70,-1.30,.58),(-.06,.12,.13),40),((.50,-1.02,.44),(-.04,.12,.13),40),1.6,5,"day,screen"),
 "near":(((.26,-.40,.19),(-.01,.10,.112),42),((.14,-.38,.17),(-.01,.10,.112),42),2.2,4,"day,screen"),
 "nearl":(((-.28,-.42,.20),(.01,.10,.112),42),((-.15,-.40,.18),(.01,.10,.112),42),2.2,4,"day,screen"),
 "over":(((.24,-.66,.56),(.02,.06,.065),40),((.12,-.62,.50),(.01,.06,.070),40),2.2,4,"day,screen"),
 "side":(((-.60,-.54,.27),(.03,.06,.090),46),((-.50,-.60,.24),(.03,.06,.092),46),1.6,4,"day,screen"),
 "lull":(((0,-.92,.29),(0,.09,.110),50),((0,-.74,.25),(0,.09,.112),50),1.8,5,"lamp,screen"),
 "nside":(((-.52,-.50,.23),(.02,.07,.095),46),((-.40,-.52,.20),(.02,.07,.098),46),1.6,4,"lamp,screen"),
 "end":(((.06,-.78,.28),(0,.10,.110),46),((.14,-1.06,.40),(0,.12,.115),46),1.8,5,"day,screen")}
cam=bpy.data.objects.new("cam",bpy.data.cameras.new("cam")); sc.collection.objects.link(cam); sc.camera=cam
r=sc.render; r.engine="CYCLES"; r.resolution_x=width; r.resolution_y=width*9//16; r.image_settings.file_format="OPEN_EXR"; r.image_settings.color_depth="16"
cy=sc.cycles; cy.device="CPU"; cy.samples=samples; cy.use_denoising=True; cy.denoiser="OPENIMAGEDENOISE"; cy.max_bounces=6; cy.diffuse_bounces=4; cy.glossy_bounces=4; cy.caustics_reflective=cy.caustics_refractive=False; cy.sample_clamp_indirect=6; r.use_persistent_data=True; cy.use_adaptive_sampling=True; cy.adaptive_threshold=.02
sc.view_settings.view_transform="Raw"
far=bpy.data.materials.new("far"); far.use_nodes=True; n,l=nodes(far); n.clear(); o=n.new("ShaderNodeOutputMaterial"); q=n.new("ShaderNodeEmission"); cd=n.new("ShaderNodeCameraData"); l.new(cd.outputs["View Z Depth"],q.inputs[1]); l.new(q.outputs[0],o.inputs[0])
r.use_persistent_data=False
lay=bpy.context.view_layer
def aim(a,b,t):
    m=lambda p,q:Vector(p).lerp(Vector(q),t); at,to,ln=m(a[0],b[0]),m(a[1],b[1]),a[2]+(b[2]-a[2])*t
    cam.location=at; cam.rotation_euler=(to-at).to_track_quat("-Z","Y").to_euler(); cam.data.lens=ln; lay.update()
import os
for s in shots:
    a,b_,f,keys,ps=SHOTS[s]; M=scr.matrix_world; cam.data.dof.aperture_fstop=f
    json.dump(dict(a=a,b=b_,keys=keys,screen=[list(M@Vector((x*.5*SW,y*.5*SH,0))) for x,y in((-1,1),(1,1),(1,-1),(-1,-1))]),open(f"{out}/{s}.json","w"))
    for k in range(keys):
        if len(sys.argv)>5 and str(k) not in sys.argv[5]: continue
        aim(a,b_,k/(keys-1)); cam.data.dof.focus_distance=-(cam.matrix_world.inverted()@M@Vector((0,-.02,0))).z
        for p in ps.split(","):
            fn=f"{out}/{s}-{k}-{p}.exr"
            if os.path.exists(fn): continue
            light(p); cam.data.dof.use_dof=True; cy.samples=samples; cy.use_denoising=True; r.filepath=fn; bpy.ops.render.render(write_still=True)
        # how far away everything is, without blur, as a picture of its own
        fn=f"{out}/{s}-{k}-z.exr"
        if not os.path.exists(fn):
            old=[(o,[m.material for m in o.material_slots]) for o in sc.objects if o.type=="MESH"]; lay.material_override=far; cam.data.dof.use_dof=False; cy.samples=4; cy.use_denoising=False; r.filepath=fn; bpy.ops.render.render(write_still=True); lay.material_override=None
        print(s,k,flush=True)
