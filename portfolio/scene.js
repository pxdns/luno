// Everything on this page is a 3D object drawn twice: once as an ink drawing, once as the real thing.
// The page shows the drawing; a drop of glass that drifts over it shows the real thing. Lenis smooths the
// scrolling, the scroll places every object, and the speed of it sets the motion blur.
import * as T from 'three';
import * as O from './objects.js';

const still=matchMedia('(prefers-reduced-motion:reduce)').matches,fine=matchMedia('(hover:hover) and (pointer:fine)').matches;
const mix=(a,b,t)=>a+(b-a)*t,clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v)),ease=v=>v*v*v*(v*(v*6-15)+10),root=document.documentElement;
const PAPER='#f5f5f1',INK='#14161c';
// what the lens shows behind each object (top and bottom), and how the object leans
const looks={letters:['#ffe867','#ffc21a',.02,-.1],orbit:['#ff9a73','#ff6a48',.06,-.12],moon:['#58a4f4','#b9deff',.03,-.2],panels:['#e6dfff','#b9abfb',.1,-.42],island:['#cdb8ff','#9d7bf2',.36,0],hills:['#fff1cc','#ffd685',.5,.25],
  lock:['#d3f7ef','#8be3d4',.06,-.3],gate:['#dcd6ff','#a99bff',.1,-.3],notch:['#ffd9c4','#ffb08c',.06,-.36],anvil:['#ffe0a3','#ffb347',.16,.5],editor:['#dbe6ff','#9dbaff',.08,-.38],terminal:['#c9f7df','#7fe0b0',.08,-.36],bubbles:['#dbe6ff','#a7c0ff',.05,-.3],matrix:['#d3f7ef','#90dfd0',.28,-.55],gamepad:['#dcd6ff','#a898ff',-.3,-.3],
  storm:['#dbe6ff','#a3bcf5',.1,-.2],atlas:['#ffe8c9','#ffc98a',.22,-.2],star:['#eafcc0','#cdf07a',.05,-.3],portal:['#d9ecff','#9fcbfb',.14,-.34],modules:['#e6dfff','#b9a5ff',.1,-.38],branches:['#ffe3d6','#ffb99b',.08,-.36],
  clapper:['#ffe06b','#ffb92e',.08,-.32],hole:['#ffdc7a','#ffbe45',0,0]};

