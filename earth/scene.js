/*
 * Earth: the planet from orbit, hanging over the top of the window, a scene theme for Daylight (2026-12-26).
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 * and the scene answers { type: "ready" } once it can take them.
 *
 * The Earth turns once a day. JOURNEY says which place is under the window at each hour in Bangkok: Thailand at
 * midday, then westward with the evening (India, the Gulf, the Nile at sunset, Europe's city lights, America after
 * midnight) and back over the Pacific by morning. It hurries over the empty oceans. The ground moves too slowly to
 * see; the clouds drift.
 * The light is the hour in Bangkok, not the hour of the place below: the sun goes down on the Earth as it does
 * outside the window.
 *
 * The maps are NASA's (public domain): Blue Marble Next Generation (August) for the ground, Black Marble 2016 for
 * the city lights, and the Blue Marble cloud map. map/day0-11 and map/night0-11 are 30 degrees of longitude each,
 * from 180 W, 61 N to 9 S, with 8 pixels of the neighbour on both sides; only the ones in view are loaded.
 */
(() => {
  "use strict";

  const canvas = document.getElementById("earth");
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: "low-power" });

  const light = { day: 1, warm: 0 };
  let reduce = false;

  // ------------------------------------------------------------------ the journey

  /** Hour in Bangkok, longitude (falling all day, 360 degrees in all) and latitude under the middle of the view. */
  const JOURNEY = [
    [0, 282, 38], // the American east coast
    [2, 264, 36],
    [4, 240, 38], // California
    [5.7, 203, 24], // Hawaii
    [7, 172, 30],
    [8.5, 139, 36], // Japan
    [10.2, 120, 27], // Taiwan and the Chinese coast
    [12, 100.5, 16], // Thailand
    [14, 79, 21], // India
    [16, 54, 27], // the Gulf
    [18, 31, 33], // the Nile and the Levant
    [19.6, 13, 42], // Italy
    [22, -4, 43], // Spain, France and Britain
    [23.1, -60, 42],
  ];

  /** The place under the view at an hour: a smooth curve through JOURNEY that never turns back. */
  const place = (() => {
    const n = JOURNEY.length;
    // Stop i of the endless journey: each day after the first lies one more turn to the west.
    const at = (i) => {
      const turn = Math.floor(i / n);
      const [hour, lon, lat] = JOURNEY[i - turn * n];
      return [hour + 24 * turn, lon - 360 * turn, lat];
    };
    const slope = (i, k) => {
      const a = at(i - 1);
      const b = at(i);
      const c = at(i + 1);
      const before = (b[k] - a[k]) / (b[0] - a[0]);
      const after = (c[k] - b[k]) / (c[0] - b[0]);
      return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
    };
    return (hour) => {
      let i = n - 1;
      while (i > 0 && JOURNEY[i][0] > hour) i -= 1;
      const a = at(i);
      const b = at(i + 1);
      const span = b[0] - a[0];
      const t = (hour - a[0]) / span;
      const curve = (k) =>
        (1 + 2 * t) * (1 - t) ** 2 * a[k] + t * (1 - t) ** 2 * span * slope(i, k) + t * t * (3 - 2 * t) * b[k] + t * t * (t - 1) * span * slope(i + 1, k);
      return { lon: curve(1), lat: curve(2) };
    };
  })();

  /** Bangkok's clock in hours, 0-24 (UTC+7 all year). */
  const hourNow = () => ((Date.now() / 3600000 + 7) % 24 + 24) % 24;

  // ------------------------------------------------------------------ the drawing

  /** How far the camera is from the Earth's middle, in Earth radii, and how far off the straight-down it looks. */
  const DISTANCE = 2.6;
  const LEAN = (49 * Math.PI) / 180;
  const SPACE = [4, 8, 22]; // #040816, the page's own colour

  const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform vec2 uRes;     // canvas pixels
uniform float uScale;  // canvas pixels per window pixel
uniform vec3 uDisc;    // the Earth's outline: middle x, y and radius (window pixels)
uniform vec3 uRight, uUp, uBack; // the camera, in Earth's axes; uBack points from the Earth to the camera
uniform vec3 uSun;
uniform float uDrift;  // how far the clouds have moved east (radians)
uniform float uTime;
uniform float uShow;   // 0-1: the Earth coming out of the dark when the scene starts
uniform int uLayer[12]; // where each 30 degree map is, -1 when it isn't loaded
uniform sampler2DArray uGround, uLights;
uniform sampler2D uClouds;
out vec4 outColor;

