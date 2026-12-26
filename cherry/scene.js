/*
 * Cherry: blossom branches against a dusk-blue sky, a scene theme for Daylight (2026-12-26).
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 *   { type: "pointer", x, y }      the cursor, in window pixels; { type: "leave" } when it goes
 *   { type: "tap", x, y }          a click on bare background
 * and the scene answers { type: "ready" } once it can take them.
 *
 * The branches are pictures cut out of their sky, one pinned to each top corner so they fit any window: left.webp
 * and right.webp in front, back.webp a little out of focus behind them, near.webp big blurred flowers along the
 * very top. Each has a small sway map (white moves freely, black is held): how far along the branches a place is
 * from the window's edge, so the twigs swing and the boughs hardly move. Petals come loose from the open flowers
 * and tumble down in the same wind.
 *
 * Moving the cursor makes a breeze: it carries petals along and stirs the branches near it, which swing back and
 * settle. A click shakes petals loose from the flowers nearest to it.
 */
(() => {
  "use strict";

  const canvas = document.getElementById("tree");
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: "low-power" });

  const light = { day: 1, warm: 0 };
  let reduce = false;

  // The colour of the light, shared by the branches and the petals.
  const GRADE = `
uniform float uDay;
uniform float uWarm;

// c as the hour lights it: as painted by day, rosier at golden hour, dim and moonlit at night.
vec3 grade(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 day = c * mix(vec3(1.02, 1.02, 1.02), vec3(1.10, 0.95, 0.90), uWarm);
  vec3 night = mix(vec3(l), c, 0.62) * vec3(0.33, 0.37, 0.58) + vec3(0.05, 0.07, 0.13) * l;
  return mix(night, day, smoothstep(0.0, 0.7, uDay));
}
`;

  const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;    // canvas pixels
uniform float uScale; // canvas pixels per window pixel
uniform float uTime;  // the wind's own time: it runs faster in a gust
uniform float uGust;  // 0-1
uniform vec4 uStir;   // the cursor's breeze: where (window pixels) and how far it bends the twigs there
uniform vec4 uBox[4]; // each picture's place: x, y, width, height (window pixels)
uniform sampler2D uLeft, uRight, uBack, uNear;
uniform sampler2D uLeftSway, uRightSway, uBackSway;
out vec4 outColor;
${GRADE}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// Where the wind has moved the place p (window pixels): a slow swing, a smaller quicker one on top, and a
// flutter from flower to flower. free: 0 held, 1 the end of a twig. H: the window's height.
vec2 bend(vec2 p, float free, float H, float seed) {
  vec2 q = p / H;
  float a = 0.45 + 0.55 * uGust;
  float t = uTime + seed;
  vec2 d = vec2(sin(t * 0.62 + q.x * 1.3 + q.y * 0.9) + 0.45 * sin(t * 1.07 + q.x * 2.7 - q.y * 1.9),
                0.55 * sin(t * 0.53 + q.x * 2.1 + 1.0) + 0.25 * sin(t * 1.21 + q.x * 4.3)) * 0.0085 * a * free;
  d += vec2(sin(t * 2.1 + q.x * 17.0 + q.y * 9.0), cos(t * 1.8 + q.x * 11.0 - q.y * 15.0)) * 0.0011 * a * smoothstep(0.05, 0.4, free);
  vec2 s = (p - uStir.xy) / (0.30 * H);
  d += uStir.zw / H * exp(-dot(s, s)) * free;
  return d * H;
}

vec4 inside(vec4 c, vec2 uv) {
  vec2 e = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return c * e.x * e.y;
}

vec4 branch(sampler2D pic, sampler2D sway, vec4 box, vec2 p, float H, float seed, float soften, float mirror) {
  vec2 uv = (p - box.xy) / box.zw;
  uv.x = mix(uv.x, 1.0 - uv.x, mirror);
  float free = texture(sway, clamp(uv, 0.0, 1.0)).r;
  vec2 d = bend(p, free, H, seed) / box.zw;
  uv -= vec2(mix(d.x, -d.x, mirror), d.y);
  return inside(texture(pic, uv, soften), uv);
}

