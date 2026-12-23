# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
# The falling film. In every shot a frame of the scene is a frame of the film; the shot's own time starts at 0.
SKYLAP=lap[lap.index("# --- laptop"):lap.index("# --- mug")]
SUN=Vector((-.60,.74,.20)).normalized()
def alpha(o,fn,n): # how much of a sprite is there
    for f in range(-1,n+2): o.color=(1,1,1,max(0,min(1,fn(f)))); o.keyframe_insert("color",frame=f+1)
def spritemat(i,tint,power,_m={}):
    k=(i,tint,power,sc.as_pointer(),len(bpy.data.materials)>0 and clipno)
    if k in _m: return _m[k]
    m=bpy.data.materials.new("cloud"); m.use_nodes=True; n,l=nodes(m); n.clear(); o=n.new("ShaderNodeOutputMaterial"); x=n.new("ShaderNodeMixShader"); t=n.new("ShaderNodeBsdfTransparent"); e=n.new("ShaderNodeEmission"); p=n.new("ShaderNodeTexImage"); p.extension="CLIP"; p.image=bpy.data.images.load(ASSETS+f"/clouds/{i}.png",check_existing=True)
    c=n.new("ShaderNodeMix"); c.data_type="RGBA"; c.blend_type="MULTIPLY"; c.inputs[0].default_value=1; c.inputs[7].default_value=(*tint,1); inf=n.new("ShaderNodeObjectInfo"); a=n.new("ShaderNodeMath"); a.operation="MULTIPLY"
    l.new(p.outputs[0],c.inputs[6]); l.new(c.outputs[2],e.inputs[0]); l.new(p.outputs[1],a.inputs[0]); l.new(inf.outputs["Alpha"],a.inputs[1]); l.new(a.outputs[0],x.inputs[0]); l.new(t.outputs[0],x.inputs[1]); l.new(e.outputs[0],x.inputs[2]); l.new(x.outputs[0],o.inputs[0]); e.inputs[1].default_value=power; _m[k]=m; return m
def sprite(i,tint=(1,1,1),power=1.0,flip=False):
    me=bpy.data.meshes.new("s"); h=.62/2; me.from_pydata([(-.5,0,-h),(.5,0,-h),(.5,0,h),(-.5,0,h)],[],[(0,1,2,3)]); u=me.uv_layers.new()
    for q,uv in zip(u.data,((0,0),(1,0),(1,1),(0,1))): q.uv=(1-uv[0],uv[1]) if flip else uv
    o=bpy.data.objects.new("s",me); sc.collection.objects.link(o); me.materials.append(spritemat(i,tint,power)); o["keep"]=1; o.visible_shadow=o.visible_diffuse=False
    c=o.constraints.new("TRACK_TO"); c.target=cam; c.track_axis="TRACK_NEGATIVE_Y"; c.up_axis="UP_Z"; return o
def day(elev=17,power=5.2,alt=0,strength=.115):
    G["laptop"]=SKYLAP; sc.cycles.transparent_max_bounces=32; sc.view_settings.view_transform="AgX"; sc.view_settings.look="AgX - Medium High Contrast"; sc.view_settings.exposure=.35
    nd,l=sc.world.node_tree.nodes,sc.world.node_tree.links; b=nd["Background"]; t=nd.new("ShaderNodeTexSky"); t.sky_type="MULTIPLE_SCATTERING"; t.sun_disc=False; t.sun_elevation=D2(elev); t.sun_rotation=math.atan2(SUN.x,SUN.y); t.altitude=alt; l.new(t.outputs[0],b.inputs[0]); b.inputs[1].default_value=strength
    d=bpy.data.lights.new("sun","SUN"); d.energy=power; d.angle=.009; d.color=(1,.66,.36) if elev<10 else (1,.78,.54); o=bpy.data.objects.new("sun",d); sc.collection.objects.link(o); o.rotation_mode="QUATERNION"; o.rotation_quaternion=SUN.to_track_quat("Z","Y")
