/*
 * Tide: open water, a scene theme for Daylight (2026-12-05).
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 * and the scene answers { type: "ready" } once it can take them. It ignores the cursor and clicks
 * (owner's choice): the water just moves on its own.
 *
 * A wind-rippled sea seen from a little above, looking out at a slant (no horizon in view): the ripples
 * shrink and turn silvery with distance, the near water is a deep turquoise. Each pixel finds where its ray meets
 * the water, sums a set of travelling waves there (filtered by how much water the pixel covers, so the far
 * water never shimmers), and mixes the water's own colour with the sky it reflects (Fresnel).
 */
(() => {
  "use strict";

  const canvas = document.getElementById("water");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: "low-power" });

  const light = { day: 1, warm: 0 };
  let reduce = false;

  // The camera: 1.6 units above the water, looking down 30 degrees, 46 degrees of view top to bottom: the
  // water reaches far off at the top of the window (owner's choice).
  const EYE = 1.6;
  const PITCH = (30 * Math.PI) / 180;
  const TAN_HALF = Math.tan(((46 / 2) * Math.PI) / 180);

  // ------------------------------------------------------------------ waves

  // A fixed, seeded set of travelling waves around the wind's direction: long slow swells to fine ripples.
  const WAVES = 22;
  const waves = new Float32Array(WAVES * 4); // dir x, dir z, wavenumber, amplitude
  const phases = new Float32Array(WAVES);
  {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // The wind blows away from the eye, so the crests run across the view like the lines of a ripple field.
    const wind = Math.PI / 2 + 0.12;
    for (let i = 0; i < WAVES; i += 1) {
      const f = i / (WAVES - 1);
      const length = 1.9 * Math.pow(0.08 / 1.9, f) * (0.85 + rnd() * 0.3); // 1.9 down to 0.08 units
      const k = (Math.PI * 2) / length;
      const spread = 0.25 + f * 0.55;
      const a = wind + (rnd() * 2 - 1) * spread;
      // Slope (amplitude x wavenumber): gentle swells, most of the texture in the small wind ripples.
      const slope = 0.025 + 0.1 * Math.pow(Math.sin(Math.PI * Math.min(1, f * 1.1)), 0.8);
      waves[i * 4] = Math.cos(a);
      waves[i * 4 + 1] = Math.sin(a);
      waves[i * 4 + 2] = k;
      waves[i * 4 + 3] = slope / k;
      phases[i] = rnd() * Math.PI * 2;
    }
  }

  // Fine, quick ripples that only catch the sun: each pixel-sized facet that tips just right flashes, so the
  // sun's path on the water sparkles (they don't shade the water itself).
  const SPARKS = 6;
  const sparks = new Float32Array(SPARKS * 4);
  {
    let seed = 23;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < SPARKS; i += 1) {
      const a = (i / SPARKS) * Math.PI * 2 + rnd() * 0.8;
      const k = (Math.PI * 2) / (0.11 + rnd() * 0.12);
      sparks.set([Math.cos(a), Math.sin(a), k, rnd() * Math.PI * 2], i * 4);
    }
  }

  // ------------------------------------------------------------------ the water (WebGL)

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uDay;
uniform float uWarm;
uniform vec4 uWave[${WAVES}];
uniform float uPhase[${WAVES}];
uniform vec4 uSpark[${SPARKS}];

