/*
 * Doom: a wall of green stained glass in dark tracery, lit from behind, a scene theme for Daylight
 * (2026-12-19; v2 draws the owner's own picture of the wall, wall.jpg, instead of drawing the tracery itself).
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 *   { type: "beat", level }        0-1, once a frame while a song plays with "Pulse with the music" on
 * and the scene answers { type: "ready" } once it can take them. It ignores the cursor and clicks.
 *
 * The picture fills the window (cropped, never stretched). Over it the colour drifts slowly: the green leans
 * toward emerald in one place and toward yellow-green in another, and the places wander. A few patches of the
 * glass turn gold and wander too, and the brightest light warms toward gold. The tints follow the glass's own
 * brightness, so the dark lead stays dark. The light breathes a little, and swells on the beat.
 * At night the wall dims to a deep, cooler green; at golden hour the gold spreads and turns amber.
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
uniform sampler2D uWall;
uniform vec2 uWallSize; // the picture's pixels
uniform vec2 uRes;      // canvas pixels
uniform float uScale;   // canvas pixels per window pixel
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
  for (int i = 0; i < 4; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s / 0.9375;
}

// Two octaves only: soft shapes without fine edges, for the coloured patches.
float soft(vec2 p) { return (noise(p) * 0.667 + noise(p * 2.03 + vec2(1.7, 9.2)) * 0.333); }

// c turned by angle a (radians) around the grey axis: its hue changes, its greyness doesn't.
vec3 hueTurn(vec3 c, float a) {
  vec3 k = vec3(0.57735);
  float cs = cos(a);
  return c * cs + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cs);
}

// A colour with c's brightness.
vec3 withLuma(vec3 tint, float l) { return tint * (l / dot(tint, LUMA)); }

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale; // window pixels, y down
  vec2 win = uRes / uScale;
  vec2 p = px / win.y;                                               // window heights, y down

  // The picture, cropped to fill the window, centred.
  float fit = max(uRes.x / uWallSize.x, uRes.y / uWallSize.y);
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / (uWallSize * fit) + 0.5;
  vec3 c = texture2D(uWall, uv).rgb;
  float l = dot(c, LUMA);

  float t = uTime;
  // The colour drifts: a slow field across the wall turns the green toward emerald here and yellow-green there.
  float drift = fbm(p * 1.2 + vec2(t * 0.060, -t * 0.038));
  c = hueTurn(c, (drift - 0.5) * 0.42);

  // Small, soft patches of the glass turn gold, wandering; the brightest light warms toward gold as well.
  float patches = smoothstep(0.50, 0.78, soft(p * 2.9 - vec2(t * 0.110, t * 0.070) + 11.0));
  float lit = smoothstep(0.05, 0.30, l);
  float core = smoothstep(0.45, 0.85, l);
  float warm = uWarm * uDay;
  vec3 gold = mix(vec3(1.00, 0.82, 0.36), vec3(1.00, 0.62, 0.24), warm);
  float goldAmt = patches * lit * mix(0.75, 0.90, warm) + core * mix(0.35, 0.60, warm);
  c = mix(c, withLuma(gold, l * (1.08 + 0.30 * patches)), clamp(goldAmt, 0.0, 0.88));

  // And fewer patches of a pale mint-green, on their own path (never where the gold is).
  float aqua = smoothstep(0.62, 0.86, soft(p * 3.4 + vec2(t * 0.090, -t * 0.060) + 37.0)) * (1.0 - patches);
  vec3 aquaCol = vec3(0.76, 1.00, 0.80);
  c = mix(c, withLuma(aquaCol, l * (1.08 + 0.25 * aqua)), aqua * lit * 0.68);

  // The light breathes a little, and swells on the beat, most in the bright glass.
  float breathe = 1.0 + 0.07 * sin(t * 0.55) * sin(t * 0.34 + 1.7);
  c *= breathe * (1.0 + uBeat * (0.06 + 0.30 * lit));

  // Night: dimmer and cooler. The gold and cyan patches keep a little more of their glow, like lamps behind the glass.
  float day = smoothstep(0.0, 0.7, uDay);
  // By day the wall is kept a little dark and its brightest light is held down hardest, so the app's text set
  // straight on it (the clock, the greeting) stays easy to read.
  vec3 dayC = c * 0.90;
  dayC /= 1.0 + 0.4 * max(dayC.r, max(dayC.g, dayC.b));
  vec3 night = c * vec3(0.30, 0.40, 0.38) + (withLuma(gold, l) * patches + withLuma(aquaCol, l) * aqua) * lit * 0.10;
  c = mix(night, dayC, day);

  // The top of the window holds the app's text (the greeting, the clock): the light is lower there, so text set
  // straight on the wall stays easy to read. The greeting at the top left of Home gets a soft dark patch, sized
  // in window pixels like the text.
  float header = 1.0 - smoothstep(0.12, 0.30, px.y / win.y);
  c *= 1.0 - 0.22 * header;
  vec2 gr = max(vec2(px.x - 760.0, px.y - 270.0), vec2(0.0)) / vec2(340.0, 190.0);
  float greet = 1.0 - smoothstep(0.0, 1.0, length(gr));
  c *= 1.0 - 0.40 * greet;

  c += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;

  let program = null;
  let uniforms = {};
  let texture = null;

  const wall = new Image();
  let wallReady = false;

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

  /** Without WebGL (or if the GPU refuses the picture) the picture is shown as it is, still and uncoloured. */
  function fallback() {
    canvas.style.display = "none";
    document.body.style.background = "#050a06 url(wall.jpg) center / cover no-repeat";
  }

  /** Hand the picture to the GPU (again after a lost context). */
  function upload() {
    if (!wallReady || !program) return;
    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, wall);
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
    for (const name of ["uWall", "uWallSize", "uRes", "uScale", "uTime", "uDay", "uWarm", "uBeat"]) {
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
    gl.uniform1i(uniforms.uWall, 0);
    gl.uniform2f(uniforms.uWallSize, wall.naturalWidth, wall.naturalHeight);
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
    // The picture is about 1700 pixels wide, so drawing finer than the window's own pixels gains nothing.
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
  wall.crossOrigin = "anonymous";
  wall.onload = () => {
    wallReady = true;
    if (!ready) fallback();
    upload();
    draw();
  };
  wall.src = "wall.jpg";

  // ------------------------------------------------------------------ time

  /** Seconds of scene time; it stands still while the scene does. */
  let clock = 30;
  let last = 0;
  let running = false;
  const FRAME_MS = 1000 / 30; // slow colour needs no more than 30 frames a second

  function tick(now) {
    if (reduce) {
      running = false;
      return;
    }
    requestAnimationFrame(tick);
    if (last && now - last < FRAME_MS - 2) return;
    // A long gap (the window was hidden) doesn't jump the colour ahead.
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
