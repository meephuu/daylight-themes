/*
 * Doom: a wall of green-and-gold stained glass in dark lead tracery, lit from behind, a scene theme for
 * Daylight (2026-12-19).
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 *   { type: "beat", level }        0-1, once a frame while a song plays with "Pulse with the music" on
 * and the scene answers { type: "ready" } once it can take them. It ignores the cursor and clicks.
 *
 * The wall is tall panels of tracery side by side, each one mirrored down its middle and repeating in tiers:
 * a pointed arch with a flame-shaped light inside it, a knot of rings and lobes, a cup that ends in a point,
 * then chevrons; narrow lancets and a roundel run up each side. The lead is near-black. The glass is cathedral
 * glass, mottled and streaked, each pane a little thicker or thinner, yellower or bluer than the next.
 * Behind it is one strong light, upper right of centre, where the glass burns pale gold; it cools to green and
 * falls to near-black at the edges and the foot of the wall. Clouds pass slowly behind the light, faint beams
 * stand in the air in front, and dust drifts through them; a few green sparks glint low down.
 * At night the light dims to a deep emerald and a lamp glows amber low in the middle; at golden hour the gold
 * turns amber. The colours never follow the song: the light only swells a little on the beat.
 */
(() => {
  "use strict";

  const canvas = document.getElementById("glass");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: "low-power" });

  const light = { day: 1, warm: 0 };
  let reduce = false;

  /** The music's beat: `want` as Daylight last sent it, `level` smoothed (quick to rise, slow to fall). */
  const beat = { want: 0, level: 0 };

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `
precision highp float;
uniform vec2 uRes;    // canvas pixels
uniform float uScale; // canvas pixels per window pixel
uniform float uPanel; // a panel's width in window pixels
uniform float uTime;
uniform float uDay;
uniform float uWarm;
uniform float uBeat;

const float A = 2.8;  // a tier's height, in panel widths
const float S = 0.30; // the rail between the middle and the side channels, from the panel's middle
const float LEAD = 2.3; // half the lead's width, in window pixels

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

// A vesica (pointed oval, points up and down) of half-width r - d and half-height sqrt(r*r - d*d): signed.
float vesica(vec2 p, float r, float d) {
  p = abs(p);
  float b = sqrt(r * r - d * d);
  return ((p.y - b) * d > p.x * b) ? length(p - vec2(0.0, b)) : length(p - vec2(-d, 0.0)) - r;
}

// The tracery at q (in panel widths: x 0-0.5 from the panel's middle, y 0-A down the tier). Returns how far
// q is outside the nearest lead (negative inside it), and in pane a number that names the piece of glass q
// is in (the same on both halves, so each panel's colours are mirrored too).
float tracery(vec2 q, float w, out float pane) {
  float x = q.x;
  float y = q.y;
  bool mid = x < S;

  // The frame between panels and the bar between tiers are heavier than the rest.
  float d = 0.5 - x - 1.5 * w;
  d = min(d, min(y, A - y) - 1.3 * w);
  d = min(d, abs(x - S) - w);
  pane = mid ? 0.0 : 1.0;

  if (mid) {
    // A tall lancet arch, springing at y 0.95: each side is an arc of radius 3S about a point beyond the
    // other side.
    float r = length(q - vec2(S - 3.0 * S, 0.95));
    // The arch's light runs on down to the bar under the knot.
    if (y < 0.95) d = min(d, abs(r - 3.0 * S) - w);
    if (y < 0.95 ? r < 3.0 * S : y < 1.64) pane += 2.0;
    // The flame inside it.
    float flame = vesica(q - vec2(0.0, 0.66), 0.4145, 0.3145);
    d = min(d, abs(flame) - w);
    if (flame < 0.0) pane += 4.0;

    // The knot: a ring with a smaller ring inside, and two pairs of lobes that reach into the rail.
    float ring = length(q - vec2(0.0, 1.30));
    d = min(d, abs(ring - 0.17) - w);
    d = min(d, abs(ring - 0.075) - w);
    if (ring < 0.17) pane += 8.0;
    if (ring < 0.075) pane += 16.0;
    float lobe = length(q - vec2(0.18, 1.17)) - 0.105;
    float lobe2 = length(q - vec2(0.17, 1.47)) - 0.085;
    d = min(d, abs(lobe) - w);
    d = min(d, abs(lobe2) - w);
    if (lobe < 0.0) pane += 32.0;
    if (lobe2 < 0.0) pane += 64.0;

    // A bar under the knot, then a cup that closes in a point (the arch upside down), then chevrons.
    d = min(d, abs(y - 1.64) - w);
    if (y > 1.64) {
      pane += 128.0;
      float c = length(q - vec2(S - 3.0 * S, 1.64));
      d = min(d, abs(c - 3.0 * S) - w);
      if (c < 3.0 * S) pane += 256.0;
      float m = y - 0.55 * x;
      float k = floor((m - 2.42) / 0.13 + 0.5);
      if (k >= 0.0 && k <= 2.0) d = min(d, abs(m - 2.42 - k * 0.13) / 1.141 - w);
      pane += 512.0 * clamp(floor((m - 2.42) / 0.13) + 1.0, 0.0, 3.0);
    }
  } else {
    // The side channel: bars across it, a small lancet, a tall one and a roundel.
    d = min(d, abs(y - 0.95) - w);
    d = min(d, abs(y - 1.90) - w);
    pane += y < 0.95 ? 0.0 : (y < 1.90 ? 2.0 : 4.0);
    float small = vesica(q - vec2(0.40, 0.48), 0.509, 0.459);
    d = min(d, abs(small) - w);
    if (small < 0.0) pane += 8.0;
    float lancet = vesica(q - vec2(0.40, 1.42), 1.2335, 1.1735);
    d = min(d, abs(lancet) - w);
    if (lancet < 0.0) pane += 16.0;
    float roundel = length(q - vec2(0.40, 2.35)) - 0.065;
    d = min(d, abs(roundel) - w);
    if (roundel < 0.0) pane += 32.0;
  }
  return d;
}

// The light behind the wall at uv (window heights, y down): 0 dark to about 1 at the burning core.
float backlight(vec2 uv, float aspect) {
  vec2 core = vec2(aspect * 0.60, 0.30);
  vec2 dc = (uv - core) * vec2(0.85, 1.0);
  float r2 = dot(dc, dc);
  float glow = 0.85 * exp(-r2 / 0.30) + 0.40 * exp(-r2 / 0.05);

  // Clouds pass slowly behind the light.
  vec2 drift = vec2(uTime * 0.010, uTime * 0.003);
  float cloud = fbm(uv * 1.7 + drift);
  // Soft upright shafts in the light, as through the glass in the picture.
  float shafts = noise(vec2(uv.x * 7.0 + uv.y * 0.6, uTime * 0.04));

  float l = (0.07 + glow) * (0.62 + 0.62 * cloud) * (0.80 + 0.35 * shafts);
  // Darker toward the sides, and falling to almost nothing at the foot of the wall.
  l *= 1.0 - 0.45 * smoothstep(0.35, 1.0, abs(uv.x / aspect - 0.58) * 2.0);
  l *= 1.0 - 0.92 * smoothstep(0.50, 1.02, uv.y);
  // The beat swells the light, most at the core.
  l *= 1.0 + uBeat * (0.12 + 0.30 * glow);
  return l;
}

// The colour of light through green cathedral glass, by how much light comes through (0 to 1+): black-green,
// emerald, chartreuse, then a pale gold where it burns.
vec3 glassRamp(float l) {
  vec3 c = mix(vec3(0.006, 0.018, 0.010), vec3(0.040, 0.150, 0.060), smoothstep(0.00, 0.30, l));
  c = mix(c, vec3(0.200, 0.420, 0.110), smoothstep(0.22, 0.55, l));
  c = mix(c, vec3(0.600, 0.700, 0.180), smoothstep(0.48, 0.80, l));
  c = mix(c, vec3(0.980, 0.900, 0.480), smoothstep(0.75, 1.10, l));
  return c;
}

// A dust mote (or spark) per cell of cellPx window pixels, wandering inside it: 0-1.
float motes(vec2 px, float cellPx, float seed, float rate, float share) {
  vec2 g = px / cellPx + seed;
  vec2 id = floor(g);
  vec2 h = hash2(id + seed);
  if (h.x > share) return 0.0;
  vec2 pos = 0.5 + 0.34 * vec2(sin(uTime * rate * (0.6 + h.y) + h.x * 40.0), cos(uTime * rate * 0.8 * (0.6 + h.x) + h.y * 40.0));
  float dist = length((fract(g) - pos) * cellPx);
  float twinkle = 0.55 + 0.45 * sin(uTime * (0.7 + 1.5 * h.y) + h.x * 90.0);
  return (1.0 - smoothstep(0.3, 1.6, dist)) * twinkle;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale; // window pixels, y down
  vec2 win = uRes / uScale;
  float aspect = win.x / win.y;
  vec2 uv = px / win.y;
  float aa = 1.0 / uPanel;            // one window pixel, in panel widths

  // The panel and tier this pixel is in. The wall is centred, so the middle of the window is a panel's middle.
  vec2 g = vec2((px.x - win.x * 0.5) / uPanel + 0.5, px.y / uPanel + 0.18 * A);
  float col = floor(g.x);
  float tier = floor(g.y / A);
  vec2 q = vec2(abs(fract(g.x) - 0.5), g.y - tier * A);
  // Made by hand: the lead wanders a little off true.
  q += (vec2(noise(px / 45.0), noise(px / 45.0 + 7.7)) - 0.5) * 0.018;
  float pane;
  float lead = tracery(q, LEAD * aa, pane);
  float glassIn = smoothstep(-aa, aa, lead);
  vec2 h = hash2(vec2(col * 1.7 + pane * 0.0137, tier * 3.1 + pane * 0.071));

  // The light through this pane: the light behind, the glass's thickness and its texture.
  float l = backlight(uv, aspect);
  l *= 0.72 + 0.50 * h.x;
  float mottle = fbm(px / 16.0 + h * 50.0);
  float streak = noise(vec2(px.x / 3.2, px.y / 70.0 + h.y * 9.0));
  // Weathered: long vertical streaks, and grime gathered in patches and toward the foot of each pane.
  float grime = smoothstep(0.35, 0.85, fbm(px / 90.0 + vec2(col * 3.1, tier * 5.7)));
  l *= (0.74 + 0.40 * mottle) * (0.80 + 0.34 * streak) * (1.0 - 0.38 * grime);
  // The lead's shadow and the putty: the glass darkens just beside the lead.
  l *= 0.62 + 0.38 * smoothstep(0.0, 4.0 * aa, lead);
  float dayLight = mix(0.30, 1.0, smoothstep(0.0, 0.7, uDay));
  vec3 glass = glassRamp(l * dayLight + (h.y - 0.5) * 0.10);
  // Some panes lean yellow, some blue-green.
  glass *= mix(vec3(1.0), mix(vec3(0.84, 1.0, 0.98), vec3(1.10, 1.0, 0.76), hash(h * 7.3)), 1.0 - smoothstep(0.6, 1.0, l * dayLight));
  // Golden hour turns the gold amber; at night the green is deeper and cooler.
  glass = mix(glass, glass * vec3(1.22, 0.88, 0.52), uWarm * uDay * smoothstep(0.35, 1.0, l));
  glass *= mix(vec3(0.62, 1.0, 0.92), vec3(1.0), smoothstep(0.0, 0.6, uDay));

  // A lamp behind the wall, low in the middle: amber through the green glass, as the day fades.
  vec2 lamp = (uv - vec2(aspect * 0.52, 0.70)) / vec2(0.26, 0.20);
  float lampGlow = exp(-dot(lamp, lamp)) * (1.0 - smoothstep(0.0, 0.6, uDay));
  glass += lampGlow * vec3(0.30, 0.24, 0.05) * (0.6 + 0.5 * mottle) * (0.7 + 0.6 * h.x) * (1.0 + 0.35 * uBeat);

  // The lead: near-black, with the bright glass blooming over it a little where the light burns.
  float bright = smoothstep(0.55, 1.1, l * dayLight);
  vec3 leadCol = vec3(0.012, 0.018, 0.012) + glassRamp(l * dayLight) * (0.06 + 0.30 * bright * bright);
  vec3 c = mix(leadCol, glass, glassIn);

  // Faint beams in the air in front of the glass, slanting down from the upper right, and dust drifting in them.
  float slant = uv.x + uv.y * 0.42;
  float beams = smoothstep(0.55, 1.0, noise(vec2(slant * 6.0, uTime * 0.03))) * smoothstep(1.0, 0.2, uv.y);
  float glowAir = exp(-dot(uv - vec2(aspect * 0.6, 0.3), uv - vec2(aspect * 0.6, 0.3)) / 0.35);
  vec3 airCol = mix(vec3(0.70, 0.75, 0.34), vec3(0.95, 0.70, 0.34), uWarm);
  c += airCol * beams * glowAir * 0.07 * uDay;
  float dust = motes(px, 70.0, 0.0, 0.10, 0.45) * (0.25 + glowAir) * (0.4 + 0.6 * beams);
  c += airCol * dust * 0.30 * mix(0.25, 1.0, uDay);
  // Green sparks low down, as on the floor in the picture.
  float spark = motes(px, 54.0, 31.0, 0.22, 0.22) * smoothstep(0.80, 1.0, uv.y);
  c += vec3(0.22, 0.95, 0.30) * spark * 0.55 * (1.0 + uBeat);

  // The top of the window holds the app's text (the greeting, the clock): the light is lower there, so text set
  // straight on the wall stays easy to read. The greeting at the top left of Home gets a soft dark patch, sized
  // in window pixels like the text.
  float header = 1.0 - smoothstep(0.12, 0.30, px.y / win.y);
  c *= 1.0 - 0.30 * header;
  vec2 gr = max(vec2(px.x - 760.0, px.y - 270.0), vec2(0.0)) / vec2(340.0, 190.0);
  float greet = 1.0 - smoothstep(0.0, 1.0, length(gr));
  c *= 1.0 - 0.50 * greet;

  c += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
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
    for (const name of ["uRes", "uScale", "uPanel", "uTime", "uDay", "uWarm", "uBeat"]) {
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
    // About seven panels' widths from top to bottom of the window, never tiny or huge.
    gl.uniform1f(uniforms.uPanel, Math.min(130, Math.max(84, window.innerHeight / 7)));
    gl.uniform1f(uniforms.uTime, clock);
    gl.uniform1f(uniforms.uDay, light.day);
    gl.uniform1f(uniforms.uWarm, light.warm);
    gl.uniform1f(uniforms.uBeat, beat.level);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function resize() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    // Drawn near the window's own resolution (not the screen's on a hi-dpi screen): the lead stays crisp, and the
    // wall is light enough to sit behind the app all day.
    scale = Math.min(dpr, 1.25);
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
  const FRAME_MS = 1000 / 30; // slow light needs no more than 30 frames a second

  function tick(now) {
    if (reduce) {
      running = false;
      return;
    }
    requestAnimationFrame(tick);
    if (last && now - last < FRAME_MS - 2) return;
    // A long gap (the window was hidden) doesn't jump the light ahead.
    const dt = last ? Math.min(now - last, 100) / 1000 : 0;
    clock += dt;
    const k = 1 - Math.exp(-dt / (beat.want > beat.level ? 0.05 : 0.35));
    beat.level += (beat.want - beat.level) * k;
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
        if (reduce) {
          beat.want = beat.level = 0;
          draw();
        } else start();
        break;
      case "beat":
        if (typeof data.level === "number") beat.want = Math.min(1, Math.max(0, data.level));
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