def beam(sx,sy,sz,loc,m,rz=0,bev=.01):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc); o=bpy.context.object; o.scale=(sx,sy,sz); o.rotation_euler[2]=rz; bpy.ops.object.transform_apply(location=False,rotation=False); o.data.materials.append(m); o["keep"]=1
    if bev: b=o.modifiers.new("b","BEVEL"); b.width=bev; b.segments=2
    return o
def concrete(name,col,joint=True):
    m=mat(name,col,.62); n,l=nodes(m); b=n["Principled BSDF"]; g=n.new("ShaderNodeNewGeometry")
    def noise(s,d,r=.6): t=n.new("ShaderNodeTexNoise"); t.inputs["Scale"].default_value=s; t.inputs["Detail"].default_value=d; t.inputs["Roughness"].default_value=r; l.new(g.outputs["Position"],t.inputs["Vector"]); return t.outputs[0]
    def math_(op,a,c): q=n.new("ShaderNodeMath"); q.operation=op; [l.new(v,q.inputs[i]) if hasattr(v,"links") else setattr(q.inputs[i],"default_value",v) for i,v in enumerate((a,c))]; return q.outputs[0]
    big,mid,fine=noise(.55,5),noise(4.5,8,.7),noise(140,3); v=n.new("ShaderNodeTexVoronoi"); v.feature="DISTANCE_TO_EDGE"; v.inputs["Scale"].default_value=.42; w=n.new("ShaderNodeVectorMath"); w.operation="ADD"; nn=n.new("ShaderNodeTexNoise"); nn.inputs["Scale"].default_value=2.2; nn.inputs["Detail"].default_value=7; l.new(g.outputs["Position"],nn.inputs["Vector"]); l.new(g.outputs["Position"],w.inputs[0]); l.new(nn.outputs["Color"],w.inputs[1]); l.new(w.outputs[0],v.inputs["Vector"]); crack=math_("LESS_THAN",v.outputs[0],.0022)
    tone=math_("ADD",math_("MULTIPLY",big,.9),math_("MULTIPLY",mid,.75)); r=n.new("ShaderNodeValToRGB"); r.color_ramp.elements[0].position=.66; r.color_ramp.elements[1].position=.98; r.color_ramp.elements[0].color=(*[c*.22 for c in col],1); r.color_ramp.elements[1].color=(*[min(1,c*1.45) for c in col],1); l.new(tone,r.inputs[0])
    dark=crack
    if joint:
        s=n.new("ShaderNodeSeparateXYZ"); l.new(g.outputs["Position"],s.inputs[0])
        for i,o_ in((0,.9),(1,.35)): p=math_("PINGPONG",math_("ADD",s.outputs[i],o_+20),1.25); dark=math_("MAXIMUM",dark,math_("LESS_THAN",p,.007))
    x=n.new("ShaderNodeMix"); x.data_type="RGBA"; x.inputs[7].default_value=(.02,.018,.016,1); l.new(dark,x.inputs[0]); l.new(r.outputs[0],x.inputs[6]); l.new(x.outputs[2],b.inputs["Base Color"])
    bu=n.new("ShaderNodeBump"); bu.inputs["Strength"].default_value=.55; bu.inputs["Distance"].default_value=.004; l.new(math_("SUBTRACT",math_("ADD",math_("MULTIPLY",fine,.5),mid),math_("MULTIPLY",dark,2)),bu.inputs["Height"]); l.new(bu.outputs[0],b.inputs["Normal"]); return m
PH=ASSETS+"/polyhaven/"
def scan(m,folder,size,uvmode="xy",extra=None): # a scanned surface, measured in metres
    n,l=nodes(m); b=n["Principled BSDF"]; g=n.new("ShaderNodeNewGeometry"); s=n.new("ShaderNodeSeparateXYZ"); c=n.new("ShaderNodeCombineXYZ"); l.new(g.outputs["Position"],s.inputs[0]); mp=n.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value=(1/size,)*3; l.new(s.outputs[0],c.inputs[0]); l.new(s.outputs[1 if uvmode=="xy" else 2],c.inputs[1]); l.new(c.outputs[0],mp.inputs[0])
    def pic(f,data=True): t=n.new("ShaderNodeTexImage"); t.image=bpy.data.images.load(PH+f"{folder}/{f}.jpg",check_existing=True); l.new(mp.outputs[0],t.inputs[0]); t.image.colorspace_settings.name="Non-Color" if data else "sRGB"; return t.outputs[0]
    return n,l,b,g,pic("diff",False),pic("nor_"),pic("roug"),pic("disp")
