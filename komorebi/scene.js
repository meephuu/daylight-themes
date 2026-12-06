/*
 * Komorebi: leaf shadows on a sunlit wall, a scene theme for Daylight (2026-12-06).
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 * and the scene answers { type: "ready" } once it can take them. It ignores the cursor and clicks: the
 * leaves just move in the wind.
 *
 * A plaster wall in a quiet room, mostly in soft shade. Sun comes in through a window and lays a slanted patch
 * of light on the right of the wall, crossed by the shadow of the window's bars. A palm outside throws the
 * shadows of its fronds into the patch: near fronds fairly sharp, far ones soft and faint, all swaying slowly in
 * the wind, more in a gust. By day the light is cream; at golden hour it turns orange and the patch drops lower
 * and stretches longer; at night only a faint blue moonlight comes in. The top left of the wall (where Home's
 * greeting sits) always stays in shade.
 */
(() => {
  "use strict";

  const canvas = document.getElementById("wall");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: "low-power" });

  const light = { day: 1, warm: 0 };
  let reduce = false;

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `
precision highp float;
uniform vec2 uRes;    // canvas pixels
uniform float uScale; // canvas pixels per window pixel
uniform float uTime;
uniform float uDay;
uniform float uWarm;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + vec2(17.31, 4.77))); }

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s / 0.9375;
}

// The wind (in window heights): a slow sway to and fro, out of step across the tree, stronger in a gust.
float gust() { return 0.55 + 0.45 * sin(uTime * 0.11) * sin(uTime * 0.067 + 1.3); }
vec2 wind(vec2 p, float amp) {
  vec2 s = vec2(sin(uTime * 0.57 + p.y * 2.2 + p.x * 0.8) + 0.5 * sin(uTime * 0.91 + p.x * 3.1 + p.y * 1.3),
                0.4 * sin(uTime * 0.43 + p.x * 2.0 + p.y * 0.7));
  return s * amp * gust();
}

// The shadow of one palm frond (0-1). o: where its stem starts (window heights, y down), a: the way it points,
// len: its length, blur: how soft its shadow is (a frond further from the wall casts a softer, fainter shadow:
// the sun is not a point). A curved stem with long narrow leaflets down both sides, angled toward the tip,
// longest mid-frond and pointed, with gaps between them; a few are torn away, as on any palm.
float frond(vec2 p, vec2 o, float a, float len, float blur, float seed) {
  vec2 d = vec2(cos(a), sin(a));
  vec2 n = vec2(-d.y, d.x);
  vec2 q = p - o;
  float x = dot(q, d);
  // The stem droops under its own weight, toward the bottom of the window.
  float y = dot(q, n) - n.y * 0.28 * x * x / len;
  float ay = abs(y);
  float scale = len / 0.8;
  // Where along the stem the leaflet through p starts: leaflets leave at about 45 degrees and curve as they hang.
  // Near the base they stand out almost square to the stem, toward the tip they lie close along it.
  float cotA = mix(0.55, 1.5, clamp(x / len, 0.0, 1.0));
  float u0 = x - ay * cotA - 0.9 * ay * ay / scale;
  float sp = 0.030 * scale;
  float along = ay * sqrt(1.0 + cotA * cotA);
  float leaflets = 0.0;
  float k0 = floor(u0 / sp);
  for (int j = -2; j <= 2; j++) {
    float k = k0 + float(j);
    float x0 = (k + 0.5) * sp;
    // Each leaflet hangs a little differently (its own small turn, the same all along it).
    float u = u0 + (hash(vec2(k, seed + 3.0)) - 0.5) * 0.14 * ay;
    float t = x0 / len;
    float leafLen = (0.38 * pow(max(sin(3.14159 * clamp(t, 0.0, 1.0)), 0.0), 0.7) + 0.04) * len;
    float hv = hash(vec2(k + (y > 0.0 ? 0.5 : 0.0), seed));
    // Narrow where it joins the stem, widest a third of the way out, pointed at the tip.
    float f = clamp(along / leafLen, 0.0, 1.0);
    float halfW = 0.0105 * scale * (0.35 + 0.65 * sqrt(clamp(4.0 * f * (1.0 - f) * 1.2, 0.0, 1.0))) * (1.0 - f * f) * step(0.10, hv) * (0.75 + 0.5 * hv);
    float across = abs(u - x0) / sqrt(1.0 + cotA * cotA);
    float m = (1.0 - smoothstep(halfW - blur, halfW + blur, across))
            * (1.0 - smoothstep(leafLen - 2.0 * blur, leafLen + blur, along))
            * smoothstep(-blur, blur, t * len) * (1.0 - smoothstep(len - blur, len + blur, x0));
    leaflets = max(leaflets, m * step(0.0, halfW));
  }
  // The stem: a thin line, thicker at its base.
  float stemW = 0.0045 * scale * (1.0 - 0.6 * clamp(x / len, 0.0, 1.0));
  float stem = (1.0 - smoothstep(stemW - blur, stemW + blur, ay)) * smoothstep(-blur, blur, x) * (1.0 - smoothstep(len - blur, len, x));
  return max(leaflets, stem) * mix(1.0, 0.72, smoothstep(0.003, 0.03, blur));
}

// How lit the wall is by the window at uv (window heights, y down): the patch of sun, its soft edges and the
// shadows of the window's bars. pen widens the soft edge (0 for the patch itself, larger for its glow).
float patch(vec2 uv, float aspect, float pen0) {
  // Day: a tall patch on the right. Golden hour: lower, wider and more slanted, as the sun drops.
  float x0 = aspect - mix(0.80, 1.05, uWarm);
  float wid = mix(0.52, 0.78, uWarm);
  float y0 = mix(0.13, 0.33, uWarm);
  float hgt = mix(1.05, 0.80, uWarm);
  float shear = mix(0.26, 0.50, uWarm);
  float dy = uv.y - y0;
  float wy = dy / hgt;
  float wx = (uv.x - x0 - shear * dy) / wid;
  // The edge is sharper near the window (top) and softer further away.
  float pen = pen0 + 0.004 + 0.016 * clamp(wy, 0.0, 1.0);
  float lit = smoothstep(-pen, pen, wx * wid) * smoothstep(-pen, pen, (1.0 - wx) * wid)
            * smoothstep(-pen, pen, dy) * smoothstep(-pen, pen, y0 + hgt - uv.y);
  // The window's bars: one down the middle, one across a little above it.
  float bar = 0.011;
  float vBar = 1.0 - smoothstep(bar - pen, bar + pen, abs(wx - 0.5) * wid);
  float hBar = 1.0 - smoothstep(bar - pen, bar + pen, abs(wy - 0.40) * hgt);
  return lit * (1.0 - max(vBar, hBar) * (1.0 - pen0 * 3.0));
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale; // window pixels, y down
  float H = uRes.y / uScale;
  float aspect = uRes.x / uRes.y;
  vec2 uv = px / H;

  // The light: cream by day, orange at golden hour, a faint blue moon at night.
  float dayish = smoothstep(0.05, 0.55, uDay);
  vec3 sunDay = vec3(0.70, 0.64, 0.52);
  vec3 sunGold = vec3(0.86, 0.50, 0.24);
  vec3 moon = vec3(0.075, 0.10, 0.16);
  vec3 sun = mix(moon, mix(sunDay, sunGold, uWarm), dayish);
  vec3 shade = mix(vec3(0.045, 0.050, 0.062), mix(vec3(0.205, 0.190, 0.172), vec3(0.190, 0.150, 0.128), uWarm), dayish);

  // The plaster: a faint mottle everywhere, and fine bumps that only show where the sun grazes them.
  float mottle = fbm(px / 90.0) * 0.6 + fbm(px / 9.0) * 0.4;
  float plaster = 0.95 + 0.10 * mottle;
  float bump = noise(px / 2.2) - noise(px / 2.2 + vec2(0.45, 0.3));

  float lit = patch(uv, aspect, 0.0);
  float glow = patch(uv, aspect, 0.22);

  // The palm outside: eight fronds fanning in from the right, near ones sharp, far ones soft and faint, each
  // swaying in the wind out of step with the others; behind them the rest of the tree, just a soft shade.
  float shadow = 0.0;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    vec4 h = vec4(hash(vec2(fi, 1.0)), hash(vec2(fi, 2.0)), hash(vec2(fi, 3.0)), hash(vec2(fi, 4.0)));
    float depth = fract(fi * 0.618 + 0.15);
    vec2 o = vec2(aspect + 0.18 + 0.32 * h.x, 0.35 + 1.15 * h.y);
    // The fronds rise toward the left, about 30 degrees up, each a little different, arching over as they droop.
    float a = 3.14159 + 0.42 + (h.z - 0.5) * 0.45 + (h.y - 0.5) * 0.25;
    a += (0.035 + 0.025 * depth) * gust() * sin(uTime * (0.42 + 0.22 * h.x) + fi * 1.9)
       + 0.012 * sin(uTime * 1.3 + fi * 4.1) * gust();
    o += wind(o, 0.010);
    float len = mix(0.85, 1.40, h.w);
    float blur = mix(0.009, 0.032, depth * depth);
    shadow = max(shadow, frond(uv, o, a, len, blur, fi * 7.3));
  }
  float canopy = smoothstep(0.50, 0.78, fbm(uv * 2.0 + wind(uv, 0.03) * 4.0 + vec2(4.0, 1.0)));
  shadow = max(shadow, canopy * 0.30);
  float sunlit = lit * (1.0 - 0.96 * shadow);

  vec3 col = shade * plaster;
  col += sun * sunlit * (plaster + 0.12 * bump);
  // Light bounces off the patch onto the wall round it.
  col += sun * glow * 0.07;

  // The room darkens away from the window: the left and the bottom are dimmer.
  col *= 0.78 + 0.22 * smoothstep(0.0, aspect * 0.8, uv.x);
  col *= 1.0 - 0.18 * smoothstep(0.55, 1.0, uv.y);

  // Home's greeting at the top left and the clock along the top: a little dimmer still, so they read easily.
  vec2 gr = max(vec2(px.x - 760.0, px.y - 270.0), vec2(0.0)) / vec2(340.0, 190.0);
  float greet = 1.0 - smoothstep(0.0, 1.0, length(gr));
  col *= 1.0 - 0.30 * greet;
  col *= 1.0 - 0.15 * (1.0 - smoothstep(0.0, 0.12, uv.y));

  col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) * 1.6 / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

  let program = null;
  let uniforms = {};

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(shader));
      return null;
    }
    return shader;
  }

  function setup() {
    if (!gl) return false;
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error(gl.getProgramInfoLog(program));
      return false;
    }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    for (const name of ["uRes", "uScale", "uTime", "uDay", "uWarm"]) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return true;
  }

  let ready = setup();
  let scale = 1;

  function draw() {
    if (!ready) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
    gl.uniform1f(uniforms.uScale, scale);
    gl.uniform1f(uniforms.uTime, clock);
    gl.uniform1f(uniforms.uDay, light.day);
    gl.uniform1f(uniforms.uWarm, light.warm);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function resize() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    // Drawn a little below the window's resolution: the shadows are soft, and the app sits on top all day.
    scale = Math.min(dpr, 1.25) * 0.8;
    canvas.width = Math.max(1, Math.round(W * scale));
    canvas.height = Math.max(1, Math.round(H * scale));
    draw();
  }

  if (gl) {
    canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => {
      uniforms = {};
      ready = setup();
      draw();
    });
  }

  // ------------------------------------------------------------------ time

  /** Seconds of scene time; it stands still while the scene does. */
  let clock = 30;
  let last = 0;
  let running = false;
  const FRAME_MS = 1000 / 30; // slow leaves need no more than 30 frames a second

  function tick(now) {
    if (reduce) {
      running = false;
      return;
    }
    requestAnimationFrame(tick);
    if (last && now - last < FRAME_MS - 2) return;
    // A long gap (the window was hidden) doesn't jump the leaves ahead.
    clock += last ? Math.min(now - last, 100) / 1000 : 0;
    last = now;
    draw();
  }

  function start() {
    if (running || reduce) return;
    running = true;
    last = 0;
    requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------------ the app's messages

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    switch (data.type) {
      case "light":
        if (typeof data.day === "number") light.day = Math.min(1, Math.max(0, data.day));
        if (typeof data.warm === "number") light.warm = Math.min(1, Math.max(0, data.warm));
        if (reduce) draw();
        break;
      case "motion":
        reduce = !!data.reduce;
        if (reduce) draw();
        else start();
        break;
      case "time":
        // Not sent by Daylight: lets a preview page pick a moment.
        if (typeof data.t === "number") {
          clock = data.t;
          draw();
        }
        break;
    }
  });

  window.addEventListener("resize", resize);
  resize();
  start();
  window.parent.postMessage({ type: "ready" }, "*");
})();
