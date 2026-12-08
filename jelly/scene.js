/*
 * Jelly: moon jellyfish drifting in dark water, a scene theme for Daylight (2026-12-08).
 *
 * Runs in a sandboxed frame behind the app's glass with no access to the app or its data (see the README).
 * Daylight sends it, by postMessage:
 *   { type: "light", day, warm }   0-1 daylight and 0-1 golden-hour warmth
 *   { type: "motion", reduce }     true: draw one still frame and stop
 *   { type: "music", color }       the playing song's accent colour (any CSS colour), or null
 *   { type: "beat", level }        0-1, the music's beat, once a frame while "Pulse with the music" is on
 * and the scene answers { type: "ready" } once it can take them. It ignores the cursor and clicks.
 *
 * About a dozen moon jellies at three depths: far ones small, faint and soft, near ones large and sharp. Each
 * one beats its bell (a quick squeeze, a slow open), is pushed forward by the squeeze, glides, and turns
 * slowly as it wanders; its tentacles and oral arms trail and flare with the beat of the bell. They leave the
 * window on one side and come back on the other. The water is near black and deep navy at every hour, a little
 * lighter by day. The jellies glow periwinkle blue like the photo, and take on the song's colour while one
 * plays (fading over a second or two), swelling a little on the music's beat. The top left of the window (where
 * Home's greeting sits) keeps them faint.
 */
