// The things in the scene, one for each part of the page. Each returns {group, w, h, move(time, near)}:
// w and h are its size, and near runs from 0 (far off) to 1 (in place).
import * as T from 'three';
import {RoundedBoxGeometry} from './vendor/RoundedBoxGeometry.js';

const rnd=i=>{const v=Math.sin(i*127.1+311.7)*43758.5453;return v-Math.floor(v)}; // the same "random" on every visit
const glossy=(color,o={})=>new T.MeshPhysicalMaterial({color,roughness:.26,clearcoat:1,clearcoatRoughness:.12,...o});
const slab=(w,h,d,r,color,o)=>{const s=new T.Shape(),x=-w/2,y=-h/2;s.moveTo(x+r,y);s.absarc(x+w-r,y+r,r,-Math.PI/2,0);s.absarc(x+w-r,y+h-r,r,0,Math.PI/2);s.absarc(x+r,y+h-r,r,Math.PI/2,Math.PI);s.absarc(x+r,y+r,r,Math.PI,Math.PI*1.5);
  return new T.Mesh(new T.ExtrudeGeometry(s,{depth:d,bevelSize:.05,bevelThickness:.05,bevelSegments:4,curveSegments:14}),glossy(color,o))};
const at=(g,m,x=0,y=0,z=0)=>{m.position.set(x,y,z);m.traverse(n=>{n.castShadow=n.receiveShadow=true});g.add(m);return m};
const tube=(pts,r,color,closed=false)=>new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(p[0],p[1],p[2]||0)),closed,'catmullrom',.02),80,r,16,closed),glossy(color));
const add=(g,geo,mat,x=0,y=0,z=0)=>{const m=new T.Mesh(geo,mat);m.position.set(x,y,z);m.castShadow=m.receiveShadow=true;g.add(m);return m};

/* ---- the handle, in chrome that reflects the sky ---- */
export function letters(sky){
  const group=new T.Group(),r=.66,R=1.7,mat=new T.MeshPhysicalMaterial({metalness:1,roughness:.045,envMap:sky,envMapIntensity:1.15,iridescence:.35,iridescenceIOR:1.5});
  const bar=(g,x1,y1,x2,y2)=>{const l=Math.hypot(x2-x1,y2-y1),m=add(g,new T.CapsuleGeometry(r,l,20,48),mat,(x1+x2)/2,(y1+y2)/2);m.rotation.z=Math.atan2(y2-y1,x2-x1)-Math.PI/2};
  const ring=(g,rad,arc=Math.PI*2,y=0)=>add(g,new T.TorusGeometry(rad,r,36,110,arc),mat,0,y);
  const make={
    p:g=>{ring(g,R);bar(g,-R,1.5,-R,-4.1)},
    x:g=>{bar(g,-1.35,R,1.35,-R);bar(g,1.35,R,-1.35,-R)},
    d:g=>{ring(g,R);bar(g,R,-1.5,R,4.3)},
    n:g=>{ring(g,1.5,Math.PI,.2);bar(g,-1.5,R,-1.5,-R);bar(g,1.5,.2,1.5,-R)},
    s:g=>{const c=new T.CatmullRomCurve3([[1.35,1.05],[.7,1.62],[-.35,1.72],[-1.25,1.2],[-1.05,.42],[0,.02],[1.05,-.4],[1.28,-1.2],[.35,-1.72],[-.7,-1.62],[-1.38,-1.05]].map(([x,y])=>new T.Vector3(x,y,0)));
      add(g,new T.TubeGeometry(c,120,r,36),mat);for(const e of [0,1]){const v=c.getPoint(e);add(g,new T.SphereGeometry(r,36,24),mat,v.x,v.y)}}};
  const all=[['p',-9.9],['x',-5.1],['d',-.1],['n',5],['s',9.7]].map(([k,x])=>{const g=new T.Group();make[k](g);g.position.x=x;group.add(g);return g});
  return{group,w:24.5,h:10,move(t,near){all.forEach((g,i)=>{const late=Math.min(1,Math.max(0,near*1.8-i*.2)),e=1-(1-late)**4;
    g.position.y=Math.sin(t*.8+i*.9)*.16-(1-e)*9;g.position.z=(1-e)*-14;g.rotation.set(Math.sin(t*.6+i)*.07+(1-e)*1.6,Math.sin(t*.5+i*1.3)*.16+(1-e)*2.2,Math.sin(t*.7+i*2)*.025)})}};
}

/* ---- who I am: a chrome p with a small piece of each project going round it ---- */
export function orbit(sky,face){
  const group=new T.Group(),core=new T.Group(),chrome=new T.MeshPhysicalMaterial({metalness:1,roughness:.045,envMap:sky,envMapIntensity:1.15,iridescence:.35,iridescenceIOR:1.5});
  add(core,new T.TorusGeometry(1.9,.78,40,120),chrome,.35,.9);add(core,new T.CapsuleGeometry(.78,5.9,20,48),chrome,-1.55,-.7);group.add(core);
  const smooth=(color,o={})=>new T.MeshPhysicalMaterial({color,roughness:.25,clearcoat:1,clearcoatRoughness:.12,...o}),path=new T.MeshBasicMaterial({color:'#fff',transparent:true,opacity:.5});
  const ball=new T.SphereGeometry(1.25,64,48),uv=ball.attributes.uv,p=ball.attributes.position;for(let i=0;i<p.count;i++)uv.setXY(i,p.getX(i)/2.58+.5,p.getY(i)/2.58+.5);
  const tile=new T.Group();add(tile,new RoundedBoxGeometry(1.9,1.9,.6,6,.28),smooth('#5b43d6'));add(tile,new T.TubeGeometry(new T.CatmullRomCurve3([[-.52,.02],[-.14,-.36],[.56,.4]].map(([x,y])=>new T.Vector3(x,y,.34)),false,'catmullrom',.02),40,.12,12),smooth('#ffffff'));
  const grass=new T.Group();add(grass,new RoundedBoxGeometry(1.7,1.15,1.7,3,.08),new T.MeshStandardMaterial({color:'#8d5f3a',roughness:.8}),0,-.28);add(grass,new RoundedBoxGeometry(1.76,.6,1.76,3,.08),new T.MeshStandardMaterial({color:'#66c144',roughness:.7}),0,.56);
  const gem=new T.Group();add(gem,new T.OctahedronGeometry(1.25),new T.MeshPhysicalMaterial({color:'#101014',metalness:.6,roughness:.06,envMap:sky,envMapIntensity:1.3,flatShading:true,clearcoat:1}));
  const moonlet=new T.Group();add(moonlet,ball,smooth('#fff',{map:face,roughness:.42}));
  const rings=[[5.1,.42,.12],[7.2,.3,-.2]].map(([r,a,b])=>{const g=new T.Group();g.rotation.set(a,0,b);const l=new T.Mesh(new T.TorusGeometry(r,.028,8,200),path);l.rotation.x=Math.PI/2;g.add(l);group.add(g);return{g,r}});
  const all=[[moonlet,0,.3],[tile,0,3.4],[grass,1,1.7],[gem,1,4.6]];all.forEach(([o,k])=>rings[k].g.add(o));
  return{group,w:17,h:11,move(t,near){core.position.y=Math.sin(t*.8)*.18;core.rotation.set(Math.sin(t*.5)*.06,Math.sin(t*.45)*.35,Math.sin(t*.6)*.03);
    all.forEach(([o,k,a],i)=>{const q=a+t*(k?-.2:.3)-(1-near)*3,r=rings[k].r*(.4+near*.6);o.position.set(Math.cos(q)*r,Math.sin(t*.9+i)*.12,Math.sin(q)*r);
      if(o===tile||o===moonlet)o.rotation.set(-rings[k].g.rotation.x+Math.sin(t*.7+i)*.12,Math.sin(t*.6+i)*.3,0);else o.rotation.set(.2,t*.5+i,.1)})}};
}