def floor_mat(L=None): # worn roof concrete; from frame L on it is broken where the laptop came down
    m=mat("roof",(.4,.4,.4),.8); n,l,b,g,d,no,ro,di=scan(m,"dirty_concrete",2.3); nn=n.new("ShaderNodeNormalMap"); l.new(no,nn.inputs["Color"]); hue=n.new("ShaderNodeHueSaturation"); hue.inputs["Saturation"].default_value=.8; hue.inputs["Value"].default_value=.62; l.new(d,hue.inputs["Color"])
    l.new(hue.outputs[0],b.inputs["Base Color"]); l.new(ro,b.inputs["Roughness"]); l.new(nn.outputs[0],b.inputs["Normal"])
    if L is not None:
        n,l,b,g,d2,no2,ro2,di2=scan(m,"cracked_concrete",.95); r=n.new("ShaderNodeVectorMath"); r.operation="LENGTH"; l.new(g.outputs["Position"],r.inputs[0]); t=n.new("ShaderNodeTexNoise"); t.inputs["Scale"].default_value=7; a=n.new("ShaderNodeMath"); a.operation="MULTIPLY_ADD"; a.inputs[1].default_value=.34; l.new(t.outputs[0],a.inputs[0]); l.new(r.outputs["Value"],a.inputs[2]); k=n.new("ShaderNodeMapRange"); k.inputs[1].default_value=.92; k.inputs[2].default_value=.84; l.new(a.outputs[0],k.inputs[0]); on=n.new("ShaderNodeMath"); on.operation="MULTIPLY"; l.new(k.outputs[0],on.inputs[0])
        for f,v in((0,0),(L,0),(L+1,1)): on.inputs[1].default_value=v; on.inputs[1].keyframe_insert("default_value",frame=f+1)
        cr=n.new("ShaderNodeMapRange"); cr.inputs[1].default_value=.46; cr.inputs[2].default_value=.34; l.new(di2,cr.inputs[0]); w=n.new("ShaderNodeMath"); w.operation="MULTIPLY"; l.new(cr.outputs[0],w.inputs[0]); l.new(on.outputs[0],w.inputs[1])
        x=n.new("ShaderNodeMix"); x.data_type="RGBA"; l.new(w.outputs[0],x.inputs[0]); z=n.new("ShaderNodeMix"); z.data_type="RGBA"; h2=n.new("ShaderNodeHueSaturation"); h2.inputs["Saturation"].default_value=.6; h2.inputs["Value"].default_value=.95; l.new(d2,h2.inputs["Color"]); l.new(on.outputs[0],z.inputs[0]); l.new(hue.outputs[0],z.inputs[6]); l.new(h2.outputs[0],z.inputs[7]); l.new(z.outputs[2],x.inputs[6]); x.inputs[7].default_value=(.012,.010,.009,1); l.new(x.outputs[2],b.inputs["Base Color"]); nn.inputs["Strength"].default_value=1.6; y=n.new("ShaderNodeMix"); y.data_type="RGBA"; l.new(on.outputs[0],y.inputs[0]); l.new(no,y.inputs[6]); l.new(no2,y.inputs[7]); l.new(y.outputs[2],nn.inputs["Color"])
    return m
def model(name,loc,rz=0,size=1,keep=None): # a scanned thing from Poly Haven
    old=set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=PH+f"{name}/{name}.gltf"); new=[o for o in bpy.data.objects if o not in old]; e=bpy.data.objects.new(name,None); sc.collection.objects.link(e)
    for o in new:
        o["keep"]=1
        if o.parent is None: o.parent=e
    if keep:
        for o in list(new):
            if o.type=="MESH" and not any(k in o.name for k in keep): bpy.data.objects.remove(o)
    e.location=loc; e.rotation_euler[2]=rz; e.scale=(size,)*3; return e