(() => {
  "use strict";

  // ------------------------------------------------------------------ settings

  /** The jellies' own colour, from the photo: a soft periwinkle. */
  const PHOTO_BLUE = [164, 188, 246];
  /** The gonads' faint lilac, mixed into the jelly's colour. */
  const LILAC = [226, 196, 238];
  /** Water: [night, day]. */
  const WATER_NIGHT = [2, 5, 15];
  const WATER_DAY = [5, 12, 32];
  /** Canvas resolution per depth, as a share of the near layer's (far ones are soft anyway). */
  const LAYER_RES = [0.42, 0.7, 1];
  /** How bright each depth is: the water dims the far ones. */
  const LAYER_ALPHA = [0.5, 0.78, 1];
  const FRAME_MS = 1000 / 30; // slow jellies need no more than 30 frames a second
  /** Home's greeting (window px): jellies there stay faint. */
  const GREETING = { w: 760, h: 270, fall: 240 };

  /**
   * Where the jellies start (window shares), how near (0 far .. 1 near) and which way they face (degrees,
   * 0 = up). With Animations off this is the picture, so it's composed: the big ones right and low, clear of
   * the greeting.
   */
  const LAYOUT = [
    [0.07, 0.6, 0.12, 22],
    [0.37, 0.14, 0.1, -38],
    [0.53, 0.8, 0.17, 12],
    [0.93, 0.09, 0.14, -16],
    [0.72, 0.38, 0.07, 42],
    [0.2, 0.42, 0.46, 26],
    [0.83, 0.88, 0.5, -22],
    [0.45, 0.3, 0.4, 14],
    [0.63, 0.57, 0.93, -8],
    [0.91, 0.3, 0.76, 30],
    [0.24, 0.93, 0.84, -26],
  ];

  // ------------------------------------------------------------------ state

  const layers = ["far", "mid", "near"].map((id) => {
    const canvas = document.getElementById(id);
    return { canvas, ctx: canvas.getContext("2d"), scale: 1 };
  });

  const light = { day: 1, warm: 0 };
  let reduce = false;
  let beatTarget = 0;
  let beat = 0;
  let tint = PHOTO_BLUE.slice();
  let tintTarget = PHOTO_BLUE.slice();
  let W = 1;
  let H = 1;

  /** A small seeded random, so the jellies are the same ones every time the scene opens. */
  let seed = 20261208;
  function random() {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const between = (a, b) => a + (b - a) * random();

  const jellies = LAYOUT.map(([x, y, z, angle]) => {
    const tentacles = Math.round(between(18, 26));
    return {
      fx: x,
      fy: y,
      x: 0,
      y: 0,
      z,
      layer: z < 0.3 ? 0 : z < 0.65 ? 1 : 2,
      theta: (angle * Math.PI) / 180,
      prefer: (angle * Math.PI) / 180,
      omega: 0,
      speed: between(0.1, 0.3),
      p: random(),
      period: between(3.4, 4.8),
      armLength: between(1.1, 1.7),
      tentLength: between(0.7, 1.15),
      tents: Array.from({ length: tentacles }, () => ({ length: between(0.65, 1), phase: between(0, 6.28) })),
      arms: [0, 1, 2, 3].map(() => ({ length: between(0.8, 1.1), phase: between(0, 6.28) })),
      wander: [between(0, 6.28), between(0, 6.28), between(0.05, 0.09), between(0.11, 0.17)],
      look: between(-0.2, 0.2), // how far the canals' pattern is turned
    };
  });
  jellies.sort((a, b) => a.z - b.z);

  const specks = layers.map((_, layer) =>
    Array.from({ length: [70, 34, 22][layer] }, () => ({
      x: random(),
      y: random(),
      size: between(0.5, 1.4) * (layer + 1) * 0.7,
      alpha: between(0.12, 0.38),
      drift: between(-0.004, 0.004),
      sink: between(0.002, 0.006) * (layer + 1),
      twinkle: between(0.3, 0.9),
      phase: between(0, 6.28),
    })),
  );

  // ------------------------------------------------------------------ helpers

  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

  /** Any CSS colour -> [r, g, b], read back through a canvas. */
  const probe = document.createElement("canvas").getContext("2d");
  function parseColor(css) {
    if (typeof css !== "string" || !css) return null;
    probe.fillStyle = "#000";
    probe.fillStyle = css;
    const value = probe.fillStyle;
    if (value[0] === "#") return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
    const parts = value.match(/[\d.]+/g);
    return parts ? parts.slice(0, 3).map(Number) : null;
  }

  /** The bell's squeeze, 0 open .. 1 squeezed: a quick squeeze over the first 30% of a beat, a slow open after. */
  function squeeze(p) {
    p -= Math.floor(p);
    if (p < 0.3) return 0.5 - 0.5 * Math.cos((Math.PI * p) / 0.3);
    const s = (p - 0.3) / 0.7;
    return 0.5 + 0.5 * Math.cos(Math.PI * (1 - (1 - s) * (1 - s)));
  }

  function radius(z) {
    const size = Math.min(H, W * 0.85);
    return size * (0.028 + 0.13 * Math.pow(z, 1.3));
  }

  /** 1 in open water, down to 0.3 behind Home's greeting and a little less under the title bar. */
  function openWater(x, y) {
    const dx = Math.max(0, x - GREETING.w) / GREETING.fall;
    const dy = Math.max(0, y - GREETING.h) / GREETING.fall;
    const away = clamp01(Math.hypot(dx, dy));
    const greeting = 0.3 + 0.7 * away * away * (3 - 2 * away);
    const header = 0.55 + 0.45 * clamp01(y / 90);
    return greeting * header;
  }

  // ------------------------------------------------------------------ the water

  let painted = "";
  function paintWater() {
    const base = mix(WATER_NIGHT, WATER_DAY, light.day);
    const top = base.map((v) => v * 0.55);
    const bottom = base.map((v) => v * 0.8);
    const haze = 0.07 + 0.05 * light.day;
    const css =
      `radial-gradient(ellipse 80% 70% at 62% 62%, ${rgba(tint, haze)} 0%, ${rgba(tint, 0)} 72%),` +
      `linear-gradient(180deg, ${rgba(top, 1)} 0%, ${rgba(base, 1)} 45%, ${rgba(bottom, 1)} 100%)`;
    if (css === painted) return;
    painted = css;
    document.body.style.background = css;
  }

  // ------------------------------------------------------------------ a jelly

  function drawJelly(ctx, j, s, t) {
    const c = squeeze(j.p);
    const R = radius(j.z) * s * (1 + 0.035 * beat);
    const fade = LAYER_ALPHA[j.layer] * openWater(j.x, j.y);
    const b = fade * (0.8 + 0.2 * light.day) * (1 + 0.65 * beat);
    if (b < 0.01) return;
    const w = 1 - 0.17 * c; // the bell's half width, in bell radii
    const h = 0.76 + 0.16 * c; // its height
    const lip = 0.05 + 0.09 * c; // the rim curls in as it squeezes
    const px = 1 / R; // one canvas pixel, in bell radii
    const bend = -j.omega * 2.4; // turning swings the trailing parts out

    ctx.save();
    ctx.translate(j.x * s, j.y * s);
    ctx.rotate(j.theta);
    ctx.scale(R, R);

    // A soft glow in the water around it.
    const glow = ctx.createRadialGradient(0, -h * 0.3, 0, 0, -h * 0.3, 2.6);
    glow.addColorStop(0, rgba(tint, 0.085 * b));
    glow.addColorStop(0.45, rgba(tint, 0.03 * b));
    glow.addColorStop(1, rgba(tint, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(-2.6, -2.6 - h * 0.3, 5.2, 5.2);

    // Oral arms: four frilled ribbons from the middle of the underside.
    for (let i = 0; i < 4; i++) {
      const arm = j.arms[i];
      const L = j.armLength * arm.length * (1 - 0.12 * c);
      const root = (i - 1.5) * 0.06;
      const left = [];
      const right = [];
      const N = 12;
      for (let k = 0; k <= N; k++) {
        const u = k / N;
        const lag = squeeze(j.p - 0.2 * u);
        const cx =
          root * (1 + u * (2.2 + 1.2 * lag)) +
          0.1 * u * Math.sin(t * 0.8 + arm.phase + u * 3.6) +
          bend * u * u * L * 0.5;
        const cy = -h * 0.12 + u * L;
        const width = (0.09 * (1 - u * 0.6) + px) * (1 + 0.28 * Math.sin(u * 11 + t * 0.6 + arm.phase));
        left.push(cx - width, cy);
        right.push(cx + width, cy);
      }
      ctx.beginPath();
      ctx.moveTo(left[0], left[1]);
      for (let k = 2; k < left.length; k += 2) ctx.lineTo(left[k], left[k + 1]);
      for (let k = right.length - 2; k >= 0; k -= 2) ctx.lineTo(right[k], right[k + 1]);
      ctx.closePath();
      ctx.fillStyle = rgba(tint, 0.09 * b);
      ctx.fill();
      ctx.lineWidth = Math.max(0.008, 0.7 * px);
      ctx.strokeStyle = rgba(tint, 0.15 * b);
      ctx.stroke();
    }

    // Marginal tentacles: fine hairs all round the rim, trailing and flaring with the squeeze.
    ctx.beginPath();
    const n = j.tents.length;
    for (let i = 0; i < n; i++) {
      const tent = j.tents[i];
      // Each hair grows from the bell's lower edge (the same curve the bell is drawn with), so it stays attached.
      const e = i / (n - 1);
      const f = 1 - e;
      const x0 = f * f * f * (w * 0.86) + 3 * f * f * e * (w * 0.5) + 3 * f * e * e * (-w * 0.5) + e * e * e * (-w * 0.86);
      const y0 = (f * f * f + e * e * e) * (lip * 0.9) + 3 * f * e * (f + e) * (-h * 0.2);
      const L = j.tentLength * tent.length;
      for (let k = 0; k <= 6; k++) {
        const u = k / 6;
        const lag = squeeze(j.p - 0.14 * u);
        const x =
          x0 * (1 + (0.4 * lag - 0.12) * u) +
          0.07 * u * Math.sin(t * 1.2 + tent.phase + u * 3) +
          bend * u * u * L * 0.6;
        const y = y0 + u * L * (1 - 0.25 * lag);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.lineWidth = Math.max(0.006, 0.6 * px);
    ctx.strokeStyle = rgba(tint, 0.2 * b);
    ctx.stroke();

    // The bell: a dome whose rim curls in, and the hollow underneath.
    const bell = new Path2D();
    bell.moveTo(-w, 0);
    bell.bezierCurveTo(-w, -h * 0.62, -w * 0.58, -h, 0, -h);
    bell.bezierCurveTo(w * 0.58, -h, w, -h * 0.62, w, 0);
    bell.quadraticCurveTo(w * 0.99, lip, w * 0.86, lip * 0.9);
    bell.bezierCurveTo(w * 0.5, -h * 0.2, -w * 0.5, -h * 0.2, -w * 0.86, lip * 0.9);
    bell.quadraticCurveTo(-w * 0.99, lip, -w, 0);
    bell.closePath();

    // Clear in the middle, brighter towards the edges where you look through more jelly.
    const body = ctx.createRadialGradient(0, -h * 0.38, 0, 0, -h * 0.38, w * 1.08);
    body.addColorStop(0, rgba(tint, 0.1 * b));
    body.addColorStop(0.55, rgba(tint, 0.17 * b));
    body.addColorStop(0.85, rgba(tint, 0.3 * b));
    body.addColorStop(1, rgba(tint, 0.48 * b));
    ctx.fillStyle = body;
    ctx.fill(bell);

    ctx.save();
    ctx.clip(bell);
    // A sheen on the crown.
    const sheen = ctx.createRadialGradient(-w * 0.18, -h * 0.82, 0, -w * 0.18, -h * 0.82, w * 0.62);
    sheen.addColorStop(0, rgba(mix(tint, [255, 255, 255], 0.5), 0.16 * b));
    sheen.addColorStop(1, rgba(tint, 0));
    ctx.fillStyle = sheen;
    ctx.fillRect(-w, -h, 2 * w, h);
    // Light gathered in the hollow under the bell, low down near the rim.
    const hollow = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.95);
    hollow.addColorStop(0, rgba(tint, 0.16 * b));
    hollow.addColorStop(1, rgba(tint, 0));
    ctx.fillStyle = hollow;
    ctx.fillRect(-w, -h, 2 * w, h + lip);

    // Radial canals: fine lines from the crown to the rim, the dome's meridians seen a little from below.
    ctx.beginPath();
    for (let k = 0; k < 16; k++) {
      const lon = (k / 15 - 0.5) * Math.PI * 0.96 + j.look;
      const sx = Math.sin(lon);
      const sz = Math.cos(lon);
      for (let m = 0; m <= 8; m++) {
        const phi = 0.12 + (m / 8) * (Math.PI / 2 - 0.12);
        const x = w * Math.sin(phi) * sx + 0.012 * Math.sin(phi * 9 + k);
        const y = -h * Math.cos(phi) + 0.07 * Math.sin(phi) * sz;
        if (m === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.lineWidth = Math.max(0.007, 0.55 * px);
    ctx.strokeStyle = rgba(tint, 0.13 * b);
    ctx.stroke();

    // The four gonads: soft lilac crescents set round the crown (a clover seen from the side), each a ring of
    // haze with a clearer middle, so they read as blurred through the jelly rather than drawn.
    const lilac = mix(tint, LILAC, 0.45);
    for (let k = 0; k < 4; k++) {
      const around = Math.PI / 2 + (k * Math.PI) / 2 + j.look;
      const front = Math.sin(around); // 1 nearest us
      const gx = 0.34 * w * Math.cos(around);
      const gy = -0.5 * h + 0.13 * h * front;
      const a = (0.8 + 0.2 * front) * b;
      ctx.save();
      ctx.translate(gx, gy);
      ctx.rotate(Math.cos(around) * 0.5);
      ctx.scale(1, 0.62);
      const size = 0.17 * w;
      const gonad = ctx.createRadialGradient(0, 0, 0, 0, 0, size);
      gonad.addColorStop(0, rgba(lilac, 0.03 * a));
      gonad.addColorStop(0.62, rgba(lilac, 0.15 * a));
      gonad.addColorStop(1, rgba(lilac, 0));
      ctx.fillStyle = gonad;
      ctx.fillRect(-size, -size, 2 * size, 2 * size);
      ctx.restore();
    }
    ctx.restore();

    // The rim of the dome: a soft wide glow, then a fine bright edge.
    const dome = new Path2D();
    dome.moveTo(-w * 0.86, lip * 0.9);
    dome.quadraticCurveTo(-w * 0.99, lip, -w, 0);
    dome.bezierCurveTo(-w, -h * 0.62, -w * 0.58, -h, 0, -h);
    dome.bezierCurveTo(w * 0.58, -h, w, -h * 0.62, w, 0);
    dome.quadraticCurveTo(w * 0.99, lip, w * 0.86, lip * 0.9);
    ctx.lineWidth = 0.12;
    ctx.strokeStyle = rgba(tint, 0.09 * b);
    ctx.stroke(dome);
    ctx.lineWidth = Math.max(0.02, 0.9 * px);
    ctx.strokeStyle = rgba(mix(tint, [255, 255, 255], 0.3), 0.62 * b);
    ctx.stroke(dome);

    // The edge of the hollow underneath.
    ctx.beginPath();
    ctx.moveTo(w * 0.86, lip * 0.9);
    ctx.bezierCurveTo(w * 0.5, -h * 0.2, -w * 0.5, -h * 0.2, -w * 0.86, lip * 0.9);
    ctx.lineWidth = Math.max(0.016, 0.7 * px);
    ctx.strokeStyle = rgba(tint, 0.3 * b);
    ctx.stroke();

    ctx.restore();
  }

  // ------------------------------------------------------------------ moving

  let clock = 0;

  function step(dt) {
    clock += dt;
    beat += (beatTarget - beat) * (1 - Math.exp(-dt * 18));
    const follow = 1 - Math.exp(-dt / 1.1);
    tint = tint.map((v, i) => v + (tintTarget[i] - v) * follow);

    for (const j of jellies) {
      const before = squeeze(j.p);
      j.p += dt / j.period;
      const after = squeeze(j.p);
      // The squeeze pushes it forward; the water slows it again.
      j.speed = j.speed * Math.exp(-dt * 0.9) + Math.max(0, after - before) * 0.5;

      // It wanders: a slow turn this way and that, drawn back towards the way it likes to face.
      const [a, b2, f1, f2] = j.wander;
      const want = 0.1 * Math.sin(clock * f1 + a) + 0.06 * Math.sin(clock * f2 + b2) + 0.05 * (j.prefer - j.theta);
      j.omega += (want - j.omega) * (1 - Math.exp(-dt * 0.8));
      j.theta += j.omega * dt;

      const R = radius(j.z);
      j.x += Math.sin(j.theta) * j.speed * R * dt + 2 * j.z * dt; // and a faint current to the right
      j.y -= Math.cos(j.theta) * j.speed * R * dt;

      // Out one side, back in on the other.
      const margin = R * (j.armLength + 1);
      if (j.x < -margin) j.x = W + margin;
      else if (j.x > W + margin) j.x = -margin;
      if (j.y < -margin) {
        j.y = H + margin;
        j.x = between(0.05, 0.95) * W;
      } else if (j.y > H + margin) {
        j.y = -margin;
        j.x = between(0.05, 0.95) * W;
      }
    }

    for (let layer = 0; layer < specks.length; layer++) {
      for (const speck of specks[layer]) {
        speck.x = (speck.x + speck.drift * dt + 1) % 1;
        speck.y = (speck.y + speck.sink * dt) % 1;
      }
    }
  }

  function draw() {
    paintWater();
    const t = clock;
    for (let layer = 0; layer < layers.length; layer++) {
      const { canvas, ctx, scale } = layers[layer];
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "lighter";

      // Marine snow.
      const snow = mix(tint, [255, 255, 255], 0.4);
      const dim = (0.7 + 0.3 * light.day) * LAYER_ALPHA[layer];
      for (const speck of specks[layer]) {
        const x = speck.x * W;
        const y = speck.y * H;
        const a = speck.alpha * dim * (0.65 + 0.35 * Math.sin(t * speck.twinkle + speck.phase)) * openWater(x, y);
        ctx.fillStyle = rgba(snow, a);
        ctx.beginPath();
        ctx.arc(x * scale, y * scale, Math.max(0.5, speck.size * scale), 0, Math.PI * 2);
        ctx.fill();
      }

      for (const j of jellies) if (j.layer === layer) drawJelly(ctx, j, scale, t);
    }
  }

  function resize() {
    const first = W === 1 && H === 1;
    const oldW = W;
    const oldH = H;
    W = window.innerWidth || 1;
    H = window.innerHeight || 1;
    const base = Math.min(window.devicePixelRatio || 1, 1.25) * 0.9;
    layers.forEach((layer, i) => {
      layer.canvas.width = Math.max(1, Math.round(W * base * LAYER_RES[i]));
      layer.canvas.height = Math.max(1, Math.round(H * base * LAYER_RES[i]));
      layer.scale = layer.canvas.width / W;
    });
    for (const j of jellies) {
      if (first) {
        j.x = j.fx * W;
        j.y = j.fy * H;
      } else {
        j.x *= W / oldW;
        j.y *= H / oldH;
      }
    }
    draw();
  }

  // ------------------------------------------------------------------ time

  let last = 0;
  let running = false;

  function tick(now) {
    if (reduce) {
      running = false;
      return;
    }
    requestAnimationFrame(tick);
    if (last && now - last < FRAME_MS - 2) return;
    // A long gap (the window was hidden) doesn't jump the jellies ahead.
    const dt = last ? Math.min(now - last, 100) / 1000 : 0;
    last = now;
    step(dt);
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
        if (typeof data.day === "number") light.day = clamp01(data.day);
        if (typeof data.warm === "number") light.warm = clamp01(data.warm);
        if (reduce) draw();
        break;
      case "motion":
        reduce = !!data.reduce;
        if (reduce) {
          beat = beatTarget = 0;
          draw();
        } else start();
        break;
      case "music": {
        // A light, slightly whitened version of the song's colour, so it still reads as glowing jelly.
        const song = parseColor(data.color);
        tintTarget = song ? mix(song, [255, 255, 255], 0.12) : PHOTO_BLUE.slice();
        if (reduce) {
          tint = tintTarget.slice();
          draw();
        }
        break;
      }
      case "beat":
        if (typeof data.level === "number" && !reduce) beatTarget = clamp01(data.level);
        break;
      case "time":
        // Not sent by Daylight: lets a preview page run the scene forward.
        if (typeof data.t === "number") {
          for (let left = data.t; left > 0; left -= 1 / 30) step(Math.min(left, 1 / 30));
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
