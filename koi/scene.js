/*
 * Koi pond: Daylight's first scene theme (2026-12-04).
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 *   { type: "pointer", x, y }      the cursor, in window pixels
 *   { type: "leave" }              the cursor left the window
 *   { type: "tap", x, y }          a click on the bare water
 * and the scene answers { type: "ready" } once it can take them.
 *
 * Koi wander the pond on their own; now and then one or two get curious and follow the cursor, circling
 * under it, and a tap on the water draws the nearest ones in to feed. The water is drawn on the GPU: a deep
 * green pond, a slowly moving web of caustic light with glints, and ripples that bend the light.
 */
(() => {
  "use strict";

  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  const waterCanvas = document.getElementById("water");
  const lifeCanvas = document.getElementById("life");
  const ctx = lifeCanvas.getContext("2d");

  let W = window.innerWidth;
  let H = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  /** Sizes follow the window: 1 at an 800px short side. */
  let unit = 1;
  let now = 0;

  const light = { day: 1, warm: 0 };
  let reduce = false;
  const pointer = { x: W / 2, y: H / 2, inside: false, lastMove: -1e9 };

  // ------------------------------------------------------------------ the water (WebGL)

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uScale;
uniform float uTime;
uniform float uDay;
uniform float uWarm;
uniform vec4 uRip[8];

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
float hash1(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2(1.0, 0.0)), u.x), mix(hash1(i + vec2(0.0, 1.0)), hash1(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}

// F2 - F1 of a slowly drifting cell pattern: 0 along the cell walls, where sunlight gathers on the floor.
float cells(vec2 p, float t) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash2(n + g);
      o = 0.5 + 0.42 * sin(t + 6.2831 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  return sqrt(d2) - sqrt(d1);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale;
  float t = uTime;

  // Ripples: a ring running out from each touch bends the light under it and catches the sun.
  vec2 bend = vec2(0.0);
  float glint = 0.0;
  for (int k = 0; k < 8; k++) {
    vec4 r = uRip[k];
    if (r.w <= 0.0) continue;
    vec2 d = px - r.xy;
    float dist = length(d) + 0.001;
    float w = dist - r.z * 92.0;
    float env = exp(-w * w / 240.0) * r.w;
    float wave = sin(w * 0.17) * env;
    float w2 = dist - r.z * 62.0;
    float wave2 = sin(w2 * 0.2) * exp(-w2 * w2 / 160.0) * r.w * 0.5;
    bend += d / dist * (wave + wave2) * 8.0;
    glint += max(wave, 0.0) + max(wave2, 0.0);
  }

  vec2 q = px + bend;
  vec2 uv = q / 150.0;
  vec2 warp = vec2(fbm(uv * 0.55 + vec2(t * 0.035, 0.0)), fbm(uv * 0.55 + vec2(5.2, -t * 0.03))) - 0.5;
  uv += warp * 0.6;
  float e1 = cells(uv, t * 0.42);
  float e2 = cells(uv * 1.85 + vec2(3.7, 1.3), t * 0.57 + 2.0);
  float c1 = exp(-e1 * 30.0) + 0.3 * exp(-e1 * 8.0);
  float c2 = exp(-e2 * 36.0) + 0.22 * exp(-e2 * 10.0);
  float caustic = c1 * 0.72 + c2 * 0.3 + c1 * c2 * 0.6;
  // The light is uneven: brighter where the surface happens to focus it.
  caustic *= 0.45 + 1.0 * fbm(px / 340.0 + vec2(-t * 0.02, t * 0.015));

  // The water: deep green, lighter over the shallows, a faint silt on the floor, darker at the edges.
  float depth = fbm(px / 520.0 + vec2(t * 0.006, -t * 0.004));
  vec3 deep = vec3(0.086, 0.27, 0.19);
  vec3 shallow = vec3(0.17, 0.405, 0.29);
  vec3 col = mix(deep, shallow, smoothstep(0.28, 0.78, depth));
  col *= 0.94 + 0.08 * fbm(px / 38.0);
  vec2 cuv = gl_FragCoord.xy / uRes - 0.5;
  col *= 1.0 - 0.3 * dot(cuv, cuv);

  float amount = mix(0.3, 1.0, uDay);
  vec3 sun = mix(vec3(0.6, 0.84, 0.95), vec3(0.8, 1.0, 0.85), uDay);
  sun = mix(sun, vec3(1.0, 0.85, 0.6), uWarm);
  col += sun * caustic * 0.2 * amount;
  float twinkle = noise(px / 7.0 + vec2(t * 1.7, -t * 1.3));
  col += sun * smoothstep(0.84, 0.98, c1 * twinkle) * 0.55 * amount;
  col += sun * glint * 0.2 * amount;

  // Moonlit at night, warm in the golden hour.
  col = mix(col * vec3(0.3, 0.4, 0.5), col, uDay);
  col = mix(col, col * vec3(1.12, 0.98, 0.78) + vec3(0.03, 0.015, 0.0), uWarm * 0.7);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const gl = waterCanvas.getContext("webgl", { antialias: false, alpha: false });
  let program = null;
  let uniforms = null;

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "shader");
    return shader;
  }

  if (gl) {
    try {
      program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "link");
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(program, "aPos");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      uniforms = {
        res: gl.getUniformLocation(program, "uRes"),
        scale: gl.getUniformLocation(program, "uScale"),
        time: gl.getUniformLocation(program, "uTime"),
        day: gl.getUniformLocation(program, "uDay"),
        warm: gl.getUniformLocation(program, "uWarm"),
        rip: gl.getUniformLocation(program, "uRip"),
      };
    } catch (error) {
      console.warn("Koi pond: water shader failed, using a flat pond", error);
      program = null;
    }
  }

  /** The water is drawn below full resolution: it is soft by nature and sits mostly behind frosted glass. */
  let waterScale = 1;

  // ------------------------------------------------------------------ ripples

  const RIPPLE_LIFE = 3.4;
  const ripples = [];
  const ripData = new Float32Array(32);

  function addRipple(x, y, strength) {
    ripples.push({ x, y, born: now, strength });
    if (ripples.length > 8) ripples.shift();
  }

  function packRipples() {
    ripData.fill(0);
    for (let i = ripples.length - 1; i >= 0; i -= 1) {
      if (now - ripples[i].born > RIPPLE_LIFE) ripples.splice(i, 1);
    }
    ripples.forEach((r, i) => {
      const age = now - r.born;
      const fade = Math.pow(1 - age / RIPPLE_LIFE, 1.6);
      ripData[i * 4] = r.x;
      ripData[i * 4 + 1] = r.y;
      ripData[i * 4 + 2] = age;
      ripData[i * 4 + 3] = r.strength * fade;
    });
  }

  function drawWater() {
    if (!program) return;
    gl.viewport(0, 0, waterCanvas.width, waterCanvas.height);
    gl.uniform2f(uniforms.res, waterCanvas.width, waterCanvas.height);
    gl.uniform1f(uniforms.scale, waterScale);
    gl.uniform1f(uniforms.time, now);
    gl.uniform1f(uniforms.day, light.day);
    gl.uniform1f(uniforms.warm, light.warm);
    packRipples();
    gl.uniform4fv(uniforms.rip, ripData);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ------------------------------------------------------------------ koi

  /** Half-width of the body at each spine point, head to tail, as a share of the fish's length. */
  const PROFILE = [0.046, 0.077, 0.097, 0.109, 0.115, 0.115, 0.11, 0.1, 0.087, 0.071, 0.055, 0.041, 0.03, 0.023];
  const SEGMENTS = PROFILE.length;
  /** The body (without the tail fin) is this share of the fish's length. */
  const BODY = 0.76;

  /* Varieties: base colour, fin colour, and markings (t along the body 0-1, s across it -1..1, r size). */
  const VARIETIES = [
    // Kohaku: white with red.
    {
      base: "#f4eee3",
      fin: "250, 245, 236",
      marks: [
        { t: 0.07, s: 0, r: 0.055, c: "#e0462c" },
        { t: 0.34, s: 0.35, r: 0.085, c: "#e0462c" },
        { t: 0.44, s: -0.45, r: 0.07, c: "#e0462c" },
        { t: 0.7, s: 0.15, r: 0.07, c: "#e0462c" },
      ],
    },
    // Yamabuki: gold.
    {
      base: "#f0a43e",
      fin: "250, 208, 140",
      marks: [
        { t: 0.06, s: 0, r: 0.07, c: "#f6c873" },
        { t: 0.52, s: 0.6, r: 0.05, c: "#f5b856" },
      ],
    },
    // Showa: red-orange with black and a little white.
    {
      base: "#ea6d2d",
      fin: "246, 234, 222",
      marks: [
        { t: 0.12, s: 0.55, r: 0.04, c: "#1f1b1d" },
        { t: 0.3, s: -0.4, r: 0.08, c: "#1f1b1d" },
        { t: 0.56, s: 0.5, r: 0.07, c: "#1f1b1d" },
        { t: 0.76, s: -0.2, r: 0.05, c: "#f3ece1" },
      ],
    },
    // Chagoi: the warm brown-orange of the reference pond.
    {
      base: "#c8733c",
      fin: "222, 164, 112",
      marks: [
        { t: 0.38, s: 0, r: 0.1, c: "#a9592b" },
        { t: 0.66, s: 0.3, r: 0.06, c: "#8f4824" },
      ],
    },
    // Platinum with a yellow head.
    {
      base: "#f3f0e8",
      fin: "250, 248, 242",
      marks: [
        { t: 0.05, s: 0, r: 0.055, c: "#f1d28a" },
        { t: 0.22, s: 0, r: 0.045, c: "#f2e3b6" },
      ],
    },
    // Aka: red with white.
    {
      base: "#e5532e",
      fin: "250, 224, 208",
      marks: [
        { t: 0.46, s: 0.4, r: 0.08, c: "#f5eee3" },
        { t: 0.72, s: -0.3, r: 0.06, c: "#f5eee3" },
      ],
    },
  ];

  /** A soft scale texture, laid over each body and turned with it. */
  const scaleTile = (() => {
    const tile = document.createElement("canvas");
    tile.width = 12;
    tile.height = 10;
    const g = tile.getContext("2d");
    g.strokeStyle = "rgba(60, 30, 10, 0.9)";
    g.lineWidth = 0.8;
    for (const [x, y] of [
      [0, 0],
      [12, 0],
      [6, 5],
      [0, 10],
      [12, 10],
    ]) {
      g.beginPath();
      g.arc(x, y, 5.6, 0.15 * Math.PI, 0.85 * Math.PI);
      g.stroke();
    }
    return tile;
  })();
  const scalePattern = ctx.createPattern(scaleTile, "repeat");

  const fish = [];
  let nextCuriosity = 2;

  function randomPoint(margin = 0.08) {
    return { x: rand(W * margin, W * (1 - margin)), y: rand(H * margin, H * (1 - margin)) };
  }

  function makeFish(variety, index) {
    const L = rand(150, 196) * unit;
    const start = randomPoint(0.1);
    const heading = rand(0, TAU);
    const seg = (L * BODY) / (SEGMENTS - 1);
    const spine = [];
    for (let i = 0; i < SEGMENTS; i += 1) {
      spine.push({ x: start.x - Math.cos(heading) * seg * i, y: start.y - Math.sin(heading) * seg * i });
    }
    return {
      variety,
      L,
      seg,
      spine,
      heading,
      speed: 0,
      cruise: rand(36, 54) * unit,
      mode: "wander",
      target: randomPoint(),
      until: rand(6, 14),
      glideUntil: 0,
      phase: rand(0, TAU),
      tail: heading + Math.PI,
      depth: rand(0.15, 1),
      orbit: 0,
      orbitR: 50,
      nextKiss: rand(8, 30),
      index,
    };
  }

  function spawnFish() {
    fish.length = 0;
    const count = clamp(Math.round((W * H) / 330000), 4, 7);
    for (let i = 0; i < count; i += 1) fish.push(makeFish(VARIETIES[i % VARIETIES.length], i));
  }

  function updateFish(f, dt) {
    const head = f.spine[0];
    const pointerActive = pointer.inside && now - pointer.lastMove < 6;

    if (f.mode === "follow" && (!pointerActive || now > f.until)) {
      f.mode = "wander";
      f.target = randomPoint();
      f.until = now + rand(8, 16);
    }
    if (f.mode === "feed" && now > f.until) {
      f.mode = "wander";
      f.target = randomPoint();
      f.until = now + rand(8, 16);
    }

    let tx = f.target.x;
    let ty = f.target.y;
    if (f.mode === "follow") {
      // Circle lazily under the cursor instead of piling onto it.
      f.orbit += dt * 0.55;
      tx = pointer.x + Math.cos(f.orbit) * f.orbitR;
      ty = pointer.y + Math.sin(f.orbit) * f.orbitR * 0.75;
    }
    const dx = tx - head.x;
    const dy = ty - head.y;
    const dist = Math.hypot(dx, dy);

    if (f.mode === "wander" && (dist < f.L * 0.6 || now > f.until)) {
      f.target = randomPoint();
      f.until = now + rand(8, 18);
    }
    if (f.mode === "wander" && now > f.glideUntil && Math.random() < dt * 0.04) f.glideUntil = now + rand(2, 4.5);

    let goal = f.cruise;
    if (f.mode === "wander" && now < f.glideUntil) goal = f.cruise * 0.4;
    if (f.mode === "follow") goal = clamp(dist * 0.8, f.cruise * 0.45, f.cruise * 2.6);
    if (f.mode === "feed") goal = dist > 140 * unit ? f.cruise * 2.4 : clamp(dist * 0.6, f.cruise * 0.2, f.cruise);
    f.speed += (goal - f.speed) * Math.min(1, dt * 1.1);

    // Steer: toward the target, away from the other koi's heads, back in from the edges.
    let desired = Math.atan2(dy, dx);
    for (const other of fish) {
      if (other === f) continue;
      const ox = head.x - other.spine[0].x;
      const oy = head.y - other.spine[0].y;
      const od = Math.hypot(ox, oy);
      const reach = (f.L + other.L) * 0.42;
      if (od < reach && od > 0.01) {
        const away = Math.atan2(oy, ox);
        desired += wrapAngle(away - desired) * (1 - od / reach) * 0.5;
      }
    }
    const margin = -f.L * 0.2;
    if (head.x < margin || head.x > W - margin || head.y < margin || head.y > H - margin) {
      desired = Math.atan2(H / 2 - head.y, W / 2 - head.x);
    }
    const diff = wrapAngle(desired - f.heading);
    const turnRate = 0.9 + (f.speed / f.cruise) * 0.6;
    f.heading += clamp(diff * 1.8, -turnRate, turnRate) * dt;

    f.phase += dt * (3.4 + (f.speed / f.cruise) * 3.2);
    head.x += Math.cos(f.heading) * f.speed * dt;
    head.y += Math.sin(f.heading) * f.speed * dt;

    // The body follows the head, each joint bending a little at most.
    for (let i = 1; i < SEGMENTS; i += 1) {
      const prev = f.spine[i - 1];
      const p = f.spine[i];
      let a = Math.atan2(p.y - prev.y, p.x - prev.x);
      if (i > 1) {
        const before = f.spine[i - 2];
        const prevA = Math.atan2(prev.y - before.y, prev.x - before.x);
        a = prevA + clamp(wrapAngle(a - prevA), -0.3, 0.3);
      } else {
        const back = f.heading + Math.PI;
        a = back + clamp(wrapAngle(a - back), -0.3, 0.3);
      }
      p.x = prev.x + Math.cos(a) * f.seg;
      p.y = prev.y + Math.sin(a) * f.seg;
    }

    // A koi rising to the surface now and then: a kiss and a small ring. More often when it is being fed.
    const nearFood = (f.mode === "follow" || f.mode === "feed") && dist < 70 * unit;
    if (now > f.nextKiss && f.speed < f.cruise * 1.1) {
      addRipple(head.x + Math.cos(f.heading) * f.L * 0.04, head.y + Math.sin(f.heading) * f.L * 0.04, 0.55);
      f.nextKiss = now + (nearFood ? rand(1.6, 3.5) : rand(14, 38));
    }
  }

  function chooseFollowers() {
    const pointerActive = pointer.inside && now - pointer.lastMove < 6;
    if (!pointerActive || now < nextCuriosity) return;
    nextCuriosity = now + rand(2.5, 7);
    const following = fish.filter((f) => f.mode === "follow").length;
    if (following >= 2) return;
    const free = fish.filter((f) => f.mode === "wander");
    if (!free.length) return;
    free.sort((a, b) => Math.hypot(a.spine[0].x - pointer.x, a.spine[0].y - pointer.y) - Math.hypot(b.spine[0].x - pointer.x, b.spine[0].y - pointer.y));
    const chosen = Math.random() < 0.6 ? free[0] : free[Math.floor(Math.random() * free.length)];
    if (Math.random() < 0.3) return; // sometimes none of them cares
    chosen.mode = "follow";
    chosen.until = now + rand(5, 11);
    chosen.orbitR = rand(34, 72) * unit;
    chosen.orbit = Math.atan2(chosen.spine[0].y - pointer.y, chosen.spine[0].x - pointer.x);
  }

  function feed(x, y) {
    addRipple(x, y, 1);
    const near = [...fish].sort((a, b) => Math.hypot(a.spine[0].x - x, a.spine[0].y - y) - Math.hypot(b.spine[0].x - x, b.spine[0].y - y));
    near.slice(0, 2).forEach((f, i) => {
      f.mode = "feed";
      f.target = { x: x + rand(-18, 18) * unit, y: y + rand(-18, 18) * unit };
      f.until = now + rand(4.5, 7) + i;
      f.nextKiss = now + rand(1.5, 3);
    });
  }

  // Drawing a koi: the spine plus a swimming wave that grows toward the tail.
  const pts = new Array(SEGMENTS).fill(null).map(() => ({ x: 0, y: 0, a: 0, nx: 0, ny: 0, w: 0 }));

  function shapeFish(f) {
    const pace = clamp(f.speed / f.cruise, 0.25, 2);
    const amp = f.L * (0.022 + 0.022 * pace);
    for (let i = 0; i < SEGMENTS; i += 1) {
      const s = f.spine[i];
      const ahead = f.spine[Math.max(0, i - 1)];
      const behind = f.spine[Math.min(SEGMENTS - 1, i + 1)];
      const a = Math.atan2(ahead.y - behind.y, ahead.x - behind.x);
      const t = i / (SEGMENTS - 1);
      const wave = Math.sin(f.phase - t * 4.6) * amp * (0.15 + t * t * 1.4);
      const p = pts[i];
      p.a = a;
      p.nx = -Math.sin(a);
      p.ny = Math.cos(a);
      p.x = s.x + p.nx * wave;
      p.y = s.y + p.ny * wave;
      p.w = PROFILE[i] * f.L;
    }
  }

  function smoothClosed(points) {
    const n = points.length;
    const last = points[n - 1];
    ctx.moveTo((last.x + points[0].x) / 2, (last.y + points[0].y) / 2);
    for (let i = 0; i < n; i += 1) {
      const p = points[i];
      const q = points[(i + 1) % n];
      ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
    }
    ctx.closePath();
  }

  const outline = [];
  function bodyPath() {
    outline.length = 0;
    const h = pts[0];
    outline.push({ x: h.x + Math.cos(h.a) * h.w * 1.15, y: h.y + Math.sin(h.a) * h.w * 1.15 });
    for (let i = 0; i < SEGMENTS; i += 1) outline.push({ x: pts[i].x + pts[i].nx * pts[i].w, y: pts[i].y + pts[i].ny * pts[i].w });
    for (let i = SEGMENTS - 1; i >= 0; i -= 1) outline.push({ x: pts[i].x - pts[i].nx * pts[i].w, y: pts[i].y - pts[i].ny * pts[i].w });
    ctx.beginPath();
    smoothClosed(outline);
  }

  function at(t) {
    const x = t * (SEGMENTS - 1);
    const i = Math.min(SEGMENTS - 2, Math.floor(x));
    const k = x - i;
    const a = pts[i];
    const b = pts[i + 1];
    return {
      x: a.x + (b.x - a.x) * k,
      y: a.y + (b.y - a.y) * k,
      a: a.a + wrapAngle(b.a - a.a) * k,
      nx: a.nx + (b.nx - a.nx) * k,
      ny: a.ny + (b.ny - a.ny) * k,
      w: a.w + (b.w - a.w) * k,
    };
  }

  /** A fin as seen from above: a see-through fan, narrow at the root and rounded at its edge, with rays. */
  function fan(rootX, rootY, angle, length, spread, rgb) {
    const p1x = rootX + Math.cos(angle - spread) * length * 0.86;
    const p1y = rootY + Math.sin(angle - spread) * length * 0.86;
    const p2x = rootX + Math.cos(angle + spread) * length * 0.86;
    const p2y = rootY + Math.sin(angle + spread) * length * 0.86;
    const cx = rootX + Math.cos(angle) * length * 1.2;
    const cy = rootY + Math.sin(angle) * length * 1.2;
    ctx.beginPath();
    ctx.moveTo(rootX, rootY);
    ctx.quadraticCurveTo(
      rootX + Math.cos(angle - spread * 0.7) * length * 0.45,
      rootY + Math.sin(angle - spread * 0.7) * length * 0.45,
      p1x,
      p1y,
    );
    ctx.quadraticCurveTo(cx, cy, p2x, p2y);
    ctx.quadraticCurveTo(
      rootX + Math.cos(angle + spread * 0.7) * length * 0.45,
      rootY + Math.sin(angle + spread * 0.7) * length * 0.45,
      rootX,
      rootY,
    );
    const grad = ctx.createRadialGradient(rootX, rootY, 0, rootX, rootY, length);
    grad.addColorStop(0, `rgba(${rgb}, 0.72)`);
    grad.addColorStop(1, `rgba(${rgb}, 0.22)`);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = `rgba(${rgb}, 0.35)`;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let k = -2; k <= 2; k += 1) {
      const a = angle + (k / 2) * spread * 0.85;
      ctx.moveTo(rootX, rootY);
      ctx.lineTo(rootX + Math.cos(a) * length * 0.92, rootY + Math.sin(a) * length * 0.92);
    }
    ctx.stroke();
  }

  function drawFish(f, dt) {
    shapeFish(f);
    const v = f.variety;
    const L = f.L;
    const turn = wrapAngle(pts[2].a - pts[SEGMENTS - 4].a);

    // Fins under the body: the pectorals paddle when the koi slows or turns, the pelvics follow.
    const paddle = clamp(1.2 - f.speed / f.cruise, 0.15, 1) + Math.min(1, Math.abs(turn) * 2);
    for (const side of [1, -1]) {
      const p = at(0.17);
      const flap = Math.sin(f.phase * 0.7 + (side > 0 ? 0 : 1.3)) * 0.28 * paddle;
      const angle = p.a + Math.PI - side * (0.95 + flap);
      fan(p.x + p.nx * side * p.w * 0.7, p.y + p.ny * side * p.w * 0.7, angle, L * 0.19, 0.42, v.fin);
      const q = at(0.5);
      fan(q.x + q.nx * side * q.w * 0.65, q.y + q.ny * side * q.w * 0.65, q.a + Math.PI - side * 0.7, L * 0.1, 0.36, v.fin);
    }

    // The tail fin trails the body's last bend and flutters.
    const end = pts[SEGMENTS - 1];
    const back = end.a + Math.PI + clamp(turn * 0.9, -0.7, 0.7) + Math.sin(f.phase - 4.6) * 0.18;
    f.tail += wrapAngle(back - f.tail) * Math.min(1, dt * 9);
    const fl = L * 0.3;
    const lobe = 0.5;
    // The lobes lag a little behind the fin's root, so the tail flows like cloth.
    const sway = Math.sin(f.phase - 5.4) * 0.16;
    const tip = (spread, reach) => ({
      x: end.x + Math.cos(f.tail + spread + sway * reach) * fl * reach,
      y: end.y + Math.sin(f.tail + spread + sway * reach) * fl * reach,
    });
    const t1 = tip(lobe, 1);
    const t2 = tip(-lobe, 1);
    const c1 = tip(lobe * 1.35, 0.6);
    const c2 = tip(-lobe * 1.35, 0.6);
    const m1 = tip(lobe * 0.45, 0.95);
    const m2 = tip(-lobe * 0.45, 0.95);
    const notch = { x: end.x + Math.cos(f.tail + sway * 0.7) * fl * 0.66, y: end.y + Math.sin(f.tail + sway * 0.7) * fl * 0.66 };
    ctx.beginPath();
    ctx.moveTo(end.x + end.nx * end.w * 1.1, end.y + end.ny * end.w * 1.1);
    ctx.quadraticCurveTo(c1.x, c1.y, t1.x, t1.y);
    ctx.quadraticCurveTo(m1.x, m1.y, notch.x, notch.y);
    ctx.quadraticCurveTo(m2.x, m2.y, t2.x, t2.y);
    ctx.quadraticCurveTo(c2.x, c2.y, end.x - end.nx * end.w * 1.1, end.y - end.ny * end.w * 1.1);
    ctx.closePath();
    const tailGrad = ctx.createRadialGradient(end.x, end.y, 0, end.x, end.y, fl);
    tailGrad.addColorStop(0, `rgba(${v.fin}, 0.78)`);
    tailGrad.addColorStop(1, `rgba(${v.fin}, 0.24)`);
    ctx.fillStyle = tailGrad;
    ctx.fill();
    ctx.strokeStyle = `rgba(${v.fin}, 0.3)`;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let k = -4; k <= 4; k += 1) {
      const r = tip((k / 4) * lobe * 0.95, k === 0 ? 0.62 : 0.94 - Math.abs(k) * 0.02);
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(r.x, r.y);
    }
    ctx.stroke();

    // The body, with its shadow on the pond floor: deeper koi swim nearer the floor, so theirs is closer.
    const lift = (1 - f.depth) * 12 + 5;
    ctx.save();
    ctx.shadowColor = "rgba(2, 20, 12, 0.5)";
    ctx.shadowBlur = 12 * dpr;
    ctx.shadowOffsetX = lift * 0.7 * dpr;
    ctx.shadowOffsetY = lift * dpr;
    bodyPath();
    ctx.fillStyle = v.base;
    ctx.fill();
    ctx.restore();

    ctx.save();
    bodyPath();
    ctx.clip();
    for (const m of v.marks) {
      const p = at(m.t);
      ctx.beginPath();
      ctx.ellipse(p.x + p.nx * m.s * p.w, p.y + p.ny * m.s * p.w, m.r * L * 1.5, m.r * L, p.a, 0, TAU);
      ctx.fillStyle = m.c;
      ctx.fill();
    }
    // Scales, turned with the head.
    if (scalePattern) {
      const h = pts[0];
      scalePattern.setTransform(new DOMMatrix().translateSelf(h.x, h.y).rotateSelf((h.a * 180) / Math.PI).scaleSelf(L / 150));
      ctx.globalAlpha = 0.09;
      ctx.fillStyle = scalePattern;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
    // Roundness: darker flanks, a soft light along the back.
    bodyPath();
    ctx.lineWidth = L * 0.06;
    ctx.strokeStyle = "rgba(60, 25, 10, 0.16)";
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pts[1].x, pts[1].y);
    for (let i = 2; i < SEGMENTS - 3; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = L * 0.04;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.17)";
    ctx.stroke();
    // The dorsal fin, seen from above: a fine ridge.
    ctx.beginPath();
    ctx.moveTo(pts[4].x, pts[4].y);
    for (let i = 5; i < 10; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.lineWidth = L * 0.016;
    ctx.strokeStyle = "rgba(40, 20, 10, 0.2)";
    ctx.stroke();
    ctx.restore();

    // Eyes.
    const e = at(0.06);
    for (const side of [1, -1]) {
      const x = e.x + e.nx * side * e.w * 0.66;
      const y = e.y + e.ny * side * e.w * 0.66;
      ctx.beginPath();
      ctx.arc(x, y, L * 0.012, 0, TAU);
      ctx.fillStyle = "#16120f";
      ctx.fill();
    }
  }

  // ------------------------------------------------------------------ lily pads, lotus, duckweed

  /** Lily pads, in the lower half and at the edges: the top of the window is where pages set text straight on the water. */
  const PADS = [
    { fx: 0.04, fy: 0.64, r: 50, flower: true },
    { fx: 0.1, fy: 0.71, r: 30 },
    { fx: 0.97, fy: 0.52, r: 58 },
    { fx: 0.92, fy: 0.61, r: 34 },
    { fx: 0.76, fy: 0.9, r: 52, bud: true },
    { fx: 0.42, fy: 0.96, r: 50, flower: true },
    { fx: 0.99, fy: 0.94, r: 42 },
    { fx: 0.58, fy: 0.7, r: 32 },
  ];
  let pads = [];

  function padOutline(g, R) {
    g.beginPath();
    g.moveTo(0, 0);
    const steps = 72;
    const notch = 0.17;
    for (let i = 0; i <= steps; i += 1) {
      const a = notch + (i / steps) * (TAU - notch * 2);
      const rr = R * (1 + 0.012 * Math.sin(a * 7) + 0.008 * Math.sin(a * 13));
      g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    g.closePath();
  }

  function makePadSprite(R, seed) {
    const size = Math.ceil(R * 2 + 8);
    const c = document.createElement("canvas");
    c.width = Math.ceil(size * dpr);
    c.height = Math.ceil(size * dpr);
    const g = c.getContext("2d");
    g.scale(dpr, dpr);
    g.translate(size / 2, size / 2);
    padOutline(g, R);
    const grad = g.createRadialGradient(-R * 0.15, -R * 0.2, R * 0.05, 0, 0, R);
    grad.addColorStop(0, "#9bdc6c");
    grad.addColorStop(0.55, "#74c450");
    grad.addColorStop(1, "#56a83f");
    g.fillStyle = grad;
    g.fill();
    g.save();
    g.clip();
    // Veins from the centre.
    g.strokeStyle = "rgba(225, 255, 196, 0.2)";
    g.lineWidth = 1;
    for (let i = 0; i < 15; i += 1) {
      const a = 0.35 + (i / 15) * (TAU - 0.7);
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(Math.cos(a + 0.08) * R * 0.5, Math.sin(a + 0.08) * R * 0.5, Math.cos(a) * R, Math.sin(a) * R);
      g.stroke();
    }
    // A sun-worn spot or two.
    for (let i = 0; i < 2; i += 1) {
      const a = seed * 7 + i * 2.4;
      g.beginPath();
      g.arc(Math.cos(a) * R * 0.6, Math.sin(a) * R * 0.6, R * 0.07, 0, TAU);
      g.fillStyle = "rgba(214, 205, 96, 0.22)";
      g.fill();
    }
    g.restore();
    padOutline(g, R);
    g.lineWidth = 1.4;
    g.strokeStyle = "rgba(34, 86, 28, 0.55)";
    g.stroke();
    g.beginPath();
    g.arc(0, 0, R - 2.5, Math.PI * 0.95, Math.PI * 1.55);
    g.strokeStyle = "rgba(255, 255, 255, 0.2)";
    g.lineWidth = 2;
    g.stroke();
    return { canvas: c, size };
  }

  function makeShadowSprite(R, extra) {
    const size = Math.ceil(R * 2 + 40);
    const c = document.createElement("canvas");
    c.width = Math.ceil(size * dpr);
    c.height = Math.ceil(size * dpr);
    const g = c.getContext("2d");
    g.scale(dpr, dpr);
    g.translate(size / 2, size / 2);
    g.filter = `blur(${5 + extra}px)`;
    padOutline(g, R);
    g.fillStyle = "rgba(2, 22, 12, 0.5)";
    g.fill();
    return { canvas: c, size };
  }

  function makeLotus(P, bud) {
    const size = Math.ceil(P * 2.6);
    const c = document.createElement("canvas");
    c.width = Math.ceil(size * dpr);
    c.height = Math.ceil(size * dpr);
    const g = c.getContext("2d");
    g.scale(dpr, dpr);
    g.translate(size / 2, size / 2);
    const petal = (angle, length, width, tipColor) => {
      g.save();
      g.rotate(angle);
      g.beginPath();
      g.moveTo(0, 0);
      g.bezierCurveTo(width, -length * 0.25, width * 0.9, -length * 0.8, 0, -length);
      g.bezierCurveTo(-width * 0.9, -length * 0.8, -width, -length * 0.25, 0, 0);
      const grad = g.createLinearGradient(0, 0, 0, -length);
      grad.addColorStop(0, "#fffdf8");
      grad.addColorStop(0.7, "#fdf2ef");
      grad.addColorStop(1, tipColor);
      g.fillStyle = grad;
      g.fill();
      g.strokeStyle = "rgba(196, 140, 158, 0.35)";
      g.lineWidth = 0.7;
      g.stroke();
      g.restore();
    };
    g.shadowColor = "rgba(2, 22, 12, 0.35)";
    g.shadowBlur = 6 * dpr;
    g.shadowOffsetX = 5 * dpr;
    g.shadowOffsetY = 7 * dpr;
    if (bud) {
      petal(0.2, P * 0.95, P * 0.42, "#f2a9c0");
      petal(-0.35, P * 0.85, P * 0.36, "#f4b6c8");
      petal(0.75, P * 0.8, P * 0.34, "#f4b6c8");
      return { canvas: c, size };
    }
    for (let i = 0; i < 9; i += 1) petal((i / 9) * TAU, P, P * 0.36, "#f3b4c6");
    g.shadowColor = "transparent";
    for (let i = 0; i < 7; i += 1) petal((i / 7) * TAU + 0.3, P * 0.72, P * 0.3, "#f8d0dc");
    g.beginPath();
    g.arc(0, 0, P * 0.2, 0, TAU);
    g.fillStyle = "#f2cf58";
    g.fill();
    g.fillStyle = "#d9a632";
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * TAU;
      g.beginPath();
      g.arc(Math.cos(a) * P * 0.12, Math.sin(a) * P * 0.12, P * 0.025, 0, TAU);
      g.fill();
    }
    return { canvas: c, size };
  }

  function buildPads() {
    pads = PADS.map((p, i) => {
      const R = p.r * unit;
      return {
        x: p.fx * W,
        y: p.fy * H,
        R,
        angle: rand(0, TAU),
        bobPhase: rand(0, TAU),
        sprite: makePadSprite(R, i + 1),
        shadow: makeShadowSprite(R, 0),
        lotus: p.flower ? makeLotus(R * 0.55, false) : p.bud ? makeLotus(R * 0.42, true) : null,
        lotusAt: { x: rand(-0.2, 0.2) * R, y: rand(-0.2, 0.2) * R },
      };
    });
  }

  function drawSprite(sprite, x, y, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.drawImage(sprite.canvas, -sprite.size / 2, -sprite.size / 2, sprite.size, sprite.size);
    ctx.restore();
  }

  function drawPads() {
    for (const p of pads) {
      const bob = Math.sin(now * 0.4 + p.bobPhase);
      const x = p.x + bob * 2.5;
      const y = p.y + Math.cos(now * 0.33 + p.bobPhase) * 2;
      const a = p.angle + bob * 0.04;
      drawSprite(p.shadow, x + 7 * unit, y + 10 * unit, a);
      drawSprite(p.sprite, x, y, a);
      if (p.lotus) drawSprite(p.lotus, x + p.lotusAt.x, y + p.lotusAt.y, a * 0.3);
    }
  }

  let duckweed = [];
  function buildDuckweed() {
    const greens = ["#a8e070", "#92d35d", "#7fc44f", "#b6e787"];
    const count = Math.round(clamp((W * H) / 52000, 18, 44));
    duckweed = [];
    for (let i = 0; i < count; i += 1) {
      // Clumps gather near the lily pads, the rest drift loose.
      const home = Math.random() < 0.55 && pads.length ? pads[Math.floor(Math.random() * pads.length)] : null;
      const leaves = [];
      const n = Math.floor(rand(2, 9));
      const spread = rand(6, 18) * unit;
      for (let k = 0; k < n; k += 1) {
        leaves.push({ x: rand(-spread, spread), y: rand(-spread, spread), r: rand(2, 3.6) * unit, a: rand(0, TAU), c: greens[Math.floor(Math.random() * greens.length)] });
      }
      duckweed.push({
        x: home ? home.x + rand(-1, 1) * home.R * 1.6 : rand(0, W),
        y: home ? home.y + rand(-1, 1) * home.R * 1.6 : rand(0, H),
        vx: rand(-1.2, 2.4),
        vy: rand(-1, 1),
        leaves,
      });
    }
  }

  function drawDuckweed(dt) {
    for (const d of duckweed) {
      d.x += (d.vx + Math.sin(now * 0.07 + d.y * 0.01) * 1.5) * dt;
      d.y += (d.vy + Math.cos(now * 0.05 + d.x * 0.01)) * dt;
      if (d.x < -40) d.x = W + 30;
      if (d.x > W + 40) d.x = -30;
      if (d.y < -40) d.y = H + 30;
      if (d.y > H + 40) d.y = -30;
      for (const l of d.leaves) {
        ctx.beginPath();
        ctx.ellipse(d.x + l.x + 1.5, d.y + l.y + 2, l.r * 1.25, l.r, l.a, 0, TAU);
        ctx.fillStyle = "rgba(2, 22, 12, 0.25)";
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(d.x + l.x, d.y + l.y, l.r * 1.25, l.r, l.a, 0, TAU);
        ctx.fillStyle = l.c;
        ctx.fill();
      }
    }
  }

  // ------------------------------------------------------------------ frame

  function drawLife(dt) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!program) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "#1d5a3e");
      g.addColorStop(1, "#164a33");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    // Deep koi first, so the ones near the surface pass over them.
    const order = [...fish].sort((a, b) => b.depth - a.depth);
    for (const f of order) drawFish(f, dt);
    // The water over the koi: they sit under the surface, a little green with depth.
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = "rgba(24, 86, 58, 0.2)";
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "source-over";
    drawDuckweed(dt);
    drawPads();
    // Night and golden hour over everything on the water.
    ctx.globalCompositeOperation = "source-atop";
    if (light.day < 1) {
      ctx.fillStyle = `rgba(4, 16, 26, ${0.62 * (1 - light.day)})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (light.warm > 0) {
      ctx.fillStyle = `rgba(255, 140, 50, ${0.1 * light.warm})`;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.globalCompositeOperation = "source-over";
  }

  let last = performance.now();
  let frame = 0;
  let running = false;

  function tick(time) {
    // At most 60 frames a second, whatever the screen's refresh rate.
    if (time - last < 1000 / 62) {
      if (!reduce) requestAnimationFrame(tick);
      else running = false;
      return;
    }
    const dt = Math.min(0.05, (time - last) / 1000);
    last = time;
    now += dt;
    chooseFollowers();
    for (const f of fish) updateFish(f, dt);
    // The water is soft and slow: every other frame is plenty.
    if (frame % 2 === 0) drawWater();
    drawLife(dt);
    frame += 1;
    if (!reduce) requestAnimationFrame(tick);
    else running = false;
  }

  function start() {
    if (running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(tick);
  }

  /** Animations off: one still frame, redrawn when the window or the light changes. */
  function still() {
    drawWater();
    drawLife(0);
  }

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    unit = clamp(Math.min(W, H) / 800, 0.8, 1.35);
    lifeCanvas.width = Math.round(W * dpr);
    lifeCanvas.height = Math.round(H * dpr);
    waterScale = Math.min(dpr, 1.5) * 0.7;
    waterCanvas.width = Math.round(W * waterScale);
    waterCanvas.height = Math.round(H * waterScale);
    buildPads();
    buildDuckweed();
    if (!fish.length) spawnFish();
    if (reduce) still();
  }

  window.addEventListener("resize", resize);

  window.addEventListener("message", (event) => {
    const m = event.data;
    if (!m || typeof m !== "object") return;
    if (m.type === "light") {
      light.day = clamp(Number(m.day) || 0, 0, 1);
      light.warm = clamp(Number(m.warm) || 0, 0, 1);
      if (reduce) still();
    } else if (m.type === "motion") {
      reduce = !!m.reduce;
      if (reduce) still();
      else start();
    } else if (m.type === "pointer") {
      pointer.x = Number(m.x) || 0;
      pointer.y = Number(m.y) || 0;
      pointer.inside = true;
      pointer.lastMove = now;
    } else if (m.type === "leave") {
      pointer.inside = false;
    } else if (m.type === "tap") {
      if (!reduce) feed(Number(m.x) || 0, Number(m.y) || 0);
    }
  });

  resize();
  // Let the koi settle into their paths before the first frame shows.
  for (let i = 0; i < 90; i += 1) {
    now += 1 / 30;
    for (const f of fish) updateFish(f, 1 / 30);
  }
  start();
  if (window.parent !== window) window.parent.postMessage({ type: "ready" }, "*");
})();