def rooftop(L=None):
    day(9,11); nd,l=sc.world.node_tree.nodes,sc.world.node_tree.links; b=nd["Background"]; e=nd.new("ShaderNodeTexEnvironment"); e.image=bpy.data.images.load(PH+f"sunset_jhbcentral_{os.environ.get('SKYRES','8k')}.exr"); t=nd.new("ShaderNodeTexCoord"); f=nd.new("ShaderNodeVectorMath"); f.operation="MULTIPLY"; f.inputs[1].default_value=(-1,1,1); mp=nd.new("ShaderNodeMapping"); mp.inputs["Rotation"].default_value[2]=D2(float(os.environ.get("TURN","341"))); l.new(t.outputs["Generated"],f.inputs[0]); l.new(f.outputs[0],mp.inputs[0]); l.new(mp.outputs[0],e.inputs[0]); l.new(e.outputs[0],b.inputs[0]); b.inputs[1].default_value=float(os.environ.get("SKYP",".50"))
    bpy.ops.mesh.primitive_plane_add(size=1,location=(0,0,0)); f=bpy.context.object; f.scale=(22,13,1); f["keep"]=1; f.data.materials.append(floor_mat(L))
    w=mat("wall",(.4,.4,.4),.8); n,l,b,g,d,no,ro,di=scan(w,"concrete_wall_008",2.6,"xz"); nn=n.new("ShaderNodeNormalMap"); l.new(no,nn.inputs["Color"]); l.new(d,b.inputs["Base Color"]); l.new(ro,b.inputs["Roughness"]); l.new(nn.outputs[0],b.inputs["Normal"])
    beam(22,.26,.52,(0,5.6,.26),w,0,.012); beam(22,.36,.05,(0,5.6,.545),w,0,.012)
    model("exterior_aircon_unit",(1.35,4.9,0),D2(-14),1,("rusted",)); model("modular_industrial_pipes_01",(-2.2,5.2,0),0); return
def machine(src="s01.png",strength=1.6,ang=lambda t:108,n=100):
    r,h=make_laptop(R+src,strength); sticker(h); lid(h,ang,n); p=bpy.data.objects.new("pivot",None); sc.collection.objects.link(p); r.parent=p; r.location=(0,-.03,-.055); return p,r,h
PAGES=["s10","s20","tint3","s11","s02","tint5","s21","s12","s22","tint1","s00","tint6"]
def pages(k): m=[picture(R+p+".png",1.35) for p in PAGES]; return [window(m[i%12],.27+.05*((i*7)%4)/3) for i in range(k)]
def tail(n,k,pos,vel,spread=.34,gap=.17,first=.30): # the open tabs, drawn after the laptop
    for i,w in enumerate(pages(k)):
        def go(t,i=i):
            f=t*(n-1); d=first+gap*i; a=i*2.4+f*.035*vel; q=spread*(.55+.45*math.sin(i*1.7))*min(1,.35+d*.9); p=Vector(pos(t)); return (p+Vector((q*math.cos(a),q*math.sin(a)*.8,d+.05*math.sin(f*.09*vel+i)))),(D2(68)+.55*math.sin(f*.07*vel+i*1.3),.5*math.sin(f*.055*vel+i*2.1),.7*math.sin(i*2.7)+f*.012*vel*(-1)**i),1
        bake(w,go,n)
def sea(n,rise,level=-90,k=150,seed=2,near=130): # clouds from here to the horizon, seen from above
    rg=random.Random(seed)
    for i in range(k):
        y=near*(1.024**i)+rg.uniform(0,40); x=rg.uniform(-.75,.75)*y*1.1; s=rg.uniform(90,170)*(.75+y/1500); c=sprite(1+i%6,(1,.95,.91),.98,rg.random()<.5); bake(c,lambda t:((x,y,level+rg0(i)+rise(t)),None,(s,s,s*.72)),n)