// over: src laid over dst, both with their alpha multiplied in.
vec3 over(vec3 dst, vec4 src) { return dst * (1.0 - src.a) + src.rgb; }

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale; // window pixels, y down
  vec2 win = uRes / uScale;
  float y = p.y / win.y;
  float day = smoothstep(0.0, 0.7, uDay);

  // The sky: dusk blue, a little lighter toward the bottom.
  vec3 sky = mix(vec3(0.196, 0.306, 0.506), vec3(0.314, 0.412, 0.604), smoothstep(0.0, 1.0, y));
  vec3 gold = mix(vec3(0.235, 0.290, 0.500), vec3(0.765, 0.455, 0.490), smoothstep(0.05, 1.05, y));
  vec3 dark = mix(vec3(0.022, 0.040, 0.098), vec3(0.062, 0.098, 0.200), smoothstep(0.0, 1.0, y));
  sky = mix(dark, mix(sky, gold, uWarm * 0.9), day);
  vec2 v = p / win - vec2(0.5, 0.6);
  sky *= 1.04 - 0.22 * dot(v, v);

  // Where the app sets text straight on the scene (the greeting at the top left of Home, the clock at the top
  // right), in window pixels like the text: the flowers fall out of focus there and the light is lower.
  vec2 gr = max(abs(p - vec2(490.0, 165.0)) - vec2(290.0, 75.0), 0.0) / vec2(260.0, 130.0);
  float greet = 1.0 - smoothstep(0.0, 1.0, length(gr));
  vec2 ck = max(abs(p - vec2(win.x - 160.0, 150.0)) - vec2(140.0, 105.0), 0.0) / vec2(190.0, 130.0);
  float text = max(greet, 1.0 - smoothstep(0.0, 1.0, length(ck)));
  float soft = 3.2 * text;

  vec3 col = sky;

  vec4 b = branch(uBack, uBackSway, uBox[2], p, win.y, 9.0, soft * 0.6, 1.0);
  // Further off: dimmer, and some of the sky's colour in it.
  b.rgb = mix(grade(b.rgb) * 0.74, sky * b.a, 0.26);
  col = over(col, b);

  // The front branches throw a soft shade on what is behind them.
  vec2 off = vec2(-10.0, -16.0) * win.y / 1080.0;
  float shade = branch(uRight, uRightSway, uBox[1], p + off, win.y, 3.7, 4.0, 0.0).a;
  shade = max(shade, branch(uLeft, uLeftSway, uBox[0], p + off, win.y, 0.0, 4.0, 0.0).a);
  col = mix(col, col * (1.0 - 0.42 * shade), b.a);

  vec4 r = branch(uRight, uRightSway, uBox[1], p, win.y, 3.7, soft, 0.0);
  r.rgb = grade(r.rgb);
  col = over(col, r);
  vec4 l = branch(uLeft, uLeftSway, uBox[0], p, win.y, 0.0, soft, 0.0);
  l.rgb = grade(l.rgb);
  col = over(col, l);

  vec2 nuv = (p - uBox[3].xy) / uBox[3].zw;
  nuv -= vec2(sin(uTime * 0.41 + nuv.x * 3.0), 0.8 * sin(uTime * 0.55 + nuv.x * 5.0)) * vec2(0.003, 0.02) * (0.5 + 0.5 * uGust);
  vec4 n = texture(uNear, clamp(nuv, vec2(0.002), vec2(0.998))) * step(nuv.y, 1.0);
  n.rgb = grade(n.rgb) * 0.92;
  col = over(col, n * 0.94);

  // Lower light on the flowers behind the text and along the window's title bar. The open sky is dark enough
  // for text already, so it is left nearly as it is (or the shading would show as a slab).
  float dim = max(0.52 * text, 0.42 * (1.0 - smoothstep(0.0, 0.10, y))) * mix(0.5, 1.0, day);
  float open = (1.0 - b.a) * (1.0 - r.a) * (1.0 - l.a) * (1.0 - n.a);
  col *= 1.0 - dim * mix(1.0, 0.22, open);

  col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
  outColor = vec4(col, 1.0);
}
`;

  const PETAL_VERT = `#version 300 es