export async function start(canvas){
  const gl=new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});gl.shadowMap.enabled=true;gl.shadowMap.type=T.PCFSoftShadowMap;gl.autoClear=false;
  const load=new T.TextureLoader(),pic=src=>load.loadAsync(src).then(t=>{t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;return t});
  const [skyPic,face,shot]=await Promise.all([pic('img/sky.webp'),pic('img/moon.webp'),pic('img/mova.webp')]);
  const pm=new T.PMREMGenerator(gl),sky=pm.fromEquirectangular(skyPic).texture;skyPic.dispose();
  const scene=new T.Scene(),cam=new T.PerspectiveCamera(32,1,1,200);cam.position.z=30;
  {const room=new T.Scene(),box=(c,x,y,z,s)=>{const m=new T.Mesh(new T.BoxGeometry(s,s,s),new T.MeshBasicMaterial({color:c}));m.position.set(x,y,z);room.add(m)};
   room.background=new T.Color('#9aa2b4');box('#ffffff',0,14,2,16);box('#ffffff',-14,3,8,10);box('#4a5068',0,-14,0,16);scene.environment=pm.fromScene(room,.04).texture;pm.dispose()}
  const sun=new T.DirectionalLight('#fff4e0',2.3);sun.position.set(-9,14,18);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera,{left:-16,right:16,top:14,bottom:-14,near:1,far:60});sun.shadow.bias=-.0008;sun.shadow.normalBias=.05;scene.add(sun);

  /* the ink version of a material keeps which way the surface faces, how dark it is and how far away */
  const inks=new Map(),inkOf=m=>{
    if(!inks.has(m)){const c=m.color||new T.Color('#888');
      inks.set(m,new T.ShaderMaterial({uniforms:{map:{value:m.map||null},tone:{value:c.r*.3+c.g*.59+c.b*.11}},defines:{...(m.map?{MAPPED:1}:{}),...(m.flatShading?{FLAT:1}:{})},side:m.side,blending:T.NoBlending,vertexShader:`
        varying vec3 n,v;varying vec2 q;varying float k;void main(){vec4 p=vec4(position,1.);n=normal;k=1.;q=uv;
        #ifdef USE_INSTANCING
          p=instanceMatrix*p;n=mat3(instanceMatrix)*n;
        #endif
        #ifdef USE_INSTANCING_COLOR
          k=dot(instanceColor,vec3(.3,.59,.11));
        #endif
        n=normalMatrix*n;p=modelViewMatrix*p;v=p.xyz;gl_Position=projectionMatrix*p;}`,fragmentShader:`
        uniform sampler2D map;uniform float tone;varying vec3 n,v;varying vec2 q;varying float k;void main(){vec3 m=normalize(n);
        #ifdef FLAT
          m=normalize(cross(dFdx(v),dFdy(v)));
        #endif
        float b=tone*k;
        #ifdef MAPPED
          b=dot(texture2D(map,q).rgb,vec3(.3,.59,.11));
        #endif
        gl_FragColor=vec4(m.xy*.5+.5,sqrt(b),1.-min(.8,-v.z/60.));}`}))}
    return inks.get(m)};

  const things={letters:O.letters(sky),orbit:O.orbit(sky,face),moon:O.moon(face,sky),panels:O.panels(shot),island:O.island(),hills:O.hills(sky),lock:O.lock(sky),gate:O.gate(sky),notch:O.notch(),anvil:O.anvil(),editor:O.editor(),terminal:O.terminal(),bubbles:O.bubbles(),matrix:O.matrix(),gamepad:O.gamepad(),storm:O.storm(),atlas:O.atlas(),star:O.star(),portal:O.portal(),modules:O.modules(),branches:O.branches(),clapper:O.clapper(),hole:O.hole()};
  for(const k in things){const o=things[k],[a,b,x,y]=looks[k];Object.assign(o,{key:k,ca:new T.Color(a),cb:new T.Color(b),lx:x,ly:y,peek:0,meshes:[]});scene.add(o.group);o.group.traverse(m=>m.isMesh&&o.meshes.push(m))}
  const swap=on=>{for(const k in things)if(things[k].group.visible)for(const m of things[k].meshes){
    if(m.userData.skip)m.visible=!on;else if(m.userData.own)m.userData.own.value=+on;else if(on){m.userData.real=m.material;m.material=inkOf(m.material)}else m.material=m.userData.real}};

  /* the screenshots, drawn here so that they bend and blur with everything else (touch keeps the page's own) */
  const front=new T.Scene(),ortho=new T.OrthographicCamera(0,1,0,1,-10,10),shots=[];
  if(fine&&!still)for(const img of document.querySelectorAll('.shots img')){
    const u={map:{value:null},size:{value:new T.Vector2(1,1)},crop:{value:new T.Vector2(1,1)},bend:{value:0},pad:{value:90}};
    const m=new T.Mesh(new T.PlaneGeometry(1,1,24,1),new T.ShaderMaterial({uniforms:u,side:T.DoubleSide,transparent:true,depthTest:false,vertexShader:`
      uniform vec2 size;uniform float bend,pad;varying vec2 q;void main(){vec2 s=size+pad*2.;q=position.xy*s;vec3 p=vec3(q,0.);p.y+=bend*(cos(clamp(q.x/size.x,-.5,.5)*3.14159)-.6);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,fragmentShader:`
      uniform sampler2D map;uniform vec2 size,crop;varying vec2 q;float box(vec2 p,vec2 b,float r){vec2 d=abs(p)-b+r;return length(max(d,0.))+min(max(d.x,d.y),0.)-r;}
      void main(){vec2 uv=q/size+.5;vec4 c=texture2D(map,vec2(uv.x*crop.x,1.-uv.y*crop.y));float e=1.-smoothstep(-.75,.75,box(q,size*.5,10.));
        float s=.24*(1.-smoothstep(-50.,56.,box(q-vec2(0.,30.),size*.5-10.,30.)));gl_FragColor=vec4(mix(vec3(0.),c.rgb,e),max(e,s*(1.-e)));}`}));
    m.visible=false;m.frustumCulled=false;front.add(m);const s={img,m,u};shots.push(s);
    pic(img.getAttribute('src')).then(t=>{u.map.value=t;s.ready=1;measure();img.classList.add('drawn')}).catch(()=>{});
  }

  const flat=`varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}`,quad=new T.PlaneGeometry(2,2),one=new T.Camera(),screen=m=>{const s=new T.Scene();s.add(new T.Mesh(quad,m));return s};
  /* paper, dots, ink lines, and the lens */
  const draw=new T.ShaderMaterial({uniforms:{col:{value:null},ink:{value:null},res:{value:new T.Vector2()},lens:{value:new T.Vector3()},dpr:{value:1},pane:{value:Array.from({length:8},()=>new T.Vector4())},round_:{value:new Array(8).fill(0)},t:{value:0},paper:{value:new T.Color(PAPER)},pen:{value:new T.Color(INK)},ga:{value:new T.Color()},gb:{value:new T.Color()}},depthTest:false,depthWrite:false,vertexShader:flat,fragmentShader:`
    uniform sampler2D col,ink;uniform vec2 res;uniform vec3 lens,paper,pen,ga,gb;uniform float dpr,t;varying vec2 u;
    uniform vec4 pane[8];uniform float round_[8];
    vec4 K(vec2 p){return texture2D(ink,p/res);}
    float box(vec2 q,vec2 b,float r){vec2 d=abs(q)-b+r;return length(max(d,0.))+min(max(d.x,d.y),0.)-r;}
    void main(){vec2 p=u*res,p0=p,bend=vec2(0.);float shine=0.,veil=0.,drop=0.;const vec2 sun=vec2(-.6,.8);
      // the lens: a drop of glass that bends more and more towards its edge
      vec2 q=p-lens.xy;float far=length(q),a=atan(q.y,q.x),edge=lens.z*(1.+.045*sin(a*2.+t*.7)+.03*sin(a*3.-t*.9)),deep=edge-far,has=step(1.,lens.z),in_=smoothstep(-dpr,dpr,deep)*has;
      vec2 out_=q/max(far,1.);float lip=1.-clamp(deep/(edge*.5+1.),0.,1.);
      bend-=in_*(q*.07+out_*lip*lip*lip*edge*.5);float thin=1.-smoothstep(0.,3.2*dpr,abs(deep-1.8*dpr));
      shine+=in_*(thin*(.3+.9*pow(abs(dot(out_,sun)),3.))+pow(lip,5.)*.4*smoothstep(-.2,1.,dot(out_,sun)));drop+=has*(1.-in_)*.16*exp(-max(0.,-(edge-length(q+vec2(-6.,16.)*dpr)))/(20.*dpr));
      // the panes: the menu, the buttons and the cards
      for(int i=0;i<8;i++){if(pane[i].z<1.)continue;vec2 c=p0-pane[i].xy,b=pane[i].zw;float r=round_[i],d=box(c,b,r),e=min(18.*dpr,b.y*.8),on_=smoothstep(dpr,-dpr,d),k=1.-clamp(-d/e,0.,1.);
        vec2 g=normalize(vec2(box(c+vec2(1.,0.),b,r)-box(c-vec2(1.,0.),b,r),box(c+vec2(0.,1.),b,r)-box(c-vec2(0.,1.),b,r))+1e-5);
        bend-=on_*g*k*k*e*1.7;veil=max(veil,on_);shine+=on_*((1.-smoothstep(0.,1.6*dpr,abs(d+dpr)))*(.35+.65*pow(abs(dot(g,sun)),2.))+k*k*k*.25);drop+=(1.-on_)*.1*exp(-max(0.,box(c+vec2(0.,6.*dpr),b,r))/(12.*dpr));}
      p+=bend;vec2 split=bend*.09;vec4 real=texture2D(col,p/res),m=K(p);real.r=texture2D(col,(p+split)/res).r;real.b=texture2D(col,(p-split)/res).b;float w=dpr*.62;
      vec4 l=K(p-vec2(w,0.)),r=K(p+vec2(w,0.)),d=K(p-vec2(0.,w)),n=K(p+vec2(0.,w));
      float hi=max(max(l.a,r.a),max(d.a,n.a)),lo=min(min(l.a,r.a),min(d.a,n.a)),on=smoothstep(.05,.2,m.a);
      float turn=length(l.xy-r.xy)+length(d.xy-n.xy),tone=abs(l.z-r.z)+abs(d.z-n.z),step_=abs(l.a+r.a-2.*m.a)+abs(d.a+n.a-2.*m.a);
      float line=max(smoothstep(.02,.12,hi-lo)*step(lo,.12),max(smoothstep(.16,.42,turn),max(smoothstep(.1,.34,tone)*.75,smoothstep(.006,.02,step_))));
      vec2 xy=m.xy*2.-1.;vec3 nn=vec3(xy,sqrt(max(0.,1.-dot(xy,xy))));float shade=1.-dot(nn,normalize(vec3(-.45,.62,.64)));
      float dark=on*clamp(shade*.75-.32+max(0.,.42-m.z)*.9,0.,1.),gapw=5.*dpr,h=abs(fract((p.x+p.y)/gapw)-.5)*gapw;
      float hatch=(1.-smoothstep(dark*1.5*dpr-.5,dark*1.5*dpr+.5,h))*step(.03,dark)*.62;
      // a page of small dots that swell into a shadow
      float s=12.*dpr;vec2 cc=(floor(p/s)+.5)*s;float sh=0.;for(int i=0;i<5;i++){float a=float(i)*1.257;sh+=step(.1,K(cc+vec2(-46.,58.)*dpr+vec2(cos(a),sin(a))*20.*dpr).a);}sh/=5.;
      float near=1.-smoothstep(lens.z*.95,lens.z*1.7,length(cc-lens.xy)),rad=dpr*(.7+sh*2.7+near*.7),dot_=(1.-smoothstep(rad-.6,rad+.6,length(p-cc)))*(.17+sh*.33+near*.14)*(1.-on);
      float lum=dot(real.rgb,vec3(.3,.59,.11)),only=real.a*(1.-on)*step(hi,.02);
      vec3 c=mix(paper,mix(paper,vec3(1.),.8),on);c=mix(c,pen,max(dot_*(1.-only),max(hatch,line*.94)));c=mix(c,pen,only*clamp(1.-lum*1.15,0.,1.)*.93);
      vec3 tint=mix(gb,ga,smoothstep(-1.,1.,q.y/max(edge,1.)));vec3 world=mix(vec3(1.),tint,.38+.5*lip*lip)*(1.-real.a)+real.rgb;
c=mix(c,world*(1.-.16*lip*lip),in_);c=mix(c,vec3(1.),veil*.4);c*=1.-min(drop,.3);gl_FragColor=vec4(c+shine*.75,1.);}`});
  /* the blur: every pixel is an average along the way it moved while the shutter was open */
  const blur=new T.ShaderMaterial({uniforms:{map:{value:null},go:{value:0},zoom:{value:0},seed:{value:0}},defines:{N:fine?22:12},depthTest:false,depthWrite:false,vertexShader:flat,fragmentShader:`
    uniform sampler2D map;uniform float go,zoom,seed;varying vec2 u;float hash(vec2 a){return fract(sin(dot(a,vec2(12.9898,78.233))+seed)*43758.5453);}
    void main(){vec3 c=vec3(0.);float j=hash(gl_FragCoord.xy);if(abs(go)+abs(zoom)<.0008)c=texture2D(map,u).rgb;
      else{float w=0.;for(int i=0;i<N;i++){float s=(float(i)+j)/float(N)-.5,k=1.-abs(s)*.9;c+=max(texture2D(map,.5+(u-.5)*(1.+zoom*s)+vec2(0.,go*s)).rgb,0.)*k;w+=k;}c/=w;}
      c=mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c));gl_FragColor=vec4(c+(j-.5)/255.,1.);}`});
  const drawing=screen(draw),post=screen(blur);let A,B,C2;

  const panels=[...document.querySelectorAll('[data-thing]')].map(el=>({el,o:things[el.dataset.thing]})),list=document.querySelector('.index'),rows=[...document.querySelectorAll('.index a')],ticks=[...document.querySelectorAll('.rail a')],parts=ticks.map(a=>document.querySelector(a.hash));
  let W=1,H=1,ratio=Math.min(fine?1.75:1.5,devicePixelRatio||1),pageH=1,index=null,tops=[],hover=null;const viewH=2*30*Math.tan(16*Math.PI/180);
  rows.forEach(a=>{const o=things[a.dataset.show];for(const e of ['pointerenter','focus'])a.addEventListener(e,()=>hover=o)});
  const measure=()=>{const y=scrollY,box=e=>{const b=e.getBoundingClientRect();return{top:b.top+y,h:b.height}};pageH=root.scrollHeight;
    for(const p of panels)Object.assign(p,box(p.el));index=box(list);tops=parts.map(e=>box(e).top);
    for(const s of shots){const b=s.img.getBoundingClientRect();Object.assign(s,{x:b.left,y:b.top+y,w:b.width,h:b.height});s.u.size.value.set(b.width,b.height);
      const have=+s.img.getAttribute('width')/+s.img.getAttribute('height'),want=b.width/b.height;s.u.crop.value.set(have>want?want/have:1,have>want?1:have/want)}};
  const size=()=>{W=innerWidth;H=canvas.clientHeight||innerHeight;gl.setPixelRatio(ratio);gl.setSize(W,H,false);cam.aspect=W/H;cam.updateProjectionMatrix();Object.assign(ortho,{left:0,right:W,top:0,bottom:H});ortho.updateProjectionMatrix();
    for(const t of [A,B,C2])t?.dispose();const w=Math.round(W*ratio),h=Math.round(H*ratio),make=samples=>new T.WebGLRenderTarget(w,h,{type:T.HalfFloatType,samples,depthBuffer:samples>0});A=make(4);B=make(4);C2=make(0);
    draw.uniforms.col.value=A.texture;draw.uniforms.ink.value=B.texture;draw.uniforms.res.value.set(w,h);draw.uniforms.dpr.value=ratio;blur.uniforms.map.value=C2.texture;measure()};
  const small=()=>W/H<1||W<=760;
  const pose=(o,kind)=>{const vw=viewH*W/H,s=small();
    if(kind==='index')return{s:Math.min(vw*.34/o.w,viewH*.5/o.h),x:vw*.27,y:-viewH*.02};
    if(o.key==='hole')return{s:Math.min(vw*(s?1.45:.8)/o.w,viewH*.72/o.h),x:0,y:-viewH*(s?.12:.17)};
    if(o.key==='letters')return{s:Math.min(vw*.84/o.w,viewH*.5/o.h),x:0,y:viewH*(s?.16:.11)};
    if(o.key==='orbit')return s?{s:Math.min(vw*.8/o.w,viewH*.3/o.h),x:0,y:viewH*.27}:{s:Math.min(vw*.4/o.w,viewH*.62/o.h),x:vw*.25,y:0};
    return s?{s:Math.min(vw*.8/o.w,viewH*.36/o.h),x:0,y:viewH*.09}:{s:Math.min(vw*.45/o.w,viewH*.56/o.h),x:vw*.06,y:viewH*.055}};

  const lenis=!still&&window.Lenis?new window.Lenis({autoRaf:false,lerp:.085,wheelMultiplier:.95,anchors:true}):null;
  // Words blur too: only the blocks on screen carry the filter, and only while the page moves fast.
  const gauss=document.querySelector('#smear feGaussianBlur'),safari=/^((?!chrome|android).)*safari/i.test(navigator.userAgent),seen=new Set();
  const watch=new IntersectionObserver(l=>{for(const e of l){if(e.isIntersecting){seen.add(e.target);e.target.classList.add('here')}else{seen.delete(e.target);e.target.style.filter=''}}});document.querySelectorAll('.blur').forEach(w=>watch.observe(w));
  let smeared=false;const smear=v=>{const on=v>.7;if(on)gauss.setAttribute('stdDeviation','0 '+v.toFixed(1));if(on||smeared)for(const w of seen)w.style.filter=on?(safari?`blur(${(v*.35).toFixed(1)}px)`:'url(#smear)'):'';smeared=on};

  const eye={x:innerWidth*.62,y:innerHeight*.4,r:0};
  const panes=[...document.querySelectorAll('.glass')],near_=new Set(),spot=new IntersectionObserver(l=>{for(const e of l)near_[e.isIntersecting?'add':'delete'](e.target);if(still)go()});panes.forEach(e=>{e.round=parseFloat(getComputedStyle(e).borderTopLeftRadius);spot.observe(e)});

  let resized=false,last=0,born=0,oldY=scrollY,speed=0,raf=0,slow=0,count=0,now=-1;const focus=new T.Vector3(),ga=new T.Color(looks.letters[0]),gb=new T.Color(looks.letters[1]);
  const frame=ms=>{
    raf=0;if(resized){resized=false;size()}lenis?.raf(ms);const s=ms/1000,gone=Math.max(.001,s-last),dt=Math.min(.05,gone);last=s;born||=s;const time=still?2:s-born,y=scrollY,h=innerHeight,k=v=>still?1:1-Math.exp(-dt*v);
    const v=still?0:(y-oldY)/gone/60;oldY=y;speed+=(v-speed)*k(16);if(Math.abs(speed)<.05)speed=0; // pixels in one sixtieth of a second
    const intro=still?1:1-(1-clamp((time-.1)/2.4))**2;let main=null,best=9;
    for(const n in things)things[n].group.visible=false;
    const place=(o,near,off,turn,kind,pop=1)=>{ // each thing comes up out of the distance, turns while its page is still, and leaves with the page
      const g=o.group,q=pose(o,kind),e=ease(near);g.visible=true;g.scale.setScalar(q.s*pop);const vh=viewH*(o.key==='hole'?1:.5);
      g.position.set(q.x,q.y-(1-near)*vh+off*viewH-speed*.005,o.key==='hole'?0:(1-e)*-22);
      if(o.key!=='hole')g.rotation.set(o.lx+(1-e)*.8+speed*.0014,o.ly+Math.sin(time*.3)*.08+(turn-.5)*.4-(1-e)*.75,(1-e)*-.25);
      o.move(time,o.key==='letters'?intro:e);const far=Math.abs(1-near)+off;if(far<best){best=far;main=o;focus.copy(g.position)}};
    const iTop=index.top,iNear=clamp(1-(iTop-y)/(h*.9)),iOff=clamp((y-(iTop+index.h-h))/h),showing=!small()&&iNear>0&&iOff<.9;
    for(const n in things){const o=things[n];o.peek+=((showing&&iOff<.04&&iNear>.5&&(hover||things.moon)===o?1:0)-o.peek)*k(9)}
    for(const p of panels){const near=clamp(1-(p.top-y)/(h*.96)),off=clamp((y-(p.top+p.h-h))/h);if(near<=0||off>=1||p.o.peek>.02)continue;place(p.o,near,off,clamp((y-p.top)/Math.max(1,p.h-h)))}
    if(showing)for(const n in things){const o=things[n];if(o.peek>.02)place(o,iNear*(.55+.45*o.peek),iOff,.5,'index',ease(o.peek))}
    if(main){ga.lerp(main.ca,k(5));gb.lerp(main.cb,k(5))}draw.uniforms.ga.value.copy(ga);draw.uniforms.gb.value.copy(gb);
    cam.updateMatrixWorld();
    // the lens drifts over the drawing by itself
    focus.project(cam);const wide=main?.key==='letters'?.24:.075,ex=(focus.x*.5+.5)*W+Math.sin(time*.45)*W*wide,ey=(.5-focus.y*.5)*H+Math.cos(time*.6)*H*.05;
    eye.x+=(ex-eye.x)*k(5);eye.y+=(ey-eye.y)*k(5);const want=Math.min(W*(small()?.27:.18),H*.27)*(main?1:0)*intro;eye.r+=(want-eye.r)*k(6);
    let n=0;for(const e of near_){if(n===8)break;const b=e.getBoundingClientRect();if(b.width<2)continue;draw.uniforms.pane.value[n].set((b.left+b.width/2)*ratio,(H-b.top-b.height/2)*ratio,b.width/2*ratio,b.height/2*ratio);draw.uniforms.round_.value[n++]=Math.min(e.round,b.height/2,b.width/2)*ratio}
    for(;n<8;n++)draw.uniforms.pane.value[n].set(0,0,0,0);
    draw.uniforms.lens.value.set(eye.x*ratio,(H-eye.y)*ratio,eye.r*ratio);draw.uniforms.t.value=time;
    for(const o of shots){const top=o.y-y,on=o.ready&&top<h+140&&top+o.h>-140;o.m.visible=!!on;if(on){o.m.position.set(o.x+o.w/2,top+o.h/2,0);o.u.bend.value=clamp(-speed*.6,-45,45)}}
    blur.uniforms.go.value=clamp(speed*.38/h,-.04,.04);blur.uniforms.zoom.value=still?0:(1-intro)*.05+clamp(Math.abs(speed)/1500,0,.02);blur.uniforms.seed.value=(s*7)%1;
    smear(still||!fine?0:clamp(Math.abs(speed)*.055,0,2.6));
    let at=0;tops.forEach((t,i)=>{if(y+h*.5>=t)at=i});if(at!==now){ticks[now]?.removeAttribute('aria-current');ticks[at]?.setAttribute('aria-current','true');now=at}
    gl.setClearColor(0,0);gl.setRenderTarget(A);gl.clear();gl.render(scene,cam);gl.shadowMap.autoUpdate=false;swap(true);gl.setRenderTarget(B);gl.clear();gl.render(scene,cam);swap(false);gl.shadowMap.autoUpdate=true;
    gl.setRenderTarget(C2);gl.render(drawing,one);if(shots.length)gl.render(front,ortho);gl.setRenderTarget(null);gl.render(post,one);
    // a slow device gets fewer pixels rather than fewer frames
    if(!still&&time>3){slow+=gone;if(++count===50){if(slow/50>.021&&ratio>.8){ratio=Math.max(.8,ratio*.82);resized=true}slow=count=0}}
    if(!still)go();
  };
  const go=()=>{if(!raf&&!document.hidden)raf=requestAnimationFrame(frame)};
  addEventListener('resize',()=>{size();go()});new ResizeObserver(measure).observe(document.body);document.addEventListener('visibilitychange',()=>{last=performance.now()/1000;oldY=scrollY;go()});
  if(still)for(const n of ['scroll'])addEventListener(n,go,{passive:true});
  size();root.classList.add('alive');go();
}