rg0=lambda i:18*math.sin(i*12.9)
def drift(n,speed,k=16,seed=5): # wisps close by, that rush up past
    rg=random.Random(seed)
    for i in range(k):
        x=rg.uniform(-9,9); y=rg.uniform(7,30); z0=rg.uniform(-26,8); s=rg.uniform(3,9); c=sprite(1+i%6,(1,.96,.92),1); bake(c,lambda t:((x*(y/12),y,z0+speed(t)),None,(s,s,s*.8)),n); alpha(c,lambda f:.55,1)
def jet():
    e=bpy.data.objects.new("jet",None); sc.collection.objects.link(e); white=mat("paint",(.82,.83,.85),.22); blue=mat("jetblue",(.05,.16,.42),.25); al=mat("wing",(.55,.57,.60),.35,.6); dk=mat("glass",(.01,.012,.016),.1); parts=[]
    def mesh(vs,fs,m,smooth=False):
        me=bpy.data.meshes.new("j"); me.from_pydata(vs,[],fs); me.validate(); o=bpy.data.objects.new("j",me); sc.collection.objects.link(o); me.materials.append(m); o.parent=e; o["keep"]=1
        import bmesh; bm=bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(me); bm.free()
        if smooth: [setattr(p,"use_smooth",True) for p in me.polygons]
        return o
    def lathe(prof,m,S=40,c=(0,0,0)): vs=[(x+c[0],r*math.cos(2*math.pi*j/S)+c[1],r*math.sin(2*math.pi*j/S)+z+c[2]) for x,r,z in prof for j in range(S)]; return mesh(vs,[(i*S+j,i*S+(j+1)%S,(i+1)*S+(j+1)%S,(i+1)*S+j) for i in range(len(prof)-1) for j in range(S)],m,True)
    lathe([(18.8,.02,-.35),(18.5,.45,-.3),(17.8,.95,-.2),(16.6,1.45,-.08),(15,1.85,0),(13,1.98,0),(-8,1.98,0),(-12,1.65,.3),(-15.5,1.05,.8),(-18.4,.35,1.3),(-18.8,.05,1.35)],white)
    def wing(root,tip,m,th=.24): # each: x front, x back, y, z
        vs=[]; 
        for (a,b,y,z),k in((root,1),(tip,.35)): vs+=[(a,y,z),(a-(a-b)*.3,y,z+th*k*1.0),(b,y,z),(a-(a-b)*.35,y,z-th*k*.7)]
        return mesh(vs,[(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(0,3,2,1),(4,5,6,7)],m)
    for s in (1,-1):
        wing((4.5,-3.2,1.2*s,-1.1),(-3.6,-5.4,17*s,.4),al,.42); wing((-3.6,-5.4,17*s,.4),(-5.1,-6.1,17.5*s,2.6),blue,.10); wing((-14.2,-17.2,.7*s,.9),(-17.2,-18.7,6.2*s,1.5),al,.16)
        lathe([(4.6,.98,0),(4.9,1.08,0),(4.3,1.18,0),(2.2,1.12,0),(.4,.75,0),(-.4,.5,0),(-1.0,.06,0)],white,32,(0,5.6*s,-2.05)); lathe([(4.6,.96,0),(4.2,.05,0)],dk,32,(0,5.6*s,-2.05))
        for i in range(46): q=beam(.23,.03,.34,(12.6-i*.5,1.965*s,.42),dk,0,0); q.parent=e
    vs=[(-12.6,.16,1.7),(-12.6,-.16,1.7),(-17.8,.05,1.5),(-17.8,-.05,1.5),(-17.3,.07,7.4),(-17.3,-.07,7.4),(-19.3,.03,7.4),(-19.3,-.03,7.4)]; mesh(vs,[(0,2,6,4),(1,5,7,3),(0,4,5,1),(4,6,7,5),(2,3,7,6)],blue)
    for s in(1,-1): q=beam(.9,.75,.42,(16.9,.62*s,.72),dk,.35*-s,.05); q.parent=e
    return e
def ramp(f,keys): # how far along, from the speeds at given frames
    d=0
    for i in range(int(f)): d+=speed_at(i,keys)
    return d+(f-int(f))*speed_at(int(f),keys)
def speed_at(f,keys):
    for (a,u),(b,v) in zip(keys,keys[1:]):
        if f<b: k=max(0,(f-a)/(b-a)); k=k*k*(3-2*k); return u+(v-u)*k
    return keys[-1][1]
# ---- the shots
def clip_roof(): # nobody here; the camera looks up
    n=56; rooftop(); fly(lambda t:(.10-.05*t,-1.75+.10*t,.075+.02*t),lambda t:(.10,1.5,mix(.62,5.2,ease(max(0,t-.18)/.82,1.9))),22,n,5.6,lambda t:(0,mix(2.2,40,ease(t*1.3)),.2),shake=.35); return n
def clip_jet(): # out of the sun, end over end, past the plane
    n=48; day(14,5.2,3000,.10); K=[(0,3.6),(11,2.8),(19,.22),(48,.16)]; tot=ramp(16,K)
    u=lambda t:ramp(t*(n-1),K)/tot; pos=lambda t:tuple(Vector((1.0,9.5,3.7)).lerp(Vector((.015,1.18,.03)),1-math.exp(-2.9*u(t)))-Vector((0,0,.055))*max(0,u(t)-1)*4)
    p,r,h=machine("s01.png",1.7,lambda t:112,n); bake(p,lambda t:(pos(t),(D2(-330+344*min(1.12,u(t))),D2(24-20*u(t)),D2(-150+128*u(t)))),n)
    tail(n,20,pos,1.0,.30,.15,.36); j=jet(); bake(j,lambda t:((-38+40*t,118,-13+4*t+3*u(t)),(D2(3),D2(-3),D2(10))),n); sea(n,lambda t:4+9*u(t)); drift(n,lambda t:9*u(t))
    fly(lambda t:(0,0,0),lambda t:(.04*(1-t),2,.16+.30*math.exp(-3*u(t))),25,n,4,lambda t:Vector(pos(t))+Vector((0,-.05,0)),shake=.5,roll=lambda t:D2(-9+10*t)); return n
def clip_close(): # the lid turns through the sun and shows the screen
    n=33; day(14,5.6,3000,.10); K=[(0,2.6),(8,.55),(24,.5),(33,2.4)]; tot=ramp(33,K); u=lambda t:ramp(t*(n-1),K)/tot
    p,r,h=machine("s01.png",1.7,lambda t:112,n); pos=lambda t:(0,0,0); bake(p,lambda t:((0,0,.02*math.sin(3*t)),(D2(-52+82*u(t)),D2(-26+34*u(t)),D2(-104+118*u(t)))),n)
    tail(n,18,pos,1.6,.36,.13,.26); sea(n,lambda t:-6+16*u(t),-70); drift(n,lambda t:16*u(t),14,9)
    fly(lambda t:(.10-.18*u(t),-.74+.06*u(t),-.06+.05*u(t)),lambda t:(0,0,.035),30,n,2.8,lambda t:(0,-.08,.02),shake=.5,roll=lambda t:D2(12-20*u(t))); return n
def clip_down(): # it drops away below, into the clouds
    n=32; day(20,5.2,3000,.10); K=[(0,.5),(10,.8),(31,5.2)]; tot=ramp(31,K); u=lambda t:ramp(t*(n-1),K)/tot
    pos=lambda t:(.02*math.sin(4*t),.05,-.95-5.5*u(t)**1.5); p,r,h=machine("s01.png",1.7,lambda t:112,n); bake(p,lambda t:(pos(t),(D2(38-70*u(t)),D2(20+30*u(t)),D2(-10+150*u(t)))),n); tail(n,22,pos,2,.34,.20,.24)
    rg=random.Random(4)
    for i in range(80):
        a=i*2.39996; q=7*math.sqrt(i+.5); z=-90+rg.uniform(-12,8); s=rg.uniform(26,48); c=sprite(1+i%6,(1,.96,.93),1); bake(c,lambda t:((q*math.cos(a),q*math.sin(a),z+86*u(t)**1.25),None,(s,s,s)),n)
    for i in range(16): # the mist it goes into
        a=i*2.4; c=sprite(1+i%6,(1,.97,.95),1.05); bake(c,lambda t:((.9*math.cos(a)*(i%5)/3,.9*math.sin(a)*(i%4)/3,-26-1.5*i+30.5*u(t)**1.6),None,(5,5,5)),n)
    fly(lambda t:(.03,-.45,.10),lambda t:(0,.03,-1.6),24,n,4,pos,shake=1,roll=lambda t:D2(-16+34*u(t))); return n
G0=9.8
def slow(f): # real time at the hit, then the dust hangs
    return 0 if f<0 else min(f,4)/30+max(0,f-4)/30*.30 if f<34 else 4/30+.30+(f-34)/30*.6
def dust(n,L):
    rg=random.Random(6); T=(.95,.74,.54)
    for i in range(80):
        a=i*2.39996; v=rg.uniform(.35,1.3); s=rg.uniform(.5,1.0); up=rg.uniform(.0,.24); c=sprite(1+i%6,T,.62,i%2); c.visible_shadow=False; c.visible_glossy=False; amt=rg.uniform(.16,.42)
        def go(t):
            x=slow(t*(n-1)-L); q=.10+1.45*v*(1-math.exp(-4.6*x)); k=max(.0001,(s*(.35+1.5*(1-math.exp(-3.2*x))))) if x>0 else .0001; return ((q*math.cos(a),q*math.sin(a),.05+up*(1-math.exp(-3*x))*1.8),None,(k,k,k*.72))
        bake(c,go,n); am=lambda f:0 if f<L else amt*math.exp(-1.5*slow(f-L))*(1 if slow(f-L)<.5 else math.exp(-1.3*(slow(f-L)-.5)))*min(1,max(0,(1.9-slow(f-L))/.6)); alpha(c,am,n)
        for f in range(-1,n+2): c.hide_render=am(f)<.004; c.keyframe_insert("hide_render",frame=f+1)
    m=mat("chip",(.33,.30,.27),.9)
    for i in range(110):
        a=rg.uniform(0,2*math.pi); v=rg.uniform(.7,3.0); up=rg.uniform(.6,2.9); s=rg.uniform(.0022,.0095)*(1 if i%6 else 1.6); bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1,radius=s); o=bpy.context.object; o["keep"]=1; o.data.materials.append(m); o.scale=(1,rg.uniform(.5,.9),rg.uniform(.22,.5)); bpy.ops.object.transform_apply(); fl=2*up/G0; w=rg.uniform(-14,14)
        def go(t):
            x=max(0,slow(t*(n-1)-L)); y=min(x,fl); q=.12+v*y+.12*v*(1-math.exp(-6*(x-y))); return ((q*math.cos(a),q*math.sin(a),max(s*.4,up*y-G0/2*y*y)),(w*y,w*.7*y,0),1 if x>0 else .0001)
        bake(o,go,n)
