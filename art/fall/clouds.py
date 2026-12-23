# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Real clouds, one picture each with a clear background: a volume lit by the sun, in Cycles.
blender -b --python clouds.py -- ASSETS/clouds 1024 28 1,2,3,4,5,6"""
import bpy,sys,os,math,numpy as np
try: import openvdb as vdb
except ImportError: import pyopenvdb as vdb
from mathutils import Vector
a=sys.argv[sys.argv.index("--")+1:]; OUT,SIZE,SAM=a[0],int(a[1]),int(a[2])
for seed in map(int,a[3].split(",")):
    bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; r=sc.render; r.engine="CYCLES"; r.resolution_x=SIZE; r.resolution_y=round(SIZE*.62); r.film_transparent=True; r.image_settings.file_format="PNG"; r.image_settings.color_mode="RGBA"; sc.view_settings.view_transform="Standard"
    c=sc.cycles; c.samples=SAM; c.use_denoising=True; c.volume_bounces=9; c.max_bounces=10; c.volume_step_rate=1.6
    w=bpy.data.worlds.new("w"); sc.world=w; w.use_nodes=True; b=w.node_tree.nodes["Background"]; b.inputs[0].default_value=(.46,.60,.95,1); b.inputs[1].default_value=.85
    l=bpy.data.lights.new("sun","SUN"); l.energy=9; l.angle=.03; l.color=(1,.80,.58); o=bpy.data.objects.new("sun",l); sc.collection.objects.link(o); o.rotation_mode="QUATERNION"; o.rotation_quaternion=Vector((-.86,.30,.42)).to_track_quat("Z","Y")
    # the shape: many balls of mist on a flat base, their skin broken up by noise at every size
    rg=np.random.default_rng(seed); G=(300,130,170); ext=np.array([4.6,2.0,2.6]); ax=[np.linspace(-e/2,e/2,k) for e,k in zip(ext,G)]; X,Y,Z=np.meshgrid(*ax,indexing="ij"); D=np.full(G,-9.)
    wide=rg.uniform(1.2,1.7)
    for k in range(48):
        x=rg.uniform(-1,1); h=.25+.75*(1-x*x)**.8; rad=rg.uniform(.20,.44)*(.55+.5*h); c0=(x*wide,rg.uniform(-.35,.35),-.62+rad*.8+rg.uniform(0,.95)*h)
        D=np.maximum(D,1-np.sqrt((X-c0[0])**2+(Y-c0[1])**2+(Z-c0[2])**2)/rad)
    def fbm(lo): # noise with detail below the size lo
        f=np.sqrt(sum(np.square(q) for q in np.meshgrid(*[np.fft.fftfreq(k,e/k) for k,e in zip(G,ext)],indexing="ij"))); F=np.fft.fftn(rg.standard_normal(G))*(f>1/lo)/np.maximum(f,1/lo)**2.35; v=np.fft.ifftn(F).real; return v/v.std()
    D=D-.24*np.abs(fbm(.9))-.16*np.abs(fbm(.32))+.24; D-=np.maximum(0,(-.50-Z))*3.2; D=(np.clip(D*2.4,0,1)**1.3).astype(np.float32); D[[0,-1]]=0; D[:,[0,-1]]=0; D[:,:,[0,-1]]=0
    g=vdb.FloatGrid(); g.copyFromArray(D); g.name="density"; g.transform=vdb.createLinearTransform([[ext[0]/G[0],0,0,0],[0,ext[1]/G[1],0,0],[0,0,ext[2]/G[2],0],[-ext[0]/2,-ext[1]/2,-ext[2]/2,1]]); vdb.write(f"{OUT}/{seed}.vdb",grids=[g])
    bpy.ops.object.volume_import(filepath=os.path.abspath(f"{OUT}/{seed}.vdb")); q=bpy.context.object; q.location=(0,0,0); q.rotation_euler=(0,0,0)
    m=bpy.data.materials.new("c"); m.use_nodes=True; N,L=m.node_tree.nodes,m.node_tree.links; N.clear(); out=N.new("ShaderNodeOutputMaterial"); v=N.new("ShaderNodeVolumePrincipled"); v.inputs["Color"].default_value=(1,1,1,1); v.inputs["Anisotropy"].default_value=.45; v.inputs["Density"].default_value=30; L.new(v.outputs[0],out.inputs["Volume"]); q.data.materials.append(m)
    cd=bpy.data.cameras.new("c"); cd.type="ORTHO"; cd.ortho_scale=4.7; co=bpy.data.objects.new("c",cd); sc.collection.objects.link(co); co.location=(0,-9,.15); co.rotation_euler=(math.radians(90),0,0); sc.camera=co
    r.filepath=f"{OUT}/{seed}.png"; bpy.ops.render.render(write_still=True)