in vec2 aAt;    // window pixels
in vec2 aUv;    // -1 to 1 across the petal
in vec4 aLook;  // facing (-1 to 1), tint (0-1), alpha, softness
uniform vec2 uWin;
out vec2 vUv;
out vec4 vLook;
void main() {
  vUv = aUv;
  vLook = aLook;
  gl_Position = vec4(aAt.x / uWin.x * 2.0 - 1.0, 1.0 - aAt.y / uWin.y * 2.0, 0.0, 1.0);
}
`;

  const PETAL_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vLook;
out vec4 outColor;
${GRADE}
void main() {
  // One petal: narrow where it joined the flower (y = -1), round and faintly notched at the tip.
  float t = clamp(vUv.y * 0.5 + 0.5, 0.0, 1.0);
  float halfW = 0.74 * pow(t, 0.62) * sqrt(max(1.0 - pow(t, 4.5), 0.0));
  float notch = 0.90 - 0.16 * exp(-vUv.x * vUv.x * 60.0);
  float w = fwidth(vUv.x) + vLook.w;
  float h = fwidth(vUv.y) + vLook.w;
  float a = (1.0 - smoothstep(halfW - w, halfW + w, abs(vUv.x))) * (1.0 - smoothstep(notch - h, notch + h, vUv.y));
  vec3 c = mix(vec3(0.93, 0.50, 0.50), vec3(0.98, 0.70, 0.64), vLook.y);
  c = mix(vec3(0.84, 0.30, 0.38), c, smoothstep(0.0, 0.45, t));          // deeper pink at its base
  c *= 0.97 + 0.05 * cos(vUv.x * 16.0);                                    // its veins
  c *= vLook.x > 0.0 ? 0.80 + 0.26 * vLook.x : 0.62 - 0.16 * vLook.x;     // the back of it is in shade
  a *= vLook.z;
  outColor = vec4(grade(c) * a, a);
}
`;

  // ------------------------------------------------------------------ the pictures

  const PICTURES = ["left", "right", "back", "near", "left-sway", "right-sway", "back-sway"];
  const UNIFORM = { left: "uLeft", right: "uRight", back: "uBack", near: "uNear", "left-sway": "uLeftSway", "right-sway": "uRightSway", "back-sway": "uBackSway" };
  const images = {};
  let loaded = false;

  /** The middles of the open flowers (0-1 across each picture): where petals come loose. */
  const FLOWERS = {
    left: [[0.116, 0.664], [0.169, 0.758], [0.541, 0.179], [0.242, 0.234], [0.208, 0.05], [0.424, 0.12], [0.266, 0.158], [0.477, 0.199], [0.163, 0.384], [0.106, 0.229], [0.788, 0.074], [0.502, 0.257], [0.163, 0.255], [0.634, 0.232], [0.357, 0.228], [0.137, 0.834], [0.618, 0.297], [0.393, 0.043], [0.196, 0.336]],
    right: [[0.861, 0.316], [0.811, 0.387], [0.856, 0.061], [0.815, 0.317], [0.874, 0.788], [0.775, 0.483], [0.263, 0.122], [0.917, 0.7], [0.492, 0.083], [0.855, 0.403], [0.105, 0.22], [0.799, 0.133], [0.351, 0.195], [0.202, 0.294], [0.594, 0.087], [0.431, 0.257], [0.775, 0.285], [0.76, 0.079], [0.634, 0.2], [0.877, 0.495], [0.919, 0.38]],
  };

  let scene = null; // { program, uniforms, vao }
  let petalDraw = null; // { program, uniforms, vao, buffer }
  let textures = null;

  function link(vertex, fragment, names) {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(shader));
        return null;
      }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error(gl.getProgramInfoLog(program));
      return null;
    }
    const uniforms = {};
    for (const name of names) uniforms[name] = gl.getUniformLocation(program, name);
    return { program, uniforms };
  }

  const MAX_PETALS = 170;
  const VERTEX = 8; // floats: at (2), uv (2), look (4)
  const vertices = new Float32Array(MAX_PETALS * 6 * VERTEX);

  /** Hand the pictures to the GPU (again after a lost context). */
  function upload() {
    if (!loaded || !scene) return;
    textures = {};
    for (const name of PICTURES) {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, images[name]);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      textures[name] = texture;
    }
  }

  function setup() {
    if (!gl) return false;
    scene = link(VERT, FRAG, ["uRes", "uScale", "uTime", "uGust", "uDay", "uWarm", "uStir", "uBox", ...Object.values(UNIFORM)]);
    petalDraw = link(PETAL_VERT, PETAL_FRAG, ["uWin", "uDay", "uWarm"]);
    if (!scene || !petalDraw) return false;

    scene.vao = gl.createVertexArray();
    gl.bindVertexArray(scene.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(scene.program, "aPos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    petalDraw.vao = gl.createVertexArray();
    petalDraw.buffer = gl.createBuffer();
    gl.bindVertexArray(petalDraw.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, petalDraw.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW);
    let offset = 0;
    for (const [name, size] of [["aAt", 2], ["aUv", 2], ["aLook", 4]]) {
      const at = gl.getAttribLocation(petalDraw.program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, VERTEX * 4, offset * 4);
      offset += size;
    }
    gl.bindVertexArray(null);
    upload();
    return true;
  }

  // ------------------------------------------------------------------ the window

  let W = 1;
  let H = 1;
  let scale = 1;
  const box = { left: [0, 0, 1, 1], right: [0, 0, 1, 1], back: [0, 0, 1, 1], near: [0, 0, 1, 1] };

  function layout() {
    // The front branches are sized by the window's height; in a very wide or narrow window by its width.
    const fit = (share, min, max) => Math.min(Math.max(share * H * 1.5, min * W), max * W);
    const lw = fit(0.68, 0.53, 0.66);
    const rw = fit(0.75, 0.58, 0.72);
    // Each hangs a little past its edge, so a swing never shows where the picture ends.
    box.left = [-0.015 * lw, -0.012 * lw, lw, lw / 1.5];
    box.right = [W - 0.98 * rw, -0.012 * rw, rw, rw / 1.5];
    const bw = Math.max(1.06 * W, 1.3 * H);
    box.back = [(W - bw) / 2, -0.24 * (bw / 1.5), bw, bw / 1.5];
    // Only the lower part of the nearest flowers hangs into view.
    const nh = (1.02 * W * 96) / 960;
    box.near = [-0.01 * W, Math.min(0.115 * H, 0.66 * nh) - nh, 1.02 * W, nh];
  }

  // ------------------------------------------------------------------ the wind

  /** Seconds of scene time; it stands still while the scene does. */
  let clock = 30;
  let windClock = 30;
  let gust = 0.4;

  /** The cursor's breeze: where it is, how fast it blows (pixels a second), and the twigs' swing under it. */
  const breeze = { x: -1e4, y: -1e4, vx: 0, vy: 0, seen: 0 };
  const stir = { x: 0, y: 0, dx: 0, dy: 0, vx: 0, vy: 0 };

  function blow(dt) {
    gust = Math.pow(0.5 + 0.5 * Math.sin(clock * 0.21) * Math.sin(clock * 0.083 + 1.1), 1.4);
    windClock += dt * (0.8 + 0.5 * gust);
    const fade = Math.exp(-dt / 0.22);
    breeze.vx *= fade;
    breeze.vy *= fade;
    // The place that is stirred follows the cursor softly, so a branch lets go rather than snapping back.
    const speed = Math.hypot(breeze.vx, breeze.vy);
    const follow = 1 - Math.exp(-dt * Math.min(9, speed / 60));
    stir.x += (breeze.x - stir.x) * follow;
    stir.y += (breeze.y - stir.y) * follow;
    // A twig is a soft spring: pushed along by the breeze, it swings back and settles in about two seconds.
    const steps = 2;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      stir.vx += (breeze.vx * 1.1 * (H / 1080) - 42 * stir.dx - 3.4 * stir.vx) * h;
      stir.vy += (breeze.vy * 0.7 * (H / 1080) - 42 * stir.dy - 3.4 * stir.vy) * h;
      stir.dx += stir.vx * h;
      stir.dy += stir.vy * h;
    }
    const most = 0.032 * H;
    const far = Math.hypot(stir.dx, stir.dy);
    if (far > most) {
      stir.dx *= most / far;
      stir.dy *= most / far;
    }
  }

  // ------------------------------------------------------------------ the petals

  const petals = [];
  let nextPetal = 0;
  const rand = (a, b) => a + Math.random() * (b - a);

  /** All the open flowers, in window pixels (those that are inside the window). */
  function flowers() {
    const all = [];
    for (const side of ["left", "right"]) {
      const [x, y, w, h] = box[side];
      for (const [u, v] of FLOWERS[side]) {
        const at = { x: x + u * w, y: y + v * h };
        if (at.x > 0 && at.x < W && at.y > 0) all.push(at);
      }
    }
    return all;
  }

  function drop(at, wait = 0, kick = 0) {
    if (petals.length >= MAX_PETALS) return;
    const unit = H / 1080;
    const near = Math.random();
    const angle = rand(0, Math.PI * 2);
    petals.push({
      x: at.x + rand(-26, 26) * unit,
      y: at.y + rand(-18, 26) * unit,
      vx: Math.cos(angle) * kick * unit,
      vy: Math.sin(angle) * kick * unit * 0.6,
      size: (7.4 + 6.6 * near * near) * unit,
      fall: rand(30, 48) * (0.8 + 0.5 * near) * unit,
      soft: near > 0.88 ? 0.22 : 0.02,
      turn: rand(0, 6.28), // which way it points
      tip: rand(0, 6.28), // its two tumbles
      roll: rand(0, 6.28),
      dTurn: rand(-0.7, 0.7),
      dTip: rand(0.9, 2.2) * (Math.random() < 0.5 ? -1 : 1),
      dRoll: rand(0.5, 1.5) * (Math.random() < 0.5 ? -1 : 1),
      phase: rand(0, 6.28),
      tint: Math.random(),
      wait,
      age: 0,
    });
  }

  function fall(dt) {
    // A loose petal every half second or so; more in a gust, and more in a bigger window.
    nextPetal -= dt * (0.55 + 0.9 * gust) * Math.min(1.6, Math.max(0.6, W / 1700));
    if (nextPetal <= 0) {
      nextPetal += rand(0.35, 0.8);
      const from = flowers();
      if (from.length) drop(from[Math.floor(Math.random() * from.length)]);
    }
    const unit = H / 1080;
    const reach = 190 * unit;
    for (let i = petals.length - 1; i >= 0; i--) {
      const p = petals[i];
      if (p.wait > 0) {
        p.wait -= dt;
        continue;
      }
      p.age += dt;
      // The air carries it: the wind, its own side-to-side slip, and the cursor's breeze close by.
      const loose = Math.min(1, p.age / 1.2);
      let ax = (10 + 34 * gust) * unit + Math.sin(p.age * 1.35 + p.phase) * 30 * unit;
      let ay = p.fall * (1 + 0.28 * Math.cos(p.age * 2.7 + p.phase * 2));
      let stirred = 0;
      const dx = p.x - breeze.x;
      const dy = p.y - breeze.y;
      const d = Math.hypot(dx, dy);
      if (d < reach) {
        const near = (1 - d / reach) ** 1.5;
        stirred = near * Math.min(1, Math.hypot(breeze.vx, breeze.vy) / 900);
        ax += breeze.vx * 0.55 * near;
        ay += breeze.vy * 0.55 * near;
      }
      const grip = 1 - Math.exp(-dt * (1.6 + 5 * stirred));
      p.vx += (ax * loose - p.vx) * grip;
      p.vy += (ay * loose - p.vy) * grip;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const spin = loose * (1 + 4 * stirred);
      p.turn += p.dTurn * spin * dt;
      p.tip += p.dTip * spin * dt;
      p.roll += p.dRoll * spin * dt;
      if (p.y > H + 30 || p.x > W + 60 || p.x < -60 || p.y < -200) petals.splice(i, 1);
    }
  }

  const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];

  /** Every petal as two triangles, turned in three dimensions and seen flat on. */
  function petalVertices() {
    let n = 0;
    for (const p of petals) {
      if (p.wait > 0) continue;
      const ct = Math.cos(p.turn), st = Math.sin(p.turn);
      const cx = Math.cos(p.tip), sx = Math.sin(p.tip);
      const cy = Math.cos(p.roll), sy = Math.sin(p.roll);
      const facing = cx * cy;
      const alpha = Math.min(1, p.age / 0.5) * (p.soft > 0.1 ? 0.8 : 1);
      for (const [u, v] of CORNERS) {
        // Rolled about its long axis, tipped about its short one, then turned on the screen.
        const x = u * cy;
        const y = v * cx + u * sy * sx;
        const at = n * VERTEX;
        vertices[at] = p.x + (x * ct - y * st) * p.size;
        vertices[at + 1] = p.y + (x * st + y * ct) * p.size;
        vertices[at + 2] = u;
        vertices[at + 3] = v;
        vertices[at + 4] = facing;
        vertices[at + 5] = p.tint;
        vertices[at + 6] = alpha;
        vertices[at + 7] = p.soft;
        n++;
      }
    }
    return n;
  }

  /** A click: the flowers nearest to it let go of some petals, one after another, and the twigs jolt. */
  function shake(x, y) {
    const from = flowers()
      .map((at) => ({ at, d: Math.hypot(at.x - x, at.y - y) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 6);
    if (!from.length) return;
    const many = Math.round(rand(14, 19));
    for (let i = 0; i < many; i++) {
      const pick = from[Math.floor(Math.random() ** 1.5 * from.length)];
      drop(pick.at, i < 5 ? 0 : rand(0.05, 0.7), rand(30, 110));
    }
    stir.x = from[0].at.x;
    stir.y = from[0].at.y;
    stir.vx += (Math.random() < 0.5 ? -1 : 1) * 0.10 * H;
    stir.vy += 0.12 * H;
  }

  // ------------------------------------------------------------------ drawing

  let ready = setup();

  function draw() {
    if (!ready || !textures) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(scene.program);
    gl.bindVertexArray(scene.vao);
    PICTURES.forEach((name, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, textures[name]);
      gl.uniform1i(scene.uniforms[UNIFORM[name]], i);
    });
    gl.uniform2f(scene.uniforms.uRes, canvas.width, canvas.height);
    gl.uniform1f(scene.uniforms.uScale, scale);
    gl.uniform1f(scene.uniforms.uTime, windClock);
    gl.uniform1f(scene.uniforms.uGust, gust);
    gl.uniform1f(scene.uniforms.uDay, light.day);
    gl.uniform1f(scene.uniforms.uWarm, light.warm);
    gl.uniform4f(scene.uniforms.uStir, stir.x, stir.y, stir.dx, stir.dy);
    gl.uniform4fv(scene.uniforms.uBox, [...box.left, ...box.right, ...box.back, ...box.near]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const count = petalVertices();
    if (!count) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(petalDraw.program);
    gl.bindVertexArray(petalDraw.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, petalDraw.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices, 0, count * VERTEX);
    gl.uniform2f(petalDraw.uniforms.uWin, W, H);
    gl.uniform1f(petalDraw.uniforms.uDay, light.day);
    gl.uniform1f(petalDraw.uniforms.uWarm, light.warm);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  }

  let settled = false;

  function resize() {
    const was = { W, H };
    W = Math.max(1, window.innerWidth);
    H = Math.max(1, window.innerHeight);
    scale = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(H * scale);
    layout();
    for (const p of petals) {
      p.x *= W / was.W;
      p.y *= H / was.H;
      p.size *= H / was.H;
      p.fall *= H / was.H;
    }
    // The petals already in the air when the scene opens (its frame may have no size at first).
    if (!settled && W > 100 && H > 100) {
      settled = true;
      for (let t = 0; t < 26; t += 1 / 15) fall(1 / 15);
    }
    draw();
  }

  /** Without WebGL 2 the two front branches are shown as they are, still. */
  function fallback() {
    canvas.style.display = "none";
    document.body.style.background = "url(left.webp) left top / 58% no-repeat, url(right.webp) right top / 64% no-repeat, linear-gradient(#324e81, #50699a)";
  }

  if (gl) {
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      textures = null;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      ready = setup();
      draw();
    });
  }

  // The scene's frame is sandboxed, so its origin is opaque and the pictures count as cross-origin: WebGL only
  // takes them when they are fetched with CORS (Daylight's theme server allows any origin).
  Promise.all(
    PICTURES.map(
      (name) =>
        new Promise((resolve, reject) => {
          const image = new Image();
          image.crossOrigin = "anonymous";
          image.onload = resolve;
          image.onerror = () => reject(new Error(`${name} did not load`));
          image.src = name.endsWith("-sway") ? `${name}.png` : `${name}.webp`;
          images[name] = image;
        }),
    ),
  )
    .then(() => {
      loaded = true;
      if (!ready) return fallback();
      upload();
      draw();
    })
    .catch((error) => {
      console.error(error);
      fallback();
    });

  // ------------------------------------------------------------------ time

  let last = 0;
  let running = false;
  const FRAME_MS = 1000 / 60;

  function step(dt) {
    clock += dt;
    blow(dt);
    fall(dt);
  }

  function tick(now) {
    if (reduce) {
      running = false;
      return;
    }
    requestAnimationFrame(tick);
    if (last && now - last < FRAME_MS - 2) return;
    // A long gap (the window was hidden) doesn't jump the petals ahead.
    if (last) step(Math.min(now - last, 100) / 1000);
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

  function pointer(x, y) {
    const now = performance.now();
    const dt = (now - breeze.seen) / 1000;
    if (breeze.x > -1e3 && dt < 0.12) {
      const k = 0.35;
      const most = 1600;
      const clamp = (v) => Math.min(most, Math.max(-most, v));
      breeze.vx += (clamp((x - breeze.x) / Math.max(dt, 0.008)) - breeze.vx) * k;
      breeze.vy += (clamp((y - breeze.y) / Math.max(dt, 0.008)) - breeze.vy) * k;
    }
    breeze.x = x;
    breeze.y = y;
    breeze.seen = now;
  }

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
          stir.dx = stir.dy = stir.vx = stir.vy = breeze.vx = breeze.vy = 0;
          draw();
        } else start();
        break;
      case "pointer":
        if (!reduce && typeof data.x === "number" && typeof data.y === "number") pointer(data.x, data.y);
        break;
      case "leave":
        breeze.x = breeze.y = -1e4;
        breeze.vx = breeze.vy = 0;
        break;
      case "tap":
        if (!reduce && typeof data.x === "number" && typeof data.y === "number") shake(data.x, data.y);
        break;
    }
  });

  window.addEventListener("resize", resize);
  resize();
  start();
  window.parent.postMessage({ type: "ready" }, "*");
})();