def screen_mix(h,second,fn,n): # the screen changes to another picture
    o=[o for o in h.children_recursive if o.data and o.data.materials and o.data.materials[0].get("e")][0]; m=o.data.materials[0]; N,l=nodes(m); t=[x for x in N if x.type=="TEX_IMAGE"][0]; e=[x for x in N if x.type=="EMISSION"][0]; q=N.new("ShaderNodeTexImage"); q.image=bpy.data.images.load(R+second); q.extension="EXTEND"; x=N.new("ShaderNodeMix"); x.data_type="RGBA"; l.new(t.outputs[0],x.inputs[6]); l.new(q.outputs[0],x.inputs[7]); l.new(x.outputs[2],e.inputs[0]); value(x.inputs[0],"default_value",fn,n); return e.inputs[1]
def settle(n,L): # down like a stone; it stays where it lands
    p,r,h=machine("s01.png",1.5,lambda t:(lambda x:108+(13*math.exp(-7*x)*math.sin(26*x) if x>0 else 0))((t*(n-1)-L)/30),n)
    def go(t):
        f=t*(n-1)-L; x=-f/30; z=.0 if f>=0 else 46*x+4*x*x; j=.010*math.exp(-9*f/30)*abs(math.sin(17*f/30)) if f>0 else 0; k=min(1,x/.42) if x>0 else 0
        return ((.10*z*.5,.52*z,.055+z+j),(D2(-300*k*k-8*k),D2(34*k),D2(14+90*k)),1)
    bake(p,go,n); return p,r,h
