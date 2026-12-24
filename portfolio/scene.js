// One set of cubes, drawn behind the whole page. Scrolling from one project to the next flies every
// cube from its place in one shape to its place in the next.
import * as T from 'three';
import {RoundedBoxGeometry} from './vendor/RoundedBoxGeometry.js';
import {luno,sky} from './art.js';

const N=2400,still=matchMedia('(prefers-reduced-motion:reduce)').matches;
const rnd=i=>{const v=Math.sin(i*127.1+311.7)*43758.5453;return v-Math.floor(v)}; // the same "random" on every visit
const mix=(a,b,t)=>a+(b-a)*t,clamp=v=>Math.min(1,Math.max(0,v)),ease=v=>v*v*(3-2*v);

/* ---- the shapes: lists of [x, y, z, size, colour, height] in cube units ---- */
const GLYPHS=[
"000000 000000 000011 000000 000000","000000 000000 000011 000000 000000","000000 000000 000011 000000 000000",
"111110 110011 011111 111110 011111","111111 110011 111111 111111 111111","110011 011110 110011 110011 110000",
"110011 001100 110011 110011 011110","110011 011110 110011 110011 000011","111111 110011 111111 110011 111111",
"111110 110011 011111 110011 111110","110000 000000 000000 000000 000000","110000 000000 000000 000000 000000",
"110000 000000 000000 000000 000000"];
const at=(art,i)=>art.slice(i*6,i*6+6);