const float PI = 3.14159265;
const float DIST = ${DISTANCE.toFixed(3)};
const float NORTH = 61.0 / 180.0 * PI;
const float TALL = 70.0 / 180.0 * PI;

float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

float cloudMap(vec2 ll, vec2 gx, vec2 gy) {
  vec2 k = vec2(1.0 / (2.0 * PI), -1.0 / TALL);
  vec2 uv = vec2((ll.x + PI) * k.x, (NORTH - ll.y) / TALL);
  return textureGrad(uClouds, uv, gx * k, gy * k).r;
}

// The air: x is the height over the edge (0 at the edge), as pale cyan, then blue, then the deep blue of space.
vec3 air(float x) {
  return vec3(0.16, 0.42, 0.62) * exp(-x * 7.0) + vec3(0.025, 0.17, 0.62) * exp(-x * 2.6) + vec3(0.004, 0.022, 0.16) * exp(-x * 1.1);
}

void main() {
  vec2 at = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale;
  vec2 q = vec2(at.x - uDisc.x, uDisc.y - at.y) / uDisc.z;
  float r = length(q);
  vec3 space = vec3(${SPACE.map((c) => (c / 255).toFixed(6)).join(", ")});

  // The point of the globe under this pixel (off the globe: the point of its edge nearest to it).
  vec2 s = q * min(1.0, 1.0 / r) / sqrt(DIST * DIST - 1.0);
  vec3 dir = normalize(-uBack + uRight * s.x + uUp * s.y);
  vec3 eye = uBack * DIST;
  float b = dot(dir, eye);
  vec3 n = normalize(eye + dir * (-b - sqrt(max(0.0, b * b - DIST * DIST + 1.0))));

  float facing = max(0.0, -dot(n, dir));
  float sun = dot(n, uSun);
  float dusk = smoothstep(-0.24, 0.0, sun) * (1.0 - smoothstep(0.02, 0.34, sun));
  float lit = smoothstep(-0.20, 0.34, sun);
  // The air in this light: a thin blue line at night, warm along the line where day turns to night.
  float airLight = 0.09 + 0.91 * lit;
  vec3 ember = vec3(0.60, 0.170, 0.022) * dusk;

  vec3 c, cities = vec3(0.0);
  if (r > 1.0) {
    float x = (r - 1.0) / 0.0135;
    c = (air(x) * airLight * (1.0 - 0.55 * dusk * exp(-x * 2.0)) + ember * exp(-x * 4.5)) * smoothstep(3.6, 1.2, x);
  } else {
    vec2 ll = vec2(atan(n.y, n.x), asin(clamp(n.z, -1.0, 1.0)));
    // How the place changes from pixel to pixel, worked out from n so it has no jump at the date line.
    vec3 nx = dFdx(n), ny = dFdy(n);
    float flat2 = max(1e-4, dot(n.xy, n.xy));
    vec2 gx = vec2((n.x * nx.y - n.y * nx.x) / flat2, nx.z / sqrt(flat2));
    vec2 gy = vec2((n.x * ny.y - n.y * ny.x) / flat2, ny.z / sqrt(flat2));

    // The ground.
    float t = (ll.x + PI) / (PI / 6.0);
    int tile = clamp(int(floor(t)), 0, 11);
    int layer = uLayer[tile];
    float down = (NORTH - ll.y) / TALL;
    vec3 ground = vec3(0.01, 0.03, 0.08);
    float lamps = 0.0, glow = 0.0;
    if (layer >= 0) {
      float f = t - float(tile);
      vec2 kg = vec2(6.0 / PI * 1440.0 / 1456.0, -1.0 / TALL);
      vec2 kl = vec2(6.0 / PI * 1152.0 / 1168.0, -1.0 / TALL);
      ground = pow(textureGrad(uGround, vec3((f * 1440.0 + 8.0) / 1456.0, down, layer), gx * kg, gy * kg).rgb, vec3(2.2));
      vec3 lu = vec3((f * 1152.0 + 8.0) / 1168.0, down, layer);
      lamps = textureGrad(uLights, lu, gx * kl, gy * kl).r;
      glow = textureLod(uLights, lu, 3.0).r;
    }
    // The map's sea is a chart of its depths: take it down to a real sea's navy.
    float sea = smoothstep(1.15, 1.9, (ground.b + 0.0035) / (max(ground.r, ground.g * 0.55) + 0.0015));
    ground = mix(ground * vec3(1.08, 1.0, 0.94), vec3(0.004, 0.026, 0.085) + ground * 0.05, sea);

    // The clouds, drifting east over it, their edges slowly changing.
    vec3 m = vec3(cos(ll.x - uDrift) * cos(ll.y), sin(ll.x - uDrift) * cos(ll.y), n.z);
    vec2 warp = vec2(noise(m * 38.0 + uTime * 0.012), noise(m * 38.0 + 17.0 - uTime * 0.012)) - 0.5;
    vec2 cl = ll - vec2(uDrift, 0.0) + warp * 0.007;
    float fine = noise(m * 260.0) * 0.55 + noise(m * 620.0) * 0.45;
    float cloud = cloudMap(cl, gx, gy);
    // Toward the sun from here: the cloud there shades this one, and its shadow falls on the ground.
    vec3 east = normalize(vec3(-n.y, n.x, 1e-5));
    vec3 north = cross(n, east);
    vec2 toSun = vec2(dot(uSun, east) / max(0.2, cos(ll.y)), dot(uSun, north));
    toSun /= max(0.35, length(toSun));
    float ahead = cloudMap(cl + toSun * 0.006, gx, gy);
    float body = clamp(cloud + (fine - 0.5) * 0.42 * smoothstep(0.02, 0.30, cloud), 0.0, 1.0);
    float cover = smoothstep(0.10, 0.90, body);
    float shade = smoothstep(0.10, 0.80, ahead);

    float direct = smoothstep(-0.06, 0.95, sun) * 0.80;
    vec3 sunColor = mix(vec3(1.35, 0.56, 0.24), vec3(1.0, 0.97, 0.92), smoothstep(0.02, 0.42, sun));
    vec3 sky = vec3(0.030, 0.065, 0.150) * lit;
    vec3 moon = vec3(0.010, 0.016, 0.034);

    vec3 land = ground * (sunColor * direct * (1.0 - 0.55 * shade * (1.0 - cover)) + sky + moon * 2.4);
    // The sun on the water.
    vec3 halfway = normalize(uSun - dir);
    land += sunColor * sea * pow(max(0.0, dot(n, halfway)), 90.0) * 0.30 * smoothstep(0.0, 0.2, sun);

    float relief = clamp(1.0 + (cloud - ahead) * 2.4, 0.35, 1.7);
    vec3 white = vec3(0.56, 0.65, 0.80) * (0.16 + 0.84 * body * body) * (sunColor * direct * relief + sky * 1.3 + moon * 1.1);
    c = mix(land, white, cover * 0.92);

    // The cities, once it is dark there: gold, paler where they are brightest, dim through cloud.
    float dark = 1.0 - smoothstep(-0.16, 0.06, sun);
    vec3 gold = mix(vec3(1.0, 0.46, 0.14), vec3(1.0, 0.78, 0.46), lamps);
    cities = (gold * pow(lamps, 1.9) * 0.62 + vec3(1.0, 0.42, 0.12) * glow * 0.07) * dark * (1.0 - 0.85 * cover);

    // The air between here and there, thickest at the edge.
    float haze = exp(-facing * 8.5);
    cities *= 1.0 - haze;
    vec3 veil = air(0.0) * airLight * (1.0 - 0.55 * dusk);
    c = c * (1.0 - haze * 0.94) + veil * haze + ember * exp(-facing * 15.0) + vec3(0.002, 0.010, 0.034) * lit * (1.0 - haze);
  }

  // The brightest light is held down so white text on it reads; least between the greeting and the clock.
  float across = gl_FragCoord.x / uRes.x;
  float open = smoothstep(0.42, 0.70, across) * (1.0 - smoothstep(0.66, 0.84, across)) * smoothstep(10.0, 120.0, at.y);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float top = mix(mix(0.096, 0.128, smoothstep(0.45, 0.85, across)), 0.30, open), knee = top * 0.42;
  if (l > knee) {
    float held = knee + (top - knee) * (1.0 - exp(-(l - knee) / (top - knee)));
    // What is held down by day goes to the blue of the air instead of to grey.
    c = mix(c, l * vec3(0.55, 1.02, 2.1), 0.55 * smoothstep(1.0, 0.35, held / l) * smoothstep(0.15, 0.55, sun)) * held / l;
  }
  c += cities * mix(0.62, 1.0, smoothstep(0.42, 0.60, across) * (1.0 - 0.3 * smoothstep(0.75, 0.88, across)));

  vec3 shown = space + pow(max(c, 0.0), vec3(1.0 / 2.2)) * (1.0 - space) * uShow;
  // Less than one step of noise, so the slow fades don't band; plain space keeps the page's exact colour.
  shown += (hash(vec3(gl_FragCoord.xy, 1.0)) - 0.5) * 0.98 / 255.0;
  outColor = vec4(shown, 1.0);
}
`;

  const FRAME_MS = 1000 / 30; // the clouds move about a pixel a second: 30 frames are plenty
  const DRIFT = (0.024 * Math.PI) / 180; // radians a second
  const SLOTS = 4; // maps on the graphics card at once (three cover the view)
  const REACH = 28; // degrees of longitude the view can see to each side

  let W = 1;
  let H = 1;
  let scale = 1;
  let gpu = null;
  let clouds = null; // the cloud map's picture
  /** What each slot holds: the map's number and when it was last in view. */
  let slots = [];
  const loading = new Set();
  let shownAt = 0; // when the first picture was drawn; 0 until the maps are in

  function setup() {
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

    const uniforms = {};
    for (const name of ["uRes", "uScale", "uDisc", "uRight", "uUp", "uBack", "uSun", "uDrift", "uTime", "uShow", "uLayer", "uGround", "uLights", "uClouds"])
      uniforms[name] = gl.getUniformLocation(program, name);

    const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    const filter = (target, wrap) => {
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (aniso) gl.texParameterf(target, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    };
    const maps = (unit, format, width, height) => {
      const texture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 6, format, width, height, SLOTS);
      filter(gl.TEXTURE_2D_ARRAY, gl.CLAMP_TO_EDGE);
      return texture;
    };
    maps(0, gl.RGBA8, 1456, 2240);
    maps(1, gl.R8, 1168, 1600);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    filter(gl.TEXTURE_2D, gl.REPEAT);
    gl.uniform1i(uniforms.uGround, 0);
    gl.uniform1i(uniforms.uLights, 1);
    gl.uniform1i(uniforms.uClouds, 2);
    slots = Array.from({ length: SLOTS }, () => ({ map: -1, seen: 0 }));
    gpu = { uniforms };
    if (clouds) putClouds();
  }

  function putClouds() {
    gl.activeTexture(gl.TEXTURE2);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, clouds);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  // The scene's frame is sandboxed, so its origin is opaque and the pictures count as cross-origin: WebGL only
  // takes them when they are asked for with CORS.
  async function picture(name) {
    const image = new Image();
    image.crossOrigin = "anonymous";
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error(`${name} did not load`));
      image.src = `map/${name}.webp`;
    });
    // Unpacked off the main thread when the browser can (it may refuse when busy; WebGL then unpacks it itself).
    await image.decode().catch(() => {});
    return image;
  }

  /** The maps in view from a longitude, nearest first. */
  function inView(lon) {
    const maps = [];
    for (const off of [0, -REACH, REACH, -REACH / 2, REACH / 2]) {
      const map = Math.floor(((((lon + off + 180) % 360) + 360) % 360) / 30) % 12;
      if (!maps.includes(map)) maps.push(map);
    }
    return maps;
  }

  /** Loads the maps in view that aren't on the graphics card yet; true once they all are. */
  function supply(lon) {
    const wanted = inView(lon);
    let complete = true;
    for (const map of wanted) {
      const slot = slots.find((s) => s.map === map);
      if (slot) {
        slot.seen = performance.now();
        continue;
      }
      complete = false;
      if (loading.has(map)) continue;
      loading.add(map);
      Promise.all([picture(`day${map}`), picture(`night${map}`)])
        .then(([ground, lights]) => {
          loading.delete(map);
          if (!gpu) return;
          const oldest = slots.reduce((a, b) => (b.map < 0 && a.map >= 0 ? b : (b.map < 0) === (a.map < 0) && b.seen < a.seen ? b : a));
          const layer = slots.indexOf(oldest);
          gl.activeTexture(gl.TEXTURE0);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, 1456, 2240, 1, gl.RGBA, gl.UNSIGNED_BYTE, ground);
          gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
          gl.activeTexture(gl.TEXTURE1);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, 1168, 1600, 1, gl.RED, gl.UNSIGNED_BYTE, lights);
          gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
          oldest.map = map;
          oldest.seen = performance.now();
          if (reduce) draw();
        })
        .catch(() => {
          // Try again shortly (the map stays plain sea until then).
          setTimeout(() => {
            loading.delete(map);
            if (reduce) draw();
          }, 1500);
        });
    }
    return complete && !!clouds;
  }

  /** The Earth's outline: wide enough to run off both sides, its lowest point just above the cards on Home. */
  function disc() {
    const radius = W * 1.43;
    const low = Math.min(H * 0.5, Math.max(H * 0.305, 260));
    return { x: W * 0.46, y: low - radius, radius, low };
  }

  function draw() {
    if (!gpu || gl.isContextLost()) return;
    const hour = hourNow();
    const { lon, lat } = place(hour);
    if (!supply(lon) && !shownAt) {
      // Plain space until the maps are in.
      gl.clearColor(SPACE[0] / 255, SPACE[1] / 255, SPACE[2] / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    shownAt ||= performance.now();
    const show = reduce ? 1 : Math.min(1, (performance.now() - shownAt) / 900);

    // The place below, with its own east, north and up; the camera leans back north from it.
    const lo = (lon * Math.PI) / 180;
    const la = (lat * Math.PI) / 180;
    const up = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
    const east = [-Math.sin(lo), Math.cos(lo), 0];
    const north = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
    const mix = (a, x, b, y) => a.map((v, i) => v * x + b[i] * y);
    const back = mix(up, Math.cos(LEAN), north, Math.sin(LEAN));
    const above = mix(up, -Math.sin(LEAN), north, Math.cos(LEAN));

    // The sun over that place: high by day, low in the west in the evening (in the east in the morning), then under.
    const morning = hour < 12;
    const low = Math.min(1, light.warm / (morning ? 0.6 : 1));
    const height = ((-27 + light.day * (27 + 13 + 40 * (1 - low))) * Math.PI) / 180;
    const side = mix(east, morning ? 0.93 : -0.93, north, 0.37);
    const sun = mix(up, Math.sin(height), side, Math.cos(height));

    const { x, y, radius } = disc();
    const u = gpu.uniforms;
    const seconds = Date.now() / 1000;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u.uRes, canvas.width, canvas.height);
    gl.uniform1f(u.uScale, scale);
    gl.uniform3f(u.uDisc, x, y, radius);
    gl.uniform3fv(u.uRight, east);
    gl.uniform3fv(u.uUp, above);
    gl.uniform3fv(u.uBack, back);
    gl.uniform3fv(u.uSun, sun);
    gl.uniform1f(u.uDrift, (seconds * DRIFT) % (2 * Math.PI));
    gl.uniform1f(u.uTime, seconds % 86400);
    gl.uniform1f(u.uShow, 1 - (1 - show) ** 3);
    gl.uniform1iv(u.uLayer, Int32Array.from({ length: 12 }, (_, map) => slots.findIndex((s) => s.map === map)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function resize() {
    W = Math.max(1, window.innerWidth);
    H = Math.max(1, window.innerHeight);
    scale = Math.min(window.devicePixelRatio || 1, 1.5);
    // Only as tall as the Earth and its air: everything under it is the page's plain colour.
    const { low, radius } = disc();
    const tall = Math.min(H, Math.ceil(low + radius * 0.0135 * 3.7));
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(tall * scale);
    canvas.style.height = `${tall}px`;
    draw();
  }

  // ------------------------------------------------------------------ the clock

  let ticking = 0;
  let last = 0;

  function tick(now) {
    ticking = requestAnimationFrame(tick);
    if (now - last < FRAME_MS - 2) return;
    last = now;
    draw();
  }

  function run() {
    cancelAnimationFrame(ticking);
    ticking = 0;
    if (reduce) draw();
    else ticking = requestAnimationFrame(tick);
  }

  // Standing still, the picture still keeps up with the day.
  setInterval(() => {
    if (reduce) draw();
  }, 120000);

  const unit = (v) => Math.min(1, Math.max(0, v));
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "light") {
      if (typeof data.day === "number") light.day = unit(data.day);
      if (typeof data.warm === "number") light.warm = unit(data.warm);
      if (reduce) draw();
    } else if (data.type === "motion") {
      reduce = !!data.reduce;
      run();
    }
  });
  window.addEventListener("resize", resize);

  if (gl) {
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      gpu = null;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      setup();
      draw();
    });
    setup();
    resize();
    run();
    const fetchClouds = () =>
      picture("clouds").then(
        (image) => {
          clouds = image;
          if (gpu) putClouds();
          if (reduce) draw();
        },
        () => setTimeout(fetchClouds, 1500),
      );
    fetchClouds();
  }
  window.parent.postMessage({ type: "ready" }, "*");
})();