def gather(n,L,base,groups): # the tabs come down after it, wait in the air, and go home on the beat
    ws=pages(sum(k for _,k in groups)); i=0; home=Vector((-.03,.135,.165))
    for hit,k in groups:
        for j in range(k):
            w=ws[i]; a=D2(-78+156*((i*5)%len(ws))/max(1,len(ws)-1)); q=.42+.10*(i%4); z=.30+.105*((i*3)%6); wait=Vector((q*math.sin(a),.30+.40*math.cos(a)-.15,z)); f1=hit-7+j*1.2; i+=1
            def go(t,a=a,i=i):
                f=t*(n-1)+base; d=max(0,1-(f-L-1-.5*i)/16); fall=wait+Vector((0,0,26*d**2.2+.022*math.sin(f*.10+i))); u=max(0,min(1,(f-f1)/8)); u=u**2.4; p=fall.lerp(home,u); s=max(.0001,1-u**1.5*.97) if u<1 else .0001; return (p,(D2(84-14*u)+.10*math.sin(f*.08+i)*(1-u),.10*math.sin(f*.07+2*i)*(1-u)+2.0*d,-a*.75*(1-u)+3*d),s)
            bake(w,go,n)
            for o in w.children:
                for f in range(-1,n+2): o.hide_render=f+base>f1+8; o.keyframe_insert('hide_render',frame=f+1)
