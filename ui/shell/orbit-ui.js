// Gravity lab: a 3D N-body simulation drawn with WebGL2. Physics: orbit.js (LunoOrbit).
// Opened from the command bar ("Gravity lab"), Settings, or Ctrl/⌘+Shift+O.
// Drag to look around, scroll to zoom, hold Shift (or press T) and drag to throw a moon.
(() => {
  "use strict";
  const { Sim, PRESETS, load, radius, H } = LunoOrbit;
  let root = null, prevFocus = null, raf = 0, sim, gl, R, canvas;
  const st = { preset: "moons", speed: 1, paused: false, tool: false, mass: 0.2, trails: true, grid: true, follow: 0, sel: 0 };
  const cam = { yaw: 0.6, pitch: 0.42, dist: 9, want: 9, target: [0, 0, 0] };
  let aim = null, drag = null, fps = 0, uiAt = 0;
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------- maths (column-major 4x4)
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
  function view() {
    const cp = Math.cos(cam.pitch), f = [Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), Math.cos(cam.yaw) * cp];
    const eye = cam.target.map((t, k) => t + f[k] * cam.dist), r = norm(cross([0, 1, 0], f)), u = cross(f, r);
    const t = Math.tan(0.42), asp = canvas.width / canvas.height, n = 0.02, far = 400;
    const V = [r[0], u[0], f[0], 0, r[1], u[1], f[1], 0, r[2], u[2], f[2], 0, -dot(r, eye), -dot(u, eye), -dot(f, eye), 1];
    const P = [1 / (t * asp), 0, 0, 0, 0, 1 / t, 0, 0, 0, 0, -(far + n) / (far - n), -1, 0, 0, (-2 * far * n) / (far - n), 0];
    const M = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) M[c * 4 + i] += P[k * 4 + i] * V[c * 4 + k];
    return { M, eye, r, u, f, t, asp };
  }
  const ray = (e) => { const b = canvas.getBoundingClientRect(), c = view(), x = ((e.clientX - b.left) / b.width * 2 - 1) * c.t * c.asp, y = (1 - (e.clientY - b.top) / b.height * 2) * c.t; return { o: c.eye, d: norm([0, 1, 2].map((k) => c.r[k] * x + c.u[k] * y - c.f[k])) }; };
  // Point on the horizontal plane through the camera's target.
  function onPlane(e) { const q = ray(e), t = (cam.target[1] - q.o[1]) / q.d[1]; if (!(t > 0) || t > 150) return null; return q.o.map((o, k) => o + q.d[k] * t); }
  function pick(e) {
    const q = ray(e); let best = null, bt = 1e9;
    for (const b of sim.bodies) { const v = sub(b.p, q.o), t = dot(v, q.d), d = Math.hypot(...sub(v, q.d.map((x) => x * t))); if (t > 0 && t < bt && d < Math.max(b.r, t * 0.018)) { best = b; bt = t; } }
    return best;
  }

  // ---------------------------------------------------------------- shaders
  const HEAD = "#version 300 es\nprecision highp float;\n";
  const NOISE = `float h3(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float vn(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*vn(p);p=p*2.03+7.1;a*=.5;}return s;}\n`;
  // Each body is a camera-facing quad; the fragment shader intersects the true sphere, so the
  // silhouette, lighting, eclipses' shadows and depth are exact at any zoom.
  const BODY_V = HEAD + `uniform mat4 M;uniform vec3 C,cr,cu,eye;uniform float rad,grow;out vec3 w;void main(){vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;w=C+(cr*q.x+cu*q.y)*rad*grow;gl_Position=M*vec4(w,1);}`;
  const BODY_F = HEAD + NOISE + `uniform mat4 M;uniform vec3 C,eye,col,sun;uniform float rad,spin,seed,star,sel;uniform vec4 occ[24];uniform int nocc;in vec3 w;out vec4 o;
void main(){vec3 d=normalize(w-eye),e=eye-C;float b=dot(e,d),c=dot(e,e)-rad*rad,h=b*b-c;if(h<0.)discard;vec3 p=eye+d*(-b-sqrt(h)),n=(p-C)/rad;
float cs=cos(spin),sn=sin(spin);vec3 q=vec3(cs*n.x+sn*n.z,n.y,-sn*n.x+cs*n.z);vec3 k;float rim=1.-max(dot(n,-d),0.);
if(star>.5){float g=fbm(q*5.+seed+spin*.6);k=col*(.55+.85*g)*(1.1-.5*rim)+vec3(.2,.12,.05)*g*g;}
else{float g=fbm(q*vec3(2.6,4.2,2.6)+seed*3.),f=fbm(q*9.+seed);vec3 base=col*(.5+.95*g)*(.82+.36*f);
vec3 l=sun-p;float ld=length(l);l/=ld;float lit=smoothstep(-.06,.22,dot(n,l))*max(dot(n,l)*.9+.1,0.);
for(int i=0;i<nocc;i++){vec3 v=occ[i].xyz-p;float t=dot(v,l);if(t>0.&&t<ld){float m=length(v-l*t);lit*=smoothstep(occ[i].w*.82,occ[i].w*1.12,m);}}
k=base*(lit*1.5+.035)+col*pow(rim,3.)*(.08+lit*.5);}
k+=sel*pow(rim,2.5)*vec3(.5,.6,.7);vec4 z=M*vec4(p,1);gl_FragDepth=z.z/z.w*.5+.5;o=vec4(pow(k,vec3(.86)),1);}`;
  const GLOW_F = HEAD + `uniform vec3 C,cr,cu,col;uniform float rad,grow;in vec3 w;out vec4 o;void main(){vec3 v=(w-C)/(rad*grow);float d=length(vec2(dot(v,cr),dot(v,cu)));float g=pow(max(1.-d,0.),3.)*.85;o=vec4(col*g,1);}`;
  const LINE_V = HEAD + `uniform mat4 M;layout(location=0)in vec3 p;layout(location=1)in vec4 c;out vec4 k;void main(){k=c;gl_Position=M*vec4(p,1);}`;
  const LINE_F = HEAD + `in vec4 k;out vec4 o;void main(){o=vec4(k.rgb*k.a,1);}`;
  const DUST_V = HEAD + `uniform mat4 M;uniform float px;uniform vec3 sun;uniform vec4 occ[24];uniform int nocc;layout(location=0)in vec3 p;out float a;void main(){gl_Position=M*vec4(p,1);gl_PointSize=clamp(px/gl_Position.w,1.,5.);vec3 l=normalize(sun-p);float s=1.;for(int i=0;i<nocc;i++){vec3 v=occ[i].xyz-p;float t=dot(v,l);if(t>0.)s*=smoothstep(occ[i].w*.9,occ[i].w*1.05,length(v-l*t));}a=clamp(px/gl_Position.w,.25,1.)*(.12+.88*s);}`;
  const DUST_F = HEAD + `uniform vec3 col;in float a;out vec4 o;void main(){o=vec4(col*a*.62,1);}`;
  const STAR_V = HEAD + `uniform mat4 M;uniform vec3 eye;uniform float dpr;layout(location=0)in vec4 p;out float a;void main(){gl_Position=M*vec4(eye+p.xyz*200.,1);a=p.w;gl_PointSize=dpr*(1.+p.w*p.w*1.6);}`;
  const STAR_F = HEAD + `in float a;out vec4 o;void main(){o=vec4(vec3(.82,.88,1.)*a*.8,1);}`;
  // The gravity sheet: depth at each point is the real potential, -sum(m/r), softened and scaled.
  const GRID_V = HEAD + `uniform mat4 M;uniform vec3 at;uniform float span,scale;uniform vec4 mass[24];uniform int nm;layout(location=0)in vec2 g;out float a;void main(){vec3 p=vec3(at.x+g.x*span,at.y,at.z+g.y*span);float w=0.;for(int i=0;i<nm;i++)w+=mass[i].w/sqrt(dot(p.xz-mass[i].xz,p.xz-mass[i].xz)+span*span*.0018);p.y-=span*.42*(1.-exp(-w*scale));p.y-=span*.09;a=(1.-smoothstep(.55,1.,length(g)))*(.17+.42*(1.-exp(-w*scale)));gl_Position=M*vec4(p,1);}`;
  const GRID_F = HEAD + `uniform vec3 col;in float a;out vec4 o;void main(){o=vec4(col*a,1);}`;

  function prog(v, f) {
    const p = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace("[0]", "")] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  function buffer(size, layout, data) {
    const vao = gl.createVertexArray(), b = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data || size, data ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW);
    const stride = layout.reduce((a, x) => a + x, 0) * 4; let off = 0;
    layout.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, off); off += n * 4; });
    return { vao, b, n: data ? data.length * 4 / stride : 0 };
  }
  function setup() {
    gl = canvas.getContext("webgl2", { antialias: true, alpha: false }); if (!gl) return false;
    const stars = new Float32Array(1600 * 4); for (let i = 0; i < 1600; i++) { const z = Math.random() * 2 - 1, a = Math.random() * 6.2832, s = Math.sqrt(1 - z * z); stars.set([s * Math.cos(a), z, s * Math.sin(a), Math.random() ** 4 * 0.95 + 0.05], i * 4); }
    const N = 56, D = 112, g = []; for (let i = 0; i <= N; i++) { const a = (i / N) * 2 - 1; for (let j = 0; j < D; j++) { const p = (j / D) * 2 - 1, q = ((j + 1) / D) * 2 - 1; g.push(a, p, a, q, p, a, q, a); } }
    R = { body: prog(BODY_V, BODY_F), glow: prog(BODY_V, GLOW_F), line: prog(LINE_V, LINE_F), dust: prog(DUST_V, DUST_F), star: prog(STAR_V, STAR_F), grid: prog(GRID_V, GRID_F),
      stars: buffer(0, [4], stars), sheet: buffer(0, [2], new Float32Array(g)), lines: buffer(24 * 600 * 2 * 7 * 4, [3, 4]), grains: buffer(6000 * 12, [3]), none: gl.createVertexArray(), lbuf: new Float32Array(24 * 600 * 2 * 7), gbuf: new Float32Array(6000 * 3) };
    return true;
  }

  // ---------------------------------------------------------------- drawing
  function draw() {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h); gl.clearColor(0.012, 0.014, 0.022, 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const c = view(), B = sim.bodies, suns = B.filter((b) => b.star), sun = suns.length ? suns.reduce((a, b) => (b.m > a.m ? b : a)).p : cam.target.map((t, k) => t + [70, 26, -22][k]);
    const use = (P) => { gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.M, false, c.M); return P.u; };
    const occ = new Float32Array(24 * 4), rocks = B.filter((b) => !b.star); rocks.forEach((b, i) => occ.set([...b.p, b.r], i * 4));
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.disable(gl.DEPTH_TEST);
    let u = use(R.star); gl.uniform3fv(u.eye, c.eye); gl.uniform1f(u.dpr, dpr); gl.bindVertexArray(R.stars.vao); gl.drawArrays(gl.POINTS, 0, R.stars.n);
    // solid bodies
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.bindVertexArray(R.none); u = use(R.body);
    gl.uniform3fv(u.eye, c.eye); gl.uniform3fv(u.cr, c.r); gl.uniform3fv(u.cu, c.u); gl.uniform3fv(u.sun, sun); gl.uniform1f(u.grow, 1.6);
    const ghost = aim && aim.p ? [{ id: -1, p: aim.p, r: radius(st.mass), color: [0.85, 0.88, 0.95], seed: 3, spin: 0, star: false }] : [];
    for (const b of [...B, ...ghost]) {
      const others = rocks.filter((x) => x !== b), o2 = new Float32Array(24 * 4); others.forEach((x, i) => o2.set([...x.p, x.r], i * 4));
      gl.uniform4fv(u.occ, o2); gl.uniform1i(u.nocc, others.length); gl.uniform3fv(u.C, b.p); gl.uniform1f(u.rad, b.r); gl.uniform3fv(u.col, b.color); gl.uniform1f(u.spin, sim.t * b.spin); gl.uniform1f(u.seed, b.seed); gl.uniform1f(u.star, b.star ? 1 : 0); gl.uniform1f(u.sel, b.id === st.sel ? 1 : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    // everything see-through: light adds up, hidden behind bodies
    gl.enable(gl.BLEND); gl.depthMask(false);
    if (st.grid && B.length) {
      u = use(R.grid); const span = Math.max(4, cam.dist * 1.5), total = B.reduce((s, b) => s + b.m, 0), ms = new Float32Array(24 * 4); B.forEach((b, i) => ms.set([...b.p, b.m], i * 4));
      gl.uniform3fv(u.at, cam.target); gl.uniform1f(u.span, span); gl.uniform1f(u.scale, (span * 0.16) / total); gl.uniform4fv(u.mass, ms); gl.uniform1i(u.nm, B.length); gl.uniform3fv(u.col, [0.35, 0.55, 0.75]); gl.bindVertexArray(R.sheet.vao); gl.drawArrays(gl.LINES, 0, R.sheet.n);
    }
    if (sim.dustN) {
      for (let i = 0; i < sim.dustN; i++) { R.gbuf[i * 3] = sim.dust[i * 6]; R.gbuf[i * 3 + 1] = sim.dust[i * 6 + 1]; R.gbuf[i * 3 + 2] = sim.dust[i * 6 + 2]; }
      u = use(R.dust); gl.uniform1f(u.px, h * 0.017); gl.uniform3fv(u.sun, sun); gl.uniform4fv(u.occ, occ); gl.uniform1i(u.nocc, rocks.length); gl.uniform3fv(u.col, [0.9, 0.82, 0.7]);
      gl.bindVertexArray(R.grains.vao); gl.bindBuffer(gl.ARRAY_BUFFER, R.grains.b); gl.bufferSubData(gl.ARRAY_BUFFER, 0, R.gbuf, 0, sim.dustN * 3); gl.drawArrays(gl.POINTS, 0, sim.dustN);
    }
    let n = 0; const seg = (a, b, col, x, y) => { if ((n + 2) * 7 <= R.lbuf.length) { R.lbuf.set([...a, ...col, x], n++ * 7); R.lbuf.set([...b, ...col, y], n++ * 7); } };
    if (st.trails) for (const b of B) { const T = b.trail, L = T.length; for (let i = 1; i < L; i++) seg(T[i - 1], T[i], b.color, ((i - 1) / L) ** 1.6 * 0.8, (i / L) ** 1.6 * 0.8); if (L) seg(T[L - 1], b.p, b.color, 0.8, 0.8); }
    if (aim && aim.path) { const P = aim.path, col = P.impact ? [1, 0.45, 0.35] : [0.75, 0.9, 1]; for (let i = 1; i < P.length; i++) if (i % 3) seg(P[i - 1], P[i], col, 0.9 * (1 - i / P.length), 0.9 * (1 - i / P.length)); seg(aim.p, aim.to, [1, 1, 1], 0.8, 0.25); }
    if (n) { use(R.line); gl.bindVertexArray(R.lines.vao); gl.bindBuffer(gl.ARRAY_BUFFER, R.lines.b); gl.bufferSubData(gl.ARRAY_BUFFER, 0, R.lbuf, 0, n * 7); gl.drawArrays(gl.LINES, 0, n); }
    u = use(R.glow); gl.bindVertexArray(R.none); gl.uniform3fv(u.cr, c.r); gl.uniform3fv(u.cu, c.u); gl.uniform1f(u.grow, 4.5);
    for (const b of suns) { gl.uniform3fv(u.C, b.p); gl.uniform1f(u.rad, b.r); gl.uniform3fv(u.col, b.color); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    gl.depthMask(true);
  }

  function frame(now) {
    if (!root) return; raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - (frame.last || now)) / 1000); frame.last = now; if (dt) fps += (1 / dt - fps) * 0.06;
    if (!st.paused && !aim) sim.advance(dt * st.speed * 0.6);
    const long = 420; // trail points, one per 1/40 time unit
    if (sim.t - (frame.tr ?? -1) >= 0.025 || sim.t < frame.tr) { frame.tr = sim.t; for (const b of sim.bodies) { b.trail.push([...b.p]); if (b.trail.length > long) b.trail.shift(); } }
    const f = sim.bodies.find((b) => b.id === st.follow), want = f ? f.p : sim.centre(), k = f ? Math.min(1, dt * 9) : Math.min(1, dt * 3);
    for (let i = 0; i < 3; i++) cam.target[i] += (want[i] - cam.target[i]) * k;
    cam.dist += (cam.want - cam.dist) * Math.min(1, dt * 8);
    if (!drag && !aim && !st.paused && !calm() && st.sel === 0) cam.yaw += dt * 0.03;
    draw(); if (now - uiAt > 250) { uiAt = now; info(); }
  }

  // ---------------------------------------------------------------- controls
  const $id = (i) => document.getElementById(i), fx = (x, d = 2) => x.toFixed(d);
  function info() {
    const b = sim.bodies.find((x) => x.id === st.sel); if (st.sel && !b) { st.sel = st.follow = 0; }
    $id("ol-hud").textContent = `${sim.bodies.length} bodies${sim.dustN ? ` · ${sim.dustN.toLocaleString("en")} dust` : ""} · time ${fx(sim.t, 1)} · energy drift ${(sim.drift() * 100).toFixed(3)}%${sim.merges ? ` · ${sim.merges} merged` : ""} · ${Math.round(fps)} fps`;
    const box = $id("ol-body"); box.hidden = !b;
    if (b) { const near = sim.bodies.filter((x) => x !== b).reduce((a, x) => (!a || x.m / Math.hypot(...sub(x.p, b.p)) ** 2 > a.m / Math.hypot(...sub(a.p, b.p)) ** 2 ? x : a), null);
      $id("ol-name").textContent = b.name; $id("ol-facts").textContent = `mass ${+b.m.toPrecision(3)} · speed ${fx(Math.hypot(...(near ? sub(b.v, near.v) : b.v)))}${near ? ` · ${fx(Math.hypot(...sub(b.p, near.p)))} from ${near.name}` : ""}`; }
  }
  function choose(key) {
    st.preset = key; const p = load(sim, key); st.sel = st.follow = 0; aim = null; frame.tr = -1; cam.want = p.dist; cam.dist = p.dist * (calm() ? 1 : 1.5); cam.target = sim.centre();
    for (const b of root.querySelectorAll("[data-scene]")) b.setAttribute("aria-pressed", String(b.dataset.scene === key)); info();
  }
  const setPaused = (v) => { st.paused = v; const b = $id("ol-pause"); b.firstChild.textContent = v ? "Play " : "Pause "; b.setAttribute("aria-pressed", String(v)); };
  const setTool = (v) => { st.tool = v; $id("ol-throw").setAttribute("aria-pressed", String(v)); root.classList.toggle("aiming", v); };
  function select(b) { st.sel = st.follow = b ? b.id : 0; if (b) cam.want = Math.max(b.r * 5, Math.min(cam.want, 7)); info(); }
  function removeSel() { const id = st.sel; if (id) { select(null); sim.remove(id); info(); } }

  function wire() {
    const ptr = new Map(); let pinch = 0;
    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId); ptr.set(e.pointerId, e);
      if (ptr.size === 1 && (st.tool || e.shiftKey)) { const p = onPlane(e); if (p) { aim = { p, to: p, v: [0, 0, 0], path: null }; return; } }
      drag = { x: e.clientX, y: e.clientY, moved: 0 }; aim = null;
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!ptr.has(e.pointerId)) return; ptr.set(e.pointerId, e);
      if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (pinch) zoom(pinch / d); pinch = d; return; }
      if (aim) { const q = onPlane(e); if (q) { aim.to = q; aim.v = sub(q, aim.p).map((x) => x * 1.6); aim.path = sim.predict({ m: st.mass, p: aim.p, v: aim.v }, 900, H * 3); } return; }
      if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
      cam.yaw -= dx * 0.006; cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch + dy * 0.006));
    });
    const up = (e) => {
      ptr.delete(e.pointerId); pinch = 0;
      if (aim) { const a = aim; aim = null; if (e.type === "pointerup") { const b = sim.add({ name: `Moon ${sim.nextId}`, m: st.mass, p: a.p, v: a.v, color: [0.55 + Math.random() * 0.4, 0.5 + Math.random() * 0.35, 0.45 + Math.random() * 0.45] }); if (!b) window.Luno.toast("That’s the most bodies the lab can hold. Remove one first."); info(); } return; }
      if (drag && drag.moved < 5 && e.type === "pointerup") select(pick(e)); drag = null;
    };
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    const zoom = (k) => { cam.want = Math.max(0.4, Math.min(80, cam.want * k)); };
    canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoom(Math.exp(Math.sign(e.deltaY) * Math.min(80, Math.abs(e.deltaY)) * 0.0018)); }, { passive: false });
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); cancelAnimationFrame(raf); });
    canvas.addEventListener("webglcontextrestored", () => { if (root && setup()) raf = requestAnimationFrame(frame); });
  }
  function onKey(e) {
    if (!root) return; const k = e.key.toLowerCase();
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (aim) aim = null; else close(); return; }
    if (e.key === "Tab") { const f = [...root.querySelectorAll("button,input")].filter((n) => n.offsetParent !== null), i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onBtn = e.target.tagName === "BUTTON", keys = Object.keys(PRESETS), slider = e.target.tagName === "INPUT";
    if (k === " " && !onBtn) { e.preventDefault(); setPaused(!st.paused); }
    else if (k === "t") setTool(!st.tool); else if (k === "m") root.classList.toggle("no-panel"); else if (k === "r") choose(st.preset);
    else if (k === "delete" || k === "backspace") removeSel(); else if (/^[1-6]$/.test(k)) choose(keys[k - 1]);
    else if (!slider && /^arrow/.test(k)) { e.preventDefault(); cam.yaw += { arrowleft: 0.12, arrowright: -0.12 }[k] || 0; cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch + ({ arrowup: 0.1, arrowdown: -0.1 }[k] || 0))); }
    else if (k === "+" || k === "=") cam.want = Math.max(0.4, cam.want / 1.15); else if (k === "-") cam.want = Math.min(80, cam.want * 1.15); else return;
    e.stopPropagation();
  }
  function close() {
    if (!root) return; cancelAnimationFrame(raf); document.removeEventListener("keydown", onKey, true);
    const x = gl && gl.getExtension("WEBGL_lose_context"); root.remove(); root = null; if (x) x.loseContext(); gl = null; aim = drag = null;
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  }
  function open() {
    if (root) return close();
    const { el } = window.Luno; prevFocus = document.activeElement; sim = new Sim();
    canvas = el("canvas", { id: "ol-canvas", "aria-label": "3D gravity simulation. Drag to look around, scroll to zoom, click a body to follow it, Shift-drag to throw a moon." });
    if (!canvas.getContext("webgl2", { antialias: true, alpha: false })) return window.Luno.toast("The gravity lab needs WebGL 2, which isn’t available here");
    const btn = (id, label, key, fn, pressed) => { const b = el("button", { type: "button", class: "gt-btn", id, onclick: fn }, label + " ", key ? el("kbd", {}, key) : ""); if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed)); return b; };
    const range = (label, mn, mx, stp, val, show, set) => { const out = el("output", {}, show(val)), r = el("input", { type: "range", min: String(mn), max: String(mx), step: String(stp), value: String(val), "aria-label": label }); r.oninput = () => { set(+r.value); out.textContent = show(+r.value); }; return el("label", {}, el("span", {}, label), out, r); };
    const check = (label, key) => { const c = el("input", { type: "checkbox", "aria-label": label }); c.checked = st[key]; c.onchange = () => { st[key] = c.checked; }; return el("label", { class: "ol-check" }, c, el("span", {}, label)); };
    const panel = el("div", { class: "gt-panel", role: "group", "aria-label": "Gravity lab controls" },
      el("div", { class: "ol-scenes" }, ...Object.entries(PRESETS).map(([k, p], i) => { const b = btn(`ol-s-${k}`, p.title, String(i + 1), () => choose(k), false); b.dataset.scene = k; return b; })),
      range("Speed", 0, 3, 0.05, st.speed, (v) => `${fx(v)}×`, (v) => { st.speed = v; }),
      range("Throw mass", -2, 1.5, 0.05, Math.log10(st.mass), (v) => String(+(10 ** v).toPrecision(2)), (v) => { st.mass = 10 ** v; }),
      check("Trails", "trails"), check("Gravity sheet", "grid"));
    const card = el("div", { id: "ol-body", class: "ol-card", hidden: "" }, el("strong", { id: "ol-name" }), el("span", { id: "ol-facts" }), el("div", { class: "gt-row" }, btn("ol-free", "Stop following", "", () => { select(null); cam.want = PRESETS[st.preset].dist; }), btn("ol-del", "Remove", "Del", removeSel)));
    root = el("div", { id: "gravity-lab", class: "gt ol", role: "dialog", "aria-modal": "true", "aria-label": "Gravity lab" }, canvas,
      el("div", { class: "gt-bar" }, el("span", { class: "gt-title" }, "Gravity lab"), btn("ol-pause", "Pause", "Space", () => setPaused(!st.paused), false), btn("ol-throw", "Throw a moon", "T", () => setTool(!st.tool), false), btn("ol-reset", "Restart", "R", () => choose(st.preset)), el("span", { class: "gt-grow" }), btn("ol-panel", "Controls", "M", () => root.classList.toggle("no-panel")), btn("ol-close", "Close", "Esc", close)),
      panel, card, el("div", { class: "gt-hud", id: "ol-hud" }));
    document.body.append(root); st.paused = false; st.tool = false;
    try { setup(); } catch (e) { console.error(e); close(); return window.Luno.toast("The gravity lab couldn’t start on this graphics driver"); }
    wire(); choose(st.preset); document.addEventListener("keydown", onKey, true); frame.last = 0; raf = requestAnimationFrame(frame); setTimeout(() => { const b = $id("ol-close"); b && b.focus(); }, 60);
  }
  window.GravityLab = { open, close, isOpen: () => !!root, get sim() { return sim; }, state: st, cam, project(p) { const M = view().M, w = M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15], b = canvas.getBoundingClientRect(); return [b.left + ((M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12]) / w * 0.5 + 0.5) * b.width, b.top + (0.5 - (M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13]) / w * 0.5) * b.height]; } };
})();
