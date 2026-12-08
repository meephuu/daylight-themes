/*
 * Glass Block: a wall of fluted glass bricks in soft natural light that takes on the playing song's colour, a
 * scene theme for Daylight (2026-12-06, was Rose Gold Glass; song colour 2026-12-08). The same wall as
 * reeded-glass/scene.js, with its own COLORS and the song tint.
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 *   { type: "music", color }       the playing song's accent colour (any CSS colour), or null
 * and the scene answers { type: "ready" } once it can take them. It ignores the cursor and clicks: the light
 * behind the wall just moves on its own.
 *
 * Each brick is a square of glass with fine, straight vertical ribs, set in dark mortar. Behind the wall is
 * daylight, soft and out of focus, like leaves in the sun; it drifts slowly. Every rib is a little lens: it
 * shows a thin, mirrored strip of what is behind it, so the light breaks into vertical streaks. Where the light
 * is bright the ribs throw thin straight glints. At night
 * the leaves go dark and a warm lamp glows behind the wall; at golden hour the light turns amber.
 * Without music the light is plain daylight: warm where the sun falls, a little cool in the shade, never a
 * strong colour. While a song plays the light behind the wall takes on its colour (keeping its brightness), and
 * fades back to daylight when it stops.
 */
(() => {
  "use strict";

  const canvas = document.getElementById("glass");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: "low-power" });

  const light = { day: 1, warm: 0 };
  let reduce = false;

  // ------------------------------------------------------------------ the song's colour

  /** The song's colour as the shader takes it (luminance 1) and how far it has faded in; `want` is where it's going. */
  const tune = { color: [1, 1, 1], mix: 0, want: 0, target: [1, 1, 1] };

  /** Any CSS colour -> 0-1 RGB scaled to luminance 1, read back through a canvas; null if it isn't one. */
  const probe = document.createElement("canvas").getContext("2d");
  function songColor(css) {
    if (typeof css !== "string" || !css) return null;
    probe.fillStyle = "#000";
    probe.fillStyle = css;
    const value = probe.fillStyle;
    let rgb;
    if (value[0] === "#") rgb = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
    else {
      const parts = value.match(/[\d.]+/g);
      if (!parts) return null;
      rgb = parts.slice(0, 3).map((x) => Number(x) / 255);
    }
    const l = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    return l > 0.01 ? rgb.map((x) => x / l) : null;
  }

  /** Fade the song's colour in or out (and from one song's colour to the next) over a second or two. */
  function fadeSong(dt) {
    const k = 1 - Math.exp(-dt / 0.9);
    tune.mix += (tune.want - tune.mix) * k;
    // While fading out, keep the colour it had, so it doesn't drift to white on the way.
    if (tune.want > 0) tune.color = tune.color.map((v, i) => v + (tune.target[i] - v) * k);
  }

  const RIBS = 18; // ribs across one brick

  // The theme's colours (0-1 RGB): the light behind the wall by night and by day, its golden-hour warmth, the
  // night lamp and the glints. Natural light: sunlit patches a soft warm white, shade a little cool, nothing
  // strongly coloured (the song brings the colour).
  const COLORS = {
    darkNight: [0.020, 0.021, 0.026], darkDay: [0.135, 0.142, 0.150],
    midNight: [0.058, 0.062, 0.074], midDay: [0.500, 0.488, 0.455], midWarm: [0.560, 0.430, 0.290],
    hiNight: [0.125, 0.130, 0.148], hiDay: [0.950, 0.925, 0.860], hiWarm: [0.990, 0.840, 0.640],
    lamp: [0.50, 0.38, 0.22],
    glintDay: [1.0, 0.98, 0.94], glintWarm: [1.0, 0.88, 0.70],
  };
  /** How strongly the song's colour takes over the light: the shade, the light, the bright patches, the lamp. */
  const SONG = { dark: 0.8, mid: 0.9, hi: 0.65, lamp: 0.75, glint: 0.25 };
  const v3 = (c) => `vec3(${c.map((x) => x.toFixed(3)).join(", ")})`;

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `
precision highp float;
uniform vec2 uRes;    // canvas pixels
uniform float uScale; // canvas pixels per window pixel
uniform float uBrick; // a brick's size in window pixels
uniform float uTime;
uniform float uDay;
uniform float uWarm;
uniform vec3 uSong;     // the song's colour, scaled to luminance 1
uniform float uSongMix; // 0 daylight .. 1 the song's colour

const float RIBS = ${RIBS.toFixed(1)};
const float TAU = 6.28318531;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + vec2(17.31, 4.77))); }

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// c with the song's hue and c's own brightness, by amount k of the song mix.
vec3 song(vec3 c, float k) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return mix(c, min(uSong * l, vec3(1.0)), uSongMix * k);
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

// How bright the out-of-focus world behind the wall is at q (in bricks, y down): sunlit leaves, warped and
// drifting slowly so the patches of light grow, merge and pass, and swaying in the wind.
float leaves(vec2 q) {
  vec2 drift = vec2(uTime * 0.016, -uTime * 0.005);
  vec2 w = vec2(fbm(q * 0.21 + drift * 0.8 + 3.1), fbm(q * 0.21 - drift * 0.6 + 8.4));
  // Wind: the leaves sway slowly to and fro (a 7-11 second swing), each part of the tree a little out of step
  // with the next, more in a gust and less as it dies down.
  float gust = 0.55 + 0.45 * sin(uTime * 0.11) * sin(uTime * 0.067 + 1.3);
  vec2 sway = vec2(sin(uTime * 0.57 + q.y * 0.40 + w.x * 3.0) + 0.5 * sin(uTime * 0.89 + q.x * 0.50 + q.y * 0.20),
                   0.45 * sin(uTime * 0.43 + q.x * 0.30 + w.y * 2.0)) * 0.19 * gust;
  float f = fbm(q * 0.48 + (w - 0.5) * 2.2 + drift + sway);
  // The small leaves flutter: the light through them flickers softly.
  f += 0.09 * gust * (noise(q * 1.7 + vec2(uTime * 0.38, uTime * 0.12) + sway * 4.0) - 0.5);
  return smoothstep(0.30, 0.88, f);
}

// The colour behind the wall at q, and its brightness (0-1, for the glints).
vec3 behind(vec2 q, vec2 grid, out float lit) {
  float l = leaves(q);
  // At night the leaves are only a faint shape.
  lit = l * mix(0.22, 1.0, smoothstep(0.0, 0.6, uDay));
  vec3 dark = mix(${v3(COLORS.darkNight)}, ${v3(COLORS.darkDay)}, uDay);
  vec3 mid = mix(${v3(COLORS.midNight)}, ${v3(COLORS.midDay)}, uDay);
  vec3 hi = mix(${v3(COLORS.hiNight)}, ${v3(COLORS.hiDay)}, uDay);
  mid = mix(mid, ${v3(COLORS.midWarm)}, uWarm * 0.55 * uDay);
  hi = mix(hi, ${v3(COLORS.hiWarm)}, uWarm * 0.70 * uDay);
  dark = song(dark, ${SONG.dark.toFixed(2)});
  mid = song(mid, ${SONG.mid.toFixed(2)});
  hi = song(hi, ${SONG.hi.toFixed(2)});
  vec3 c = mix(dark, mid, smoothstep(0.0, 0.62, l));
  c = mix(c, hi, smoothstep(0.55, 1.0, l));
  // A warm lamp behind the wall, right of centre: it shows as the day fades.
  vec2 lamp = (q - grid * vec2(0.74, 0.58)) / vec2(1.6, 1.9);
  float glow = exp(-dot(lamp, lamp)) * (1.0 - smoothstep(0.0, 0.6, uDay));
  c += glow * song(${v3(COLORS.lamp)}, ${SONG.lamp.toFixed(2)});
  lit += glow * 0.85;
  return c;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale; // window pixels, y down
  vec2 grid = uRes / uScale / uBrick;                                // the window's size in bricks
  vec2 p = px / uBrick;
  float aa = 1.0 / uBrick;                                           // one window pixel, in bricks

  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 h = hash2(cell);

  // The mortar takes a thin share of each cell; b runs 0-1 across the brick's own glass.
  float G = 0.035;
  vec2 b = (f - 0.5 * G) / (1.0 - G);
  float edge = min(min(b.x, 1.0 - b.x), min(b.y, 1.0 - b.y)) * (1.0 - G); // to the nearest edge, in bricks
  float inside = smoothstep(-aa, aa, edge);

  // The ribs: straight and even, as in real glass block.
  float r = b.x * RIBS;
  float ri = floor(r);
  float xr = fract(r) - 0.5;

  // Each rib shows a narrow, mirrored strip of what is behind it; each brick sits a little differently.
  vec2 shift = (h - 0.5) * vec2(1.5, 0.6);
  vec2 q = vec2(cell.x + (ri + 0.5) / RIBS - xr * 1.1, cell.y + b.y + 0.05 * sin(b.x * TAU + h.y * 5.0)) + shift;
  float lit;
  vec3 col = behind(q, grid, lit);
  col *= 0.86 + 0.28 * hash(cell + 3.7);

  // A rib is brightest down its middle and dark at its seams, where the light bends away.
  float across = 2.0 * xr;
  col *= 0.80 + 0.26 * (1.0 - across * across);
  float seamW = aa * RIBS * 1.2;
  col *= 1.0 - 0.35 * smoothstep(0.5 - seamW, 0.5, abs(xr));

  // Glints: a thin straight line of light down each rib, only where the light behind is bright. Each rib's
  // line sits a little differently, and the light along it comes and goes in long soft runs. A softer glint
  // along the seams.
  float bright = smoothstep(0.55, 1.0, lit);
  // Only some ribs catch it, in bundles, as in pressed glass.
  float catchIt = smoothstep(0.35, 0.65, noise(vec2(ri * 0.45 + cell.x * 7.1, cell.y * 3.3 + b.y * 1.5)));
  vec3 glintColor = song(mix(${v3(COLORS.glintDay)}, ${v3(COLORS.glintWarm)}, max(uWarm, 1.0 - uDay)), ${SONG.glint.toFixed(2)});
  float lineW = 0.10 + aa * RIBS;
  float pos = -0.22 + 0.22 * (hash(vec2(ri * 1.3, cell.x * 11.0 + cell.y * 3.0)) - 0.5);
  float dz = abs(xr - pos);
  float line = (1.0 - smoothstep(lineW * 0.3, lineW, dz)) + 0.35 * (1.0 - smoothstep(lineW, lineW * 3.0, dz));
  line *= smoothstep(0.35, 0.65, noise(vec2(ri * 1.7 + cell.x * 13.0, b.y * 2.5 + cell.y * 5.0 + h.x * 9.0)));
  float glint = line * bright * bright * 0.8 * catchIt + smoothstep(0.36, 0.5, abs(xr)) * bright * bright * bright * 0.30;

  // The top of the window holds the app's text (the greeting, the clock): glints are damped there and the
  // light is a little lower, so the text set straight on the wall stays easy to read.
  float header = 1.0 - smoothstep(0.12, 0.30, px.y * uScale / uRes.y);
  glint *= 1.0 - 0.70 * header;
  col *= 1.0 - 0.28 * header;
  // The greeting at the top left of Home (the date, the big "Good evening." and a line under it) is the most
  // text set straight on the wall: a soft dark patch sits behind it, sized in window pixels like the text.
  vec2 gr = max(vec2(px.x - 760.0, px.y - 270.0), vec2(0.0)) / vec2(340.0, 190.0);
  float greet = 1.0 - smoothstep(0.0, 1.0, length(gr));
  glint *= 1.0 - 0.85 * greet;

  col += glintColor * glint * mix(0.45, 1.0, uDay);

  // The bevel: the glass rounds over at its edges, dark just inside, with a bright lip where the light
  // catches it (stronger on the top and left).
  float bevel = smoothstep(0.0, 0.05, edge);
  col *= 0.55 + 0.45 * bevel;
  float lip = (1.0 - smoothstep(aa, aa + 0.012, edge)) * inside;
  float fromTopLeft = (b.y < 0.5 && b.y <= b.x && b.y <= 1.0 - b.x) || (b.x < 0.5 && b.x <= b.y && b.x <= 1.0 - b.y) ? 1.0 : 0.45;
  col += glintColor * lip * fromTopLeft * (0.05 + 0.35 * bright);

  // The mortar: dark, with a little of the light coming through.
  float mortarLit;
  vec3 mortar = behind(p + shift * 0.3, grid, mortarLit) * 0.30;
  col = mix(mortar, col, inside);

  // Darker toward the bottom, as the wall is in the photo.
  col *= 0.74 + 0.26 * (1.0 - smoothstep(0.35, 1.0, px.y * uScale / uRes.y));
  col *= 1.0 - 0.48 * greet;

  col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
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
    for (const name of ["uRes", "uScale", "uBrick", "uTime", "uDay", "uWarm", "uSong", "uSongMix"]) {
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
    // About five bricks from top to bottom of the window, never tiny or huge.
    gl.uniform1f(uniforms.uBrick, Math.min(200, Math.max(120, window.innerHeight / 5)));
    gl.uniform1f(uniforms.uTime, clock);
    gl.uniform1f(uniforms.uDay, light.day);
    gl.uniform1f(uniforms.uWarm, light.warm);
    gl.uniform3f(uniforms.uSong, tune.color[0], tune.color[1], tune.color[2]);
    gl.uniform1f(uniforms.uSongMix, tune.mix);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function resize() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    // The ribs are fine, so the wall is drawn at the window's own resolution (not the screen's on a hi-dpi
    // screen): sharp enough, and light enough to sit behind the app all day.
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
    fadeSong(dt);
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
      case "music": {
        const color = songColor(data.color);
        if (color) {
          // The first song after silence starts at its own colour instead of fading through the last one.
          if (tune.mix < 0.02) tune.color = color.slice();
          tune.target = color;
          tune.want = 1;
        } else tune.want = 0;
        if (reduce) {
          tune.mix = tune.want;
          tune.color = tune.target.slice();
          draw();
        }
        break;
      }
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