/* ---- luno: its sleeping pangolin on a moon, in the clouds ---- */
export function moon(face,sky){
  const group=new T.Group(),geo=new T.SphereGeometry(5,96,64),p=geo.attributes.position,uv=geo.attributes.uv;
  for(let i=0;i<p.count;i++)uv.setXY(i,p.getX(i)/10.3+.5,p.getY(i)/10.3+.5);
  const ball=add(group,geo,new T.MeshPhysicalMaterial({map:face,roughness:.42,clearcoat:1,clearcoatRoughness:.12,envMapIntensity:.7}));
  const soft=new T.MeshStandardMaterial({color:'#fff',roughness:1,emissive:'#bcd9ff',emissiveIntensity:.28}),puff=new T.SphereGeometry(1,32,24);
  const clouds=[[-4.6,-3.5,3.6,1.15],[4.8,-3.9,2.6,1.3],[5.6,2.6,-3.4,.9],[-6.2,1.7,-4,.75]].map(([x,y,z,s],c)=>{
    const g=new T.Group();for(let i=0;i<11;i++){const a=i/10*2-1,m=add(g,puff,soft,a*2.5,(1-a*a)*.55*rnd(i+c*9),(rnd(i*3+c)-.5)*1.1);m.scale.setScalar((.5+(1-a*a)*.62+rnd(i+c*5)*.2))}
    g.position.set(x,y,z);g.scale.setScalar(s);group.add(g);return{g,x}});
  return{group,w:17.5,h:12,move(t,near){ball.rotation.set(Math.sin(t*.4)*.05,Math.sin(t*.33)*.16-(1-near)*2.4,Math.sin(t*.5)*.03);
    clouds.forEach((c,i)=>c.g.position.x=c.x+Math.sin(t*.22+i*2)*.55+(1-near)*(c.x>0?9:-9))}};
}

/* ---- mova: the Today screen, with its pieces lifted off the glass ---- */
export function panels(shot){
  const group=new T.Group();
  const parts=[],put=(m,x,y,z,k)=>{m.position.set(x,y,z);m.traverse(n=>{n.castShadow=n.receiveShadow=true});group.add(m);parts.push({m,x,y,z,k});return m};
  const screen=put(slab(14.6,9.3,.32,.45,'#ffffff'),0,0,0,0),pic=new T.Mesh(new T.PlaneGeometry(14.2,8.875),new T.MeshBasicMaterial({map:shot}));pic.position.z=.38;screen.add(pic);
  const line=(g,w,x,y,z,c)=>{const m=slab(w,.26,.05,.12,c);m.position.set(x,y,z);g.add(m)};
  const tick=(g,z,s,c)=>{const m=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3([[-.5,.02],[-.14,-.36],[.56,.4]].map(([x,y])=>new T.Vector3(x*s,y*s,0)),false,'catmullrom',.02),40,.11*s,12),new T.MeshStandardMaterial({color:c,roughness:.3}));m.position.z=z;g.add(m)};
  const done=put(slab(2.5,2.5,.5,.6,'#5b43d6'),-7,3.9,2,1);tick(done,.62,1.25,'#ffffff');
  const focus=put(slab(4.8,2.7,.34,.4,'#6f58ea'),6.6,-3.4,2.6,2);line(focus,2.6,-.75,.65,.36,'#ffffff');line(focus,1.7,-1.2,.1,.36,'#b9adf5');line(focus,1.1,1.4,-.72,.36,'#ffd23f');
  const task=put(slab(5.2,1.25,.3,.35,'#ffffff'),-5.6,-4.3,3.1,3);{const b=slab(.62,.62,.08,.18,'#5b43d6');b.position.set(-1.95,0,.33);task.add(b);tick(b,.14,.42,'#fff');line(task,2.9,.35,0,.32,'#1d1546')}
  const time=put(new T.Group(),6.9,3.6,2.1,4);{const base=new T.Mesh(new T.TorusGeometry(1.35,.27,24,90),new T.MeshPhysicalMaterial({color:'#ffffff',roughness:.3,clearcoat:1})),arc=new T.Mesh(new T.TorusGeometry(1.35,.31,24,90,4.3),new T.MeshPhysicalMaterial({color:'#ff8a5c',roughness:.25,clearcoat:1}));time.add(base,arc);time.traverse(n=>{n.castShadow=true})}
  return{group,w:18.5,h:12.5,move(t,near){for(const q of parts){const k=q.k,e=k?Math.max(0,near*1.6-.6):1;q.m.position.set(q.x*(k?.75+e*.25:1),q.y+Math.sin(t*.8+k*1.7)*(k?.2:.06),q.z*e+(k?.35:0));q.m.rotation.set(Math.sin(t*.6+k)*(k?.07:0),Math.sin(t*.5+k*2)*(k?.12:0),k===4?-t*.35:Math.sin(t*.7+k)*(k?.04:0))}}};
}

