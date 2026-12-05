/*
 * First Snow: a lakeside village on the day of the first snow, a scene theme for Daylight (2026-12-05).
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 * and the scene answers { type: "ready" } once it can take them. It ignores the cursor and clicks.
 *
 * The picture is a painting in three lights, made from the owner's reference: golden.webp (the painting as it
 * is, at sunset), day.webp (the sunset's pink drained, a blue sky) and night.webp (moonlit, windows lit).
 * The scene blends them with the real light and moves what would move:
 *   - the lake ripples (the picture is pushed about inside the water, so the reflections and the windows'
 *     lights on the water waver), and the sun glints on it by day;
 *   - the clouds drift slowly to and fro (clouds.webp holds each light's clouds without the sky's gradient,
 *     filled in behind the mountains, so they can slide);
 *   - stars come out at night; the windows flicker a little; the chimneys smoke; the birch's branches sway;
 *   - on a 2D canvas above: light snow, and birch leaves that blow off the tree and float on the lake.
 * mask.png: red = sky, green = water (0 at the shore, 1 well inside), blue = lit windows and their reflections.
 */
(() => {
  "use strict";

  // The painting's size, in its own pixels. Every position below is in these pixels.
  const IW = 1672;
  const IH = 941;
  /** clouds.webp: the three lights' clouds stacked (golden, day, night), each this tall. */
  const CLOUD_ROWS = 624;
  /** Which part of the painting stays when the window crops it (0 left/top, 1 right/bottom): keep the birch. */
  const ANCHOR_X = 0.32;
  const ANCHOR_Y = 0.42;

  const sceneCanvas = document.getElementById("scene");
  const fxCanvas = document.getElementById("fx");
  const fx = fxCanvas.getContext("2d");
  const gl = sceneCanvas.getContext("webgl", { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: "low-power" });

  const light = { day: 1, warm: 0 };
  let reduce = false;

  // ------------------------------------------------------------------ the light's mix

  /** How much of each picture shows: day over night by the daylight, then the golden painting by the warmth. */
  function weights() {
    const w = Math.min(1, Math.max(0, light.warm));
    const gold = w * w * (3 - 2 * w) * 0.96;
    return { day: light.day, gold };
  }

  // ------------------------------------------------------------------ wind

  /** 0 still to 1 a strong gust: a steady breeze with slow gusts on top. */
  function wind(t) {
    const gust = Math.pow(Math.max(0, Math.sin(t * 0.045 + 1.3)), 6) * 0.55 + Math.pow(Math.max(0, Math.sin(t * 0.11 + 4.0)), 8) * 0.3;
    return Math.min(1, 0.32 + 0.12 * Math.sin(t * 0.21) + gust);
  }

  // ------------------------------------------------------------------ WebGL: the painting

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `
precision highp float;
uniform sampler2D uGold;
uniform sampler2D uDayT;
uniform sampler2D uNight;
uniform sampler2D uMask;
uniform sampler2D uClouds;
uniform vec2 uRes;      // canvas size
uniform vec2 uOff;      // painting pixel at the canvas's top left
uniform float uPx;      // painting pixels per canvas pixel
uniform float uTime;
uniform float uWDay;
uniform float uWGold;
uniform float uWind;
uniform float uDrift;

const vec2 IMG = vec2(${IW}.0, ${IH}.0);
const float CROWS = ${CLOUD_ROWS}.0;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(17.0, 9.0);
    a *= 0.5;
  }
  return v;
}

vec3 picture(vec2 p) {
  vec2 uv = clamp(p / IMG, vec2(0.0), vec2(1.0));
  vec3 g = texture2D(uGold, uv).rgb;
  vec3 d = texture2D(uDayT, uv).rgb;
  vec3 n = texture2D(uNight, uv).rgb;
  return mix(mix(n, d, uWDay), g, uWGold);
}

// The clouds' own detail at a point of the sky (signed), in the current light.
vec3 clouds(vec2 p) {
  float x = clamp(p.x, 0.5, IMG.x - 0.5) / IMG.x;
  float y = clamp(p.y, 0.5, CROWS - 0.5);
  float H = CROWS * 3.0;
  vec3 g = texture2D(uClouds, vec2(x, y / H)).rgb;
  vec3 d = texture2D(uClouds, vec2(x, (y + CROWS) / H)).rgb;
  vec3 n = texture2D(uClouds, vec2(x, (y + 2.0 * CROWS) / H)).rgb;
  return (mix(mix(n, d, uWDay), g, uWGold) - 0.5) * 0.5;
}

// Smoke from a chimney at s, rising and leaning with the wind; 0-1.
float plume(vec2 p, vec2 s, float size) {
  vec2 l = p - s;
  float h = -l.y;
  float top = 120.0 * size;
  if (h < -3.0 || h > top || abs(l.x) > 70.0 * size) return 0.0;
  float lean = (0.25 + 0.75 * uWind) * h * h * 0.0042 / size + sin(h * 0.045 - uTime * 0.7) * h * 0.05;
  float w = 2.2 * size + h * 0.2;
  float x = (l.x - lean) / w;
  float body = exp(-x * x * 1.4);
  float n = fbm(vec2((l.x - lean) * 0.06, (h - uTime * 11.0) * 0.05) / size);
  return body * smoothstep(0.0, 7.0 * size, h) * (1.0 - smoothstep(0.25, 1.0, h / top)) * smoothstep(0.28, 0.7, n);
}

void main() {
  vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 p = uOff + fc * uPx;
  vec4 m = texture2D(uMask, clamp(p / IMG, vec2(0.0), vec2(1.0)));
  vec2 q = p;
  float night = (1.0 - uWDay) * (1.0 - uWGold);
  float lit = uWDay * (1.0 - uWGold) + uWGold; // how much daylight is on the scene

  // The birch's branches sway, more toward their tips and in a gust.
  float bw = smoothstep(105.0, 230.0, p.x) * (1.0 - smoothstep(140.0, 210.0, p.y)) * (1.0 - smoothstep(500.0, 560.0, p.x));
  if (bw > 0.0) {
    float ph = uTime * 1.05 + p.x * 0.011;
    float amp = (0.5 + 2.4 * uWind) * bw * clamp((p.x - 100.0) / 380.0, 0.0, 1.0);
    q += vec2(sin(ph) * 0.7, sin(ph * 1.37 + 1.0) * 1.1) * amp;
  }

  // The lake: ripples push the picture about, small and quick far away, broader up close.
  float wm = m.g;
  float depth = clamp((p.y - 612.0) / 330.0, 0.0, 1.0);
  float persp = mix(0.16, 1.0, depth);
  if (wm > 0.001) {
    vec2 wp = vec2(p.x * 0.022, p.y * 0.12) / persp;
    float n1 = noise(wp + vec2(uTime * 0.12, -uTime * 0.55));
    float n2 = noise(wp * vec2(1.6, 1.3) + vec2(5.2 - uTime * 0.08, uTime * 0.4));
    float n3 = noise(wp * 0.35 + vec2(uTime * 0.05, -uTime * 0.18));
    vec2 d = vec2((n1 - 0.5) * 5.5 + (n3 - 0.5) * 4.0, (n2 - 0.5) * 2.4) * persp * wm;
    vec2 q2 = q + d;
    if (texture2D(uMask, clamp(q2 / IMG, vec2(0.0), vec2(1.0))).g > 0.25) q = q2;
  }

  vec3 col = picture(q);

  // Clouds drift: swap the clouds here for the ones a little way along.
  if (m.r > 0.004 && p.y < CROWS - 1.0) {
    col += (clouds(p + vec2(uDrift, 0.0)) - clouds(p)) * m.r;
  }

  // Stars, at night, fading toward the mountains.
  if (m.r > 0.004 && night > 0.01) {
    vec2 cell = floor(p / 10.0);
    float h = hash(cell);
    if (h > 0.955) {
      vec2 c = (cell + 0.15 + 0.7 * vec2(hash(cell + 3.1), hash(cell + 7.7))) * 10.0;
      float r = length(p - c);
      float tw = 0.65 + 0.35 * sin(uTime * (0.8 + 2.5 * hash(cell + 1.3)) + h * 60.0);
      float size = 0.5 + 0.6 * hash(cell + 5.0) + uPx * 0.5;
      float s = (1.0 - smoothstep(0.0, size, r)) * tw * (0.35 + 0.65 * hash(cell + 9.0));
      col += vec3(0.86, 0.9, 1.0) * s * night * m.r * (1.0 - smoothstep(330.0, 540.0, p.y));
    }
  }

  // Light on the water: glints where the ripples catch the sky, more by day.
  if (wm > 0.001) {
    float st = noise(vec2(p.x * 0.06, p.y * 0.55) / persp + vec2(uTime * 0.25, -uTime * 0.6));
    st = smoothstep(0.8, 0.96, st);
    col += st * wm * (0.05 + 0.07 * lit) * mix(vec3(0.75, 0.8, 1.0), vec3(1.0), lit);
  }

  // The windows breathe a little, like firelight, from dusk on.
  float li = texture2D(uMask, clamp(q / IMG, vec2(0.0), vec2(1.0))).b;
  if (li > 0.01) {
    float on = 1.0 - uWDay * (1.0 - uWGold);
    float f = noise(vec2(uTime * 1.7, floor(q.x / 14.0) * 3.1)) - 0.5;
    col += vec3(1.0, 0.72, 0.38) * li * on * (0.06 + 0.14 * f);
  }

  // Chimney smoke.
  float sm = plume(p, vec2(1530.0, 521.0), 1.0) * 0.75
    + plume(p, vec2(1281.0, 548.0), 0.8) * 0.65
    + plume(p, vec2(1146.0, 545.0), 0.7) * 0.5
    + plume(p, vec2(1452.0, 559.0), 0.7) * 0.5;
  if (sm > 0.0) {
    vec3 smokeCol = mix(vec3(0.42, 0.46, 0.6), vec3(0.93, 0.94, 0.97), uWDay);
    smokeCol = mix(smokeCol, vec3(0.98, 0.88, 0.9), uWGold);
    col = mix(col, smokeCol, clamp(sm, 0.0, 1.0) * 0.55);
  }

  // A soft shade along the top, where the app's header text sits.
  float ty = fc.y / uRes.y;
  col *= 1.0 - (0.16 + 0.14 * lit) * (1.0 - smoothstep(0.0, 0.3, ty));

  gl_FragColor = vec4(col, 1.0);
}
`;

  let program = null;
  let uniforms = {};
  let textures = null;
  let images = null;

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

  function upload(image) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  function setup() {
    if (!gl || !images) return false;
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
    const aPos = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    for (const name of ["uGold", "uDayT", "uNight", "uMask", "uClouds", "uRes", "uOff", "uPx", "uTime", "uWDay", "uWGold", "uWind", "uDrift"]) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    textures = ["golden", "day", "night", "mask", "clouds"].map((key) => upload(images[key]));
    ["uGold", "uDayT", "uNight", "uMask", "uClouds"].forEach((name, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, textures[unit]);
      gl.uniform1i(uniforms[name], unit);
    });
    return true;
  }

  // ------------------------------------------------------------------ fitting the painting to the window

  /** The painting covers the window: its scale (screen px per painting px) and the painting px at the top left. */
  const view = { W: 1, H: 1, scale: 1, ox: 0, oy: 0, dpr: 1 };

  function fit() {
    view.W = window.innerWidth;
    view.H = window.innerHeight;
    view.scale = Math.max(view.W / IW, view.H / IH);
    view.ox = (IW - view.W / view.scale) * ANCHOR_X;
    view.oy = (IH - view.H / view.scale) * ANCHOR_Y;
  }
  const toScreen = (x, y) => ({ x: (x - view.ox) * view.scale, y: (y - view.oy) * view.scale });
  const toPainting = (x, y) => ({ x: view.ox + x / view.scale, y: view.oy + y / view.scale });

  // ------------------------------------------------------------------ the water, for leaves landing

  let waterData = null;
  function isWater(x, y) {
    if (!waterData) return false;
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= IW || iy >= IH) return false;
    return waterData[(iy * IW + ix) * 4 + 1] > 200;
  }

  // ------------------------------------------------------------------ snow

  let flakes = [];
  let flakeSprite = null;

  function makeSprite() {
    const size = 32;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.35, "rgba(255,255,255,0.85)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return c;
  }

  function makeFlake(anywhere) {
    const z = Math.pow(Math.random(), 1.8); // most flakes far away and small
    return {
      x: Math.random() * (view.W + 80) - 40,
      y: anywhere ? Math.random() * view.H : -10 - Math.random() * 40,
      z,
      r: 0.9 + z * 2.6,
      fall: 13 + z * 42 + Math.random() * 6,
      sway: 3 + z * 9,
      ph: Math.random() * Math.PI * 2,
      rate: 0.4 + Math.random() * 0.8,
      a: 0.5 + z * 0.45,
    };
  }

  function seedSnow() {
    // Light snow: one flake for about every 105x105 px of window.
    const count = Math.min(260, Math.round((view.W * view.H) / 11000));
    if (flakes.length > count) flakes.length = count;
    while (flakes.length < count) flakes.push(makeFlake(true));
  }

  function stepSnow(dt, w) {
    for (const f of flakes) {
      f.ph += f.rate * dt;
      f.y += f.fall * dt;
      f.x += (w * (8 + f.z * 34) + Math.sin(f.ph) * f.sway) * dt;
      if (f.y > view.H + 8) Object.assign(f, makeFlake(false));
      if (f.x > view.W + 40) f.x -= view.W + 80;
      else if (f.x < -40) f.x += view.W + 80;
    }
  }

  // ------------------------------------------------------------------ leaves

  /** How far the birch was lifted in the pictures (painting px), to clear the pages' headings. */
  const BIRCH_LIFT = 120;
  /** Where the birch's leaves hang, in painting px: the blown leaves start there (some above the window's top). */
  const LEAF_SPOTS = [
    [226, 190],
    [272, 166],
    [160, 133],
    [350, 78],
    [380, 98],
    [440, 60],
    [480, 46],
    [300, 150],
    [410, 40],
  ].map(([x, y]) => [x, y - BIRCH_LIFT]);
  const LEAF_COLOURS = [
    [226, 168, 66],
    [217, 147, 48],
    [234, 186, 84],
    [201, 136, 52],
    [238, 176, 70],
  ];
  let leaves = [];
  let nextLeaf = 3;

  function spawnLeaf() {
    const [sx, sy] = LEAF_SPOTS[Math.floor(Math.random() * LEAF_SPOTS.length)];
    const at = toScreen(sx + (Math.random() - 0.5) * 20, sy + (Math.random() - 0.5) * 14);
    const s = view.scale;
    leaves.push({
      x: at.x,
      y: at.y,
      vx: 0,
      vy: 6 * s,
      ph: Math.random() * Math.PI * 2,
      rate: 1.5 + Math.random() * 1.1,
      tumble: Math.random() * Math.PI * 2,
      tumbleRate: 1.6 + Math.random() * 2.2,
      spin: (Math.random() - 0.5) * 1.2,
      rot: Math.random() * Math.PI * 2,
      len: (10 + Math.random() * 5) * s,
      colour: LEAF_COLOURS[Math.floor(Math.random() * LEAF_COLOURS.length)],
      // Where it comes down: somewhere on the lake or the near snow.
      landY: toScreen(0, 690 + Math.random() * 230).y,
      state: "fly",
      age: 0,
      alpha: 0,
      ring: -1,
    });
  }

  function stepLeaves(dt, w) {
    nextLeaf -= dt * (0.6 + w * 1.6);
    if (nextLeaf <= 0 && leaves.length < 7) {
      spawnLeaf();
      // In a gust they come in twos and threes.
      nextLeaf = w > 0.65 ? 0.8 + Math.random() * 2 : 5 + Math.random() * 9;
    }
    const s = view.scale;
    for (const l of leaves) {
      l.age += dt;
      if (l.state === "fly") {
        l.alpha = Math.min(1, l.alpha + dt * 2.5);
        l.ph += l.rate * dt;
        l.tumble += l.tumbleRate * dt;
        const target = (18 + 120 * w) * s;
        l.vx += (target - l.vx) * Math.min(1, dt * 0.7);
        const fall = (26 + 10 * Math.cos(l.ph * 2)) * s;
        l.vy += (fall - l.vy) * Math.min(1, dt * 1.2);
        // A falling leaf swings like a pendulum: sideways, slowing at each end of the swing.
        l.x += (l.vx + Math.cos(l.ph) * 30 * s) * dt;
        l.y += l.vy * (0.45 + 0.55 * Math.abs(Math.cos(l.ph))) * dt;
        l.rot += l.spin * dt;
        if (l.y >= l.landY) {
          const p = toPainting(l.x, l.y);
          l.state = isWater(p.x, p.y) ? "float" : "rest";
          l.age = 0;
          l.ring = l.state === "float" ? 0 : -1;
        }
      } else {
        // On the water it drifts with the breeze and slowly sinks from view; on snow it fades.
        const life = l.state === "float" ? 22 : 7;
        l.alpha = Math.max(0, 1 - l.age / life);
        if (l.state === "float") {
          l.x += (2 + 5 * w) * s * dt;
          l.y += Math.sin(l.age * 1.3) * 0.6 * s * dt;
          l.rot += Math.sin(l.age * 0.5) * 0.05 * dt;
        }
        if (l.ring >= 0) l.ring += dt;
      }
    }
    leaves = leaves.filter((l) => l.alpha > 0.002 && l.x < view.W + 60 && l.y < view.H + 60);
  }

  // ------------------------------------------------------------------ drawing the snow and leaves

  function inkFor() {
    const { day, gold } = weights();
    const lit = day * (1 - gold) + gold;
    // Snow: white by day, warm in the golden hour, dimmer and bluer at night.
    const snow = { r: 255, g: 255 - 10 * gold, b: 255 - 14 * gold, a: 0.62 + 0.38 * lit };
    // Leaves: their own gold in daylight, near-grey shapes by night (lit a little by the windows).
    const leaf = 0.32 + 0.68 * lit;
    return { snow, leaf };
  }

  let tintedSprite = null;
  let tintKey = "";
  function spriteFor(ink) {
    const key = `${ink.snow.g}|${ink.snow.b}`;
    if (tintedSprite && tintKey === key) return tintedSprite;
    const c = document.createElement("canvas");
    c.width = flakeSprite.width;
    c.height = flakeSprite.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(flakeSprite, 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = `rgb(${ink.snow.r},${Math.round(ink.snow.g)},${Math.round(ink.snow.b)})`;
    ctx.fillRect(0, 0, c.width, c.height);
    tintedSprite = c;
    tintKey = key;
    return c;
  }

  function leafPath(ctx, len) {
    const w = len * 0.62;
    ctx.beginPath();
    ctx.moveTo(0, -len);
    ctx.bezierCurveTo(w, -len * 0.55, w * 0.9, len * 0.45, 0, len * 0.72);
    ctx.bezierCurveTo(-w * 0.9, len * 0.45, -w, -len * 0.55, 0, -len);
    ctx.closePath();
  }

  function drawFx() {
    const dpr = view.dpr;
    fx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fx.clearRect(0, 0, view.W, view.H);
    const ink = inkFor();
    const sprite = spriteFor(ink);
    for (const f of flakes) {
      const size = f.r * 2.6;
      fx.globalAlpha = f.a * ink.snow.a;
      fx.drawImage(sprite, f.x - size / 2, f.y - size / 2, size, size);
    }
    fx.globalAlpha = 1;
    for (const l of leaves) {
      const [r, g, b] = l.colour;
      const k = ink.leaf;
      // Night leaves fall toward a cool grey, not black.
      const cr = Math.round(r * k + 58 * (1 - k));
      const cg = Math.round(g * k + 62 * (1 - k));
      const cb = Math.round(b * k + 92 * (1 - k));
      if (l.ring >= 0 && l.ring < 3) {
        const t = l.ring / 3;
        fx.globalAlpha = (1 - t) * 0.32 * (0.5 + 0.5 * k);
        fx.strokeStyle = "#ffffff";
        fx.lineWidth = 1;
        fx.beginPath();
        fx.ellipse(l.x, l.y + l.len * 0.1, 4 + t * l.len * 2.6, (4 + t * l.len * 2.6) * 0.28, 0, 0, Math.PI * 2);
        fx.stroke();
      }
      fx.save();
      fx.translate(l.x, l.y);
      fx.globalAlpha = l.alpha;
      if (l.state === "fly") {
        fx.rotate(l.rot + Math.sin(l.ph) * 0.8);
        // Tumbling: seen edge-on now and then.
        const flip = Math.cos(l.tumble);
        fx.scale(Math.sign(flip || 1) * Math.max(0.18, Math.abs(flip)), 1);
      } else {
        // Lying flat, seen from the shore.
        fx.scale(1, 0.42);
        fx.rotate(l.rot);
      }
      leafPath(fx, l.len);
      const grad = fx.createLinearGradient(-l.len * 0.6, -l.len, l.len * 0.6, l.len);
      grad.addColorStop(0, `rgb(${Math.min(255, cr + 22)},${Math.min(255, cg + 18)},${Math.min(255, cb + 8)})`);
      grad.addColorStop(1, `rgb(${Math.max(0, cr - 26)},${Math.max(0, cg - 30)},${Math.max(0, cb - 22)})`);
      fx.fillStyle = grad;
      fx.fill();
      // The midrib and stalk.
      fx.strokeStyle = `rgba(${Math.max(0, cr - 70)},${Math.max(0, cg - 70)},${Math.max(0, cb - 50)},0.55)`;
      fx.lineWidth = Math.max(0.6, l.len * 0.07);
      fx.beginPath();
      fx.moveTo(0, -l.len * 0.8);
      fx.lineTo(0, l.len * 1.0);
      fx.stroke();
      fx.restore();
    }
    fx.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ drawing the painting

  let ready = false;

  function drawScene() {
    if (!ready) return;
    const { day, gold } = weights();
    // Draw no finer than the painting itself: it is soft, and the app sits on top all day.
    const W = sceneCanvas.width;
    const H = sceneCanvas.height;
    gl.viewport(0, 0, W, H);
    gl.uniform2f(uniforms.uRes, W, H);
    gl.uniform2f(uniforms.uOff, view.ox, view.oy);
    gl.uniform1f(uniforms.uPx, view.W / view.scale / W);
    gl.uniform1f(uniforms.uTime, clock);
    gl.uniform1f(uniforms.uWDay, day);
    gl.uniform1f(uniforms.uWGold, gold);
    gl.uniform1f(uniforms.uWind, wind(clock));
    // The clouds slide to and fro over half an hour or so.
    gl.uniform1f(uniforms.uDrift, 150 * Math.sin((clock * Math.PI * 2) / 2100) + 28 * Math.sin((clock * Math.PI * 2) / 640 + 1.1));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function resize() {
    fit();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.dpr = dpr;
    const native = view.W / view.scale; // the painting's own pixels across the window
    const across = Math.min(view.W * dpr, native * 1.25);
    sceneCanvas.width = Math.max(1, Math.round(across));
    sceneCanvas.height = Math.max(1, Math.round((across * view.H) / view.W));
    fxCanvas.width = Math.max(1, Math.round(view.W * dpr));
    fxCanvas.height = Math.max(1, Math.round(view.H * dpr));
    seedSnow();
    drawScene();
    drawFx();
  }

  // ------------------------------------------------------------------ time

  /** Seconds of scene time; it stands still while the scene does. */
  let clock = 0;
  let last = 0;
  let lastScene = 0;
  let running = false;
  const FRAME_MS = 1000 / 60;
  const SCENE_MS = 1000 / 30; // the painting moves slowly: 30 frames a second is plenty

  function tick(now) {
    if (reduce) {
      running = false;
      return;
    }
    requestAnimationFrame(tick);
    if (last && now - last < FRAME_MS - 2) return;
    // A long gap (the window was hidden) doesn't jump ahead.
    const dt = last ? Math.min(now - last, 100) / 1000 : 0;
    last = now;
    clock += dt;
    const w = wind(clock);
    stepSnow(dt, w);
    stepLeaves(dt, w);
    drawFx();
    if (!lastScene || now - lastScene >= SCENE_MS - 2) {
      lastScene = now;
      drawScene();
    }
  }

  function start() {
    if (running || reduce) return;
    running = true;
    last = 0;
    lastScene = 0;
    requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------------ loading

  function load(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = src;
    });
  }

  Promise.all(["golden.webp", "day.webp", "night.webp", "mask.png", "clouds.webp"].map(load))
    .then(([golden, day, night, mask, clouds]) => {
      images = { golden, day, night, mask, clouds };
      try {
        const c = document.createElement("canvas");
        c.width = IW;
        c.height = IH;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(mask, 0, 0);
        waterData = ctx.getImageData(0, 0, IW, IH).data;
      } catch {
        waterData = null; // leaves then just rest where they land
      }
      ready = setup();
      if (ready) sceneCanvas.classList.add("ready");
      drawScene();
    })
    .catch((error) => console.error("First Snow: a picture didn't load", error));

  if (gl) {
    sceneCanvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
    sceneCanvas.addEventListener("webglcontextrestored", () => {
      uniforms = {};
      ready = setup();
      drawScene();
    });
  }

  // ------------------------------------------------------------------ the app's messages

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    switch (data.type) {
      case "light":
        if (typeof data.day === "number") light.day = Math.min(1, Math.max(0, data.day));
        if (typeof data.warm === "number") light.warm = Math.min(1, Math.max(0, data.warm));
        if (reduce) {
          drawScene();
          drawFx();
        }
        break;
      case "motion":
        reduce = !!data.reduce;
        if (reduce) {
          drawScene();
          drawFx();
        } else start();
        break;
    }
  });

  flakeSprite = makeSprite();
  window.addEventListener("resize", resize);
  resize();
  start();
  window.parent.postMessage({ type: "ready" }, "*");
})();