def clip_land(): # silence. Then it lands, on the drop
    a,b=[(x,y) for c,x,y in cut.shots() if c=="land"][0]; n=b-a; L=cut.LAND-a; rooftop(L); p,r,h=settle(n,L); dust(n,L); gather(n,L,0,[(cut.HITS[0]-a,5),(cut.HITS[1]-a,5),(cut.HITS[2]-a+3,4)])
    def look(t): f=t*(n-1); d=ease((f-(L-9))/9,2.2); return (.06*(1-d)*3.4,1.05*(1-d)+.05,mix(3.05,.17,d)+.10*ease((f-L-6)/20))
    def path(t):
        f=t*(n-1)-L; x=f/30; hit=math.exp(-8*x)*math.sin(38*x)*.030 if f>=0 else 0; return (.16-.0011*max(0,f),-1.18-.10*(1-math.exp(-max(0,x)*2)),.115+.012*max(0,x)+hit)
    fly(path,look,24,n,4,lambda t:(0,mix(8,-.05,ease((t*(n-1)-L+10)/9)),.1),shake=.35); return n
def clip_home(): # the last ones go home; what stays is calm
    a,b=[(x,y) for c,x,y in cut.shots() if c=="home"][0]; n=b-a; L=cut.LAND-a; H=cut.HITS[3]-a; rooftop(); p,r,h=settle(n,L); dust(n,L); gather(n,L,0,[(3,4),((3+H)//2+1,4),(H,5)])
    s=screen_mix(h,"newtab.png",lambda t:min(1,max(0,(t*(n-1)-H+1)/3)),n); s.default_value=1.5; value(s,"default_value",lambda t:1.45+1.5*math.exp(-max(0,t*(n-1)-H)/4)*(t*(n-1)>=H-1),n)
    k=lambda t:1-math.exp(-2.6*t); c=Vector((-.031,.128,.155)); fly(lambda t:tuple(Vector((.30,-.95,.17)).lerp(Vector((.03,-.43,.225)),k(t)*1.02)),lambda t:tuple(Vector((0,.05,.20)).lerp(c,k(t))),32,n,3.2,lambda t:tuple(Vector((0,.05,.12)).lerp(c,k(t*2))),shake=.3); return n