function letters(){
  const out=[];
  for(let y=0;y<26;y++)for(let x=0;x<68;x++)if(GLYPHS[y>>1][x>>1]==='1')
    for(let z=0;z<3;z++)out.push([x-33.5,12.5-y,z-1,.93,'#'+at(sky,y*68+x)]);
  return out;
}
function cloud(out,cx,cy,cz,w){
  for(let x=-w;x<=w;x++)for(let y=0;y<w*.7;y++)for(let z=-2;z<=2;z++){
    const lump=.8+.35*Math.sin(x*.9+cx);
    if((x/w)**2+(y/(w*.62*lump))**2+(z/2.6)**2<1)out.push([cx+x,cy+y,cz+z,.95,y<1?'#cfe2fb':'#ffffff']);
  }
}
function moon(){ // luno's sleeping pangolin, as a shallow dome
  const out=[];
  for(let y=0;y<34;y++)for(let x=0;x<34;x++){
    const c=at(luno,y*34+x);if(c==='------')continue;
    const dx=x-16.5,dy=16.5-y,z=6*Math.sqrt(Math.max(0,1-(dx*dx+dy*dy)/300));
    out.push([dx,dy,z,.95,'#'+c],[dx,dy,z-1,.95,'#'+c]);
  }
  cloud(out,-15,-13,8,7);cloud(out,14,-16,7,6);cloud(out,17,7,-4,5);
  return out;
}
function app(){ // mova's Today screen
  const out=[],W=44,H=28,put=(x0,y0,w,h,z,c)=>{for(let y=y0;y<y0+h;y++)for(let x=x0;x<x0+w;x++)out.push([x-W/2+.5,H/2-.5-y,z,.95,c])};
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)out.push([x-W/2+.5,H/2-.5-y,0,.95,x<10?'#bdb3ee':'#ffffff']);
  put(2,2,1,1,1,'#ff6b5e');put(4,2,1,1,1,'#ffc53d');put(6,2,1,1,1,'#3fc76a');
  put(1,5,8,2,1,'#5b43d6');for(let i=0;i<4;i++)put(2,9+i*3,6-i%2,1,1,'#8a7ae0');
  put(13,3,13,2,1,'#1d1546');
  for(let i=0;i<4;i++){const y=8+i*5;put(13,y,3,3,1,i<2?'#5b43d6':'#cfc8f5');put(18,y+1,[11,8,10,7][i],1,1,'#1d1546')}
  for(const [x,y] of [[13,9],[14,10],[15,8]])out.push([x-W/2+.5,H/2-.5-y,2,.95,'#ffffff']);
  put(32,8,10,8,1,'#5b43d6');put(32,8,10,8,2,'#6f58ea');put(34,10,6,1,3,'#ffffff');put(34,13,3,1,3,'#ffd23f');
  put(32,19,10,1,1,'#cfc8f5');put(32,22,7,1,1,'#cfc8f5');put(32,25,9,1,1,'#cfc8f5');
  return out;
}
function island(){ // a small floating world
  const out=[],R=11,has=new Map(),key=(x,y,z)=>x+','+y+','+z,put=(x,y,z,c)=>has.set(key(x,y,z),[x,y,z,.95,c]);
  for(let x=-R;x<=R;x++)for(let z=-R;z<=R;z++){
    const d=Math.hypot(x,z)+Math.sin(x*.8)*.9+Math.cos(z*.9)*.9;if(d>R-.5)continue;
    const hill=Math.max(0,Math.round(3-Math.hypot(x-4,z+4)*.55)),pond=Math.hypot(x+4,z-4)<3.2,deep=Math.round((R-d)*.95+rnd(x*31+z)*1.6);
    put(x,hill,z,pond?'#3f9bff':rnd(x*7+z*13)>.5?'#6ecb4b':'#5bb53d');
    for(let y=hill-1;y>=-1-deep;y--)put(x,y,z,y>-3?(rnd(x+y*5+z*9)>.5?'#9a6a42':'#875a37'):rnd(x*3+y+z*5)>.86?'#b18cff':rnd(x+y+z*3)>.5?'#77708c':'#676080');
  }
  const tree=(tx,ty,tz,h)=>{for(let y=0;y<h;y++)put(tx,ty+y,tz,'#6b4527');
    for(let x=-3;x<=3;x++)for(let y=-1;y<=3;y++)for(let z=-3;z<=3;z++)if(Math.hypot(x,y*1.1,z)<3.1)put(tx+x,ty+h+y,tz+z,rnd(x*5+y*3+z)>.5?'#3f9f3a':'#4fb546')};
  tree(4,3,-4,5);
  for(let i=0;i<9;i++)put(-4-(i>1?1:0),-i,8-(i>1?0:0),'#6db7ff'); // the pond spills over the edge
  // only cubes that can be seen are worth drawing
  for(const v of has.values()){const [x,y,z]=v;if(![[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].every(([a,b,c])=>has.has(key(x+a,y+b,z+c))))out.push([x,y+1,z,.97,v[4]])}
  return out;
}
function hills(){ // Terrain: ground, and its diamond above it
  const out=[],G=44;
  for(let x=0;x<G;x++)for(let z=0;z<G;z++){
    const a=x-G/2+.5,b=z-G/2+.5,r=Math.hypot(a,b)/(G/2);
    const h=(7+5*Math.sin(a*.23+1)*Math.cos(b*.2)+3*Math.sin(a*.11-b*.29)+11*Math.exp(-((a-9)**2+(b+9)**2)/50)+7*Math.exp(-((a+10)**2+(b-2)**2)/40))*clamp(1.6-r);
    if(r>1.02)continue;
    const tall=Math.max(1,h);
    out.push([a,tall/2-12,b,.95,h>15?'#ffffff':h>11?'#cfe3fd':h>7?'#7db1f5':h>4?'#4a8dea':'#2f6fd6',tall]);
  }
  for(let x=-5;x<=5;x++)for(let y=-5;y<=5;y++)for(let z=-5;z<=5;z++){const d=Math.abs(x)+Math.abs(y)+Math.abs(z);if(d===5||d===4)out.push([x-6,y+15,z+2,.95,'#17171c'])}
  return out;
}
function sea(){ // the end: a field of cubes that rolls
  const out=[];
  for(let x=0;x<60;x++)for(let z=0;z<40;z++)out.push([(x-29.5)*1.5,0,(z-20)*1.5,1.3,rnd(x*9+z*17)>.93?'#5cacf6':rnd(x+z*41)>.5?'#ffdf3d':'#f5c81f']);
  return out;
}

/* ---- the chapters, in the order of the page. wide/tall: how much of the screen the shape may fill ---- */
const chapters=[
  {make:letters,bg:'#ffdf3d',w:68,h:26,fill:.86,tilt:[.06,-.16],sway:.1,dust:'#ffffff',hero:1},
  {make:moon,bg:'#5cacf6',w:42,h:38,tilt:[.05,-.38],sway:.22,dust:'#ffffff'},
  {make:app,bg:'#d3caff',w:46,h:34,tilt:[.16,-.55],sway:.2,dust:'#5b43d6'},
  {make:island,bg:'#1d0f3d',w:27,h:27,tilt:[.42,.5],sway:.5,dust:'#b18cff'},
  {make:hills,bg:'#fff1cf',w:50,h:44,tilt:[.42,.6],sway:.35,dust:'#2f6fd6'},
  {make:sea,bg:'#16130a',w:64,h:0,tilt:[.3,0],sway:.03,dust:'#ffdf3d',end:1}];
const tint=new T.Color();
for(const c of chapters){
  const list=c.make(),d=c.data=new Float32Array(N*8),reach=Math.max(c.w,30);
  if(list.length>N)console.warn('shape has',list.length,'cubes, more than',N);
  // Cubes near each other in the list stay near each other in flight; spares become dust around the shape.
  const step=list.length/N;let used=0,spare=0;
  for(let i=0;i<N;i++){
    const k=Math.floor(i*step),fresh=i===0||k!==Math.floor((i-1)*step)||step>=1;
    let v;
    if(fresh&&used<list.length){v=list[k];used++}
    else{const show=spare++<220;v=[(rnd(i)-.5)*reach*1.15,(rnd(i+.3)-.5)*reach*1.1,(rnd(i+.6)-.5)*reach*.9,show?.12+rnd(i+.9)**4*.6:0,c.dust]} // a few float about, the rest wait unseen
    tint.set(v[4]);d.set([v[0],v[1],v[2],v[3],v[5]||v[3],tint.r,tint.g,tint.b],i*8);
  }
  c.color=new T.Color(c.bg);
}

/* ---- the stage ---- */
export function start(canvas,gaps){
  const gl=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
  gl.shadowMap.enabled=true;gl.shadowMap.type=T.PCFSoftShadowMap;
  const scene=new T.Scene(),cam=new T.PerspectiveCamera(32,1,1,200);cam.position.z=30;
  scene.background=new T.Color(chapters[0].bg);scene.fog=new T.Fog(chapters[0].bg,34,62);
  // soft light from all round, painted as a small room
  {const room=new T.Scene(),wall=(c,x,y,z,s)=>{const m=new T.Mesh(new T.BoxGeometry(s,s,s),new T.MeshBasicMaterial({color:c}));m.position.set(x,y,z);room.add(m)};
   room.background=new T.Color('#8f97a8');wall('#ffffff',0,14,2,16);wall('#ffffff',-14,3,8,10);wall('#4a5068',0,-14,0,16);
   const p=new T.PMREMGenerator(gl);scene.environment=p.fromScene(room,.04).texture;p.dispose()}
  const sun=new T.DirectionalLight('#fff4e0',2.4);sun.position.set(-9,14,18);sun.castShadow=true;
  sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-20,right:20,top:16,bottom:-16,near:1,far:60});
  sun.shadow.bias=-.0006;sun.shadow.normalBias=.03;scene.add(sun);
  const wall=new T.Mesh(new T.PlaneGeometry(160,100),new T.ShadowMaterial({opacity:.16}));wall.position.z=-7;wall.receiveShadow=true;scene.add(wall);
  const group=new T.Group();scene.add(group);
  const mesh=new T.InstancedMesh(new RoundedBoxGeometry(1,1,1,1,.09),new T.MeshStandardMaterial({roughness:.38,metalness:.05,envMapIntensity:.75}),N);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);mesh.instanceColor=new T.InstancedBufferAttribute(new Float32Array(N*3),3);
  mesh.castShadow=mesh.receiveShadow=true;mesh.frustumCulled=false;group.add(mesh);
  const M=mesh.instanceMatrix.array,C=mesh.instanceColor.array;

  let W=0,H=0,viewH=2*30*Math.tan(16*Math.PI/180);
  const pose=c=>{ // where a chapter's shape sits, and how large
    const viewW=viewH*W/H,tall=W/H<1,small=W<=760;
    if(c.end){const left=(document.documentElement.scrollHeight-innerHeight-scrollY)/innerHeight;return{s:Math.max(viewW,16)/40,x:0,y:-viewH*(.44+Math.min(1.1,Math.max(0,left)))}} // comes up with the end of the page
    if(c.hero){const s=Math.min(viewW*c.fill/c.w,viewH*.46/c.h);return{s,x:0,y:viewH*(tall?.24:.17)}}
    if(small||tall){const s=Math.min(viewW*.8/c.w,viewH*.4/c.h);return{s,x:0,y:viewH*.22}}
    return{s:Math.min(viewW*.42/c.w,viewH*.68/c.h),x:viewW*.23,y:0};
  };
  const size=()=>{
    W=innerWidth;H=canvas.clientHeight||innerHeight;gl.setPixelRatio(Math.min(W<760?1.5:1.75,devicePixelRatio||1));gl.setSize(W,H,false);
    cam.aspect=W/H;cam.updateProjectionMatrix();
  };
  // How far through the journey we are: 2.4 is 40% of the way from chapter 2 to chapter 3.
  const place=()=>{
    let p=0;const h=innerHeight;
    for(const g of gaps){const b=g.getBoundingClientRect(),a=h*.75-b.top,l=b.height+h*.1;p+=clamp(a/l)}
    return p;
  };
  const mouse={x:0,y:0,sx:0,sy:0,on:0},ray=new T.Raycaster(),plane=new T.Plane(),hit=new T.Vector3(),nrm=new T.Vector3(),org=new T.Vector3();
  addEventListener('pointermove',e=>{if(e.pointerType==='touch')return;mouse.x=e.clientX/innerWidth*2-1;mouse.y=1-e.clientY/innerHeight*2;mouse.on=1},{passive:true});
  document.documentElement.addEventListener('pointerleave',()=>{mouse.on=0});

  let at=place(),last=0,born=0,push=0,raf=0;
  const frame=t=>{
    raf=0;const s=t/1000,dt=Math.min(.1,s-last||.016);last=s;born||=s;
    const goal=place();at=still?Math.round(goal):at+(goal-at)*(1-Math.exp(-dt*7));if(Math.abs(goal-at)<.0004)at=goal;
    const i=Math.min(chapters.length-2,Math.floor(at)),p=at-i,A=chapters[i],B=chapters[i+1],a=pose(A),b=pose(B),q=ease(p);
    const time=still?0:s,intro=still?1:clamp((s-born)/2.2);
    mouse.sx+=(mouse.x*mouse.on-mouse.sx)*(1-Math.exp(-dt*4));mouse.sy+=(mouse.y*mouse.on-mouse.sy)*(1-Math.exp(-dt*4));
    scene.background.copy(A.color).lerp(B.color,ease(clamp((p-.2)/.6)));scene.fog.color.copy(scene.background);
    group.position.set(mix(a.x,b.x,q),mix(a.y,b.y,q)+(still?0:Math.sin(time*.7)*.12),0);group.scale.setScalar(mix(a.s,b.s,q));
    const sway=mix(A.sway,B.sway,q);
    group.rotation.set(mix(A.tilt[0],B.tilt[0],q)-mouse.sy*.12,mix(A.tilt[1],B.tilt[1],q)+Math.sin(time*.35)*sway+mouse.sx*.22+(A.hero?0:Math.sin(p*Math.PI)*.6),0);
    wall.position.z=mix(A.hero?-3.2:-7,B.hero?-3.2:-7,q);group.updateMatrixWorld();
    // the pointer pushes cubes aside
    push+=((mouse.on&&!still?1:0)-push)*(1-Math.exp(-dt*5));
    ray.setFromCamera(mouse,cam);nrm.set(0,0,1).applyQuaternion(group.quaternion);plane.setFromNormalAndCoplanarPoint(nrm,org.copy(group.position));
    const touch=push>.01&&ray.ray.intersectPlane(plane,hit);if(touch)group.worldToLocal(hit);
    const roll=mix(A.end?1:0,B.end?1:0,q),reach=2.2/group.scale.x;
    for(let n=0,u=0,m=0,c=0;n<N;n++,u+=8,m+=16,c+=3){
      const da=A.data,db=B.data,r1=rnd1[n],r2=rnd2[n],r3=rnd3[n];
      const e=ease(clamp(p*1.7-r1*.7)),f=Math.sin(e*Math.PI),come=1-(1-clamp(intro*1.6-r2*.6))**3,away=(1-come)*30;
      let x=mix(da[u],db[u],e)+(r2-.5)*(f*34+away*2),y=mix(da[u+1],db[u+1],e)+(r3-.5)*(f*22+away*2),z=mix(da[u+2],db[u+2],e)+(r1-.35)*(f*26+away);
      let w=mix(da[u+3],db[u+3],e),h=mix(da[u+4],db[u+4],e);
      if(roll)y+=roll*(Math.sin(x*.13+time*.9)*1.8+Math.cos(z*.17+time*.6)*1.8);
      if(touch){const ox=x-hit.x,oy=y-hit.y,d=Math.hypot(ox,oy)||.01,k=Math.max(0,1-d/reach)*push;if(k){x+=ox/d*k*reach*.45;y+=oy/d*k*reach*.45;z+=k*reach*(.3+r1)}}
      const turn=(f+(1-come))*(r1-.5)*7,co=Math.cos(turn),si=Math.sin(turn);
      M[m]=w*co;M[m+1]=w*si;M[m+2]=0;M[m+4]=-h*si;M[m+5]=h*co;M[m+6]=0;M[m+10]=w;M[m+12]=x;M[m+13]=y;M[m+14]=z;M[m+15]=1;
      C[c]=mix(da[u+5],db[u+5],e);C[c+1]=mix(da[u+6],db[u+6],e);C[c+2]=mix(da[u+7],db[u+7],e);
    }
    mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true;
    gl.render(scene,cam);
    if(!still)go();
  };
  const go=()=>{if(!raf&&!document.hidden)raf=requestAnimationFrame(frame)};
  addEventListener('resize',()=>{size();go()});document.addEventListener('visibilitychange',go);if(still)addEventListener('scroll',go,{passive:true});
  size();go();
}
const rnd1=Float32Array.from({length:N},(_,i)=>rnd(i*1.7)),rnd2=Float32Array.from({length:N},(_,i)=>rnd(i*2.3+9)),rnd3=Float32Array.from({length:N},(_,i)=>rnd(i*3.1+5));