/* ---- horizon mods: a small floating world. This one is made of cubes because the game is ---- */
export function island(){
  const R=11,has=new Map(),key=(x,y,z)=>x+','+y+','+z,put=(x,y,z,c)=>has.set(key(x,y,z),[x,y,z,c]),group=new T.Group(),world=new T.Group();group.add(world);
  for(let x=-R;x<=R;x++)for(let z=-R;z<=R;z++){
    const d=Math.hypot(x,z)+Math.sin(x*.8)*.9+Math.cos(z*.9)*.9;if(d>R-.5)continue;
    const hill=Math.max(0,Math.round(3-Math.hypot(x-4,z+4)*.55)),pond=Math.hypot(x+4,z-4)<3.2,deep=Math.round((R-d)*.95+rnd(x*31+z)*1.6);
    put(x,hill,z,pond?'#3f9bff':rnd(x*7+z*13)>.5?'#6ecb4b':'#5bb53d');
    for(let y=hill-1;y>=-1-deep;y--)put(x,y,z,y>-3?(rnd(x+y*5+z*9)>.5?'#9a6a42':'#875a37'):rnd(x+y+z*3)>.5?'#77708c':'#676080');
  }
  const tree=(tx,ty,tz,h,s)=>{for(let y=0;y<h;y++)put(tx,ty+y,tz,'#6b4527');for(let x=-3;x<=3;x++)for(let y=-1;y<=3;y++)for(let z=-3;z<=3;z++)if(Math.hypot(x,y*1.1,z)<s)put(tx+x,ty+h+y,tz+z,rnd(x*5+y*3+z)>.5?'#3f9f3a':'#4fb546')};
  tree(4,3,-4,5,3.1);tree(-6,1,-4,3,2.1);
  for(let i=0;i<9;i++)put(-4-(i>1?1:0),-i,8,'#6db7ff'); // the pond spills over the edge
  const seen=[...has.values()].filter(([x,y,z])=>![[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].every(([a,b,c])=>has.has(key(x+a,y+b,z+c))));
  const m=new T.InstancedMesh(new RoundedBoxGeometry(1,1,1,1,.05),new T.MeshStandardMaterial({roughness:.6}),seen.length),at=new T.Matrix4(),c=new T.Color();
  seen.forEach(([x,y,z,col],i)=>{m.setMatrixAt(i,at.makeTranslation(x,y+1,z));m.setColorAt(i,c.set(col))});m.castShadow=m.receiveShadow=true;m.frustumCulled=false;world.add(m);
  const gem=new T.MeshPhysicalMaterial({color:'#a77bff',emissive:'#5a22d8',emissiveIntensity:.7,roughness:.08,flatShading:true,clearcoat:1}),gems=Array.from({length:9},(_,i)=>{const g=add(group,new T.OctahedronGeometry(.55+rnd(i)*.8),gem);g.scale.y=1.7;return g});
  return{group,w:26,h:26,move(t,near){world.rotation.y=t*.09-(1-near)*3;gems.forEach((g,i)=>{const a=i/9*Math.PI*2+t*.16,r=14.5+rnd(i+4)*3;g.position.set(Math.cos(a)*r,Math.sin(t*.7+i)*.9+(rnd(i+7)-.55)*13,Math.sin(a)*r);g.rotation.y=t*.6+i})}};
}

/* ---- Terrain: living contour lines, and its diamond ---- */
export function hills(sky){
  const group=new T.Group(),uni={t:{value:0},rise:{value:1},ink:{value:0}};
  const disc=new T.PlaneGeometry(20,20,190,190);disc.rotateX(-Math.PI/2);
  const land=new T.Mesh(disc,new T.ShaderMaterial({uniforms:uni,side:T.DoubleSide,vertexShader:`
    uniform float t,rise;varying float h;varying vec3 v;varying vec2 q;
    float hill(vec2 p){float a=sin(p.x*.55+t*.16)*cos(p.y*.5-t*.12)*1.1+sin(p.x*.28-p.y*.62+t*.1)*.9+sin(p.x*1.3+p.y*.9)*.22;
      a+=3.6*exp(-dot(p-vec2(3.4,-3.),p-vec2(3.4,-3.))/7.)+2.3*exp(-dot(p-vec2(-3.6,.6),p-vec2(-3.6,.6))/5.);return max(0.,a+1.3)*smoothstep(10.,5.5,length(p))*rise;}
    void main(){q=position.xz;h=hill(q);vec4 m=modelViewMatrix*vec4(position.x,h,position.z,1.);v=m.xyz;gl_Position=projectionMatrix*m;}`,fragmentShader:`
    uniform float ink;varying float h;varying vec3 v;varying vec2 q;
    void main(){float r=length(q);if(r>9.9)discard;
      vec3 n=normalize(cross(dFdx(v),dFdy(v)));if(n.z<0.)n=-n;
      if(ink>.5){gl_FragColor=vec4(n.xy*.12+.5,mod(floor(h*3.2+.5),2.)*.75+.25,1.-min(.8,-v.z/60.));return;}
      float light=.62+.5*max(0.,dot(n,normalize(vec3(-.45,.75,.5))));
      vec3 c=mix(vec3(.03,.16,.62),vec3(.09,.36,.9),smoothstep(0.,1.6,h));c=mix(c,vec3(.45,.72,1.),smoothstep(1.4,3.,h));c=mix(c,vec3(1.),smoothstep(3.,4.6,h));
      float k=h*3.2,w=fwidth(k),line=1.-smoothstep(w*.7,w*1.7,abs(fract(k-.5)-.5));
      c=mix(c*light,vec3(1.),line*.75*(1.-smoothstep(3.,4.4,h))*(1.-smoothstep(.4,1.2,w)));c=mix(c,vec3(.05,.2,.6),line*.55*smoothstep(3.,4.4,h));
      gl_FragColor=vec4(c,1.);}`}));
  land.userData.own=uni.ink;group.add(land);
  const gem=add(group,new T.OctahedronGeometry(1.9),new T.MeshPhysicalMaterial({color:'#101014',metalness:.6,roughness:.06,envMap:sky,envMapIntensity:1.3,flatShading:true,clearcoat:1}));
  const halo=add(group,new T.TorusGeometry(3,.05,12,120),new T.MeshStandardMaterial({color:'#17171c',roughness:.3}));
  return{group,w:20,h:14,move(t,near){uni.t.value=t;uni.rise.value=near*near;gem.position.set(-1.2,7.4+Math.sin(t*.9)*.3+(1-near)*8,0);gem.rotation.y=t*.45;halo.position.copy(gem.position);halo.rotation.set(1.35+Math.sin(t*.5)*.15,Math.sin(t*.4)*.2,0);land.rotation.y=t*.05}};
}

/* ---- the end: a black hole. Light is followed step by step as it bends round it ---- */
export function hole(){
  const group=new T.Group(),uni={t:{value:0}};
  const m=new T.Mesh(new T.PlaneGeometry(30,15),new T.ShaderMaterial({uniforms:uni,transparent:true,depthWrite:false,vertexShader:`varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`
    uniform float t;varying vec2 p;
    float hash(vec2 a){return fract(sin(dot(a,vec2(41.3,289.1)))*43758.5);}
    float noise(vec2 a){vec2 i=floor(a),f=fract(a);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
    vec4 disc(vec3 a){float r=length(a.xz);if(r<2.7||r>12.)return vec4(0.);
      float g=atan(a.z,a.x),s=t*1.5/pow(r,.8);
      vec2 u=vec2(cos(g+s),sin(g+s));
      float n=noise(vec2(r*3.6,0.)+u*1.6)*.55+noise(vec2(r*9.,4.)+u*2.4)*.45;
      float d=smoothstep(2.7,3.3,r)*smoothstep(12.,4.5,r)*(.25+1.15*n);
      vec3 c=mix(vec3(1.,.93,.7),vec3(1.,.55,.06),smoothstep(3.,7.,r));c=mix(c,vec3(.55,.12,.01),smoothstep(6.,12.,r));
      float side=1.-.55*a.x/r;return vec4(c*d*side*2.1,clamp(d*1.1,0.,1.));}
    void main(){
      float tip=.17;vec3 o=vec3(p.x,p.y*cos(tip),p.y*-sin(tip))+vec3(0.,sin(tip),cos(tip))*16.,d=-vec3(0.,sin(tip),cos(tip));
      vec3 hv=cross(o,d);float h2=dot(hv,hv);vec3 col=vec3(0.);float a=0.;
      for(int i=0;i<90;i++){float r=length(o);if(r<1.){a=1.;break;}if(r>19.&&dot(o,d)>0.)break;
        float s=clamp(r*.13,.07,1.1);vec3 e=o+d*s;
        if(o.y*e.y<0.){vec4 k=disc(mix(o,e,o.y/(o.y-e.y)));col+=(1.-a)*k.rgb;a+=(1.-a)*k.a;if(a>.98)break;}
        d+=-1.5*h2*e/pow(dot(e,e),2.5)*s;o=e;}
      float free=1.-step(length(o),1.001);float edge=smoothstep(15.,11.,abs(p.x))*smoothstep(7.5,5.5,abs(p.y));
      col+=vec3(1.,.5,.08)*.05*exp(-length(p*vec2(.6,1.))*.35)*free;
      gl_FragColor=vec4(col*edge,a*edge);}`}));
  m.material.blending=T.CustomBlending;m.material.blendSrc=T.OneFactor;m.material.blendDst=T.OneMinusSrcAlphaFactor;
  m.userData.skip=true;group.add(m);return{group,w:22,h:11,move(t){uni.t.value=t}};
}

/* ---- Sealpad: a lock with messages nobody else can read ---- */
export function lock(sky){
  const group=new T.Group(),body=new T.Group(),steel=new T.MeshPhysicalMaterial({metalness:1,roughness:.08,envMap:sky,envMapIntensity:1.1});
  add(body,new RoundedBoxGeometry(7.4,5.8,2.6,8,.7),glossy('#19b8a6'),0,-1.6);
  add(body,new T.CylinderGeometry(.75,.75,.3,40).rotateX(Math.PI/2),glossy('#0a3b38'),0,-1.1,1.3);add(body,new RoundedBoxGeometry(.55,1.7,.3,3,.1),glossy('#0a3b38'),0,-2.2,1.3);group.add(body);
  const bow=new T.Group();add(bow,new T.TorusGeometry(2.25,.55,28,70,Math.PI),steel,0,2.7);for(const x of [-2.25,2.25])add(bow,new T.CylinderGeometry(.55,.55,2.4,32),steel,x,1.5);body.add(bow);
  const notes=[[-6.6,2.6,1,'#ffffff',-1],[6.7,.4,1.6,'#ffd23f',1],[-6.3,-3.4,2,'#8ee6da',-1]].map(([x,y,z,c,side],i)=>{const g=new T.Group();at(g,slab(4,1.9,.35,.7,c));const tail=new T.Mesh(new T.ConeGeometry(.45,1,3),glossy(c));tail.scale.z=.35;tail.rotation.z=Math.PI;at(g,tail,side*-1.1,-1.35,.18);
    for(let k=0;k<6;k++)at(g,new T.Mesh(new T.SphereGeometry(.17,16,12),glossy('#0a3b38')),-1.25+k*.5,0,.45);group.add(g);return{g,x,y,z,i}});
  return{group,w:18,h:11,move(t,near){bow.position.y=(1-near)*2.4;body.rotation.y=Math.sin(t*.45)*.22;notes.forEach(n=>{n.g.position.set(n.x,n.y+Math.sin(t*.8+n.i*2)*.3,n.z);n.g.rotation.set(0,Math.sin(t*.5+n.i)*.2,Math.sin(t*.6+n.i)*.05)})}};
}

/* ---- Klyro: traffic going through a gate ---- */
export function gate(sky){
  const group=new T.Group(),ring=new T.Group(),steel=new T.MeshPhysicalMaterial({metalness:1,roughness:.08,envMap:sky,envMapIntensity:1.1});
  add(ring,new T.TorusGeometry(4.3,.62,32,120),steel);add(ring,new T.TorusGeometry(3.3,.13,16,120),glossy('#5b43d6'));for(let i=0;i<12;i++){const a=i/12*Math.PI*2,m=add(ring,new RoundedBoxGeometry(.5,1.1,1.5,3,.14),glossy(i%3?'#ffffff':'#5b43d6'),Math.cos(a)*5.2,Math.sin(a)*5.2);m.rotation.z=a-Math.PI/2}
  ring.rotation.y=Math.PI/2-.35;group.add(ring);
  const before=glossy('#c9ccd6'),after=glossy('#7a5cff'),geo=new RoundedBoxGeometry(1,1,1,4,.22),bits=Array.from({length:26},(_,i)=>{const m=add(group,geo,before);return{m,o:i/26,y:(rnd(i)-.5)*4,z:(rnd(i+5)-.5)*4,s:.45+rnd(i+9)*.65}});
  return{group,w:19,h:11.5,move(t){ring.rotation.z=0;ring.children.forEach((c,i)=>{if(i>1){const a=(i-2)/12*Math.PI*2+t*.12;c.position.set(Math.cos(a)*5.2,Math.sin(a)*5.2,0);c.rotation.z=a-Math.PI/2}});
    for(const b of bits){const k=(b.o+t*.035)%1,x=(k-.5)*20,pinch=Math.min(1,.42+Math.abs(x)*.085);b.m.position.set(x,b.y*pinch,b.z*pinch);b.m.scale.setScalar(b.s*Math.min(1,k*9,(1-k)*9));b.m.material=x>0?after:before;b.m.rotation.set(t*.4+b.o*9,t*.3+b.o*5,0)}}};
}

/* ---- Wyvern: two sides that do not fit, and the piece between them ---- */
export function adapter(){
  const group=new T.Group(),old=new T.Group(),mid=new T.Group(),young=new T.Group();
  add(old,new RoundedBoxGeometry(4.4,5.6,3.4,6,.4),glossy('#e2553d'));for(const y of [1.5,0,-1.5])add(old,new T.CylinderGeometry(.42,.42,1.9,32).rotateZ(Math.PI/2),glossy('#ffd7a0'),3.0,y);for(let i=0;i<3;i++)add(old,new RoundedBoxGeometry(.22,4,3.5,2,.08),glossy('#b23a26'),-1.5+i*.6,0);
  add(mid,new RoundedBoxGeometry(2.7,6.6,4,6,.5),glossy('#ffffff'));const band=add(mid,new RoundedBoxGeometry(.7,6.7,4.1,4,.2),glossy('#2f7df0'));for(const y of [1.3,-1.3])add(mid,new RoundedBoxGeometry(1.7,1.1,1.1,3,.12),glossy('#cfe0ff'),1.9,y);
  add(young,new RoundedBoxGeometry(4.4,5.6,3.4,6,1.3),glossy('#2f7df0'));for(const y of [1.3,-1.3])add(young,new RoundedBoxGeometry(.3,1.5,1.5,3,.1),glossy('#0c2f73'),-2.15,y);
  group.add(old,mid,young);
  return{group,w:18,h:8,move(t,near){const gap=.35+(1-near)*3+(.5+.5*Math.sin(t*.7))*1.5;old.position.set(-4.6-gap,Math.sin(t*.6)*.15,0);young.position.set(5.1+gap,Math.sin(t*.6+2)*.15,0);mid.rotation.x=Math.sin(t*.4)*.16;band.visible=true}};
}

/* ---- AppRunner: a Mac's screen, with something in its notch ---- */
export function notch(){
  const group=new T.Group();at(group,slab(16,9.6,.5,.7,'#17181d'));at(group,slab(15.3,8.9,.08,.45,'#ff8f5a'),0,0,.52);
  for(const [x,w] of [[-6.6,.9],[-5.3,.6],[-4.4,.6],[5.2,.4],[5.9,.4],[6.6,.5]])at(group,slab(w,.18,.02,.08,'#fff0e6'),x,4.1,.66);
  const pill=new T.Group();at(pill,slab(7.4,2.7,.6,.75,'#0b0b0e'));at(pill,slab(1.8,1.8,.12,.3,'#ffd23f'),-2.5,-.05,.65);const disc=at(pill,new T.Mesh(new T.TorusGeometry(.45,.12,16,50),glossy('#ff4a2e')),-2.5,-.05,.88);
  at(pill,slab(2,.24,.04,.1,'#ffffff'),-.2,.45,.65);at(pill,slab(1.3,.2,.04,.09,'#8b8d98'),-.55,-.02,.65);at(pill,slab(2.9,.14,.04,.06,'#3b3d47'),.25,-.65,.65);at(pill,slab(1.5,.16,.04,.07,'#ffffff'),-.45,-.65,.68);
  const bars=Array.from({length:6},(_,i)=>at(pill,slab(.16,1,.06,.07,'#ffd23f'),2.05+i*.27,.15,.65));at(group,pill,0,3.35,.7);
  const hinge=at(group,slab(17.4,.55,2.4,.25,'#c9ccd4'),0,-5.2,-.6);
  return{group,w:18,h:11.5,move(t,near){const o=Math.max(0,near*1.7-.7),e=o*o*(3-2*o);pill.scale.set(.42+.58*e,.34+.66*e,1);pill.position.y=4.55-1.2*e;disc.rotation.z=t;bars.forEach((b,i)=>b.scale.y=.25+.6*Math.abs(Math.sin(t*1.9+i*1.1)*Math.sin(t*1.1+i*.7)));hinge.visible=true}};
}

/* ---- ModelForge: an anvil, and a block on it ---- */
export function anvil(){
  const group=new T.Group(),s=new T.Shape();s.moveTo(-3.6,-4.4);s.lineTo(3.6,-4.4);s.lineTo(3.6,-3.5);s.bezierCurveTo(2,-3.2,1.6,-2.4,1.6,-1.4);s.bezierCurveTo(1.6,-.6,2.4,-.2,4.2,0);s.lineTo(4.2,2);s.lineTo(-3.4,2);s.bezierCurveTo(-5,1.9,-6.6,1.5,-7.6,.9);s.bezierCurveTo(-6,.3,-4.4,.1,-3,-.1);s.bezierCurveTo(-1.9,-.4,-1.6,-.9,-1.6,-1.5);s.bezierCurveTo(-1.6,-2.4,-2,-3.2,-3.6,-3.5);s.closePath();
  add(group,new T.ExtrudeGeometry(s,{depth:3,bevelSize:.16,bevelThickness:.16,bevelSegments:5,curveSegments:30}).translate(0,0,-1.5),new T.MeshPhysicalMaterial({color:'#3b3f4c',metalness:.75,roughness:.32,clearcoat:.4}));
  const block=new T.Group(),g='#66c144';add(block,new RoundedBoxGeometry(2.5,1.7,2.5,3,.08),new T.MeshStandardMaterial({color:'#8d5f3a',roughness:.8}),0,-.4);add(block,new RoundedBoxGeometry(2.56,.8,2.56,3,.08),new T.MeshStandardMaterial({color:g,roughness:.7}),0,.85);group.add(block);
  const bits=Array.from({length:12},(_,i)=>add(group,new RoundedBoxGeometry(1,1,1,2,.1),glossy(i%2?'#ffb21a':'#ff6a2e')));
  return{group,w:15,h:12,move(t,near){block.position.set(.3,4.3+Math.sin(t*.9)*.3+(1-near)*5,0);block.rotation.set(.12,t*.45,0);bits.forEach((b,i)=>{const k=(rnd(i)+t*.11)%1,a=i*2.4;b.position.set(.3+Math.cos(a)*k*6,2.6+Math.sin(k*Math.PI)*3.2*(.5+rnd(i+3)),Math.sin(a)*k*4);b.scale.setScalar(.38*(1-k)*(.5+rnd(i+6)))})}};
}

/* ---- Luma IDE: an editor, in a tab ---- */
export function editor(){
  const group=new T.Group();at(group,slab(15,10,.4,.5,'#ffffff'));at(group,slab(4.2,1.1,.2,.3,'#4b7bff'),-5,5.35,.05);at(group,slab(3.6,.9,.15,.28,'#dfe5f5'),-.9,5.25,-.1);at(group,slab(3,8.6,.1,.3,'#e8edfb'),-5.7,-.3,.5);
  for(let i=0;i<6;i++)at(group,slab(1.7-(i%3)*.25,.24,.04,.1,i===1?'#4b7bff':'#aab6d6'),-5.6+(i%2)*.15,3-i*.95,.66);
  const colors=['#4b7bff','#1b2340','#ff6a3d','#17b890','#aab6d6'],rows=[[0,[1.6,2.4]],[.8,[1.1,3,1.2]],[.8,[2.2,1.4]],[1.6,[1.3,2.6]],[1.6,[3.1]],[.8,[.9,1.8,1.3]],[0,[1]]],bars=[];
  rows.forEach(([ind,ws],r)=>{let x=-3.4+ind;ws.forEach((w,i)=>{const g=new T.Group(),m=slab(w,.42,.16,.16,colors[(r*2+i)%5]);m.position.x=w/2;g.add(m);at(group,g,x,3.2-r*1.05,.5);bars.push({g,k:r+i*.3});x+=w+.35})});
  const caret=at(group,slab(.14,.75,.16,.06,'#ff6a3d'),-2.1,-3.1,.5);
  const float=at(group,slab(5.4,2.6,.35,.4,'#1b2340'),5.6,-3.5,2);for(let i=0;i<3;i++){const m=slab([3.6,2.6,3.1][i],.26,.05,.1,['#8fd6ff','#ffffff','#ffd23f'][i]);m.position.set(-.5-[0,.5,.25][i],.7-i*.65,.38);float.add(m)}
  return{group,w:18,h:12,move(t,near){bars.forEach(b=>{const e=Math.min(1,Math.max(.001,near*5-1.4-b.k*.4));b.g.scale.x=e});caret.scale.y=.75+.25*Math.cos(t*4);float.position.y=-3.5+Math.sin(t*.8)*.2}};
}

/* ---- Fluzodium: a terminal, and what else is in it ---- */
export function terminal(){
  const group=new T.Group();at(group,slab(14.5,9.2,.5,.6,'#1d2330'));for(let i=0;i<3;i++)at(group,new T.Mesh(new T.SphereGeometry(.24,24,16),glossy(['#ff6b5e','#ffc53d','#3fc76a'][i])),-6.3+i*.75,3.8,.6);
  at(group,tube([[-4.6,1.9],[-1.9,-.1],[-4.6,-2.1]],.42,'#6df0b2'),0,0,1);const under=at(group,slab(3.6,.75,.4,.3,'#ffffff'),1.1,-2.1,.75);
  const extra=[[6.7,3.5,1.7,'#4b7bff'],[7.2,-.2,2.3,'#ffd23f'],[6.4,-4,1.6,'#ff7a4d']].map(([x,y,z,c],i)=>{const g=new T.Group();at(g,slab(3.6,2.6,.3,.4,c));if(i===0)[.6,1.2,.85,1.6].forEach((h,k)=>at(g,slab(.38,h,.08,.1,'#fff'),-1.05+k*.7,-.85+h/2,.35));if(i===1){at(g,slab(1.1,.5,.06,.15,'#fff7d6'),-.75,.5,.35);at(g,slab(2.6,1.3,.12,.18,'#fff7d6'),0,-.2,.35)}
    if(i===2){at(g,tube([[-1,-.7],[-1,.7]],.09,'#fff'),0,0,.4);at(g,tube([[-1,-.4],[.7,.1],[.7,.7]],.09,'#fff'),0,0,.4);for(const [a,b] of [[-1,-.75],[-1,.75],[.7,.75]])at(g,new T.Mesh(new T.SphereGeometry(.24,20,14),glossy('#fff')),a,b,.4)}group.add(g);return{g,x,y,z,i}});
  return{group,w:19,h:11.5,move(t,near){under.scale.x=.72+.28*Math.sin(t*2.2);extra.forEach(e=>{const k=Math.max(0,near*1.7-.7);e.g.position.set(e.x*(.8+.2*k),e.y+Math.sin(t*.8+e.i*1.8)*.22,e.z*k+.4);e.g.rotation.y=-.12+Math.sin(t*.5+e.i)*.1})}};
}

/* ---- the films: a clapperboard ---- */
export function clapper(){
  const group=new T.Group();at(group,slab(12,7.2,.6,.4,'#17181d'),0,-1.6);for(const y of [-.4,-2.1])at(group,slab(11,.12,.04,.04,'#ffffff'),0,y,.65);for(const x of [-2,2])at(group,slab(.12,1.5,.04,.04,'#ffffff'),x,-1.25,.65);
  at(group,tube([[-.9,-2.8],[-.9,-4.3],[.5,-3.55],[-.9,-2.8]],.13,'#ffd23f'),0,0,.75);
  const stripes=g=>{for(let i=0;i<6;i++){const s=new T.Shape();s.moveTo(0,-.55);s.lineTo(.95,-.55);s.lineTo(1.5,.55);s.lineTo(.55,.55);s.closePath();const m=new T.Mesh(new T.ExtrudeGeometry(s,{depth:.06,bevelEnabled:false}),glossy('#ffffff'));m.position.set(.3+i*1.9,0,.64);g.add(m)}};
  const low=new T.Group();stripes(low);at(group,low,-5.9,1.25);const arm=new T.Group(),bar=slab(12,1.25,.6,.2,'#17181d');bar.position.x=6;arm.add(bar);stripes(arm);at(group,arm,-6,2.75);
  return{group,w:14.5,h:12.5,move(t,near){const k=(t*.16)%1,open=k<.8?Math.min(1,k*2.2):Math.max(0,1-(k-.8)*14);arm.rotation.z=.06+.42*open*open*(3-2*open)*near}};
}

/* ---- Wyrm: one long creature threading every version ---- */
export function worm(){
  const group=new T.Group(),N=34,body=Array.from({length:N},(_,i)=>{const r=.95*(1-Math.pow(i/N,2.2)*.75);return add(group,new T.SphereGeometry(r,32,22),glossy(i%4===3?'#ffd23f':'#2fae6b'))});
  const head=new T.Group();add(head,new T.SphereGeometry(1.25,40,28),glossy('#2fae6b')).scale.set(1.25,.95,1);for(const z of [-.62,.62]){add(head,new T.SphereGeometry(.34,24,16),glossy('#ffffff'),.75,.62,z);add(head,new T.SphereGeometry(.17,16,12),glossy('#14161c'),1,.7,z*1.05)}group.add(head);
  const hoops=[-5,0,5].map((x,i)=>{const m=add(group,new T.TorusGeometry(2.1,.26,20,70),glossy(['#ff7a4d','#4b7bff','#7a5cff'][i]),x,0);m.rotation.y=Math.PI/2-.3;return m});
  const path=(k,t)=>[k*8.4,Math.sin(k*Math.PI*1.8+t)*.95,Math.cos(k*Math.PI*1.8+t)*.5];
  return{group,w:19,h:7.5,move(t){body.forEach((b,i)=>b.position.set(...path(.86-i/N*1.85,t*.9-i*.02)));const p=path(1,t*.9);head.position.set(...p);head.rotation.z=Math.cos(1.8*Math.PI+t*.9)*.35;hoops.forEach((h,i)=>{h.position.y=path(h.position.x/8.4,t*.9)[1]*.35+Math.sin(t*.5+i)*.05})}};
}

/* ---- Nexa: everyone talking at once ---- */
export function bubbles(){
  const group=new T.Group(),set=[[-3.6,2.2,0,6,3.4,'#4b7bff',-1],[3.7,.6,1.4,6.4,3.6,'#ffffff',1],[-2.6,-3,2.2,5,2.8,'#ffd23f',-1]].map(([x,y,z,w,h,c,side],i)=>{const g=new T.Group(),dark=c==='#4b7bff'?'#ffffff':'#1b2340';at(g,slab(w,h,.7,1.1,c));const tail=new T.Mesh(new T.ConeGeometry(.7,1.5,4),glossy(c));tail.scale.z=.5;tail.rotation.z=Math.PI+side*.35;at(g,tail,side*(w/2-1.5),-h/2-.45,.35);
    if(i===1){at(g,new T.Mesh(new T.SphereGeometry(.62,32,20),glossy('#ff7a4d')),-2,.25,.9);at(g,slab(2.9,.34,.08,.14,dark),.65,.6,.82);at(g,slab(2,.3,.08,.12,'#aab6d6'),.2,-.15,.82)}else for(let k=0;k<3;k++)at(g,new T.Mesh(new T.SphereGeometry(.34,24,16),glossy(dark)),(k-1)*1.15,0,.95).userData.dot=k;
    group.add(g);return{g,x,y,z,i}});
  return{group,w:15,h:12,move(t,near){set.forEach(b=>{const k=Math.min(1,Math.max(.001,near*2-b.i*.35));b.g.scale.setScalar(k);b.g.position.set(b.x,b.y+Math.sin(t*.8+b.i*2.1)*.25,b.z);b.g.rotation.set(0,Math.sin(t*.5+b.i)*.14,Math.sin(t*.45+b.i*2)*.04);for(const c of b.g.children)if(c.userData.dot!==undefined)c.position.y=Math.max(0,Math.sin(t*3-c.userData.dot*.7))*.32})}};
}

/* ---- ModMatrix Suite: what works with what, as a grid ---- */
export function matrix(){
  const group=new T.Group(),geo=new RoundedBoxGeometry(1.7,1.7,1.7,4,.22),cells=[];
  for(let x=0;x<5;x++)for(let y=0;y<5;y++){const r=rnd(x*7+y*13+3),c=x===y?'#1b2340':r>.72?'#ff7a4d':r>.55?'#ffd23f':'#19b8a6';cells.push({m:add(group,geo,glossy(c),(x-2)*2.05,(y-2)*2.05),x,y,r})}
  return{group,w:12,h:12,move(t,near){for(const c of cells){const wave=Math.sin(t*.9-(c.x+c.y)*.55);c.m.position.z=wave*.75+(1-near)*(c.r-.5)*16;c.m.rotation.x=(1-near)*c.r*4}}};
}

/* ---- Iridium: many ways through, one shape at the end ---- */
export function pipes(sky){
  const group=new T.Group(),steel=new T.MeshPhysicalMaterial({metalness:1,roughness:.1,envMap:sky,envMapIntensity:1.1}),cs=['#ff7a4d','#4b7bff','#ffd23f'],lines=[3.6,0,-3.6].map(y=>new T.CatmullRomCurve3([[-8.6,y],[-5,y],[-1.5,y*.55],[1.4,0],[4,0]].map(p=>new T.Vector3(p[0],p[1],0)),false,'catmullrom',.4));
  lines.forEach((c,i)=>{for(const z of [-.75,.75])add(group,new T.TubeGeometry(c,70,.16,12),steel,0,0,z);const m=add(group,new T.TorusGeometry(1.15,.28,20,50),glossy(cs[i]),-8.6,[3.6,0,-3.6][i]);m.rotation.y=Math.PI/2});
  add(group,new T.CylinderGeometry(1.9,1.9,3.4,56).rotateZ(Math.PI/2),glossy('#1b2340'),5.6,0);const lip=add(group,new T.TorusGeometry(1.9,.34,20,60),steel,7.3,0);lip.rotation.y=Math.PI/2;
  const bits=Array.from({length:12},(_,i)=>({m:add(group,new RoundedBoxGeometry(1,1,1,4,.24),glossy(cs[i%3])),c:lines[i%3],o:Math.floor(i/3)/4+(i%3)*.09})),p=new T.Vector3();
  return{group,w:18.5,h:10,move(t){bits.forEach((b,i)=>{const k=(b.o+t*.05)%1;b.c.getPoint(k,p);b.m.position.copy(p);b.m.scale.setScalar(Math.min(1,k*10,(1-k)*14)+.001);b.m.rotation.set(t*.5+i,0,0)})}};
}

/* ---- smp-plus: a gamepad, already being played ---- */
export function gamepad(){
  const group=new T.Group(),s=new T.Shape();s.moveTo(-3.6,3);s.lineTo(3.6,3);s.bezierCurveTo(6.4,3.2,7.4,.6,7.9,-2);s.bezierCurveTo(8.4,-4.8,6,-5.6,4.7,-3.7);s.bezierCurveTo(3.9,-2.5,3.2,-2,2.2,-2);s.lineTo(-2.2,-2);s.bezierCurveTo(-3.2,-2,-3.9,-2.5,-4.7,-3.7);s.bezierCurveTo(-6,-5.6,-8.4,-4.8,-7.9,-2);s.bezierCurveTo(-7.4,.6,-6.4,3.2,-3.6,3);
  at(group,new T.Mesh(new T.ExtrudeGeometry(s,{depth:1.1,bevelSize:.45,bevelThickness:.45,bevelSegments:8,curveSegments:30}),glossy('#2a2f45')));
  const pad=new T.Group();at(pad,slab(2.5,.85,.4,.18,'#e9ecf7'));at(pad,slab(.85,2.5,.4,.18,'#e9ecf7'));at(group,pad,-4.6,.9,1.55);
  const keys=[[0,.95,'#66c144'],[.95,0,'#ff5a4a'],[0,-.95,'#4b9bff'],[-.95,0,'#ffd23f']].map(([x,y,c])=>at(group,new T.Mesh(new T.SphereGeometry(.5,32,20),glossy(c)),4.6+x,.9+y,1.7));
  const sticks=[-2,2].map(x=>{const g=new T.Group();at(g,new T.Mesh(new T.CylinderGeometry(.4,.55,.9,30).rotateX(Math.PI/2),glossy('#14172a')),0,0,.3);at(g,new T.Mesh(new T.CylinderGeometry(.88,.8,.4,40).rotateX(Math.PI/2),glossy('#7a5cff')),0,0,.9);return at(group,g,x,-.7,1.5)});
  for(const x of [-.75,.75])at(group,slab(.8,.3,.12,.14,'#e9ecf7'),x,1.6,1.55);
  return{group,w:18,h:10.5,move(t){sticks.forEach((g,i)=>g.rotation.set(Math.sin(t*1.3+i*2)*.32,Math.cos(t*1.05+i)*.32,0));keys.forEach((k,i)=>k.position.z=1.7-.3*Math.max(0,Math.sin(t*2.1+i*1.6)-.55)*2.2);pad.rotation.set(Math.sin(t*1.1)*.07,Math.cos(t*.9)*.07,0)}};
}

/* ---- Autopatcher: your own jar, and what gets made in it ---- */
export function jar(){
  const group=new T.Group(),glass=new T.Mesh(new T.LatheGeometry([[0,-4.6],[2.9,-4.6],[3.4,-4.1],[3.4,2],[3.1,2.8],[2.5,3.2],[2.5,3.8]].map(p=>new T.Vector2(...p)),70),new T.MeshPhysicalMaterial({color:'#d9f0ff',transparent:true,opacity:.26,roughness:.04,clearcoat:1,side:T.DoubleSide,depthWrite:false}));glass.userData.skip=true;group.add(glass);
  for(const [y,r] of [[-4.5,3.05],[2.1,3.4],[3.3,2.55]]){const m=add(group,new T.TorusGeometry(r,.1,12,90),glossy('#ffffff'),0,y);m.rotation.x=Math.PI/2}for(const x of [-3.42,3.42])add(group,new T.CylinderGeometry(.06,.06,6.2,10),glossy('#ffffff'),x,-1.1);
  const lid=new T.Group();add(lid,new T.CylinderGeometry(2.9,2.9,1.2,60),glossy('#ff7a4d'));for(let i=0;i<30;i++){const a=i/30*Math.PI*2;add(lid,new RoundedBoxGeometry(.2,1,.2,2,.07),glossy('#ff9a73'),Math.cos(a)*2.9,0,Math.sin(a)*2.9)}group.add(lid);
  const block=new T.Group();add(block,new RoundedBoxGeometry(2.6,1.8,2.6,3,.08),new T.MeshStandardMaterial({color:'#8d5f3a',roughness:.8}),0,-.4);add(block,new RoundedBoxGeometry(2.66,.8,2.66,3,.08),new T.MeshStandardMaterial({color:'#66c144',roughness:.7}),0,.9);
  const patch=new T.Group();at(patch,slab(2.5,.85,.1,.4,'#ffd9a8'));at(patch,slab(.8,.8,.05,.08,'#fff4e2'),0,0,.13);patch.rotation.z=.6;at(block,patch,0,-.1,1.33);group.add(block);
  const bits=Array.from({length:9},(_,i)=>add(group,new RoundedBoxGeometry(.55,.55,.55,2,.08),glossy(['#66c144','#4b9bff','#ffd23f'][i%3])));
  return{group,w:10,h:12,move(t,near){lid.position.y=4.3+(1-near)*4+Math.max(0,Math.sin(t*.7))*.8;lid.rotation.y=t*.3;block.position.y=-1.2+Math.sin(t*.8)*.3;block.rotation.set(.1,Math.sin(t*.5)*.6,0);bits.forEach((b,i)=>{const a=i*.7+t*.35;b.position.set(Math.cos(a)*2.45,-3+((rnd(i)*5+t*.35)%5),Math.sin(a)*2.45);b.rotation.set(t+i,t*.7,0)})}};
}

/* ---- Iridium Status: a month of checks, and a light ---- */
export function uptime(){
  const group=new T.Group(),bars=[];for(let r=0;r<3;r++)for(let i=0;i<20;i++){const q=rnd(i*3+r*17),c=q>.965?'#ff7a4d':q>.9?'#ffd23f':'#2fc27a';bars.push({m:add(group,new RoundedBoxGeometry(.52,2.2,.7,3,.2),glossy(c),-7+i*.74,3-r*3),i,r})}
  const base=at(group,slab(17.4,10.4,.4,.7,'#ffffff'),0,0,-1);const lamps=[3,0,-3].map(y=>add(group,new T.SphereGeometry(.42,30,20),glossy('#2fc27a'),7.85,y,-.1));
  return{group,w:18.5,h:11.5,move(t,near){for(const b of bars){const sweep=Math.max(0,1-Math.abs(((t*.22+b.r*.12)%1.4)*22-b.i)*.4);b.m.scale.y=Math.min(1,Math.max(.02,near*4-1.6-b.i*.07));b.m.position.z=sweep*.8}lamps.forEach((l,i)=>l.scale.setScalar(1+.14*Math.sin(t*2.4+i*2)));base.visible=true}};
}