const float EYE = ${EYE.toFixed(3)};
const float PITCH = ${PITCH.toFixed(5)};
const float TAN_HALF = ${TAN_HALF.toFixed(5)};

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// The sky as the water sees it, by how high the reflected ray points.
vec3 sky(float e) {
  vec3 dayHorizon = vec3(0.58, 0.78, 0.78);
  vec3 dayZenith = vec3(0.26, 0.52, 0.54);
  vec3 goldHorizon = vec3(0.90, 0.73, 0.60);
  vec3 goldZenith = vec3(0.22, 0.32, 0.34);
  vec3 nightHorizon = vec3(0.24, 0.38, 0.40);
  vec3 nightZenith = vec3(0.09, 0.19, 0.21);
  vec3 horizon = mix(nightHorizon, mix(dayHorizon, goldHorizon, uWarm * 0.85), uDay);
  vec3 zenith = mix(nightZenith, mix(dayZenith, goldZenith, uWarm * 0.6), uDay);
  return mix(horizon, zenith, pow(clamp(e / 0.75, 0.0, 1.0), 0.6));
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 ndc = frag / uRes * 2.0 - 1.0;
  float aspect = uRes.x / uRes.y;
  float s = sin(PITCH);
  float c = cos(PITCH);
  // The ray through this pixel (y up, z away from the eye) and where it meets the water.
  vec3 d = normalize(vec3(ndc.x * TAN_HALF * aspect, -s + ndc.y * TAN_HALF * c, c + ndc.y * TAN_HALF * s));
  float t = EYE / max(-d.y, 0.02);
  vec2 p = d.xz * t;
  // How much water one pixel covers along the view (it stretches as the ray grazes the water).
  float footprint = t * (2.0 * TAN_HALF / uRes.y) / max(-d.y, 0.05);

  // A slow drift of the whole surface, so the pattern never repeats in an obvious way.
  vec2 q = p + 0.18 * vec2(sin(p.y * 0.71 + uTime * 0.045), sin(p.x * 0.53 - uTime * 0.033));

  vec2 grad = vec2(0.0);
  float height = 0.0;
  for (int i = 0; i < ${WAVES}; i++) {
    vec4 w = uWave[i];
    float k = w.z;
    // Waves finer than the pixel fade out instead of shimmering.
    float keep = 1.0 - smoothstep(0.45, 1.1, k * footprint / 3.14159);
    if (keep <= 0.0) continue;
    float omega = sqrt(9.8 * k) * 0.28;
    float a = k * dot(w.xy, q) - omega * uTime + uPhase[i];
    float amp = w.w * keep;
    height += amp * sin(a);
    grad += w.xy * (amp * k * cos(a));
  }

  vec3 n = normalize(vec3(-grad.x, 1.0, -grad.y));
  vec3 r = reflect(d, n);

  // The sun's glitter: the same surface plus the fine sparkle ripples, mirrored toward the sun (ahead and
  // a little to the right, 38 degrees up). Pixel-sized flashes inside a soft path of light.
  vec2 fine = grad;
  for (int i = 0; i < ${SPARKS}; i++) {
    vec4 w = uSpark[i];
    float keep = 1.0 - smoothstep(0.7, 1.8, w.z * footprint / 3.14159);
    float a = w.z * dot(w.xy, q) - sqrt(9.8 * w.z) * 0.5 * uTime + w.w;
    fine += w.xy * (0.085 * keep * cos(a));
  }
  vec3 nf = normalize(vec3(-fine.x, 1.0, -fine.y));
  vec3 sun = normalize(vec3(0.22, 0.62, 0.75));
  float path = pow(max(dot(r, sun), 0.0), 16.0);
  float toSun = max(dot(reflect(d, nf), sun), 0.0);
  // A bright core and a soft halo around it, so each flash blooms a little, as in a photo.
  float glint = pow(toSun, 420.0) * 2.6 + pow(toSun, 70.0) * 0.32;
  float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(n, -d), 0.0), 5.0);

  // The water's own colour: a deep turquoise, a touch lighter and greener where light passes through a crest.
  vec3 deepDay = vec3(0.20, 0.46, 0.49);
  vec3 deepNight = vec3(0.065, 0.15, 0.17);
  vec3 body = mix(deepNight, deepDay, uDay);
  body += clamp(height * 3.0, 0.0, 1.0) * vec3(0.0, 0.05, 0.045) * (0.3 + 0.7 * uDay);

  // The top of the window holds the app's text (the greeting, the clock): the far water's silver is
  // damped there so the text set straight on the water stays easy to read.
  float calm = smoothstep(-0.1, 0.75, ndc.y);
  float shine = clamp(fresnel * 0.95 + 0.07, 0.0, 1.0) * (1.0 - 0.85 * calm);
  vec3 col = mix(body, sky(max(r.y, 0.0)), shine);
  // Facets turned away from the eye face the bright low sky, those turned toward it the dark water: this
  // keeps the ripples' shapes in the near water, where the reflection alone is too faint to show them.
  col *= clamp(1.0 + 1.3 * n.z * (1.0 - 0.6 * calm), 0.72, 1.22) * (1.0 - 0.42 * calm);
  // Far water is a softer, hazier silver.
  col = mix(col, sky(0.06) * 0.6, smoothstep(5.0, 14.0, t) * 0.3);
  // Darker toward the near edge, as in deep water under a bright sky.
  col *= 0.66 + 0.34 * smoothstep(-1.0, 0.1, ndc.y);

  // Glitter: white sparks by day, warm at golden hour, gone at night (fading out at dusk). It fades out
  // below the header (the top quarter of the window), so the greeting and the sun dial stay easy to read.
  vec3 sunColor = mix(vec3(1.0, 0.99, 0.94), vec3(1.0, 0.80, 0.55), uWarm);
  float glitter = smoothstep(0.15, 0.7, uDay) * (1.0 - smoothstep(0.22, 0.46, ndc.y));
  col += sunColor * (glint + path * 0.22) * glitter;

  col += (hash(frag + fract(uTime)) - 0.5) / 255.0;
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
    for (const name of ["uRes", "uTime", "uDay", "uWarm", "uWave", "uPhase", "uSpark"]) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    gl.uniform4fv(uniforms.uWave, waves);
    gl.uniform1fv(uniforms.uPhase, phases);
    gl.uniform4fv(uniforms.uSpark, sparks);
    return true;
  }

  let ready = setup();

  function draw() {
    if (!ready) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
    gl.uniform1f(uniforms.uTime, clock);
    gl.uniform1f(uniforms.uDay, light.day);
    gl.uniform1f(uniforms.uWarm, light.warm);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function resize() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // Drawn below the screen's resolution: the ripples are soft, and the app sits on top all day.
    const scale = Math.min(dpr, 1.5) * 0.75;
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

  /** Seconds of water time; it stands still while the scene does. */
  let clock = 40;
  let last = 0;
  let running = false;
  const FRAME_MS = 1000 / 30; // calm water needs no more than 30 frames a second

  function tick(now) {
    if (reduce) {
      running = false;
      return;
    }
    requestAnimationFrame(tick);
    if (last && now - last < FRAME_MS - 2) return;
    // A long gap (the window was hidden) doesn't jump the water ahead.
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
    }
  });

  window.addEventListener("resize", resize);
  resize();
  start();
  window.parent.postMessage({ type: "ready" }, "*");
})();
