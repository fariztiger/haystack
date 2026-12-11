(() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const $ = (id) => document.getElementById(id);
  const DPR = () => Math.min(devicePixelRatio || 1, 2);
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const gauss = () => {
    let u = 0,
      v = 0;
    while (!u) u = Math.random();
    while (!v) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const fmtTime = (d) => d.toLocaleTimeString([], { hour12: false });

  /* ---------- github snapshot helpers ---------- */
  const W = 52; // weeks of commit activity
  const N = 760; // samples across the wave
  const WEEK_MS = 7 * 86400000;
  const NM0 = 240,
    NM1 = 540; // colour ramp only (the wave is time, not nm)

  const daysSince = (iso) => (Date.now() - Date.parse(iso)) / 86400000;

  function relPush(iso) {
    const d = daysSince(iso);
    if (d < 1 / 24) return "just now";
    if (d < 1) return Math.max(1, Math.round(d * 24)) + "h ago";
    if (d < 60) return Math.round(d) + "d ago";
    if (d < 730) return Math.round(d / 30) + "mo ago";
    return (d / 365).toFixed(1) + "y ago";
  }

  // GitHub's weekly buckets start on Sunday; rebuild their dates client-side
  function weekStart(i) {
    const now = new Date();
    const sunday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
    return new Date(+sunday - (W - 1 - i) * WEEK_MS);
  }
  const fmtDay = (d) => d.toLocaleDateString([], { day: "numeric", month: "short" });

  function spectral(nm, a = 1) {
    let r = 0,
      g = 0,
      b = 0;
    if (nm < 380) {
      r = 0.42;
      g = 0.2;
      b = 0.95;
    } else if (nm < 440) {
      r = -(nm - 440) / 60;
      b = 1;
    } else if (nm < 490) {
      g = (nm - 440) / 50;
      b = 1;
    } else if (nm < 510) {
      g = 1;
      b = -(nm - 510) / 20;
    } else if (nm < 580) {
      r = (nm - 510) / 70;
      g = 1;
    } else if (nm < 645) {
      r = 1;
      g = -(nm - 645) / 65;
    } else r = 1;
    const f = nm < 420 ? 0.6 + 0.4 * clamp((nm - 360) / 60, 0, 1) : 1;
    const c = (v) => Math.round(255 * Math.pow(clamp(v * f, 0, 1), 0.8));
    return `rgba(${c(r)},${c(g)},${c(b)},${a})`;
  }

  /* ---------- the wave: real weekly commit activity as emission lines ---------- */
  let DATA = null;
  let reference = null;
  const nmAt = (i) => NM0 + ((NM1 - NM0) * i) / (N - 1);

  function synth(activity) {
    const y = new Float32Array(N);
    const maxC = Math.max(1, ...activity);
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const fi = t * (W - 1); // fractional week index
      let v =
        0.045 +
        0.02 * Math.sin(fi / 6) +
        0.03 * Math.exp(-((fi - W * 0.75) ** 2) / 90);
      const w0 = Math.max(0, Math.floor(fi - 2)),
        w1 = Math.min(W - 1, Math.ceil(fi + 2));
      for (let w = w0; w <= w1; w++) {
        const c = activity[w];
        if (!c) continue;
        const d = fi - w;
        const amp = 0.1 + 0.32 * Math.pow(c / maxC, 0.7);
        v += amp * Math.exp(-(d * d) / 0.34);
      }
      y[i] = v + gauss() * 0.006;
    }
    return y;
  }

  // dashed line: what "one average week" looks like for this repo
  function synthReference(act) {
    const meanC = act.reduce((s, c) => s + c, 0) / W;
    return synth(new Array(W).fill(Math.max(0, meanC)));
  }

  /* ---------- state ---------- */
  let target = null,
    shown = null;
  let paused = false,
    replayId = null,
    current = null,
    shownPart = null; // the repo whose reading is on screen (live or replayed)
  let parts = 0,
    passes = 0,
    partSeq = 0,
    repoSeq = 0;
  const belt$ = []; // repos on the line; index 0 is furthest downstream

  function makePart() {
    const repo = DATA.repos[repoSeq++ % DATA.repos.length];
    const act = repo.activity || new Array(W).fill(0);
    const ok = !repo.dormant;
    const needle = repo.name === "haystack";
    return {
      id: ++partSeq,
      repo,
      act,
      ok,
      needle,
      inspected: false,
      at: null,
      spectrum: null,
      cells: new Float32Array(40).fill(-1)
    };
  }

  const label = (p) => p.repo.name;

  /* ---------- spectrum plot ---------- */
  const spec = $("spec"),
    sctx = spec.getContext("2d"),
    plot = $("plot"),
    readout = $("readout");
  const bars = $("bars"),
    bctx = bars.getContext("2d");
  let sw = 0,
    sh = 0,
    bw = 0,
    bh = 0,
    hoverX = null;
  const TOP = 40;
  const sx = (t) => t * sw; // t = 0..1 across the 52 weeks
  const sy = (v) => TOP + (1 - v / YMAX) * (sh - TOP - 6);
  let YMAX = 1;

  function drawSpectrum() {
    const c = sctx;
    c.clearRect(0, 0, sw, sh);

    // dashed expected-activity line
    c.strokeStyle = "#3a3c41";
    c.lineWidth = 1;
    c.setLineDash([3, 4]);
    c.beginPath();
    for (let i = 0; i < N; i += 2) {
      const x = sx(i / (N - 1)),
        y = sy(reference[i]);
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.stroke();
    c.setLineDash([]);

    // spectral gradient across time
    const grad = c.createLinearGradient(0, 0, sw, 0);
    for (let nm = NM0; nm <= NM1; nm += 15)
      grad.addColorStop((nm - NM0) / (NM1 - NM0), spectral(nm));

    const path = new Path2D();
    for (let i = 0; i < N; i++) {
      const x = sx(i / (N - 1)),
        y = sy(shown[i]);
      i ? path.lineTo(x, y) : m0(path, x, y);
    }
    const area = new Path2D(path);
    area.lineTo(sw, sy(0));
    area.lineTo(0, sy(0));
    area.closePath();
    c.save();
    c.globalAlpha = 0.1;
    c.fillStyle = grad;
    c.fill(area);
    c.restore();
    c.save();
    c.globalCompositeOperation = "lighter";
    c.shadowBlur = 14;
    c.shadowColor = "rgba(160,170,255,.5)";
    c.strokeStyle = grad;
    c.lineWidth = 1.6;
    c.stroke(path);
    c.restore();

    // label the biggest activity bursts with their week
    c.font = "500 13px Saira, sans-serif";
    c.textAlign = "center";
    let lastX = -99;
    topWeeks(shownPart ? shownPart.act : []).forEach(({ i }) => {
      const t = i / (W - 1);
      const x = sx(t),
        y = sy(shown[Math.round(t * (N - 1))]);
      const lx = Math.max(x, lastX + 46);
      lastX = lx;
      c.strokeStyle = "#34363a";
      c.beginPath();
      c.moveTo(x, y - 6);
      c.lineTo(x, 30);
      c.lineTo(lx, 22);
      c.stroke();
      c.fillStyle = shownPart && shownPart.repo.dormant ? "#ff5468" : "#d7d6d2";
      c.fillText(fmtDay(weekStart(i)), lx, 16);
    });

    // legend so the wave reads without explanation
    c.font = "11px Saira, sans-serif";
    c.textAlign = "right";
    const legend = "52-week commit activity \u00b7 dashed = average week";
    const lw2 = c.measureText(legend).width;
    c.fillStyle = "rgba(10,10,11,.72)";
    c.fillRect(sw - lw2 - 18, sh - 20, lw2 + 12, 16);
    c.fillStyle = "#55575d";
    c.fillText(legend, sw - 12, sh - 8);

    if (hoverX != null && hoverX >= 0 && hoverX <= sw) {
      const i = clamp(Math.round((hoverX / sw) * (N - 1)), 0, N - 1),
        x = Math.round(sx(i / (N - 1))) + 0.5,
        y = sy(shown[i]);
      c.strokeStyle = "#ffffff55";
      c.beginPath();
      c.moveTo(x, TOP);
      c.lineTo(x, sh);
      c.stroke();
      c.fillStyle = spectral(nmAt(i));
      c.beginPath();
      c.arc(x, y, 4, 0, Math.PI * 2);
      c.fill();
      const w = Math.round((i / (N - 1)) * (W - 1));
      const commits = shownPart ? shownPart.act[w] || 0 : 0;
      const avg = reference ? reference[i] : 0.1;
      const pct = ((shown[i] / Math.max(avg, 0.01) - 1) * 100).toFixed(0);
      readout.innerHTML = `<b>week of ${fmtDay(weekStart(w))}</b><span>${commits} commit${
        commits === 1 ? "" : "s"
      } &middot; ${pct > 0 ? "+" : ""}${pct}% vs avg</span>`;
      readout.style.left =
        (x + readout.offsetWidth + 16 > sw
          ? x - readout.offsetWidth - 12
          : x + 2) + "px";
      readout.style.top = TOP + "px";
    }
  }

  const m0 = (path, x, y) => path.moveTo(x, y);

  // top activity weeks, spaced apart so labels never collide
  function topWeeks(act) {
    const idx = act
      .map((c, i) => ({ i, c }))
      .filter((x) => x.c > 0)
      .sort((a, b) => b.c - a.c);
    const out = [];
    for (const x of idx) {
      if (out.length >= 3) break;
      if (out.every((o) => Math.abs(o.i - x.i) >= 7)) out.push(x);
    }
    return out.sort((a, b) => a.i - b.i);
  }

  // the same reading as a spectrograph would show it: bright lines on black
  function drawBarcode() {
    const c = bctx;
    c.clearRect(0, 0, bw, bh);
    const h = bh - 16;
    for (let x = 0; x < bw; x++) {
      const i = Math.round((x / bw) * (N - 1)),
        v = clamp(shown[i] / (YMAX * 0.78), 0, 1);
      c.fillStyle = spectral(nmAt(i), Math.pow(v, 1.6));
      c.fillRect(x, 0, 1, h);
    }
    c.fillStyle = "#55575d";
    c.font = "11px Saira, sans-serif";
    c.textAlign = "center";
    // month marks along the 52-week window
    const start = +weekStart(0),
      end = +weekStart(W - 1) + WEEK_MS;
    const marks = [];
    const d = new Date(start);
    d.setDate(1);
    d.setMonth(d.getMonth() + 1);
    while (+d <= end) {
      marks.push(new Date(d));
      d.setMonth(d.getMonth() + 1);
    }
    const minGap = 44;
    let lastX = -99;
    marks.forEach((m) => {
      const px = ((+m - start) / (end - start)) * bw;
      if (px - lastX < minGap) return;
      lastX = px;
      c.fillText(m.toLocaleDateString([], { month: "short" }), px, bh - 2);
    });
  }

  plot.addEventListener("pointermove", (e) => {
    hoverX = e.clientX - plot.getBoundingClientRect().left;
    readout.classList.add("show");
  });

  plot.addEventListener("pointerleave", () => {
    hoverX = null;
    readout.classList.remove("show");
  });

  /* ---------- repository tiles ---------- */
  const tiles = $("tiles");
  let tileRefs = [];

  function buildTiles() {
    const max = (k) => Math.max(1, ...DATA.repos.map((r) => k(r)));
    const defs = [
      { z: "\u2605", key: "stars", name: "Stars", span: max((r) => r.stars), range: () => `line max ${max((r) => r.stars)}`, val: () => "on github" },
      { z: "\u2442", key: "forks", name: "Forks", span: max((r) => r.forks), range: () => `line max ${max((r) => r.forks)}`, val: () => "on github" },
      { z: "\u2317", key: "commits", name: "Commits", span: max((r) => (r.activity || []).reduce((s, c) => s + c, 0)), range: () => "52-week window", val: (r) => { const s = (r.activity || []).reduce((a, c) => a + c, 0); return `avg ${(s / W).toFixed(1)} /wk`; } },
      { z: "!", key: "issues", name: "Open issues", span: max((r) => r.openIssues), range: () => `line max ${max((r) => r.openIssues)}`, val: () => "in repo" },
      { z: "\u2205", key: "age", name: "Age", span: 10, range: () => "years", val: (r) => `since ${r.createdAt.slice(0, 4)}`, unit: "y" },
      { z: "\u2191", key: "push", name: "Last push", span: 180, band: 50, range: () => "spec \u2264 90d", val: (r) => new Date(r.pushedAt).toLocaleDateString([], { day: "numeric", month: "short" }), unit: "d", failOver: 90 }
    ];
    tiles.innerHTML = "";
    tileRefs = defs.map((d) => {
      const li = document.createElement("li");
      li.className = "tile";
      li.innerHTML = `<span class="z">${d.z}</span><span class="range">${d.range()}</span>
        <div class="sym">0</div><div class="name">${d.name}</div><div class="val"></div>
        <div class="meter"><s style="left:0;width:${d.band ?? 100}%"></s><i></i></div>`;
      tiles.appendChild(li);
      return {
        d,
        li,
        val: li.querySelector(".val"),
        sym: li.querySelector(".sym"),
        mark: li.querySelector(".meter i"),
        shown: 0,
        target: 0
      };
    });
  }

  function tileValue(t, r) {
    switch (t.d.key) {
      case "stars": return r.stars;
      case "forks": return r.forks;
      case "commits": return (r.activity || []).reduce((s, c) => s + c, 0);
      case "issues": return r.openIssues;
      case "age": return daysSince(r.createdAt) / 365.25;
      case "push": return Math.min(180, daysSince(r.pushedAt));
    }
    return 0;
  }

  function showComposition(p) {
    const r = p.repo;
    tileRefs.forEach((t) => {
      const v = tileValue(t, r);
      t.target = v;
      const out = t.d.failOver ? v > t.d.failOver : false;
      t.li.classList.toggle("out", out);
      t.mark.style.left = clamp((v / t.d.span) * 100, 0, 100) + "%";
      t.val.textContent = t.d.val(r);
    });
  }

  /* ---------- scan telemetry ---------- */
  const METRICS = [
    { label: "Commit rate", unit: "/wk", dp: 1, sd: 0.12, real: true },
    { label: "Active weeks", unit: "/52", dp: 0, sd: 0.3, real: true },
    { label: "Open issues", unit: "", dp: 0, sd: 0.25 },
    { label: "Days since push", unit: "d", dp: 0, sd: 0.4 }
  ];
  const laser = $("laser");

  function buildMetrics() {
    laser.innerHTML = "";
    METRICS.forEach((m) => {
      const li = document.createElement("li");
      li.innerHTML = `<span>${m.label}</span><b class="x"><span class="v">0</span><small>${m.unit}</small></b><canvas></canvas>`;
      laser.appendChild(li);
      m.v = li.querySelector(".v");
      m.canvas = li.querySelector("canvas");
      m.ctx = m.canvas.getContext("2d");
      m.series = Array.from({ length: 48 }, () => 0);
      m.value = m.shown = 0;
    });
  }

  function showMetrics(p) {
    const r = p.repo,
      act = p.act;
    const rate = act.reduce((s, c) => s + c, 0) / W;
    const activeW = act.filter((c) => c > 0).length;
    METRICS[0].base = rate;
    METRICS[0].series = act.slice(-48); // real weekly commits
    METRICS[1].base = activeW;
    METRICS[1].series = act.map((c, i) => act.slice(i, i + 4).filter((x) => x > 0).length).slice(0, 48);
    METRICS[2].base = r.openIssues;
    METRICS[2].series = Array.from({ length: 48 }, () => Math.max(0, r.openIssues + gauss() * 0.4));
    METRICS[3].base = daysSince(r.pushedAt);
    METRICS[3].series = Array.from({ length: 48 }, (_, i) => Math.max(0, daysSince(r.pushedAt) + (i - 47) * 0.2 + gauss() * 0.6));
    METRICS.forEach((m) => {
      m.value = m.shown = m.base;
      drawSpark(m);
    });
  }

  function drawSpark(m) {
    const c = m.ctx,
      w = m.canvas.clientWidth,
      h = m.canvas.clientHeight;
    c.clearRect(0, 0, w, h);
    const min = Math.min(...m.series),
      max = Math.max(...m.series),
      span = max - min || 1;
    c.beginPath();
    m.series.forEach((v, i) => {
      const x = (i / (m.series.length - 1)) * w,
        y = h - 2 - ((v - min) / span) * (h - 4);
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    });
    c.strokeStyle = "#6d6f75";
    c.lineWidth = 1;
    c.stroke();
  }

  /* ---------- the line: repos travel right to left under the laser ---------- */
  const belt = $("belt"),
    lctx = belt.getContext("2d"),
    hits = $("hits"),
    tip = $("tip");
  let lw = 0,
    lh = 0;

  const PITCH = 150,
    MOVE = 0.55,
    DWELL = 0.95;
  let phase = "dwell",
    phaseT = 0,
    slide = 0,
    flash = 0,
    scanStep = 0;

  const LASER_AT = 8;
  const NEEDLE = "haystack";

  function markInspected(p, at) {
    p.inspected = true;
    p.at = at;
    parts += 1;
    if (p.ok) passes += 1;
    p.spectrum = synth(p.act);
  }

  function inspect(p) {
    if (p.inspected) return;
    markInspected(p, new Date());
    current = p;
    if (replayId == null) show(p);
    flash = 1;
    scanStep = 0;
  }

  function show(p) {
    shownPart = p;
    target = p.spectrum;
    reference = synthReference(p.act);
    YMAX = Math.max(...reference, ...target) * 1.25;
    showComposition(p);
    showMetrics(p);
    const el = $("part");
    el.textContent = label(p);
    el.classList.toggle("long", label(p).length > 12 && label(p).length <= 18);
    el.classList.toggle("xlong", label(p).length > 18);
    const v = $("verdict");
    if (p.needle) {
      v.textContent = "Needle found";
      v.className = "verdict needle";
    } else if (p.ok) {
      v.textContent = "Active";
      v.className = "verdict pass";
    } else {
      v.textContent = "Dormant";
      v.className = "verdict fail";
    }
    $("meta").textContent = `pushed ${relPush(p.repo.pushedAt)} \u00b7 ${
      p.repo.language || "\u2014"
    } \u00b7 \u2605${p.repo.stars} \u00b7 \u2442${p.repo.forks}`;
  }

  function replay(id) {
    const p = belt$.find((q) => q.id === id && q.inspected);
    if (!p) return;
    replayId = id;
    show(p);
    $("replay").classList.add("show");
  }

  $("live").addEventListener("click", () => {
    replayId = null;
    $("replay").classList.remove("show");
    if (current) show(current);
  });

  // surface scan: last 40 weeks of commit activity, heat-mapped
  function cellScore(p, i) {
    const act = p.act;
    const maxC = Math.max(1, ...act);
    const w = act[W - 40 + i] || 0;
    return clamp((w / maxC) * 0.94 + rand(0, 0.05), 0, 1);
  }

  function heat(v) {
    if (v < 0) return "#141518";
    const stops = [
      [0, [32, 44, 52]],
      [0.4, [46, 120, 110]],
      [0.7, [255, 170, 70]],
      [1, [255, 59, 122]]
    ];
    for (let i = 1; i < stops.length; i++)
      if (v <= stops[i][0]) {
        const [a, ca] = stops[i - 1],
          [b, cb] = stops[i],
          t = (v - a) / (b - a);
        return `rgb(${ca.map((c, k) => Math.round(lerp(c, cb[k], t))).join(",")})`;
      }
    return "rgb(255,59,122)";
  }

  function stepLine(dt) {
    if (paused) return;
    phaseT += dt;
    if (phase === "dwell") {
      const p = belt$[LASER_AT];
      if (phaseT > 0.1) inspect(p);
      const goal = Math.floor(clamp((phaseT - 0.1) / (DWELL - 0.2), 0, 1) * 40);
      while (scanStep < goal) {
        p.cells[scanStep] = cellScore(p, scanStep);
        scanStep++;
      }
      if (phaseT >= DWELL) {
        phase = "move";
        phaseT = 0;
      }
    } else {
      slide = clamp(phaseT / MOVE, 0, 1);
      if (phaseT >= MOVE) {
        belt$.shift();
        belt$.push(makePart());
        slide = 0;
        phase = "dwell";
        phaseT = 0;
      }
    }
  }

  const hitButtons = new Map();

  function hitFor(p) {
    let b = hitButtons.get(p.id);
    if (b) return b;
    b = document.createElement("button");
    b.type = "button";
    b.setAttribute(
      "aria-label",
      `Repo ${label(p)}, ${p.needle ? "the needle" : p.ok ? "active" : "dormant"}. Replay its reading`
    );
    b.onclick = () => replay(p.id);
    b.onpointerenter = () => {
      const r = p.repo;
      tip.textContent = `${r.name}   ${r.language || "\u2014"}   \u2605${r.stars}   pushed ${relPush(r.pushedAt)}`;
      tip.style.left = b.tipAt[0] + "px";
      tip.style.top = b.tipAt[1] + "px";
      tip.classList.add("show");
    };
    b.onpointerleave = () => tip.classList.remove("show");
    hits.appendChild(b);
    hitButtons.set(p.id, b);
    return b;
  }

  function rr(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, r);
    else c.rect(x, y, w, h);
  }
  const easeIO = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

  function drawLine() {
    const c = lctx;
    c.clearRect(0, 0, lw, lh);
    const mid = lw / 2,
      beltY = lh - 86;
    const off = easeIO(slide) * PITCH;

    // belt: a rail and treads that move with the repos
    c.fillStyle = "#1c1d20";
    c.fillRect(0, beltY + 36, lw, 1);
    c.fillStyle = "#26272b";
    const t0 = off % 24;
    for (let x = -24 + (24 - t0); x < lw + 24; x += 24)
      c.fillRect(Math.round(lw - x), beltY + 40, 10, 2);

    // laser head
    c.fillStyle = "#16171a";
    rr(c, mid - 34, 40, 68, 24, 4);
    c.fill();
    c.strokeStyle = "#34363a";
    c.lineWidth = 1;
    c.stroke();
    c.fillStyle = "#6d6f75";
    c.font = "11px Saira, sans-serif";
    c.textAlign = "center";
    c.fillText("52w scan", mid, 56);

    const firing = phase === "dwell" && phaseT > 0.1 && !paused;
    if (firing) {
      const fl = 0.6 + 0.4 * Math.sin(performance.now() / 22);
      const g = c.createLinearGradient(0, 64, 0, beltY);
      g.addColorStop(0, `rgba(255,59,122,${0.12 * fl})`);
      g.addColorStop(1, `rgba(255,59,122,${0.95 * fl})`);
      c.fillStyle = g;
      c.fillRect(mid - 1.5, 64, 3, beltY - 60);
    }

    const onBelt = new Set();
    belt$.forEach((p, i) => {
      // index 0 is furthest left (already inspected), the laser sits at LASER_AT
      const x = mid + (i - LASER_AT) * PITCH - off;
      if (x < -140 || x > lw + 140) return;

      const w = 96,
        h = 56,
        px = x - w / 2,
        py = beltY - h / 2 + 6;
      c.fillStyle = p.inspected ? "#141518" : "#0f1012";
      rr(c, px, py, w, h, 6);
      c.fill();
      c.strokeStyle = p.inspected
        ? p.needle
          ? "#7a2a47"
          : p.ok
          ? "#2c5a46"
          : "#6a2633"
        : "#232427";
      c.stroke();

      // the surface scan: 8x5 cells of the last 40 weeks
      const cw = (w - 16) / 8,
        ch = (h - 14) / 5;
      for (let k = 0; k < 40; k++) {
        c.fillStyle = heat(p.cells[k]);
        c.fillRect(
          px + 8 + (k % 8) * cw + 0.5,
          py + 7 + Math.floor(k / 8) * ch + 0.5,
          cw - 1.5,
          ch - 1.5
        );
      }

      if (i === LASER_AT && firing) {
        const k = Math.min(scanStep, 39),
          gx = px + 8 + (k % 8) * cw + cw / 2,
          gy = py + 7 + Math.floor(k / 8) * ch + ch / 2;
        const g = c.createRadialGradient(gx, gy, 0, gx, gy, 22);
        g.addColorStop(0, "rgba(255,210,235,.95)");
        g.addColorStop(0.3, "rgba(255,59,122,.6)");
        g.addColorStop(1, "rgba(255,59,122,0)");
        c.fillStyle = g;
        c.beginPath();
        c.arc(gx, gy, 22, 0, Math.PI * 2);
        c.fill();
      }

      c.textAlign = "center";
      c.font = "12px Saira, sans-serif";
      c.fillStyle = p.inspected ? "#8a8c92" : "#45474c";
      const nm = label(p);
      c.fillText(nm.length > 17 ? nm.slice(0, 16) + "\u2026" : nm, x, py + h + 18);
      if (p.inspected) {
        c.fillStyle = p.needle ? "#ff3b7a" : p.ok ? "#5ee6a8" : "#ff5468";
        c.fillText(p.needle ? "\u2605 needle" : p.ok ? "active" : "dormant", x, py + h + 33);
        const b = hitFor(p);
        onBelt.add(p.id);
        Object.assign(b.style, {
          left: px + "px",
          top: py + "px",
          width: w + "px",
          height: h + 40 + "px"
        });
        b.toggleAttribute("aria-current", replayId === p.id);
        b.tipAt = [x, py - 8];
      }
    });

    for (const [id, b] of hitButtons)
      if (!onBelt.has(id)) {
        b.remove();
        hitButtons.delete(id);
      }

    if (flash > 0) {
      const g = c.createRadialGradient(mid, beltY, 0, mid, beltY, 120 * flash + 20);
      g.addColorStop(0, `rgba(255,255,255,${0.5 * flash})`);
      g.addColorStop(0.25, `rgba(190,170,255,${0.25 * flash})`);
      g.addColorStop(1, "rgba(120,120,255,0)");
      c.fillStyle = g;
      c.fillRect(mid - 160, beltY - 160, 320, 320);
    }
  }

  /* ---------- totals ---------- */
  const tot = { parts: 0, ppm: 0, pass: 0 };
  function totals(dt) {
    const T = DATA.totals;
    const goal = {
      parts,
      ppm: 60 / (MOVE + DWELL),
      pass: ((T.lineActive + passes) / (T.lineRepos + parts)) * 100
    };
    for (const k in tot)
      tot[k] = reduce.matches
        ? goal[k]
        : lerp(tot[k], goal[k], 1 - Math.pow(0.003, dt));
    $("t-parts").textContent = Math.round(tot.parts).toLocaleString("en-US");
    $("t-ppm").textContent = tot.ppm.toFixed(0);
    $("t-pass").textContent = tot.pass.toFixed(1) + "%";
  }

  /* ---------- loop ---------- */
  let last = 0,
    metricT = 0,
    visible = true;

  function frame(now) {
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 0.016;
    last = now;
    stepLine(dt);
    flash = Math.max(0, flash - dt * 3);

    if (!paused && (metricT -= dt) <= 0) {
      metricT = 0.3;
      METRICS.forEach((m) => {
        if (m.real) return;
        m.value = Math.max(0, m.base + gauss() * m.sd);
        m.series.push(m.value);
        m.series.shift();
      });
    }

    const k = reduce.matches ? 1 : 1 - Math.pow(0.0006, dt);
    for (let i = 0; i < N; i++) shown[i] += (target[i] - shown[i]) * k;

    tileRefs.forEach((t) => {
      t.shown = reduce.matches
        ? t.target
        : lerp(t.shown, t.target, 1 - Math.pow(0.004, dt));
      const disp =
        t.d.key === "age"
          ? t.shown.toFixed(1)
          : t.d.key === "push"
          ? Math.round(t.shown)
          : Math.round(t.shown).toLocaleString("en-US");
      t.sym.textContent = disp + (t.d.key === "age" ? "y" : "");
    });

    METRICS.forEach((m) => {
      if (!m.real) m.shown = lerp(m.shown, m.value, 1 - Math.pow(0.01, dt));
      else m.shown = m.base;
      m.v.textContent = m.shown.toFixed(m.dp);
      drawSpark(m);
    });

    totals(dt);
    drawSpectrum();
    drawBarcode();
    drawLine();
    $("clock").textContent = fmtTime(new Date());
    if (visible) requestAnimationFrame(frame);
  }

  // pause the animation while scrolled out of view (portfolio embed convention)
  addEventListener("message", (e) => {
    if (e.origin !== location.origin) return;
    if (e.data === "lab:pause") visible = false;
    if (e.data === "lab:play" && !visible) {
      visible = true;
      last = 0;
      requestAnimationFrame(frame);
    }
  });

  function setPaused(p) {
    paused = p;
    $("app").classList.toggle("paused", p);
    $("pause").textContent = p ? "Resume line" : "Pause line";
    $("pause").setAttribute("aria-pressed", String(p));
    $("armed").textContent = p ? "Laser idle" : "Laser armed";
  }

  $("pause").addEventListener("click", () => setPaused(!paused));
  addEventListener("keydown", (e) => {
    if (e.code === "Space" && e.target === document.body) {
      e.preventDefault();
      setPaused(!paused);
    }
  });

  function size(cv, ctx) {
    const r = cv.getBoundingClientRect();
    cv.width = Math.round(r.width * DPR());
    cv.height = Math.round(r.height * DPR());
    ctx.setTransform(DPR(), 0, 0, DPR(), 0, 0);
    return [r.width, r.height];
  }
  function resize() {
    [sw, sh] = size(spec, sctx);
    [bw, bh] = size(bars, bctx);
    [lw, lh] = size(belt, lctx);
    METRICS.forEach((m) => {
      if (m.canvas) size(m.canvas, m.ctx);
    });
  }
  new ResizeObserver(resize).observe(document.body);

  /* ---------- page furniture (hero, pitch, signals, footer) ---------- */
  function renderChrome() {
    const T = DATA.totals;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set("hs-repos", T.publicRepos);
    set("hs-own", T.nonFork);
    set("hs-commits", T.commits52w);
    set("hs-since", T.since);
    set("p-repos", T.publicRepos);
    const snapDate = new Date(DATA.generatedAt).toLocaleDateString([], {
      day: "numeric",
      month: "short",
      year: "numeric"
    });
    set("foot-data", `github api snapshot \u00b7 ${snapDate}`);
    set("sig-date", `last 14 unique events \u00b7 snapshot ${snapDate}`);

    const TYPE = {
      PushEvent: ["push", "PUSH"],
      CreateEvent: ["create", "CREATE"],
      PullRequestEvent: ["pr", "PR"],
      IssuesEvent: ["pr", "ISSUE"],
      IssueCommentEvent: ["other", "NOTE"],
      ForkEvent: ["other", "FORK"],
      ReleaseEvent: ["create", "REL"],
      DeleteEvent: ["other", "DEL"],
      WatchEvent: ["other", "STAR"],
      PublicEvent: ["create", "PUBLIC"],
      GollumEvent: ["other", "WIKI"],
      MemberEvent: ["other", "MEMBER"]
    };
    const list = $("signal-list");
    if (list) {
      list.innerHTML = DATA.feed
        .map((f) => {
          const [cls, txt] = TYPE[f.type] || ["other", f.type.replace("Event", "").toUpperCase()];
          const d = new Date(f.at);
          const days = (Date.now() - +d) / 86400000;
          const when =
            days < 1
              ? Math.max(1, Math.round(days * 24)) + "h ago"
              : days < 60
              ? Math.round(days) + "d ago"
              : Math.round(days / 30) + "mo ago";
          return `<li><span class="sig-type ${cls}">${txt}</span><span class="sig-repo">${f.repo}</span><span class="sig-time">${when}</span></li>`;
        })
        .join("");
    }
  }

  /* ---------- boot ---------- */
  fetch("./data/github.json")
    .then((r) => r.json())
    .then((data) => {
      DATA = data;
      renderChrome();

      buildTiles();
      buildMetrics();

      for (let i = 0; i < 17; i++) belt$.push(makePart());

      // start with the downstream half of the line already inspected —
      // including the needle itself sitting at LASER_AT - 1
      for (let i = 0; i < LASER_AT; i++) {
        const p = belt$[i];
        markInspected(p, new Date(Date.now() - (LASER_AT - i) * 1500));
        for (let k = 0; k < 40; k++) p.cells[k] = cellScore(p, k);
      }

      current = belt$[LASER_AT - 1];
      show(current);

      YMAX = Math.max(...reference, ...current.spectrum) * 1.25;
      target = current.spectrum;
      shown = Float32Array.from(target);

      resize();
      requestAnimationFrame(frame);
    })
    .catch((err) => {
      console.error("failed to load github snapshot", err);
      const armed = $("armed");
      if (armed) armed.textContent = "Data unavailable";
      const sub = document.querySelector(".hero-sub");
      if (sub)
        sub.insertAdjacentHTML(
          "afterend",
          '<p class="pitch-note" style="margin-top:14px">Could not load data/github.json — serve this folder over HTTP.</p>'
        );
    });
})();
