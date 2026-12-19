/*
 * Emperor: white marble veined with gold, a scene theme for Daylight (2026-12-19). A light theme: its
 * theme.json sets ink "dark", so the app shows white glass and dark ink over it.
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 *   { type: "beat", level }        0-1, once a frame while a song plays with "Pulse with the music" on
 * and the scene answers { type: "ready" } once it can take them. It ignores the cursor and clicks.
 *
 * The picture (marble.jpg, the owner's photo turned on its side) fills the window, cropped, never stretched.
 * Only its gold moves: the shader finds the gold by its warmth (red well above blue) and draws it as inlaid
 * metal, so the white stone stays still and calm under the app's text.
 *  - The vein is a low relief (its blurred gold is its height) with a fine texture from the photo's own
 *    grain, shaded between a deep and a bright gold.
 *  - A low light circles slowly round the window: the slopes facing it catch it in turn, so small glints
 *    slide along the veins, and flat faces stay deep gold.
 *  - Soft ripples of light run through the metal, and now and then a broad sweep crosses the window.
 *  - A few soft points twinkle in the thick gold.
 *  - On the beat the gold glints brighter.
 * Its theme.json sets allDay, so Daylight always sends the midday light; the scene doesn't use day / warm.
 */
(() => {
  "use strict";

  const canvas = document.getElementById("marble");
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
uniform sampler2D uStone;
uniform vec2 uStoneSize; // the picture's pixels
uniform vec2 uRes;       // canvas pixels
uniform float uScale;    // canvas pixels per window pixel
uniform float uTime;
uniform float uDay;
uniform float uWarm;
uniform float uBeat;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s / 0.875;
}

// A soft band across the window: 1 on its line, falling off over width w.
float band(vec2 p, vec2 dir, float pos, float w) {
  float d = (dot(p, normalize(dir)) - pos) / w;
  return exp(-d * d);
}

// How gold the picture is at uv: 0 for the white stone, 1 for the orange-gold veins.
float goldAt(vec2 uv) {
  vec3 c = texture2D(uStone, uv).rgb;
  return smoothstep(0.07, 0.30, c.r - c.b);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale; // window pixels, y down
  vec2 win = uRes / uScale;
  vec2 p = px / win.y;                                               // window heights, y down
  float aspect = win.x / win.y;

  // The picture, cropped to fill the window, centred.
  float fit = max(uRes.x / uStoneSize.x, uRes.y / uStoneSize.y);
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / (uStoneSize * fit) + 0.5;
  vec3 c = texture2D(uStone, uv).rgb;
  float l = dot(c, LUMA);

  // The gold: warm (red well above blue) and not white. The faint beige veins count a little, the
  // orange-gold ones fully.
  float gold = goldAt(uv);
  float thick = smoothstep(0.22, 0.42, c.r - c.b);

  float t = uTime;

  // The vein as a low relief: its gold, blurred a little, is its height. Its slope gives a surface that
  // catches the light at its edges, like inlaid metal.
  // Inside, the photo's own grain is a fine texture on the metal, so the light breaks into small glints.
  vec2 tx = 1.6 / uStoneSize;
  float hx = goldAt(uv + vec2(tx.x, 0.0)) - goldAt(uv - vec2(tx.x, 0.0));
  float hy = goldAt(uv + vec2(0.0, tx.y)) - goldAt(uv - vec2(0.0, tx.y));
  float lx = dot(texture2D(uStone, uv + vec2(tx.x, 0.0)).rgb - texture2D(uStone, uv - vec2(tx.x, 0.0)).rgb, LUMA);
  float ly = dot(texture2D(uStone, uv + vec2(0.0, tx.y)).rgb - texture2D(uStone, uv - vec2(0.0, tx.y)).rgb, LUMA);
  vec3 n = normalize(vec3(-(hx * 1.4 + lx * 4.0 * gold), -(hy * 1.4 + ly * 4.0 * gold), 1.0));

  // A low light circles slowly round the window, so the slopes facing it catch it in turn and the highlights
  // slide along the veins; a flat face stays a deep gold.
  float a = t * 0.22;
  vec3 L = normalize(vec3(cos(a), sin(a * 0.8 + 1.3), 0.55 + 0.15 * sin(t * 0.13)));
  float diffuse = clamp(dot(n, L), 0.0, 1.0);
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(clamp(dot(n, H), 0.0, 1.0), 36.0);
  // Light ripples running through the metal, bent by a slow noise field, so it seems to flow.
  float bend = fbm(p * 2.4 + vec2(t * 0.035, -t * 0.025)) * 6.0;
  float ripple = 0.5 + 0.5 * sin((p.x * 1.1 + p.y * 0.8) * 13.0 - t * 1.1 + bend);
  ripple = smoothstep(0.55, 1.0, ripple);

  // Now and then a broad sweep of light crosses the window and the whole vein flares.
  float span = aspect + 1.0;
  float sweep = band(p, vec2(1.0, 0.45), mod(t * 0.085, span * 1.6) - 0.4, 0.22);

  // The metal: the photo's own grain kept (its brightness picks between a deep and a bright gold), shaded
  // by the relief, then lit.
  float grain = smoothstep(0.35, 0.85, l);
  vec3 deep = vec3(0.62, 0.40, 0.10);
  vec3 bright = vec3(0.93, 0.72, 0.30);
  vec3 metal = mix(deep, bright, grain) * (0.80 + 0.35 * diffuse);
  vec3 pale = vec3(1.00, 0.93, 0.74);
  float lit = spec * 1.1 + ripple * 0.16 + sweep * 0.40;
  lit *= 1.0 + uBeat * 1.3;
  vec3 vein = metal + pale * lit * (0.5 + 0.5 * thick);

  // Glitter: a few soft, round points in the thick gold that twinkle on their own slow beat.
  vec2 g = px / 7.0;
  vec2 cell = floor(g);
  vec2 spot = vec2(hash(cell), hash(cell + 3.7)) * 0.6 + 0.2;
  float seed = hash(cell + 9.1);
  float twinkle = pow(max(0.0, sin(t * (0.5 + seed * 1.2) + seed * 50.0)), 16.0) * step(0.80, seed);
  float star = smoothstep(0.16, 0.0, length(fract(g) - spot)) * twinkle * thick;
  vein += pale * star * 0.9;

  c = mix(c, min(vein, vec3(1.0)), gold * mix(0.6, 0.95, thick));
  // The sweep also brushes the stone, very faintly, so it reads as light and not as paint.
  c += vec3(1.0, 0.97, 0.90) * sweep * (1.0 - gold) * 0.025;

  c += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
  gl_FragColor = vec4(min(c, vec3(1.0)), 1.0);
}
`;

  let program = null;
  let uniforms = {};
  let texture = null;

  const stone = new Image();
  let stoneReady = false;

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

  /** Without WebGL (or if the GPU refuses the picture) the marble is shown as it is, still. */
  function fallback() {
    canvas.style.display = "none";
    document.body.style.background = "#efebe4 url(marble.jpg) center / cover no-repeat";
  }

  /** Hand the picture to the GPU (again after a lost context). */
  function upload() {
    if (!stoneReady || !program) return;
    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, stone);
    } catch (error) {
      console.error(error);
      texture = null;
      fallback();
      return;
    }
    // Not a power of two: no mipmaps, clamped at the edges.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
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
    for (const name of ["uStone", "uStoneSize", "uRes", "uScale", "uTime", "uDay", "uWarm", "uBeat"]) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    upload();
    return true;
  }

  let ready = setup();
  let scale = 1;

  function draw() {
    if (!ready || !texture) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(uniforms.uStone, 0);
    gl.uniform2f(uniforms.uStoneSize, stone.naturalWidth, stone.naturalHeight);
    gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
    gl.uniform1f(uniforms.uScale, scale);
    gl.uniform1f(uniforms.uTime, clock);
    gl.uniform1f(uniforms.uDay, light.day);
    gl.uniform1f(uniforms.uWarm, light.warm);
    gl.uniform1f(uniforms.uBeat, beat.level);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function resize() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    // The picture is about 2000 pixels wide, so drawing finer than the window's own pixels gains nothing.
    scale = 1;
    canvas.width = Math.max(1, Math.round(W * scale));
    canvas.height = Math.max(1, Math.round(H * scale));
    draw();
  }

  if (gl) {
    canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => {
      uniforms = {};
      texture = null;
      ready = setup();
      draw();
    });
  }

  // The scene's frame is sandboxed, so its origin is opaque and the picture counts as cross-origin: WebGL only
  // takes it when it is fetched with CORS (Daylight's theme server allows any origin).
  stone.crossOrigin = "anonymous";
  stone.onload = () => {
    stoneReady = true;
    if (!ready) fallback();
    upload();
    draw();
  };
  stone.src = "marble.jpg";

  // ------------------------------------------------------------------ time

  /** Seconds of scene time; it stands still while the scene does. Starts mid-sweep, so a still frame has a shine. */
  let clock = 8;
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
