/* Cycling structured-workout builder.
   Data model: workout = ordered array of "blocks".
   Block types: warmup, cooldown, steady, ramp, freeride, repeat.
   Power values on blocks are stored in the workout's chosen unit (state.unit),
   not in watts, so %FTP and W/kg targets stay pinned: change FTP or rider weight
   and every block rescales. toWatts()/fromWatts() convert at the edges.
   A "repeat" block holds an array of child blocks (steady/ramp only) + reps count. */

(() => {
  "use strict";

  const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

  const state = {
    ftp: 250,
    weight: 75,
    unit: "pct", // 'watts' | 'pct' | 'wkg' — the unit block power values are stored in
    blocks: [],
  };

  const UNITS = {
    watts: { suffix: "W", step: "1", decimals: 0 },
    pct: { suffix: "%", step: "1", decimals: 1 },
    wkg: { suffix: "W/kg", step: "0.05", decimals: 2 },
  };

  function toWatts(v, unit = state.unit) {
    const n = Number(v) || 0;
    if (unit === "pct") return (n / 100) * state.ftp;
    if (unit === "wkg") return n * state.weight;
    return n;
  }

  function fromWatts(w, unit = state.unit) {
    const n = Number(w) || 0;
    if (unit === "pct") return round(state.ftp > 0 ? (n / state.ftp) * 100 : 0, 1);
    if (unit === "wkg") return round(state.weight > 0 ? n / state.weight : 0, 2);
    return Math.round(n);
  }

  // A value in the current unit, given a %FTP intensity (used for block defaults).
  const atPct = (pct) => fromWatts((pct / 100) * state.ftp);

  let uid = 1;
  const nextId = () => uid++;

  function newBlock(type) {
    const base = { id: nextId(), type };
    switch (type) {
      case "warmup":
        return { ...base, duration: 600, powerLow: atPct(40), powerHigh: atPct(72) };
      case "cooldown":
        return { ...base, duration: 480, powerLow: atPct(60), powerHigh: atPct(36) };
      case "ramp":
        return { ...base, duration: 300, powerLow: atPct(60), powerHigh: atPct(100) };
      case "steady":
        return { ...base, duration: 300, power: atPct(80) };
      case "freeride":
        return { ...base, duration: 300 };
      case "repeat":
        return {
          ...base,
          reps: 4,
          children: [
            { id: nextId(), type: "steady", duration: 180, power: atPct(112), label: "Work" },
            { id: nextId(), type: "steady", duration: 60, power: atPct(52), label: "Rest" },
          ],
        };
      default:
        throw new Error("unknown block type " + type);
    }
  }

  // ---------- helpers ----------

  function fmtDur(sec) {
    sec = Math.max(0, Math.round(sec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  // hh:mm, rounded to the nearest minute.
  function fmtHM(sec) {
    const min = Math.round(sec / 60);
    return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  }

  function parseDur(str, fallback) {
    if (!str) return fallback;
    str = str.trim();
    if (str.includes(":")) {
      const [m, s] = str.split(":").map((x) => parseInt(x, 10) || 0);
      return m * 60 + s;
    }
    const n = parseInt(str, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  // Coggan zones as %FTP bounds [low, high). Z7 is open-ended; ZONE_TOP_PCT caps the key.
  const ZONE_RANGE = { 1: [0, 55], 2: [55, 76], 3: [76, 91], 4: [91, 106], 5: [106, 121], 6: [121, 151], 7: [151, 180] };
  const ZONE_IDS = [1, 2, 3, 4, 5, 6, 7];
  const ZONE_MID_PCT = { 1: 45, 2: 65, 3: 83, 4: 98, 5: 113, 6: 135, 7: 160 };

  function zoneOf(pct) {
    // pct = power / ftp * 100
    for (const z of ZONE_IDS) if (pct < ZONE_RANGE[z][1]) return z;
    return 7;
  }
  const zoneColor = { 1: "#7c8794", 2: "#4c8bf5", 3: "#34a853", 4: "#fbbc04", 5: "#f2830a", 6: "#e5484d", 7: "#b23dc0" };
  const zoneLabel = { 1: "Z1 Recovery", 2: "Z2 Endurance", 3: "Z3 Tempo", 4: "Z4 Threshold", 5: "Z5 VO2max", 6: "Z6 Anaerobic", 7: "Z7 Neuromuscular" };

  // Flatten blocks into a list of {durationSec, low, high} steps in watts,
  // expanding repeat blocks by their rep count (for graphing / TSS / ZWO fallback).
  function expandSteps(blocks) {
    const out = [];
    for (const b of blocks) {
      if (b.type === "repeat") {
        for (let r = 0; r < b.reps; r++) {
          for (const c of b.children) out.push(stepOf(c));
        }
      } else {
        out.push(stepOf(b));
      }
    }
    return out;
  }

  // Steps are always in absolute watts — every consumer (graph, TSS, exports) uses these.
  function stepOf(b) {
    if (b.type === "steady") return { duration: b.duration, low: toWatts(b.power), high: toWatts(b.power), kind: "steady" };
    if (b.type === "ramp" || b.type === "warmup" || b.type === "cooldown")
      return { duration: b.duration, low: toWatts(b.powerLow), high: toWatts(b.powerHigh), kind: b.type };
    if (b.type === "freeride") return { duration: b.duration, low: 0, high: 0, kind: "freeride" };
    throw new Error("bad step " + b.type);
  }

  function totalDuration(blocks) {
    return expandSteps(blocks).reduce((s, st) => s + st.duration, 0);
  }

  function estimateTSS(blocks, ftp) {
    const steps = expandSteps(blocks);
    let tssSum = 0;
    let kj = 0;
    for (const st of steps) {
      const avg = (st.low + st.high) / 2;
      const ifactor = ftp > 0 ? avg / ftp : 0;
      tssSum += ifactor * ifactor * (st.duration / 3600) * 100;
      kj += (avg * st.duration) / 1000;
    }
    return { tss: tssSum, kj };
  }

  // TSS for a single block (a repeat block counts all of its sets).
  function blockTSS(b) {
    return round(estimateTSS([b], state.ftp).tss, 1);
  }

  // Free Ride has no target, so its load can't be estimated ahead of the ride.
  function tssBadgeText(b) {
    if (b.type === "freeride") return "TSS Not Defined";
    const total = blockTSS(b);
    if (b.type !== "repeat") return `TSS ${total}`;
    const perSet = round(b.reps > 0 ? total / b.reps : 0, 1);
    return `TSS ${perSet}/set · ${total} total`;
  }

  // ---------- rendering ----------

  const timelineEl = document.getElementById("timeline");
  const summaryEl = document.getElementById("summary");
  const zoneKeyEl = document.getElementById("zone-key");
  const graphLegendEl = document.getElementById("graph-legend");
  const canvas = document.getElementById("graph");
  const ctx = canvas.getContext("2d");

  function renderZoneKey() {
    zoneKeyEl.innerHTML = ZONE_IDS.map((z) => {
      const [lo, hi] = ZONE_RANGE[z];
      const w = (pct) => Math.round((pct / 100) * state.ftp);
      const open = z === 7;
      const pctText = open ? `${lo}%+` : `${lo}–${hi}%`;
      const wattText = open ? `${w(lo)}W+` : `${w(lo)}–${w(hi)}W`;
      return `<li>
        <span class="swatch" style="background:${zoneColor[z]}"></span>
        <span class="zone-text"><b>${zoneLabel[z]}</b><em>${pctText} · ${wattText}</em></span>
      </li>`;
    }).join("");
  }

  const pctOfFtp = (watts) => (state.ftp > 0 ? (watts / state.ftp) * 100 : 0);

  function fmtPower(watts, unit = state.unit) {
    if (unit === "pct") return Math.round(pctOfFtp(watts)) + "%";
    if (unit === "wkg") return (state.weight > 0 ? watts / state.weight : 0).toFixed(2) + " W/kg";
    return Math.round(watts) + "W";
  }

  // The same wattage spelled in the units the user is NOT currently editing in.
  function altPower(watts) {
    return ["watts", "pct", "wkg"].filter((u) => u !== state.unit).map((u) => fmtPower(watts, u)).join(" · ");
  }

  function renderSummary() {
    const { tss, kj } = estimateTSS(state.blocks, state.ftp);
    const dur = totalDuration(state.blocks);
    summaryEl.innerHTML = `
      <span>Duration <b>${fmtDur(dur)}</b></span>
      <span>Est. Work <b>${Math.round(kj)} kJ</b></span>
      <span>Est. TSS <b>${Math.round(tss)}</b></span>
    `;
  }

  // The canvas is laid out at 100% width, so its backing store has to match its
  // displayed size (times the device pixel ratio) or everything drawn in it —
  // text above all — comes out stretched and soft.
  function sizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || canvas.width;
    const h = canvas.clientHeight || canvas.height;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // draw in CSS pixels
    return { w, h };
  }

  function renderGraph() {
    const steps = expandSteps(state.blocks);
    const { w, h } = sizeCanvas();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#232833";
    ctx.fillRect(0, 0, w, h);
    if (!steps.length) {
      graphLegendEl.textContent = "";
      return;
    }
    const total = steps.reduce((s, st) => s + st.duration, 0) || 1;
    const maxPower = Math.max(state.ftp * 1.3, ...steps.map((s) => Math.max(s.low, s.high))) * 1.05;
    const padL = 4, padR = 4, padT = 8, padB = 4;
    const plotW = w - padL - padR, plotH = h - padT - padB;

    // Zone boundaries, each dashed in its own zone's colour and labelled with the
    // %FTP it starts at. Drawn before the bars so they read in the empty space.
    const yOf = (watts) => padT + plotH - (watts / maxPower) * plotH;
    ctx.font = "10px sans-serif";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    for (const z of ZONE_IDS) {
      const pct = ZONE_RANGE[z][0];
      if (pct <= 0) continue;
      const watts = (pct / 100) * state.ftp;
      if (watts > maxPower) continue;
      const y = yOf(watts);
      ctx.strokeStyle = zoneColor[z];
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = zoneColor[z];
      ctx.textAlign = "right";
      ctx.fillText(`Z${z} ${pct}%`, w - padR - 4, y - 3);
    }
    ctx.textAlign = "left";
    ctx.setLineDash([]);

    // FTP reference line. Its label stays on the left: FTP (100%) and the Z5
    // boundary (106%) are close enough that both on the right would overlap.
    const ftpY = yOf(state.ftp);
    ctx.strokeStyle = "#5a6472";
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, ftpY);
    ctx.lineTo(w - padR, ftpY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#9aa4b2";
    ctx.fillText("FTP", padL + 4, ftpY - 3);

    let x = padL;
    for (const st of steps) {
      const segW = (st.duration / total) * plotW;
      const yLow = padT + plotH - (st.low / maxPower) * plotH;
      const yHigh = padT + plotH - (st.high / maxPower) * plotH;
      const avgPct = ((st.low + st.high) / 2 / state.ftp) * 100;
      ctx.fillStyle = zoneColor[zoneOf(avgPct)];
      ctx.beginPath();
      ctx.moveTo(x, padT + plotH);
      ctx.lineTo(x, yLow);
      ctx.lineTo(x + segW, yHigh);
      ctx.lineTo(x + segW, padT + plotH);
      ctx.closePath();
      ctx.fill();
      x += segW;
    }
    const peak = Math.max(...steps.map((s) => Math.max(s.low, s.high)));
    graphLegendEl.textContent =
      `Peak ${fmtPower(peak)} (${altPower(peak)}) · dashed line = FTP (${state.ftp}W)`;
  }

  function renderTimeline() {
    timelineEl.classList.toggle("empty", state.blocks.length === 0);
    timelineEl.innerHTML = "";
    for (const b of state.blocks) timelineEl.appendChild(renderBlock(b));
  }

  // value is already in state.unit — no conversion here, the stored number is the target.
  function powerInputHTML(label, value, key) {
    const u = UNITS[state.unit];
    return `<label>${label}<input type="number" step="${u.step}" data-key="${key}" value="${value}">${u.suffix}</label>`;
  }

  function renderBlock(b, opts = {}) {
    const isChild = !!opts.parent;
    const el = document.createElement("div");
    el.className = "block-card" + (b.type === "repeat" ? " repeat-block" : "");
    el.dataset.id = b.id;
    if (!isChild) el.draggable = true;

    if (b.type === "repeat") {
      el.innerHTML = `
        <div class="repeat-header">
          <span class="block-handle">⠿</span>
          <span class="block-title">Interval</span>
          <label>Sets<input type="number" min="1" max="99" data-key="reps" class="dur" value="${b.reps}"></label>
          <span class="block-fields repeat-total">≈ ${fmtDur(repeatTotal(b))} total</span>
          <span class="block-tss">${tssBadgeText(b)}</span>
          <div class="block-actions">
            <button class="small danger remove-btn">Remove</button>
          </div>
        </div>
        <div class="repeat-children"></div>
        <button class="small add-child-btn">+ Add step</button>
      `;
      const childWrap = el.querySelector(".repeat-children");
      b.children.forEach((c, idx) => childWrap.appendChild(renderChild(b, c, idx)));
      el.querySelector(".add-child-btn").addEventListener("click", () => {
        b.children.push({ id: nextId(), type: "steady", duration: 60, power: atPct(80), label: "Step" });
        update();
      });
      el.querySelector(".remove-btn").addEventListener("click", () => {
        state.blocks = state.blocks.filter((x) => x.id !== b.id);
        update();
      });
      el.querySelector('[data-key="reps"]').addEventListener("input", (e) => {
        b.reps = Math.max(1, parseInt(e.target.value, 10) || 1);
        refresh();
      });
    } else {
      const titleMap = { warmup: "Warm Up", cooldown: "Cool Down", ramp: "Ramp", steady: "Steady", freeride: "Free Ride" };
      let fields = `<label>Time<input class="dur" type="text" data-key="duration" value="${fmtDur(b.duration)}"></label>`;
      if (b.type === "steady") {
        fields += powerInputHTML("Power", b.power, "power");
      } else if (b.type === "ramp" || b.type === "warmup" || b.type === "cooldown") {
        fields += powerInputHTML("From", b.powerLow, "powerLow");
        fields += powerInputHTML("To", b.powerHigh, "powerHigh");
      }
      el.innerHTML = `
        <span class="block-handle">⠿</span>
        <span class="block-title">${titleMap[b.type]}</span>
        <span class="block-fields">${fields}</span>
        <span class="block-tss">${tssBadgeText(b)}</span>
        <div class="block-actions"><button class="small danger remove-btn">✕</button></div>
      `;
      el.querySelector(".remove-btn").addEventListener("click", () => {
        state.blocks = state.blocks.filter((x) => x.id !== b.id);
        update();
      });
      wireFieldInputs(el, b);
    }

    if (!isChild) wireBlockDrag(el, b);
    return el;
  }

  function renderChild(parentBlock, c, idx) {
    const row = document.createElement("div");
    row.className = "child-row";
    row.innerHTML = `
      <select data-key="type">
        <option value="steady" ${c.type === "steady" ? "selected" : ""}>Steady</option>
        <option value="ramp" ${c.type === "ramp" ? "selected" : ""}>Ramp</option>
      </select>
      <input type="text" data-key="label" value="${c.label || ""}" placeholder="Label" style="width:70px">
      <label>Time<input class="dur" type="text" data-key="duration" value="${fmtDur(c.duration)}"></label>
      <span class="power-fields"></span>
      <button class="small danger remove-child">✕</button>
    `;
    const powerFieldsEl = row.querySelector(".power-fields");
    function paintPowerFields() {
      powerFieldsEl.innerHTML = c.type === "steady"
        ? powerInputHTML("Power", c.power ?? atPct(80), "power")
        : powerInputHTML("From", c.powerLow ?? atPct(60), "powerLow") + powerInputHTML("To", c.powerHigh ?? atPct(100), "powerHigh");
      powerFieldsEl.querySelectorAll("input").forEach((inp) => {
        inp.addEventListener("input", () => {
          c[inp.dataset.key] = parseFloat(inp.value) || 0;
          refresh();
        });
      });
    }
    paintPowerFields();

    row.querySelector('[data-key="type"]').addEventListener("change", (e) => {
      const t = e.target.value;
      if (t === "steady" && c.type !== "steady") {
        c.power = fromWatts((toWatts(c.powerLow ?? atPct(60)) + toWatts(c.powerHigh ?? atPct(100))) / 2);
        delete c.powerLow; delete c.powerHigh;
      } else if (t === "ramp" && c.type !== "ramp") {
        c.powerLow = c.power ?? atPct(60);
        c.powerHigh = fromWatts(toWatts(c.power ?? atPct(60)) + 50);
        delete c.power;
      }
      c.type = t;
      update();
    });
    row.querySelector('[data-key="label"]').addEventListener("input", (e) => { c.label = e.target.value; });
    row.querySelector('[data-key="duration"]').addEventListener("input", (e) => {
      c.duration = parseDur(e.target.value, c.duration);
      refresh();
    });
    row.querySelector('[data-key="duration"]').addEventListener("change", (e) => { e.target.value = fmtDur(c.duration); });
    row.querySelector(".remove-child").addEventListener("click", () => {
      parentBlock.children.splice(idx, 1);
      update();
    });
    return row;
  }

  function wireFieldInputs(el, b) {
    el.querySelectorAll("input[data-key]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const key = inp.dataset.key;
        if (key === "duration") {
          b.duration = parseDur(inp.value, b.duration);
        } else {
          b[key] = parseFloat(inp.value) || 0;
        }
        refresh();
      });
      if (inp.dataset.key === "duration") {
        inp.addEventListener("change", () => { inp.value = fmtDur(b.duration); });
      }
    });
  }

  // ---------- drag & drop: palette -> timeline, and reordering ----------

  document.querySelectorAll(".palette-card").forEach((card) => {
    card.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("text/x-block-type", card.dataset.type);
      e.dataTransfer.effectAllowed = "copy";
      card.classList.add("dragging");
    });
    card.addEventListener("dragend", () => {
      card.classList.remove("dragging");
      clearDropSlot();
    });
  });

  // A single live drop slot handles both cases: a new block dragged in from the
  // palette and an existing block being reordered. The slot is a real element in
  // the timeline, so the blocks below it physically bump down as you hover.

  const dropSlot = document.createElement("div");
  dropSlot.className = "drop-slot";

  function clearDropSlot() {
    dropSlot.remove();
    timelineEl.classList.remove("dragover");
    document.querySelector(".timeline-panel").classList.remove("dragover");
  }

  // Cards the slot is measured against: everything except the one being dragged.
  function slotCards() {
    return [...timelineEl.querySelectorAll(":scope > .block-card")].filter((c) => !c.classList.contains("dragging"));
  }

  function positionDropSlot(clientY) {
    const before = slotCards().find((c) => {
      const r = c.getBoundingClientRect();
      return clientY < r.top + r.height / 2;
    });
    if (before) timelineEl.insertBefore(dropSlot, before);
    else timelineEl.appendChild(dropSlot);
  }

  // Where the slot sits, as an index into state.blocks with the dragged block removed.
  function dropSlotIndex() {
    const kids = [...timelineEl.children];
    const at = kids.indexOf(dropSlot);
    if (at === -1) return slotCards().length;
    return kids.slice(0, at).filter((el) => el.classList.contains("block-card") && !el.classList.contains("dragging")).length;
  }

  const isBlockDrag = (e) =>
    e.dataTransfer.types.includes("text/x-block-type") || e.dataTransfer.types.includes("text/x-reorder");

  const dropZone = document.querySelector(".timeline-panel");

  dropZone.addEventListener("dragover", (e) => {
    if (!isBlockDrag(e)) return;
    e.preventDefault();
    timelineEl.classList.add("dragover");
    dropZone.classList.add("dragover");
    positionDropSlot(e.clientY);
  });
  dropZone.addEventListener("dragleave", (e) => {
    if (!dropZone.contains(e.relatedTarget)) clearDropSlot();
  });
  dropZone.addEventListener("drop", (e) => {
    if (!isBlockDrag(e)) return;
    e.preventDefault();
    const destIdx = dropSlotIndex();
    clearDropSlot();
    const type = e.dataTransfer.getData("text/x-block-type");
    const reorderId = e.dataTransfer.getData("text/x-reorder");
    if (type) {
      state.blocks.splice(destIdx, 0, newBlock(type));
    } else if (reorderId) {
      const srcIdx = state.blocks.findIndex((x) => x.id === parseInt(reorderId, 10));
      if (srcIdx === -1) return;
      const [moved] = state.blocks.splice(srcIdx, 1);
      state.blocks.splice(destIdx, 0, moved);
    } else {
      return;
    }
    update();
  });

  function wireBlockDrag(el, b) {
    el.addEventListener("dragstart", (e) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/x-reorder", String(b.id));
      // Marked on the next frame so the drag image is captured without the faded style.
      requestAnimationFrame(() => el.classList.add("dragging"));
    });
    el.addEventListener("dragend", () => {
      el.classList.remove("dragging");
      clearDropSlot();
    });
  }

  // ---------- top bar wiring ----------

  // FTP and weight are rescaling knobs: %FTP and W/kg blocks keep their stored number
  // and simply mean different watts, so there is nothing to convert here.
  document.getElementById("ftp").addEventListener("input", (e) => {
    state.ftp = Math.max(1, parseInt(e.target.value, 10) || state.ftp);
    renderZoneKey();
    update();
  });
  document.getElementById("weight").addEventListener("input", (e) => {
    state.weight = Math.max(1, parseFloat(e.target.value) || state.weight);
    update();
  });

  // Switching units re-expresses every stored value so the workout itself is unchanged.
  document.getElementById("power-unit").addEventListener("change", (e) => {
    const next = e.target.value;
    if (next === state.unit) return;
    const conv = (v) => fromWatts(toWatts(v, state.unit), next);
    for (const b of state.blocks) {
      const targets = b.type === "repeat" ? b.children : [b];
      for (const t of targets) {
        if (t.power != null) t.power = conv(t.power);
        if (t.powerLow != null) t.powerLow = conv(t.powerLow);
        if (t.powerHigh != null) t.powerHigh = conv(t.powerHigh);
      }
    }
    state.unit = next;
    update();
  });
  document.getElementById("clear-all").addEventListener("click", () => {
    if (state.blocks.length && !confirm("Clear the whole workout?")) return;
    state.blocks = [];
    update();
  });

  function update() {
    renderTimeline();
    refresh();
  }

  // Redraws everything except the timeline, so inputs keep focus while typing.
  function refresh() {
    renderSummary();
    renderGraph();
    for (const b of state.blocks) {
      const card = timelineEl.querySelector(`[data-id="${b.id}"]`);
      if (!card) continue;
      const tss = card.querySelector(".block-tss");
      if (tss) tss.textContent = tssBadgeText(b);
      if (b.type !== "repeat") continue;
      const span = card.querySelector(".repeat-total");
      if (span) span.textContent = `≈ ${fmtDur(repeatTotal(b))} total`;
    }
  }

  function repeatTotal(b) {
    return b.children.reduce((s, c) => s + c.duration, 0) * b.reps;
  }

  window.addEventListener("resize", renderGraph);

  renderZoneKey();
  update();

  // ---------- ZWO export ----------

  function xmlEscape(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
  }

  function buildZWO() {
    const name = document.getElementById("wkt-name").value || "Workout";
    const ftp = state.ftp;
    const frac = (v) => (toWatts(v) / ftp).toFixed(3);
    const lines = [];
    for (const b of state.blocks) {
      if (b.type === "warmup") lines.push(`<Warmup Duration="${b.duration}" PowerLow="${frac(b.powerLow)}" PowerHigh="${frac(b.powerHigh)}"/>`);
      else if (b.type === "cooldown") lines.push(`<Cooldown Duration="${b.duration}" PowerLow="${frac(b.powerLow)}" PowerHigh="${frac(b.powerHigh)}"/>`);
      else if (b.type === "ramp") lines.push(`<Ramp Duration="${b.duration}" PowerLow="${frac(b.powerLow)}" PowerHigh="${frac(b.powerHigh)}"/>`);
      else if (b.type === "steady") lines.push(`<SteadyState Duration="${b.duration}" Power="${frac(b.power)}"/>`);
      else if (b.type === "freeride") lines.push(`<FreeRide Duration="${b.duration}"/>`);
      else if (b.type === "repeat") {
        if (b.children.length === 2 && b.children.every((c) => c.type === "steady")) {
          const [on, off] = b.children;
          lines.push(`<IntervalsT Repeat="${b.reps}" OnDuration="${on.duration}" OffDuration="${off.duration}" OnPower="${frac(on.power)}" OffPower="${frac(off.power)}"/>`);
        } else {
          for (let r = 0; r < b.reps; r++) {
            for (const c of b.children) {
              if (c.type === "steady") lines.push(`<SteadyState Duration="${c.duration}" Power="${frac(c.power)}"/>`);
              else lines.push(`<Ramp Duration="${c.duration}" PowerLow="${frac(c.powerLow)}" PowerHigh="${frac(c.powerHigh)}"/>`);
            }
          }
        }
      }
    }
    return `<?xml version="1.0" encoding="UTF-8"?>
<workout_file>
  <author>Workout Builder</author>
  <name>${xmlEscape(name)}</name>
  <description>Created in Workout Builder. FTP ${ftp}W.</description>
  <sportType>bike</sportType>
  <tags/>
  <workout>
    ${lines.join("\n    ")}
  </workout>
</workout_file>
`;
  }

  function download(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  document.getElementById("export-zwo").addEventListener("click", () => {
    if (!state.blocks.length) { alert("Add at least one block first."); return; }
    const name = (document.getElementById("wkt-name").value || "workout").replace(/[^\w\- ]+/g, "").trim() || "workout";
    download(name + ".zwo", new Blob([buildZWO()], { type: "application/xml" }));
  });

  // ---------- MRC export ----------
  // Text format (MINUTES PERCENT of FTP) read from the ELEMNT's `plans` folder.
  // Each step is written as a start and end point so ramps interpolate linearly.
  // MRC has no free-ride segment; free ride is written as 0% FTP.

  function buildMRC() {
    const name = document.getElementById("wkt-name").value || "Workout";
    const ftp = state.ftp;
    const pct = (w) => ((w / ftp) * 100).toFixed(1);
    const rows = [];
    let t = 0;
    for (const st of expandSteps(state.blocks)) {
      rows.push(`${(t / 60).toFixed(2)}\t${pct(st.low)}`);
      t += st.duration;
      rows.push(`${(t / 60).toFixed(2)}\t${pct(st.high)}`);
    }
    return [
      "[COURSE HEADER]",
      "VERSION = 2",
      "UNITS = ENGLISH",
      `DESCRIPTION = ${name}`,
      `FILE NAME = ${name}`,
      "MINUTES PERCENT",
      "[END COURSE HEADER]",
      "[COURSE DATA]",
      ...rows,
      "[END COURSE DATA]",
      "",
    ].join("\r\n");
  }

  document.getElementById("export-mrc").addEventListener("click", () => {
    if (!state.blocks.length) { alert("Add at least one block first."); return; }
    const name = (document.getElementById("wkt-name").value || "workout").replace(/[^\w\- ]+/g, "").trim() || "workout";
    download(name + ".mrc", new Blob([buildMRC()], { type: "text/plain" }));
  });

  // ---------- FIT export ----------
  // Minimal FIT binary encoder for workout / workout_step messages.
  // Reference layout: 12-byte header (no header CRC), record stream, 2-byte file CRC.

  const FIT_EPOCH_OFFSET = 631065600; // seconds between Unix epoch and FIT epoch (1989-12-31 UTC)

  const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
                     0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];

  function fitCrc16(bytes, crc = 0) {
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      let tmp = CRC_TABLE[crc & 0xf];
      crc = (crc >> 4) & 0x0fff;
      crc = crc ^ tmp ^ CRC_TABLE[b & 0xf];
      tmp = CRC_TABLE[crc & 0xf];
      crc = (crc >> 4) & 0x0fff;
      crc = crc ^ tmp ^ CRC_TABLE[(b >> 4) & 0xf];
    }
    return crc & 0xffff;
  }

  class ByteWriter {
    constructor() { this.chunks = []; this.length = 0; }
    push(arr) { this.chunks.push(arr); this.length += arr.length; }
    u8(v) { this.push(new Uint8Array([v & 0xff])); }
    u16(v) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v & 0xffff, true); this.push(b); }
    u32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); this.push(b); }
    str(s, len) {
      const b = new Uint8Array(len);
      const enc = new TextEncoder().encode(s || "");
      b.set(enc.subarray(0, len - 1));
      this.push(b);
    }
    toBytes() {
      const out = new Uint8Array(this.length);
      let off = 0;
      for (const c of this.chunks) { out.set(c, off); off += c.length; }
      return out;
    }
  }

  const STEP_NAME_LEN = 16;

  function defineMessage(w, localType, globalMesgNum, fields) {
    // record header: definition message, bit6 set
    w.u8(0x40 | (localType & 0x0f));
    w.u8(0); // reserved
    w.u8(0); // architecture: 0 = little endian
    w.u16(globalMesgNum);
    w.u8(fields.length);
    for (const f of fields) { w.u8(f.num); w.u8(f.size); w.u8(f.base); }
  }

  function dataHeader(w, localType) { w.u8(localType & 0x0f); }

  // FIT target_type enum values (wkt_step_target)
  const TARGET_OPEN = 2;
  const TARGET_POWER = 4;
  // FIT duration_type enum values (wkt_step_duration)
  const DURATION_TIME = 0;
  const DURATION_OPEN = 5;
  const DURATION_REPEAT_UNTIL_STEPS_CMPLT = 6;
  // intensity enum
  const INTENSITY = { active: 0, rest: 1, warmup: 2, cooldown: 3 };

  function powerTargetBytes(lowWatts, highWatts) {
    // FIT convention: values < 1000 = %FTP, values >= 1000 = watts + 1000 offset.
    return { low: Math.round(lowWatts) + 1000, high: Math.round(highWatts) + 1000 };
  }

  function buildFIT() {
    const name = document.getElementById("wkt-name").value || "Workout";

    // Flatten blocks -> FIT steps, tracking repeat loop points.
    const fitSteps = []; // {name, durationType, durationValue, targetType, targetValue, low, high, intensity}
    for (const b of state.blocks) {
      if (b.type === "repeat") {
        const loopStartIdx = fitSteps.length;
        b.children.forEach((c) => {
          const st = stepOf(c);
          const t = powerTargetBytes(st.low, st.high);
          fitSteps.push({
            name: c.label || (c.type === "ramp" ? "Ramp" : "Work"),
            durationType: DURATION_TIME,
            durationValue: Math.round(st.duration * 1000),
            targetType: TARGET_POWER,
            targetValue: 0,
            low: t.low, high: t.high,
            intensity: INTENSITY.active,
          });
        });
        fitSteps.push({
          name: "Repeat",
          durationType: DURATION_REPEAT_UNTIL_STEPS_CMPLT,
          durationValue: loopStartIdx, // message_index of first step to repeat from
          targetType: TARGET_OPEN,
          targetValue: b.reps, // number of times to execute the loop
          low: 0, high: 0,
          intensity: INTENSITY.active,
        });
      } else if (b.type === "freeride") {
        fitSteps.push({
          name: "Free Ride",
          durationType: DURATION_OPEN,
          durationValue: 0,
          targetType: TARGET_OPEN,
          targetValue: 0,
          low: 0, high: 0,
          intensity: INTENSITY.active,
        });
      } else {
        const st = stepOf(b);
        const t = powerTargetBytes(st.low, st.high);
        const intensity = b.type === "warmup" ? INTENSITY.warmup : b.type === "cooldown" ? INTENSITY.cooldown : INTENSITY.active;
        fitSteps.push({
          name: b.type === "warmup" ? "Warm Up" : b.type === "cooldown" ? "Cool Down" : b.type === "ramp" ? "Ramp" : "Steady",
          durationType: DURATION_TIME,
          durationValue: Math.round(st.duration * 1000),
          targetType: TARGET_POWER,
          targetValue: 0,
          low: t.low, high: t.high,
          intensity,
        });
      }
    }

    const records = new ByteWriter();

    // --- file_id (local type 0) ---
    defineMessage(records, 0, 0, [
      { num: 0, size: 1, base: 0x00 }, // type, enum
      { num: 1, size: 2, base: 0x84 }, // manufacturer, uint16
      { num: 2, size: 2, base: 0x84 }, // product, uint16
      { num: 3, size: 4, base: 0x8c }, // serial_number, uint32z
      { num: 4, size: 4, base: 0x86 }, // time_created, uint32
    ]);
    dataHeader(records, 0);
    records.u8(5); // type = workout
    records.u16(255); // manufacturer = development
    records.u16(0); // product
    records.u32(1); // serial_number
    records.u32(Math.floor(Date.now() / 1000) - FIT_EPOCH_OFFSET);

    // --- workout (local type 1) ---
    defineMessage(records, 1, 26, [
      { num: 4, size: 1, base: 0x00 },  // sport, enum
      { num: 5, size: 4, base: 0x8c },  // capabilities, uint32z
      { num: 6, size: 2, base: 0x84 },  // num_valid_steps, uint16
      { num: 8, size: STEP_NAME_LEN, base: 0x07 }, // wkt_name, string
    ]);
    dataHeader(records, 1);
    records.u8(2); // sport = cycling
    records.u32(0); // capabilities
    records.u16(fitSteps.length);
    records.str(name, STEP_NAME_LEN);

    // --- workout_step (local type 2), defined once, reused for every step ---
    defineMessage(records, 2, 27, [
      { num: 254, size: 2, base: 0x84 },            // message_index, uint16
      { num: 0, size: STEP_NAME_LEN, base: 0x07 },  // wkt_step_name, string
      { num: 1, size: 1, base: 0x00 },              // duration_type, enum
      { num: 2, size: 4, base: 0x86 },              // duration_value, uint32
      { num: 3, size: 1, base: 0x00 },              // target_type, enum
      { num: 4, size: 4, base: 0x86 },              // target_value, uint32
      { num: 5, size: 4, base: 0x86 },              // custom_target_value_low, uint32
      { num: 6, size: 4, base: 0x86 },              // custom_target_value_high, uint32
      { num: 7, size: 1, base: 0x00 },              // intensity, enum
    ]);
    fitSteps.forEach((st, idx) => {
      dataHeader(records, 2);
      records.u16(idx);
      records.str(st.name, STEP_NAME_LEN);
      records.u8(st.durationType);
      records.u32(st.durationValue);
      records.u8(st.targetType);
      records.u32(st.targetValue);
      records.u32(st.low);
      records.u32(st.high);
      records.u8(st.intensity);
    });

    const recordBytes = records.toBytes();

    // --- header (12 bytes, no header CRC) ---
    const header = new ByteWriter();
    header.u8(12); // header size
    header.u8(0x10); // protocol version 1.0
    header.u16(2158); // profile version (arbitrary plausible value)
    header.u32(recordBytes.length); // data size
    header.push(new TextEncoder().encode(".FIT"));
    const headerBytes = header.toBytes();

    const bodyCrc = fitCrc16(recordBytes, fitCrc16(headerBytes));
    const crcBytes = new Uint8Array(2);
    new DataView(crcBytes.buffer).setUint16(0, bodyCrc, true);

    const out = new Uint8Array(headerBytes.length + recordBytes.length + 2);
    out.set(headerBytes, 0);
    out.set(recordBytes, headerBytes.length);
    out.set(crcBytes, headerBytes.length + recordBytes.length);
    return out;
  }

  // ---------- FIT import ----------
  // Decodes workout (26) and workout_step (27) messages back into blocks.
  // Power targets: custom low/high (<1000 = %FTP, >=1000 = watts + 1000) or a zone number.
  // Steps with a non-time duration or a non-power target are imported as Free Ride.
  // A low/high range is a ramp in files from this app; from other tools it is a target
  // band (imported as steady at the midpoint) unless the step is named like a ramp.

  function parseFIT(buf) {
    const dv = new DataView(buf);
    const headerSize = dv.getUint8(0);
    const sig = String.fromCharCode(...new Uint8Array(buf, 8, 4));
    if (sig !== ".FIT") throw new Error("Not a FIT file.");
    const end = Math.min(headerSize + dv.getUint32(4, true), buf.byteLength);
    const defs = {};
    const msgs = [];
    let off = headerSize;
    while (off < end) {
      const h = dv.getUint8(off++);
      if (!(h & 0x80) && (h & 0x40)) {
        const little = dv.getUint8(off + 1) === 0;
        const global = dv.getUint16(off + 2, little);
        const n = dv.getUint8(off + 4);
        off += 5;
        const fields = [];
        for (let i = 0; i < n; i++, off += 3) {
          fields.push({ num: dv.getUint8(off), size: dv.getUint8(off + 1), base: dv.getUint8(off + 2) });
        }
        let devSize = 0;
        if (h & 0x20) {
          const nd = dv.getUint8(off++);
          for (let i = 0; i < nd; i++, off += 3) devSize += dv.getUint8(off + 1);
        }
        defs[h & 0x0f] = { little, global, fields, devSize };
        continue;
      }
      const def = defs[h & 0x80 ? (h >> 5) & 0x03 : h & 0x0f];
      if (!def) throw new Error("Corrupt FIT file (data before definition).");
      const m = { global: def.global };
      for (const f of def.fields) {
        m[f.num] = readFitField(dv, off, f, def.little);
        off += f.size;
      }
      off += def.devSize;
      msgs.push(m);
    }
    return msgs;
  }

  function readFitField(dv, off, f, little) {
    const bt = f.base & 0x1f;
    if (bt === 7) {
      const bytes = new Uint8Array(dv.buffer, off, f.size);
      const z = bytes.indexOf(0);
      return new TextDecoder().decode(z === -1 ? bytes : bytes.subarray(0, z));
    }
    // Returns null for FIT "invalid" sentinel values.
    if (f.size === 1) { const v = dv.getUint8(off); return v === 0xff ? null : v; }
    if (f.size === 2) { const v = dv.getUint16(off, little); return v === 0xffff ? null : v; }
    if (f.size === 4) { const v = dv.getUint32(off, little); return v === 0xffffffff ? null : v; }
    return null;
  }

  function fitPowerToWatts(v) {
    return v >= 1000 ? v - 1000 : Math.round((v / 100) * state.ftp);
  }

  function fitStepsToBlocks(steps, ownFile) {
    const out = []; // { stepIdx, block }
    const warnings = new Set();
    steps.forEach((st, idx) => {
      const durType = st[1] ?? DURATION_OPEN;
      if (durType === DURATION_REPEAT_UNTIL_STEPS_CMPLT) {
        const from = st[2] ?? 0;
        const reps = Math.max(1, st[4] ?? 1);
        const inner = [];
        while (out.length && out[out.length - 1].stepIdx >= from) inner.unshift(out.pop().block);
        const children = [];
        for (const b of inner) {
          if (b.type === "repeat") {
            warnings.add("Nested repeats were unrolled.");
            for (let r = 0; r < b.reps; r++) b.children.forEach((c) => children.push({ ...c, id: nextId() }));
          } else {
            children.push(toChild(b));
          }
        }
        if (children.length) out.push({ stepIdx: from, block: { id: nextId(), type: "repeat", reps, children } });
        return;
      }
      if (durType > DURATION_REPEAT_UNTIL_STEPS_CMPLT) {
        warnings.add("Conditional repeats (until time/distance/HR/power) were imported as a single pass.");
        return;
      }
      const name = st[0] || "";
      if (durType !== DURATION_TIME || st[3] !== TARGET_POWER) {
        if (durType !== DURATION_TIME && durType !== DURATION_OPEN) warnings.add("Steps with non-time durations were imported as 5-minute Free Ride.");
        if (st[3] !== TARGET_OPEN && st[3] !== TARGET_POWER && st[3] != null) warnings.add("Non-power targets (e.g. heart rate) were imported as Free Ride.");
        const duration = durType === DURATION_TIME ? Math.round((st[2] ?? 0) / 1000) : 300;
        out.push({ stepIdx: idx, block: { id: nextId(), type: "freeride", duration } });
        return;
      }
      const duration = Math.round((st[2] ?? 0) / 1000);
      let low, high;
      if (st[4]) {
        low = high = Math.round(((ZONE_MID_PCT[st[4]] ?? 100) / 100) * state.ftp);
      } else {
        low = fitPowerToWatts(st[5] ?? 0);
        high = fitPowerToWatts(st[6] ?? st[5] ?? 0);
      }
      const intensity = st[7];
      let block;
      if (intensity === INTENSITY.warmup) block = { type: "warmup", duration, powerLow: low, powerHigh: high };
      else if (intensity === INTENSITY.cooldown) block = { type: "cooldown", duration, powerLow: low, powerHigh: high };
      else if (low !== high && (ownFile || /ramp/i.test(name))) block = { type: "ramp", duration, powerLow: low, powerHigh: high };
      else block = { type: "steady", duration, power: Math.round((low + high) / 2) };
      block.id = nextId();
      if (name) block.label = name;
      out.push({ stepIdx: idx, block });
    });
    return { blocks: out.map((x) => x.block), warnings: [...warnings] };
  }

  function toChild(b) {
    const label = b.label;
    if (b.type === "steady") return { id: nextId(), type: "steady", duration: b.duration, power: b.power, label };
    if (b.type === "freeride") return { id: nextId(), type: "steady", duration: b.duration, power: 0, label };
    return { id: nextId(), type: "ramp", duration: b.duration, powerLow: b.powerLow, powerHigh: b.powerHigh, label };
  }

  async function importFITFile(file) {
    const msgs = parseFIT(await file.arrayBuffer());
    const steps = msgs.filter((m) => m.global === 27).sort((a, b) => (a[254] ?? 0) - (b[254] ?? 0));
    if (!steps.length) throw new Error("No workout steps found. Only structured workout .fit files can be imported, not recorded rides.");
    const fileId = msgs.find((m) => m.global === 0);
    // Matches the file_id written by buildFIT(): manufacturer = development, serial 1.
    const ownFile = !!fileId && fileId[1] === 255 && fileId[3] === 1;
    const { blocks, warnings } = fitStepsToBlocks(steps, ownFile);
    const wkt = msgs.find((m) => m.global === 26);
    return { blocks, warnings, name: (wkt && wkt[8]) || "" };
  }

  // ---------- ZWO import ----------
  // Zwift workout XML. Power attributes are fractions of FTP (1.0 = FTP).

  function attr(el, name) {
    for (const a of el.attributes) if (a.name.toLowerCase() === name.toLowerCase()) return a.value;
    return null;
  }

  async function importZWOFile(file) {
    const doc = new DOMParser().parseFromString(await file.text(), "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("Not valid XML.");
    const wk = doc.querySelector("workout");
    if (!wk) throw new Error("No <workout> section found — is this a Zwift .zwo file?");
    const warnings = new Set();
    const blocks = [];
    const W = (v, fallback) => {
      const f = parseFloat(v);
      return Math.round((Number.isFinite(f) ? f : fallback) * state.ftp);
    };
    const dur = (el, name = "Duration") => Math.max(1, Math.round(parseFloat(attr(el, name)) || 0));

    for (const el of wk.children) {
      const tag = el.tagName.toLowerCase();
      const low = attr(el, "PowerLow") ?? attr(el, "Power");
      const high = attr(el, "PowerHigh") ?? attr(el, "Power");
      if (tag === "warmup" || tag === "cooldown" || tag === "ramp") {
        blocks.push({ id: nextId(), type: tag, duration: dur(el), powerLow: W(low, 0.5), powerHigh: W(high, 0.75) });
      } else if (tag === "steadystate") {
        blocks.push({ id: nextId(), type: "steady", duration: dur(el), power: W(attr(el, "Power"), 0.6) });
      } else if (tag === "freeride") {
        blocks.push({ id: nextId(), type: "freeride", duration: dur(el) });
      } else if (tag === "maxeffort") {
        warnings.add("<MaxEffort> blocks were imported as Free Ride.");
        blocks.push({ id: nextId(), type: "freeride", duration: dur(el) });
      } else if (tag === "intervalst") {
        const reps = Math.max(1, parseInt(attr(el, "Repeat"), 10) || 1);
        blocks.push({
          id: nextId(), type: "repeat", reps,
          children: [
            { id: nextId(), type: "steady", duration: dur(el, "OnDuration"), power: W(attr(el, "OnPower"), 1), label: "Work" },
            { id: nextId(), type: "steady", duration: dur(el, "OffDuration"), power: W(attr(el, "OffPower"), 0.5), label: "Rest" },
          ],
        });
      } else if (tag !== "textevent") {
        warnings.add(`Unsupported <${el.tagName}> blocks were skipped.`);
      }
    }
    if (!blocks.length) throw new Error("No usable workout blocks found.");
    const nameEl = doc.querySelector("workout_file > name");
    return { blocks, warnings: [...warnings], name: (nameEl && nameEl.textContent.trim()) || "" };
  }

  // ---------- MRC / ERG import ----------
  // Text courses: a header declaring MINUTES PERCENT (or WATTS) and a polyline of
  // time/intensity points. Each pair of points with a non-zero time gap is one step;
  // equal endpoints are steady, differing endpoints a ramp, and 0% is Free Ride.

  async function importMRCFile(file) {
    const text = await file.text();
    const lines = text.split(/\r?\n/);
    let inData = false, watts = false, name = "";
    const pts = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const upper = line.toUpperCase();
      if (upper.startsWith("[COURSE DATA]")) { inData = true; continue; }
      if (upper.startsWith("[END COURSE DATA]")) { inData = false; continue; }
      if (!inData) {
        if (/^MINUTES\s+WATTS/i.test(line)) watts = true;
        const m = line.match(/^(?:DESCRIPTION|FILE NAME)\s*=\s*(.+)$/i);
        if (m && !name) name = m[1].trim();
        continue;
      }
      const m = line.match(/^(-?[\d.]+)\s+(-?[\d.]+)/);
      if (m) pts.push({ t: parseFloat(m[1]) * 60, v: parseFloat(m[2]) });
    }
    if (pts.length < 2) throw new Error("No course data found — is this an .mrc/.erg course file?");

    const toW = (v) => (watts ? Math.round(v) : Math.round((v / 100) * state.ftp));
    const blocks = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const duration = Math.round(pts[i + 1].t - pts[i].t);
      if (duration <= 0) continue; // instantaneous step change between segments
      const lo = toW(pts[i].v), hi = toW(pts[i + 1].v);
      if (lo === 0 && hi === 0) blocks.push({ id: nextId(), type: "freeride", duration });
      else if (lo === hi) blocks.push({ id: nextId(), type: "steady", duration, power: lo });
      else blocks.push({ id: nextId(), type: "ramp", duration, powerLow: lo, powerHigh: hi });
    }
    if (!blocks.length) throw new Error("Course data has no steps with a duration.");
    const warnings = [];
    if (!watts) warnings.push(`Percentages were read against the FTP set here (${state.ftp}W).`);
    warnings.push("MRC/ERG courses are a flat power curve, so repeats were imported as individual blocks.");
    return { blocks, warnings, name };
  }

  // ---------- import entry point ----------
  // Importers return blocks in absolute watts; convert them into the workout's unit.

  function blocksToUnit(blocks) {
    for (const b of blocks) {
      for (const t of b.type === "repeat" ? b.children : [b]) {
        if (t.power != null) t.power = fromWatts(t.power);
        if (t.powerLow != null) t.powerLow = fromWatts(t.powerLow);
        if (t.powerHigh != null) t.powerHigh = fromWatts(t.powerHigh);
      }
    }
    return blocks;
  }

  const IMPORTERS = { fit: importFITFile, zwo: importZWOFile, mrc: importMRCFile, erg: importMRCFile };

  // The control is a <label for="import-file">, so the picker opens without JS;
  // this only handles the file once one is chosen.
  const importInput = document.getElementById("import-file");
  importInput.addEventListener("change", async () => {
    const file = importInput.files[0];
    importInput.value = "";
    if (!file) return;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    try {
      const importer = IMPORTERS[ext];
      if (!importer) throw new Error(`Unsupported file type ".${ext}". Use .fit, .zwo, .mrc or .erg.`);
      const { blocks, warnings, name } = await importer(file);
      if (state.blocks.length && !confirm("Replace the current workout with the imported one?")) return;
      state.blocks = blocksToUnit(blocks);
      document.getElementById("wkt-name").value =
        (name || file.name.replace(/\.[^.]+$/, "")).slice(0, 15);
      update();
      if (warnings.length) alert("Imported with changes:\n- " + warnings.join("\n- "));
    } catch (err) {
      alert("Could not import " + file.name + ": " + err.message);
    }
  });

  // ---------- workout library ----------
  // Entries come from workouts.js (window.WORKOUT_LIBRARY), loaded by a script tag
  // rather than fetch() so the menu also works when index.html is opened from disk.
  // Entry: { name, category, description, blocks }, with powers in %FTP (or entry.unit)
  // and blocks shaped like state.blocks but without ids, or a function of FTP returning them.

  const LIBRARY = window.WORKOUT_LIBRARY || [];
  const libraryEl = document.getElementById("library");
  const librarySearch = document.getElementById("library-search");
  const libraryFilters = document.getElementById("library-filters");
  const librarySort = document.getElementById("library-sort");
  const libraryList = document.getElementById("library-list");

  // Filter buttons, matched on the start of an entry's category. Apart from All, each
  // category belongs to exactly one button.
  const LIBRARY_FILTERS = [
    { label: "All", categories: [""] },
    { label: "Warm-ups", categories: ["Warm Up"] },
    { label: "Recovery", categories: ["Endurance – Recovery"] },
    { label: "Endurance", categories: ["Endurance – Zone 2", "Endurance – LT1"] },
    { label: "Tempo & Sweet Spot", categories: ["Middle Intensity – Tempo", "Middle Intensity – Sweet Spot"] },
    { label: "Threshold", categories: ["Middle Intensity – Threshold"] },
    { label: "VO2 Max", categories: ["VO2"] },
    { label: "Sprints & Anaerobic", categories: ["Anaerobic"] },
    { label: "Tests", categories: ["Test"] },
  ];
  let libraryFilter = LIBRARY_FILTERS[0];

  // Fresh, editable blocks in the workout's current unit.
  function libraryBlocks(entry) {
    const copy = (b) => {
      const out = { ...b, id: nextId() };
      for (const key of ["power", "powerLow", "powerHigh"]) if (b[key] != null) out[key] = fromWatts(toWatts(b[key], entry.unit || "pct"));
      if (b.children) out.children = b.children.map(copy);
      return out;
    };
    const blocks = typeof entry.blocks === "function" ? entry.blocks(state.ftp) : entry.blocks;
    return blocks.map(copy);
  }

  function previewSVG(blocks) {
    const steps = expandSteps(blocks);
    const total = steps.reduce((sum, st) => sum + st.duration, 0) || 1;
    const top = Math.max(state.ftp * 1.3, ...steps.map((st) => Math.max(st.low, st.high)));
    const y = (watts) => (100 - (watts / top) * 100).toFixed(2);
    let t = 0;
    const shapes = steps.map((st) => {
      const x0 = ((t / total) * 100).toFixed(3);
      t += st.duration;
      const x1 = ((t / total) * 100).toFixed(3);
      const color = zoneColor[zoneOf(pctOfFtp((st.low + st.high) / 2))];
      return `<polygon points="${x0},100 ${x0},${y(st.low)} ${x1},${y(st.high)} ${x1},100" fill="${color}"/>`;
    });
    const ftpY = y(state.ftp);
    return `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${shapes.join("")}
      <line x1="0" x2="100" y1="${ftpY}" y2="${ftpY}" class="library-ftp"/></svg>`;
  }

  function renderLibrary() {
    const query = librarySearch.value.trim().toLowerCase();
    const items = LIBRARY
      .filter((e) => libraryFilter.categories.some((c) => (e.category || "").startsWith(c)))
      .filter((e) => `${e.name} ${e.category || ""} ${e.description || ""}`.toLowerCase().includes(query))
      .map((entry) => {
        const blocks = libraryBlocks(entry);
        return { entry, blocks, duration: totalDuration(blocks), tss: estimateTSS(blocks, state.ftp).tss };
      });
    const key = librarySort.value;
    const isTest = (item) => item.entry.category === "Test";
    items.sort((a, b) => isTest(a) - isTest(b) || // tests go last in every sort order
      (key === "name" ? a.entry.name.localeCompare(b.entry.name) : a[key] - b[key]));

    libraryList.innerHTML = "";
    if (!items.length) {
      libraryList.textContent = LIBRARY.length ? "No workouts match." : "The library is empty.";
      return;
    }
    for (const { entry, blocks, duration, tss } of items) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "library-card";
      card.innerHTML = `${previewSVG(blocks)}
        <strong>${xmlEscape(entry.name)}</strong>
        <span class="library-stats">${entry.openEnded ? "Up to " : ""}${fmtHM(duration)} · TSS ${Math.round(tss)}</span>
        ${entry.description ? `<span class="library-desc">${xmlEscape(entry.description)}</span>` : ""}`;
      card.addEventListener("click", () => loadFromLibrary(entry));
      libraryList.appendChild(card);
    }
  }

  function loadFromLibrary(entry) {
    if (state.blocks.length && !confirm(`Replace the current workout with "${entry.name}"?`)) return;
    state.blocks = libraryBlocks(entry);
    // Full name, past the input's maxlength: some library names only differ after
    // 15 characters. The .fit writer truncates to its own field size.
    document.getElementById("wkt-name").value = entry.name;
    closeLibrary();
    update();
  }

  for (const filter of LIBRARY_FILTERS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = filter.label;
    btn.setAttribute("aria-pressed", String(filter === libraryFilter));
    btn.addEventListener("click", () => {
      libraryFilter = filter;
      for (const other of libraryFilters.children) other.setAttribute("aria-pressed", String(other === btn));
      renderLibrary();
      libraryList.scrollTop = 0;
    });
    libraryFilters.appendChild(btn);
  }

  // The window grows out of the button that opened it and shrinks back into it, so
  // it reads as coming from somewhere. The motion itself is CSS, keyed on .open.
  function openLibrary(source) {
    renderLibrary(); // previews and TSS follow the current FTP and weight
    libraryEl.showModal();
    const from = source.getBoundingClientRect();
    const x = from.left + from.width / 2 - libraryEl.offsetLeft;
    const y = from.top + from.height / 2 - libraryEl.offsetTop;
    libraryEl.style.transformOrigin = `${x}px ${y}px`;
    libraryEl.getBoundingClientRect(); // commit the start state so the transition runs
    libraryEl.classList.add("open");
  }

  async function closeLibrary() {
    if (!libraryEl.classList.contains("open")) return;
    libraryEl.classList.remove("open");
    await Promise.allSettled(libraryEl.getAnimations().map((a) => a.finished));
    libraryEl.close();
  }

  librarySearch.addEventListener("input", renderLibrary);
  librarySort.addEventListener("change", renderLibrary);
  document.getElementById("open-library").addEventListener("click", (e) => openLibrary(e.currentTarget));
  document.getElementById("close-library").addEventListener("click", closeLibrary);
  libraryEl.addEventListener("click", (e) => { if (e.target === libraryEl) closeLibrary(); });
  libraryEl.addEventListener("cancel", (e) => { e.preventDefault(); closeLibrary(); }); // Esc
  libraryEl.addEventListener("close", () => libraryEl.classList.remove("open")); // if the browser forces it shut

  document.getElementById("export-fit").addEventListener("click", () => {
    if (!state.blocks.length) { alert("Add at least one block first."); return; }
    const name = (document.getElementById("wkt-name").value || "workout").replace(/[^\w\- ]+/g, "").trim() || "workout";
    const bytes = buildFIT();
    download(name + ".fit", new Blob([bytes], { type: "application/octet-stream" }));
  });
})();
