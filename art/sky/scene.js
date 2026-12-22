// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
//
// "The seal swims into the sky": a sea of clouds, day into night, ending in luno's logo.
// Scene.create(gl) returns a function draw(time, width, height, sample) for any time in seconds.
"use strict";

const Scene = (() => {
  const DURATION = 15;
  const JOINTS = 22;

  const FRAGMENT = `#version 300 es
precision highp float; precision highp sampler3D;
uniform vec2 size; uniform vec2 jitter; uniform float seed;
uniform vec3 eye, look; uniform float zoom;
uniform float wind, dusk, night, swim, curl;
uniform vec3 sunDir, moonDir, lightDir, lightCol;
uniform vec4 joint[${JOINTS}];     // the seal's spine: position, radius
uniform mat3 headTurn;             // columns: forward, up, side
uniform vec3 finRoot, finFwd, finUp; uniform float finBeat;
uniform vec3 tailFwd, tailUp;
uniform float cut, blink;       // for stills: no sky or clouds; eyes shut
uniform vec4 splash[3];            // where the seal broke through the clouds, and how long ago
uniform sampler3D puffs;
out vec4 colour;

float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
float ball(vec3 p, vec3 r){ float k=length(p/r), g=length(p/(r*r)); return k*(k-1.)/max(g,1e-4); }

// ---- the sky ----
vec3 sky(vec3 d){
  float h=clamp(d.y,-.12,1.);
  float g=pow(clamp(h*1.25+.1,0.,1.),.62);
  vec3 day=mix(vec3(.66,.85,1.),vec3(.07,.36,.86),g);
  vec3 eve=mix(vec3(1.,.66,.50),mix(vec3(.78,.50,.72),vec3(.20,.28,.62),smoothstep(.25,.8,g)),smoothstep(0.,.42,g));
  vec3 nig=mix(vec3(.13,.22,.44),vec3(.012,.030,.095),pow(g,.7));
  float s=max(dot(d,sunDir),0.);
  day+=vec3(1.,.95,.82)*(pow(s,6.)*.16+pow(s,60.)*.25);
  eve+=vec3(1.,.55,.28)*(pow(s,4.)*.35+pow(s,40.)*.6);
  vec3 c=mix(day,eve,dusk); c=mix(c,nig,night);
  c+=vec3(1.6,1.4,1.1)*smoothstep(.9994,.9998,s)*(1.-night);
  return c;
}
float star(vec2 uv,float scale,float rare){
  vec2 g=uv*scale, i=floor(g), f=fract(g)-.5; float r=hash(i);
  if(r<rare) return 0.;
  vec2 o=(vec2(hash(i+3.1),hash(i+7.7))-.5)*.6;
  float tw=.75+.25*sin(wind*1.7+r*60.);
  return tw*smoothstep(.09,.0,length(f-o))*(r-rare)/(1.-rare);
}
vec3 heavens(vec3 d){
  vec3 c=sky(d);
  float dark=max(night,step(1.5,cut));
  if(dark>.01){
    vec2 uv=d.xy/(abs(d.z)+.35);
    float s=star(uv,46.,.86)*1.5+star(uv+4.,95.,.88)*.75+star(uv+9.,20.,.93)*2.2;
    float band=exp(-pow((uv.y-.55-.42*uv.x)*2.1,2.));
    float dust=texture(puffs,vec3(uv*.35,.3)).r;
    c+=night*(s*vec3(.86,.93,1.)*smoothstep(-.02,.22,d.y)+band*dust*dust*vec3(.10,.13,.24));
    // the moon
    float m=dot(d,moonDir);
    float a=acos(clamp(m,-1.,1.)), R=.058;
    vec3 x=normalize(cross(vec3(0,1,0),moonDir)), y=cross(moonDir,x);
    vec2 q=vec2(dot(d,x),dot(d,y))/R; float rr=dot(q,q);
    float disc=smoothstep(R*1.012,R*.988,a);
    float z=sqrt(max(1.-rr,0.));
    float maria=texture(puffs,vec3(q*.16+.31,.62)).r*.65+texture(puffs,vec3(q*.42+.1,.2)).r*.35;
    vec3 mc=vec3(1.,.965,.89)*(.80+.24*z)*(1.-.30*smoothstep(.42,.72,maria));
    c+=night*vec3(.42,.52,.80)*(exp(-a*5.5)*.33+exp(-a*18.)*.30);
    c=mix(c,mc*1.12,disc*dark);
  }
  return c;
}

// ---- the seal ----
vec2 spine(vec3 p){                 // distance, and how far along from tail (0) to head (1)
  float best=1e3, at=0.;
  for(int i=0;i<${JOINTS - 1};i++){
    vec4 a=joint[i], b=joint[i+1]; vec3 ab=b.xyz-a.xyz;
    float h=clamp(dot(p-a.xyz,ab)/dot(ab,ab),0.,1.);
    float d=length(p-a.xyz-ab*h)-mix(a.w,b.w,h);
    if(d<best) at=(float(i)+h)/float(${JOINTS - 1});
    best=smin(best,d,.06);
  }
  return vec2(best,at);
}
vec3 headSpace(vec3 p){ return (p-joint[${JOINTS - 1}].xyz)*headTurn; }
float flipper(vec3 q,float len,float wide){  // q.x along it, q.z across, q.y through
  float u=clamp(q.x/len,0.,1.);
  float w=wide*(.45+1.15*u-.85*u*u*u);
  q.y+=.10*q.x*q.x; q.z-=.10*u*u;
  return ball(q-vec3(len*.5,0,0),vec3(len*.56,.052*(1.25-.6*u),w));
}
float material; float along;
float seal(vec3 p, bool fine){
  vec2 b=spine(p); float d=b.x; along=b.y; material=0.;
  // hind flippers
  vec3 t=p-joint[0].xyz; vec3 ts=cross(tailFwd,tailUp);
  for(float s=-1.;s<2.;s+=2.){
    vec3 a=normalize(tailFwd+tailUp*s*.62+ts*s*.18), n=normalize(cross(a,cross(tailUp,a)+ts*.001)), c=cross(a,ts);
    vec3 q=vec3(dot(t,a),dot(t,ts)-s*.03,dot(t,normalize(c)));
    d=smin(d,flipper(q*vec3(1,1,s),.62,.15),.10);
  }
  // fore flippers
  vec3 side=cross(finFwd,finUp);
  for(float s=-1.;s<2.;s+=2.){
    vec3 r=p-finRoot-side*s*.30;
    vec3 a=normalize(side*s*(.62+.25*finBeat)-finUp*(.62-.50*finBeat)-finFwd*.62);
    vec3 c=normalize(finFwd-a*dot(finFwd,a)), n=cross(a,c);
    d=smin(d,flipper(vec3(dot(r,a),dot(r,n),-dot(r,c)),.82,.165),.07);
  }
  // head: x forward, y up, z side
  vec3 h=headSpace(p); vec3 m=vec3(h.xy,abs(h.z));
  d=smin(d,ball(h-vec3(.02,.03,0),vec3(.445,.415,.42)),.14);
  d=smin(d,ball(h-vec3(.36,-.07,0),vec3(.20,.17,.20)),.16);
  d=smin(d,length(m-vec3(.47,-.085,.085))-.105,.05);
  d=smin(d,ball(h-vec3(.42,-.19,0),vec3(.11,.055,.10)),.05);
  d+=.012*smoothstep(.05,.0,length(vec2(length(m.xy-vec2(.33,.11))-.0,m.z-.265))-.05); // eye sockets
  if(fine){
    float e=length(m-vec3(.318,.105,.232))-.088;           if(e<d&&blink<.5){d=e;material=1.;}
    float n=ball(h-vec3(.560,-.005,0),vec3(.050,.042,.068)); if(n<d){d=n;material=2.;}
  }
  return d;
}
vec3 normalAt(vec3 p){
  float w=length(headSpace(p))>.75?.030:.005; vec2 e=vec2(w,-w);
  return normalize(e.xyy*seal(p+e.xyy,true)+e.yyx*seal(p+e.yyx,true)+e.yxy*seal(p+e.yxy,true)+e.xxx*seal(p+e.xxx,true));
}

// ---- the clouds ----
float cloud(vec3 p,bool fine){
  float top=.25+.55*sin(p.x*.11+1.3)*sin(p.z*.13+.4);
  float h=(p.y+3.2)/(top+3.2);
  vec3 q=p+vec3(wind*.12,0,0);
  float n=texture(puffs,q*vec3(.052,.070,.052)).r;
  float d=0.;
  if(h>0.&&h<1.45){
    d=n-.36-.62*smoothstep(.35,1.40,h);
    d*=2.6;
  }
  for(int i=0;i<3;i++){
    vec4 s=splash[i]; float age=s.w;
    if(age>0.&&age<3.4){
      vec3 r=p-s.xyz-vec3(-.25*age,.42*age-.20*age*age,0); r.y*=.80;
      float R=.40+1.05*(1.-exp(-1.7*age));
      float ring=R*.42-abs(length(r)-R*.55);
      d=max(d,(ring*1.5+(texture(puffs,q*.23+age*.03).r-.62)*2.0)*smoothstep(3.4,.8,age)*smoothstep(0.,.18,age));
    }
  }
  if(d<=-.35) return 0.;
  if(fine){ float e=texture(puffs,q*.27).r*.65+texture(puffs,q*.71).r*.35; d-=(1.-e)*.62*(1.-.35*clamp(d,0.,1.)); }
  return clamp(d,0.,1.);
}
float shadow(vec3 p){
  float s=0.,t=.18;
  for(int i=0;i<5;i++){ s+=cloud(p+lightDir*t,false)*t*.55; t*=1.75; }
  return s;
}

void main(){
  vec2 uv=(gl_FragCoord.xy+jitter-.5*size)/size.y;
  vec3 f=normalize(look-eye), r=normalize(cross(f,vec3(0,1,0))), u=cross(r,f);
  vec3 d=normalize(f*zoom+r*uv.x+u*uv.y);
  float noise=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+seed*.61803);

  // the seal
  vec3 mid=joint[${JOINTS >> 1}].xyz; float B=dot(eye-mid,d), C=dot(eye-mid,eye-mid)-6.6; float disc=B*B-C;
  float hit=1e3; vec3 body=vec3(0); float cover=0., closest=1e3, nearT=0.;
  if(disc>0.){
    float t=max(-B-sqrt(disc),0.), end=-B+sqrt(disc);
    for(int i=0;i<80;i++){
      vec3 p=eye+d*t; float s=seal(p,true);
      if(s<.0016*t*.35){hit=t;break;}
      t+=s*.82; if(t>end)break;
    }
    if(hit<1e3){
      vec3 p=eye+d*hit; vec3 n=normalAt(p); seal(p,true); float mat=material, at=along;
      vec3 h=headSpace(p); vec3 m=vec3(h.xy,abs(h.z)); vec3 v=-d;
      vec3 up=vec3(0,1,0);
      // occlusion near the body, and light blocked by the clouds
      float ao=1.; for(float i=1.;i<4.;i++){ ao-=max(0.,(.09*i-seal(p+n*.09*i,false)))*1.5/i; } ao=clamp(ao,.25,1.);
      float lit=1.; { float t2=.05; for(int i=0;i<16;i++){ float s=seal(p+n*.02+lightDir*t2,false); lit=min(lit,9.*s/t2); t2+=clamp(s,.03,.25); if(lit<.02||t2>2.4)break; } lit=clamp(lit,0.,1.); }
      lit*=exp(-shadow(p)*1.6);
      vec3 zen=mix(mix(vec3(.42,.66,1.),vec3(.56,.46,.72),dusk),vec3(.075,.125,.30),night);
      vec3 low=mix(mix(vec3(.95,.98,1.),vec3(1.,.70,.62),dusk),vec3(.10,.15,.30),night);
      vec3 amb=mix(low,zen,.5+.5*n.y);
      vec3 pale=vec3(.62,.72,.92); vec3 lightHere=mix(lightCol,pale*dot(lightCol,vec3(.45)),night*.85);
      amb=mix(amb,pale*dot(amb,vec3(.36)),night*.8);
      vec3 base;
      if(mat<.5){
        float fk=at*${(JOINTS - 1).toFixed(1)}; vec3 ax=vec3(0);
        for(int j=0;j<${JOINTS - 1};j++){ float w=float(j)+.5-fk; ax+=(joint[j+1].xyz-joint[j].xyz)*exp(-w*w*.16); } ax=normalize(ax);
        vec3 bu=normalize(vec3(-ax.y,ax.x,0.)); float back=dot(n,bu);
        base=mix(vec3(.97,.975,.98),vec3(.68,.76,.87),smoothstep(-.35,1.,back));
        float muz=smoothstep(.17,.09,length((m-vec3(.47,-.085,.075))*vec3(.8,1.,1.)));
        base=mix(base,vec3(1.),muz*.75);
        base=mix(base,vec3(.20,.25,.36),.75*(1.-blink)*smoothstep(.125,.085,length(m-vec3(.318,.105,.232))));     // eye rim
        base=mix(base,vec3(1.),.7*smoothstep(.050,.022,length((m-vec3(.235,.285,.215))*vec3(1.,1.1,1.)))); // brow spots
        if(blink>.5){ vec2 q=(m.xy-vec2(.325,.115)); float lid=abs(length(q)-.075); base=mix(base,vec3(.10,.13,.22),smoothstep(.016,.008,lid)*step(q.y,-.012)*step(.12,m.z)); }
        float dots=1e3; for(int i=0;i<3;i++){ dots=min(dots,length(m.xy-vec2(.500-.035*float(i),-.060-.030*float(i-(i/2)*2)))); }
        base=mix(base,vec3(.32,.38,.50),.8*smoothstep(.012,.006,dots)*step(.10,m.z));
        float mouth=abs(h.y+.150-.9*abs(m.z-.075)*step(0.,m.z)*.25-.02*cos(m.z*22.));
        base=mix(base,vec3(.22,.26,.36),.85*smoothstep(.012,.005,mouth)*step(.40,h.x)*step(m.z,.15));
        base=mix(base,vec3(.22,.26,.36),.85*smoothstep(.010,.004,abs(h.z))*step(.52,h.x)*step(h.y,-.035)*step(-.13,h.y));
      } else base=mat<1.5?vec3(.018,.022,.040):vec3(.045,.055,.085);
      float nl=dot(n,lightDir); float wrap=clamp((nl+.35)/1.35,0.,1.);
      vec3 key=lightHere*(wrap*mix(.35,1.,lit));
      body=base*.95*(key*(1.+1.05*night)+amb*ao*mix(.60,1.9,night));
      if(mat<.5) body+=base*lightCol*.10*pow(clamp(dot(d,lightDir),0.,1.),3.)*ao;            // light through the fur's edge
      float fr=pow(1.-max(dot(n,v),0.),4.);
      vec3 hv=normalize(v+lightDir);
      float gloss=mat<.5?46.:260., amt=mat<.5?.30:1.8;
      body+=lightCol*lit*amt*pow(max(dot(n,hv),0.),gloss);
      body+=sky(reflect(d,n))*(mat<.5?.05+.42*fr*ao:.10+.5*fr);
      if(mat>.5&&mat<1.5){ vec3 c=normalize(m-vec3(.318,.105,.232)); body+=vec3(1.)*(1.-.35*night)*smoothstep(.955,.975,dot(c,normalize(vec3(.62,.62,.52)))); body+=vec3(.35)*smoothstep(.97,.985,dot(c,normalize(vec3(.75,-.28,.62)))); }
    }
    // whiskers: thin lines, drawn as light rather than solid
    if(hit>=1e3||material<.5){
      for(int k=0;k<6;k++){
        float s=k<3?1.:-1.; float i=float(k%3);
        vec3 a=joint[${JOINTS - 1}].xyz+headTurn*vec3(.49-.03*i,-.055-.032*i,.150*s);
        vec3 b=joint[${JOINTS - 1}].xyz+headTurn*vec3(.40-.10*i,-.075-.085*i,.50*s);
        vec3 ab=b-a, w=a-eye; float A=dot(ab,ab), M=dot(ab,d), W=dot(ab,w), D=dot(d,w);
        float q=clamp((M*D-W)/(A-M*M),0.,1.); vec3 pt=a+ab*q; float tt=dot(pt-eye,d);
        float dist=length(eye+d*tt-pt);
        if(tt<hit+.03) cover=max(cover,(1.-q*.8)*smoothstep(.0075,.0025,dist));
      }
    }
  }

  if(cut>.5){
    float a=acos(clamp(dot(d,moonDir),-1.,1.)); float disc=smoothstep(.0590,.0570,a)*step(1.5,cut);
    vec3 c=hit<1e3?body:(disc>0.?heavens(d):vec3(0)); float A=hit<1e3?1.:max(disc,cover*.8);
    if(hit>=1e3&&disc<=0.) c=vec3(.55,.63,.78);
    c=pow(max(c*(1.+c*.10)/(1.+c*.32)*1.13,0.),vec3(.94));
    colour=vec4(c*A,A); return;
  }
  // the clouds, front to back
  vec3 back=hit<1e3?body:heavens(d);
  if(cover>0.) back=mix(back,mix(vec3(.93,.96,1.),vec3(.55,.63,.85),night),cover*.8);
  float topY=2.6, t0=0., t1=70.;
  if(eye.y>topY){ if(d.y>=0.) t1=0.; else t0=(topY-eye.y)/d.y; }
  else if(d.y>0.) t1=min(t1,(topY-eye.y)/d.y);
  if(d.y<0.) t1=min(t1,(-3.2-eye.y)/d.y);
  t1=min(t1,hit);
  vec3 sum=vec3(0); float T=1.;
  vec3 ambTop=mix(mix(vec3(.66,.80,1.),vec3(.70,.50,.70),dusk),vec3(.060,.095,.215),night);
  vec3 ambLow=mix(mix(vec3(.50,.68,.94),vec3(.56,.40,.62),dusk),vec3(.030,.050,.125),night);
  float mu=dot(d,lightDir); float phase=.72+.55*pow(max(mu,0.),6.)+.9*pow(max(mu,0.),40.);
  float t=t0, stepLen;
  t+=noise*.10;
  for(int i=0;i<110;i++){
    if(t>t1||T<.012) break;
    stepLen=max(.075,.022*t);
    vec3 p=eye+d*t; float c=cloud(p,true);
    if(c>.004){
      float s=shadow(p);
      vec3 li=lightCol*phase*(exp(-s*2.1)*.86+exp(-s*.5)*.20)*(1.-.45*exp(-c*7.));
      vec3 am=mix(ambLow,ambTop,clamp(p.y*.32+.72,0.,1.));
      vec3 col=(li+am*.62);
      float haze=1.-exp(-t*.030-.00055*t*t); col=mix(col,sky(normalize(vec3(d.x,max(d.y,.015),d.z))),haze);
      float a=1.-exp(-c*stepLen*4.6);
      sum+=T*a*col; T*=1.-a;
    }
    t+=stepLen*(c>.004?.8:1.25);
  }
  if(hit>=1e3) back=mix(back,sky(normalize(vec3(d.x,.015,d.z))),smoothstep(.05,-.05,d.y)); // far clouds melt into the horizon
  vec3 c=sum+T*back;
  c=c*(1.+c*.10)/(1.+c*.32)*1.13;                      // soft shoulder, keeps whites clean
  c=pow(max(c,0.),vec3(.94));
  vec2 vg=gl_FragCoord.xy/size-.5; c*=1.-.22*dot(vg,vg);
  colour=vec4(c+(hash(gl_FragCoord.xy+seed)-.5)/255.,1.);
}`;

  // ---- noise: round puffs, tiling, baked once ----
  function puffTexture(gl) {
    const N = 64;
    let state = 7;
    const random = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const layer = cells => {
      const points = Array.from({ length: cells ** 3 }, () => [random(), random(), random()]);
      const out = new Float32Array(N ** 3);
      for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o++) {
        const px = (x / N) * cells, py = (y / N) * cells, pz = (z / N) * cells;
        const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
        let best = 9;
        for (let c = -1; c < 2; c++) for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) {
          const w = v => (v + cells) % cells;
          const q = points[w(iz + c) * cells * cells + w(iy + b) * cells + w(ix + a)];
          const dx = ix + a + q[0] - px, dy = iy + b + q[1] - py, dz = iz + c + q[2] - pz;
          best = Math.min(best, dx * dx + dy * dy + dz * dz);
        }
        out[o] = 1 - Math.min(1, Math.sqrt(best));
      }
      return out;
    };
    const layers = [layer(4), layer(8), layer(15)];
    const data = new Uint8Array(N ** 3);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.max(0, Math.min(255, 255 * (0.60 * layers[0][i] + 0.27 * layers[1][i] + 0.13 * layers[2][i]) * 1.28 - 12));
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, N, N, N, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    for (const [k, v] of [["MIN_FILTER", "LINEAR"], ["MAG_FILTER", "LINEAR"], ["WRAP_S", "REPEAT"], ["WRAP_T", "REPEAT"], ["WRAP_R", "REPEAT"]]) {
      gl.texParameteri(gl.TEXTURE_3D, gl["TEXTURE_" + k], gl[v]);
    }
  }

  // ---- movement ----
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const ease = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * x * (x * (6 * x - 15) + 10); };
  const mix = (a, b, t) => a + (b - a) * t;
  const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
  const norm = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

  const SPEED = 2.5;
  const heightKeys = [[-1, -2.6], [0, -2.2], [1.15, .2], [2.2, 1.55], [3.2, .35], [4.0, -.75], [4.8, .15], [5.9, 1.5], [7.2, 1.25], [8.4, 1.75], [9.6, 2.7], [11, 4.2], [12.2, 5.0], [13.4, 5.2], [16, 5.25]];
  function height(t) { // a smooth curve through the keys
    let i = 0;
    while (i < heightKeys.length - 2 && heightKeys[i + 1][0] < t) i++;
    const slope = j => {
      const a = heightKeys[Math.max(0, j - 1)], b = heightKeys[Math.min(heightKeys.length - 1, j + 1)];
      return (b[1] - a[1]) / (b[0] - a[0]);
    };
    const [t0, y0] = heightKeys[i], [t1, y1] = heightKeys[i + 1], h = t1 - t0, x = clamp((t - t0) / h, 0, 1);
    return (2 * x ** 3 - 3 * x ** 2 + 1) * y0 + (x ** 3 - 2 * x ** 2 + x) * h * slope(i) + (3 * x ** 2 - 2 * x ** 3) * y1 + (x ** 3 - x ** 2) * h * slope(i + 1);
  }
  // Distance travelled; the seal comes to rest at the end.
  const travel = t => { let x = 0; for (let s = 0; s < t; s += .02) x += .02 * SPEED * (1 - ease(9.8, 12.4, s)); return x; };

  const LENGTH = 3.1;
  const WIDTH = [.075, .105, .15, .21, .275, .34, .395, .435, .46, .47, .47, .46, .45, .435, .42, .405, .39, .38, .37, .365, .37, .38];

  function pose(t) {
    const curl = ease(10.9, 13.0, t);
    const head = [travel(t), height(t), 0];
    const back = [travel(t - .1), height(t - .1), 0];
    let angle = Math.atan2(head[1] - back[1], head[0] - back[0] + 1e-6 + .02);
    angle = mix(clamp(angle, -1.0, 1.0), 1.42, curl);
    const beat = t * 5.0 - .5 * ease(9, 12, t);
    // Walk from the head to the tail, turning a little at each joint.
    const n = JOINTS - 1, step = LENGTH / n;
    const points = [];
    let at = [...head, 0];
    const wave = 1 - .93 * curl;
    let theta = angle;
    for (let i = n; i >= 0; i--) {
      const u = 1 - i / n; // 0 at the head
      points[i] = [at[0], at[1], at[2], WIDTH[i]];
      const swing = wave * .085 * Math.sin(beat - u * 4.2) * (.25 + 1.6 * u);
      const follow = (1 - curl) * .5 * (angle - pathAngle(t - u * LENGTH / SPEED)) / n * 1.2;
      const bend = curl * 2.95 / n * (1.02 - .1 * Math.cos(u * 6.28));
      theta -= swing + follow + bend;
      at = [at[0] - Math.cos(theta) * step, at[1] - Math.sin(theta) * step, at[2], 0];
    }
    const dir = (i, j) => norm([points[j][0] - points[i][0], points[j][1] - points[i][1], 0]);
    // The head looks where it is going and a little towards us.
    const neck = dir(n - 3, n);
    const lift = mix(-.10 * Math.sin(beat), -1.22, curl);
    const c = Math.cos(lift), s = Math.sin(lift);
    const flat = [neck[0] * c - neck[1] * s, neck[0] * s + neck[1] * c, 0];
    const turn = mix(.42 + .16 * Math.sin(t * .8), .16, curl);
    const forward = norm([flat[0] * Math.cos(turn), flat[1] * Math.cos(turn), Math.sin(turn)]);
    const side = norm(cross(forward, [-flat[1], flat[0], 0]));
    const up = cross(side, forward);
    const f = 14, finFwd = dir(f - 1, f + 1), finUp = [-finFwd[1], finFwd[0], 0];
    const stroke = mix(.45 * Math.sin(beat * .5 + .6), -.35, curl);
    const tail = dir(1, 0), tailUp = [-tail[1], tail[0], 0];
    return { points, forward, up, side, finRoot: add(points[f].slice(0, 3), finUp, -.13), finFwd, finUp, stroke, tail, tailUp, curl };
  }
  function pathAngle(t) {
    return clamp(Math.atan2(height(t) - height(t - .1), travel(t) - travel(t - .1) + .02), -1, 1);
  }

  function frame(t) {
    const p = pose(t);
    const centre = p.points[Math.round(JOINTS * .55)];
    const settle = ease(9.6, 13.2, t);
    // Before the end the camera drifts beside the seal; at the end it faces the crescent with the moon in its curve.
    const x = travel(t) - 1.5;
    const target = [mix(x + .55, p.points[10][0] + .15, settle), mix(mix(.75, 1.25, ease(4, 7, t)), p.points[10][1] + .50, ease(8.2, 12.8, t)), 0];
    const swing = mix(.30 - .035 * t, 0, settle);
    const far = mix(8.6 - .9 * ease(3.8, 6.5, t), 9.2, settle);
    const eye = [target[0] + Math.sin(swing) * far, target[1] + mix(.55, -.55, settle), Math.cos(swing) * far];
    const dusk = ease(4.9, 6.9, t);
    const night = ease(6.8, 8.7, t);
    const sunH = mix(.62, -.10, ease(3.2, 7.4, t));
    const sunDir = norm([-.62, sunH, -.62]);
    // The moon stands exactly in the crescent's hollow once the seal has come to rest.
    const rest = [(p.points[0][0] + p.points[JOINTS - 3][0]) / 2, mix(p.points[0][1], p.points[JOINTS - 3][1], .5) + .20, 0];
    const hollow = norm(add(rest, eye, -1));
    const rise = norm([.40, mix(-.05, .34, ease(7.4, 11, t)), -.86]);
    const moonDir = norm(rise.map((v, i) => mix(v, hollow[i], ease(10.2, 13, t))));
    const moonLight = norm(add(moonDir, [-.35, .55, 1.0]));
    const k = ease(6.8, 8.4, t);
    const lightDir = norm(add(norm([-.50, Math.max(sunH, .10), .30]), moonLight, 0).map((v, i) => mix(v, moonLight[i], k)));
    const day = [1.08, 1.03, .95], gold = [1.32, .74, .47], silver = [.50, .60, .88];
    const lightCol = [0, 1, 2].map(i => mix(mix(day[i], gold[i], dusk), silver[i], night));
    const splash = [[1.02, 0], [3.62, 1], [4.75, 2]].map(([when]) => [travel(when) - .1, .15, 0, t - when]);
    return { ...p, eye, look: target, zoom: 1.75, wind: t, dusk, night, sunDir, moonDir, lightDir, lightCol, splash };
  }

  function create(gl) {
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, "#version 300 es\nvoid main(){gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0,1);}"));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    puffTexture(gl);
    const at = name => gl.getUniformLocation(program, name);
    return (t, width, height_, sample = 0, still = null) => {
      const f = frame(t);
      if (still) { // the seal alone, in daylight, filling the picture
        const xs = f.points.map(p => p[0]), ys = f.points.map(p => p[1]);
        const middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, 0];
        f.look = add(middle, still.shift ?? [0, 0, 0]);
        f.eye = add(f.look, [Math.sin(still.yaw ?? 0) * still.far, still.rise ?? .3, Math.cos(still.yaw ?? 0) * still.far]);
        if (!still.film) Object.assign(f, { dusk: 0, night: still.night ?? 0, lightDir: norm(still.light ?? [-.45, .8, .55]), lightCol: still.lightCol ?? [1.05, 1.02, .97] });
        f.moonDir = norm(add([(f.points[0][0] + f.points[JOINTS - 3][0]) / 2, (f.points[0][1] + f.points[JOINTS - 3][1]) / 2 + .20, 0], f.eye, -1));
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.uniform1f(at("cut"), still ? (still.moon ? 2 : 1) : 0);
      gl.uniform1f(at("blink"), still?.blink ? 1 : 0);
      gl.viewport(0, 0, width, height_);
      gl.uniform2f(at("size"), width, height_);
      gl.uniform2f(at("jitter"), ((sample * .7549) % 1) - .5, ((sample * .5698) % 1) - .5);
      for (const [name, v] of Object.entries({ seed: sample + (t * 24) % 64, zoom: f.zoom, wind: f.wind, dusk: f.dusk, night: f.night, finBeat: f.stroke, curl: f.curl })) gl.uniform1f(at(name), v);
      for (const [name, v] of Object.entries({ eye: f.eye, look: f.look, sunDir: f.sunDir, moonDir: f.moonDir, lightDir: f.lightDir, lightCol: f.lightCol, finRoot: f.finRoot, finFwd: f.finFwd, finUp: f.finUp, tailFwd: f.tail, tailUp: f.tailUp })) gl.uniform3fv(at(name), v);
      gl.uniform4fv(at("joint"), f.points.flat());
      gl.uniform4fv(at("splash"), f.splash.flat());
      gl.uniformMatrix3fv(at("headTurn"), false, [...f.forward, ...f.up, ...f.side]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }
  return { create, DURATION };
})();
if (typeof module !== "undefined") module.exports = Scene;
