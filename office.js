/* NEXUS virtual office: a live canvas simulation.
   Employees sit at desks and use their computers while working, run to their seats when work starts,
   walk between rooms, and stop to talk to each other (speech bubbles use their real roles and tasks).
   app.js calls NexusOffice.mount(canvas, people, onSelect) whenever the Office page renders. */
(function () {
  "use strict";
  const W = 1000, H = 600, HALL_Y = 296;
  const SPRITES = ["dev", "bun", "phones", "glasses"];
  const ROWS = { down: 0, up: 1, left: 2, right: 3 };
  const STATUS_COLOR = { working: "#3b82f6", online: "#22d39a", idle: "#f2a93b", paused: "#9aa5b8" };
  const STATUS_LABEL = { working: "Working", online: "Online", idle: "Away", paused: "Offline" };
  const C = { floor: "#262c40", floor2: "#2b3248", wall: "#5b64a0", wallDark: "#3b4170", wood: "#d9a468", woodDark: "#a9743f", woodLight: "#ecc08a", chair: "#1d2133", chairHi: "#33395a", hall: "#1b2132", ink: "#0d1020" };

  const img = {};
  SPRITES.forEach(n => { const i = new Image(); i.src = `/sprites/office-${n}.png`; img[n] = i; });

  /* ---------- Layout ---------- */
  const ROOMS = {
    dev: { name: "Development", dept: ["Development"], x: 10, y: 30, w: 230, h: 230, accent: "#60a5fa", doorSide: "bottom" },
    research: { name: "Research", dept: ["Research"], x: 255, y: 30, w: 230, h: 230, accent: "#38bdf8", doorSide: "bottom" },
    qa: { name: "QA Lab", dept: ["Quality Assurance"], x: 500, y: 30, w: 230, h: 230, accent: "#818cf8", doorSide: "bottom" },
    design: { name: "Design Studio", dept: ["Design"], x: 745, y: 30, w: 245, h: 230, accent: "#a78bfa", doorSide: "bottom" },
    ops: { name: "Operations", dept: ["Operations", "Marketing"], x: 10, y: 330, w: 380, h: 260, accent: "#34d399", doorSide: "top" }
  };
  const ZONES = { hall: {}, lounge: { in: [700, 415], out: [700, HALL_Y] } };
  for (const [id, r] of Object.entries(ROOMS)) {
    r.id = id; r.cx = r.x + r.w / 2;
    ZONES[id] = r.doorSide === "bottom" ? { in: [r.cx, r.y + r.h - 14], out: [r.cx, HALL_Y] } : { in: [r.cx, r.y + 22], out: [r.cx, HALL_Y] };
    r.stand = r.doorSide === "bottom" ? [[r.cx - 30, r.y + r.h - 34], [r.cx + 30, r.y + r.h - 34]] : [[r.cx - 30, r.y + 40], [r.cx + 30, r.y + 40]];
  }
  const LOUNGE_SPOTS = [[600, 410], [780, 410], [880, 410], [780, 505], [900, 505], [470, 470], [560, 470], [650, 540], [940, 560], [440, 540]];

  const seats = [];
  function gridSeats(room, dxs, dys) {
    for (const dy of dys) for (const dx of dxs) {
      const desk = { x: room.x + dx, y: room.y + dy, w: 70, h: 30 };
      const sx = desk.x + 35, sy = desk.y + 48;
      seats.push({ id: `${room.id}-${seats.length}`, room: room.id, x: sx, y: sy, face: "up", via: [[room.cx, sy]], desk, screen: { x: desk.x + 23, y: desk.y - 14, w: 24, h: 16 } });
    }
  }
  gridSeats(ROOMS.dev, [25, 135], [55, 135]);
  gridSeats(ROOMS.qa, [25, 135], [80, 150]);
  gridSeats(ROOMS.design, [30, 145], [60, 140]);
  gridSeats(ROOMS.ops, [60, 250], [45, 115, 185]);
  (function researchSeats() {
    const r = ROOMS.research, X = r.x, Y = r.y, a = [X + 115, Y + 185];
    const L = [X + 22, Y + 185], R = [X + 208, Y + 185];
    const add = (sx, sy, face, via, screen) => seats.push({ id: `research-${seats.length}`, room: "research", x: sx, y: sy, face, via, table: true, screen });
    add(X + 85, Y + 82, "down", [a, L, [X + 22, Y + 66], [X + 85, Y + 66]], { x: X + 77, y: Y + 98, w: 16, h: 10 });
    add(X + 145, Y + 82, "down", [a, L, [X + 22, Y + 66], [X + 145, Y + 66]], { x: X + 137, y: Y + 98, w: 16, h: 10 });
    add(X + 85, Y + 152, "up", [a, [X + 85, Y + 185]], { x: X + 77, y: Y + 128, w: 16, h: 10 });
    add(X + 145, Y + 152, "up", [a, [X + 145, Y + 185]], { x: X + 137, y: Y + 128, w: 16, h: 10 });
    add(X + 45, Y + 115, "right", [a, L, [X + 22, Y + 115]], { x: X + 62, y: Y + 108, w: 10, h: 16 });
    add(X + 185, Y + 115, "left", [a, R, [X + 208, Y + 115]], { x: X + 168, y: Y + 108, w: 10, h: 16 });
  })();
  const SOFA = [0, 1, 2].map(i => ({ id: `sofa-${i}`, room: "lounge", x: 465 + i * 36, y: 380, face: "down", via: [[465 + i * 36, 415]], sofa: true }));
  const homeSeats = () => seats; // desk/table seats only (sofa seats are shared and never "owned")

  /* ---------- Helpers ---------- */
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const short = (s, n = 26) => (String(s || "").length > n ? String(s).slice(0, n - 1).trim() + "…" : String(s || ""));
  const roomFor = dept => Object.values(ROOMS).find(r => r.dept.includes(dept)) || ROOMS.ops;

  /* ---------- Simulation state (survives re-renders of the page) ---------- */
  const actors = new Map();
  let cvs = null, ctx = null, scale = 1, staticLayer = null, raf = 0, last = 0, clock = 0, onSelect = null, hoverId = null, seatKey = "";
  const sofaTaken = new Map(); // sofa seat id -> actor id

  function layoutSeats(list) {
    // Everyone gets a home desk in their department's room; overflow hot-desks anywhere that is free.
    const taken = new Set(), assign = new Map();
    const sorted = list.slice().sort((a, b) => Number(a.id) - Number(b.id));
    for (const p of sorted) { const room = roomFor(p.department); const s = homeSeats().find(x => x.room === room.id && !taken.has(x.id)); if (s) { taken.add(s.id); assign.set(p.id, s); } }
    for (const p of sorted) if (!assign.has(p.id)) { const s = homeSeats().find(x => !taken.has(x.id)); if (s) { taken.add(s.id); assign.set(p.id, s); } }
    return assign;
  }

  function sync(people) {
    const ids = new Set(people.map(p => p.id)), firstLoad = actors.size === 0;
    for (const id of [...actors.keys()]) if (!ids.has(id)) { const a = actors.get(id); if (a.convo) endConvo(a); for (const [k, v] of sofaTaken) if (v === id) sofaTaken.delete(k); actors.delete(id); }
    const key = people.map(p => `${p.id}:${p.department}`).join("|");
    const assign = layoutSeats(people);
    for (const p of people) {
      let a = actors.get(p.id);
      if (!a) {
        a = { id: p.id, x: 20, y: HALL_Y, dir: "right", zone: "hall", seat: null, path: [], state: "idle", timer: rand(1, 4), run: false, convo: null, bubble: null, target: null, phase: Math.random() * 6 };
        actors.set(p.id, a);
        a.fresh = true; // walks in from the entrance
      }
      const changedStatus = a.status && a.status !== p.status;
      Object.assign(a, { name: p.name, role: p.role, department: p.department, status: p.status, sprite: p.sprite || SPRITES[Math.abs(Number(p.id) || 0) % 4], tasks: p.tasks || [] });
      a.home = assign.get(p.id) || null;
      if (changedStatus) { a.timer = 0; if (a.status === "working") { a.urgent = true; } }
    }
    seatKey = key;
    // First paint: working employees are already seated at their desks.
    for (const a of actors.values()) if (a.fresh) {
      a.fresh = false;
      if (!firstLoad) continue; // employees added later walk in through the hallway
      if (a.status === "working" && a.home && !a.placed) { placeAt(a, a.home); }
      else if (a.status !== "working") { const spot = pick(LOUNGE_SPOTS); a.x = spot[0]; a.y = spot[1]; a.zone = "lounge"; }
      a.placed = true;
    }
  }

  function placeAt(a, seat) { a.x = seat.x; a.y = seat.y; a.seat = seat; a.zone = seat.room; a.dir = seat.face; a.state = "seated"; a.path = []; }

  /* ---------- Movement ---------- */
  function buildPath(a, t) {
    const pts = [];
    if (a.seat) a.seat.via.slice().reverse().forEach(p => pts.push(p));
    if (a.zone !== t.zone) {
      if (a.zone !== "hall") pts.push(ZONES[a.zone].in, ZONES[a.zone].out);
      if (t.zone !== "hall") pts.push(ZONES[t.zone].out, ZONES[t.zone].in);
    }
    (t.via || []).forEach(p => pts.push(p));
    pts.push([t.x, t.y]);
    return pts;
  }
  function go(a, t, run) {
    if (a.seat && a.seat.sofa) sofaTaken.delete(a.seat.id);
    a.path = buildPath(a, t); a.target = t; a.run = !!run; a.state = "walking";
    if (a.seat) { a.zoneAfterSeat = true; }
    a.seat = null;
  }
  function stepMove(a, dt) {
    const p = a.path[0];
    if (!p) return arrive(a);
    const dx = p[0] - a.x, dy = p[1] - a.y, d = Math.hypot(dx, dy), speed = (a.run ? 165 : 72) * dt;
    if (d <= speed) { a.x = p[0]; a.y = p[1]; a.path.shift(); if (!a.path.length) arrive(a); }
    else { a.x += dx / d * speed; a.y += dy / d * speed; if (Math.abs(dx) > Math.abs(dy) * 0.8) a.dir = dx < 0 ? "left" : "right"; else a.dir = dy < 0 ? "up" : "down"; }
  }
  function arrive(a) {
    const t = a.target; a.run = false; a.path = [];
    if (!t) { a.state = "idle"; return; }
    a.zone = t.zone;
    if (t.seat) { a.seat = t.seat; a.dir = t.seat.face; a.state = "seated"; a.timer = rand(8, 16); if (t.seat.sofa) sofaTaken.set(t.seat.id, a.id); }
    else { a.state = "idle"; a.timer = rand(4, 10); }
    if (t.face) a.dir = t.face;
    a.target = null;
    if (a.convo && a.convo.role === "init" && a.convo.phase === "approach") beginTalk(a.convo.partner, a);
  }
  const seatTarget = seat => ({ zone: seat.room, x: seat.x, y: seat.y, via: seat.via, seat });
  const spotTarget = (zone, x, y) => ({ zone, x, y, via: [] });

  /* ---------- Conversations ---------- */
  function script(a, b) {
    const ta = a.tasks[0], tb = b.tasks[0];
    const hello = pick([`Hey ${b.name}! Got a minute?`, `Hi ${b.name}, how's it going?`, `${b.name}! Quick sync?`, `Morning, ${b.name}!`]);
    const reply = tb ? pick([`Sure! I'm on "${short(tb)}".`, `Busy with "${short(tb)}", what's up?`]) : pick(["Sure, things are calm.", "Yep, I'm free. What's up?"]);
    const ask = ta ? pick([`I'm working on "${short(ta)}".`, `Can you review "${short(ta)}" later?`]) : pick([`As ${a.role}, I can help you out.`, "Anything I can take off your plate?"]);
    const close = pick(["Sounds good, let's sync later.", "Perfect, thanks!", "Great, I'll ping you.", "Deal. Back to it!"]);
    return [{ who: a, text: hello }, { who: b, text: reply }, { who: a, text: ask }, { who: b, text: close }];
  }
  function startTalk(a) {
    const pool = [...actors.values()].filter(b => b !== a && b.status !== "paused" && !b.convo && (b.state === "seated" || b.state === "idle"));
    if (!pool.length) return false;
    pool.sort((x, y) => dist(a, x) - dist(a, y));
    const b = Math.random() < .6 ? pool[0] : pick(pool);
    a.convo = { partner: b, role: "init", phase: "approach" };
    b.convo = { partner: a, role: "resp", phase: "wait" };
    const side = a.x < b.x ? -1 : 1;
    const base = b.seat ? { zone: b.zone, x: b.x + side * 32, y: b.y + 4, via: b.seat.via.slice() } : { zone: b.zone, x: b.x + side * 30, y: b.y, via: [] };
    base.face = side < 0 ? "right" : "left";
    go(a, base, Math.random() < .3);
    return true;
  }
  function beginTalk(b, a) {
    const lines = script(a, b);
    const faceA = a.x < b.x ? "right" : "left";
    a.dir = faceA; if (!b.seat) b.dir = faceA === "right" ? "left" : "right";
    a.convo.phase = "talk"; b.convo.phase = "talk";
    a.convo.lines = lines; a.convo.i = 0; a.convo.t = 0; a.state = "talking";
    if (!b.seat) b.state = "talking";
  }
  function endConvo(a) {
    const b = a.convo && a.convo.partner;
    for (const x of [a, b]) if (x) { x.convo = null; x.bubble = null; if (x.state === "talking") x.state = x.seat ? "seated" : "idle"; x.timer = rand(3, 8); if (x.seat) x.dir = x.seat.face; }
  }
  function tickConvo(a, dt) {
    const c = a.convo; if (!c || c.role !== "init") return;
    if (c.phase === "approach") { c.guard = (c.guard || 0) + dt; if (c.guard > 40 || c.partner.status === "paused") endConvo(a); return; }
    c.t += dt;
    const line = c.lines[c.i];
    if (!line) { endConvo(a); return; }
    line.who.bubble = { text: line.text, until: clock + 3 };
    const other = line.who === a ? c.partner : a; other.bubble = null;
    if (c.t > 3.1) { c.t = 0; c.i += 1; line.who.bubble = null; }
  }

  /* ---------- Behaviour ---------- */
  function decide(a) {
    const st = a.status, urgent = a.urgent; a.urgent = false; a.timer = rand(5, 10);
    if (st === "paused") {
      const free = SOFA.find(s => !sofaTaken.has(s.id));
      if (a.seat && a.seat.sofa) return;
      return free ? (sofaTaken.set(free.id, a.id), go(a, seatTarget(free), false)) : go(a, spotTarget("lounge", ...pick(LOUNGE_SPOTS)), false);
    }
    if (st === "working") {
      if (a.home && a.seat !== a.home) return go(a, seatTarget(a.home), urgent || Math.random() < .5); // run to the desk
      if (!a.home) return go(a, spotTarget(roomFor(a.department).id, ...pick(roomFor(a.department).stand)), true);
      a.timer = rand(22, 50);
      if (Math.random() < .35) startTalk(a);
      return;
    }
    if (st === "idle") {
      const r = Math.random();
      if (r < .45) { const free = SOFA.find(s => !sofaTaken.has(s.id)); if (free) { sofaTaken.set(free.id, a.id); return go(a, seatTarget(free), false); } }
      if (r < .7) return void (startTalk(a) || go(a, spotTarget("lounge", ...pick(LOUNGE_SPOTS)), false));
      return go(a, spotTarget("lounge", ...pick(LOUNGE_SPOTS)), Math.random() < .15);
    }
    const r = Math.random();                                   // online: roam, chat, take short breaks
    if (r < .25 && a.home) return go(a, seatTarget(a.home), Math.random() < .2);
    if (r < .45) return go(a, spotTarget("lounge", ...pick(LOUNGE_SPOTS)), Math.random() < .25);
    if (r < .75) return void (startTalk(a) || go(a, spotTarget("hall", rand(40, 960), rand(284, 308)), false));
    if (r < .9) { const room = pick(Object.values(ROOMS)); return go(a, spotTarget(room.id, ...pick(room.stand)), Math.random() < .25); }
    return go(a, spotTarget("hall", rand(40, 960), rand(284, 308)), Math.random() < .3);
  }
  function think(a, dt) {
    if (a.convo) { tickConvo(a, dt); if (a.convo && a.state === "walking") stepMove(a, dt); return; }
    if (a.state === "walking") { stepMove(a, dt); return; }
    if (a.huddlePending) { a.huddleDelay -= dt; if (a.huddleDelay <= 0) { a.huddlePending = false; if (!a.convo) startTalk(a); } }
    a.timer -= dt;
    const mustSit = a.status === "working" && a.home && a.seat !== a.home;
    if (a.timer <= 0 || mustSit || a.urgent) decide(a);
  }

  /* ---------- Drawing ---------- */
  const R = (c, x, y, w, h, col) => { c.fillStyle = col; c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
  function plant(c, x, y) { R(c, x - 7, y + 4, 14, 11, "#c9c5d8"); R(c, x - 7, y + 4, 14, 2, "#e4e1ee"); R(c, x - 2, y - 8, 4, 12, "#2f8f4e"); R(c, x - 9, y - 4, 8, 5, "#3fb868"); R(c, x + 1, y - 7, 9, 5, "#49c775"); R(c, x - 6, y - 12, 7, 5, "#49c775"); R(c, x + 2, y - 13, 6, 5, "#3fb868"); }
  function desk(c, d) {
    R(c, d.x + 3, d.y + d.h, d.w, 5, "#0007"); R(c, d.x, d.y, d.w, d.h, C.woodDark); R(c, d.x, d.y, d.w, d.h - 3, C.wood); R(c, d.x, d.y, d.w, 2, C.woodLight);
    R(c, d.x + 3, d.y + d.h, 3, 5, "#6b4a2a"); R(c, d.x + d.w - 6, d.y + d.h, 3, 5, "#6b4a2a");
    R(c, d.x + 22, d.y + 14, 26, 6, "#e9d9bd"); R(c, d.x + 56, d.y + 8, 7, 8, "#f4efe2"); R(c, d.x + 6, d.y + 10, 8, 8, "#3a3f55");
  }
  function monitor(c, s, lit, t) {
    R(c, s.x - 2, s.y - 2, s.w + 4, s.h + 4, "#10131f"); R(c, s.x, s.y, s.w, s.h, lit ? "#12304f" : "#171b2b");
    if (lit) {
      for (let i = 0; i < 4; i++) { const w = 5 + ((Math.floor(t * 3) * 7 + i * 11) % (s.w - 8)); R(c, s.x + 2, s.y + 2 + i * Math.max(2, (s.h - 4) / 4), Math.min(w, s.w - 4), 1.5, i % 2 ? "#7dd3fc" : "#86efac"); }
      c.fillStyle = "#38bdf822"; c.fillRect(s.x - 5, s.y - 5, s.w + 10, s.h + 14);
    }
    if (s.w > s.h) { R(c, s.x + s.w / 2 - 3, s.y + s.h + 2, 6, 3, "#2a3050"); }
  }
  function chairShape(c, x, y, face) {
    R(c, x - 8, y - 6, 16, 14, C.chair); R(c, x - 8, y - 6, 16, 2, C.chairHi);
    if (face === "up") R(c, x - 9, y + 5, 18, 5, C.chair); else if (face === "down") R(c, x - 9, y - 11, 18, 5, C.chair);
    else if (face === "right") R(c, x - 12, y - 8, 5, 16, C.chair); else R(c, x + 7, y - 8, 5, 16, C.chair);
  }
  function drawRoom(c, r) {
    R(c, r.x - 6, r.y - 6, r.w + 12, r.h + 12, C.wallDark); R(c, r.x - 4, r.y - 4, r.w + 8, r.h + 8, C.wall); R(c, r.x, r.y, r.w, r.h, C.floor);
    for (let y = r.y; y < r.y + r.h; y += 20) for (let x = r.x; x < r.x + r.w; x += 20) if (((x - r.x) / 20 + (y - r.y) / 20) % 2 === 0) R(c, x, y, Math.min(20, r.x + r.w - x), Math.min(20, r.y + r.h - y), C.floor2);
    R(c, r.x, r.y, r.w, 34, "#1c2133"); R(c, r.x, r.y + 34, r.w, 2, "#0006");
    // doorway
    const dx = r.cx - 23;
    if (r.doorSide === "bottom") { R(c, dx, r.y + r.h - 6, 46, 14, C.hall); R(c, dx - 5, r.y + r.h - 8, 5, 16, "#7a86d0"); R(c, dx + 46, r.y + r.h - 8, 5, 16, "#7a86d0"); R(c, dx, r.y + r.h + 2, 46, 3, "#3b82f6"); }
    else { R(c, dx, r.y - 8, 46, 14, C.hall); R(c, dx - 5, r.y - 8, 5, 16, "#7a86d0"); R(c, dx + 46, r.y - 8, 5, 16, "#7a86d0"); R(c, dx, r.y - 6, 46, 3, "#3b82f6"); }
    // plate
    c.font = '700 12px "Space Grotesk", "DM Sans", sans-serif'; const tw = c.measureText(r.name).width + 38, px = r.cx - tw / 2, py = r.y - 17;
    R(c, px, py, tw, 24, "#242a4e"); R(c, px, py, tw, 2, "#6872c0"); R(c, px + 9, py + 8, 8, 8, r.accent);
    c.fillStyle = "#e8edfb"; c.textBaseline = "middle"; c.fillText(r.name, px + 24, py + 13);
  }
  function drawRoomDecor(c) {
    const D = ROOMS.dev, Re = ROOMS.research, Q = ROOMS.qa, De = ROOMS.design, O = ROOMS.ops;
    plant(c, D.x + 20, D.y + 46); R(c, D.x + D.w - 34, D.y + 6, 20, 30, "#2a3040"); R(c, D.x + D.w - 31, D.y + 10, 14, 4, "#38bdf8"); R(c, D.x + D.w - 31, D.y + 18, 14, 4, "#22d39a");
    R(c, Re.x + 60, Re.y + 6, 80, 24, "#c9d6ea"); R(c, Re.x + 63, Re.y + 9, 74, 18, "#8fb4e8"); R(c, Re.x + 70, Re.y + 18, 12, 7, "#f59e0b"); R(c, Re.x + 88, Re.y + 14, 14, 11, "#34d399"); R(c, Re.x + D.w - 40, Re.y + 6, 28, 30, "#4a3828"); for (let i = 0; i < 6; i++) R(c, Re.x + D.w - 38 + (i % 3) * 8, Re.y + 9 + Math.floor(i / 3) * 13, 6, 10, ["#38bdf8", "#f59e0b", "#a78bfa"][i % 3]);
    plant(c, Re.x + 20, Re.y + 46); plant(c, Re.x + Re.w - 24, Re.y + Re.h - 40);
    R(c, Re.x + 60, Re.y + 95, 110, 40, C.woodDark); R(c, Re.x + 60, Re.y + 95, 110, 37, C.wood); R(c, Re.x + 60, Re.y + 95, 110, 2, C.woodLight);
    plant(c, Q.x + 20, Q.y + 46); R(c, Q.x + Q.w - 52, Q.y + 6, 18, 30, "#2a3040"); R(c, Q.x + Q.w - 30, Q.y + 6, 18, 30, "#2a3040"); R(c, Q.x + Q.w - 49, Q.y + 10, 12, 4, "#22d39a"); R(c, Q.x + Q.w - 27, Q.y + 10, 12, 4, "#38bdf8");
    R(c, Q.cx - 18, Q.y + 40, 36, 24, "#2b4f7a"); R(c, Q.cx - 14, Q.y + 43, 28, 14, "#38bdf8"); R(c, Q.cx - 8, Q.y + 60, 16, 3, "#1b2a44");
    plant(c, De.x + 20, De.y + 46); R(c, De.x + 70, De.y + 6, 100, 24, "#c9d6ea"); R(c, De.x + 73, De.y + 9, 94, 18, "#a9a6e8"); R(c, De.x + 80, De.y + 13, 22, 10, "#f472b6"); R(c, De.x + 108, De.y + 13, 22, 10, "#60a5fa"); R(c, De.x + De.w - 36, De.y + 6, 26, 30, "#4a3828"); R(c, De.x + De.w - 33, De.y + 10, 20, 22, "#e8edfb");
    plant(c, O.x + 20, O.y + O.h - 34); plant(c, O.x + O.w - 24, O.y + O.h - 34); R(c, O.x + 12, O.y + 40, 40, 26, "#46506b"); R(c, O.x + 16, O.y + 46, 32, 2, "#1d2133"); R(c, O.x + O.w - 60, O.y + 40, 46, 30, "#c9d6ea"); R(c, O.x + O.w - 56, O.y + 44, 38, 22, "#e8edfb");
  }
  function drawHallLounge(c) {
    // hallway
    R(c, 0, 262, W, 68, C.hall); for (let x = 0; x < W; x += 40) R(c, x, 294, 20, 3, "#ffffff0d"); R(c, 0, 262, W, 2, "#0008"); R(c, 0, 328, W, 2, "#0008");
    plant(c, 14, 284); plant(c, W - 14, 284);
    // lounge (open floor)
    const L = { x: 410, y: 330, w: 580, h: 260 };
    R(c, L.x - 4, L.y - 2, L.w + 8, L.h + 6, C.wallDark); R(c, L.x, L.y, L.w, L.h, "#202a38");
    for (let y = L.y; y < L.y + L.h; y += 20) for (let x = L.x; x < L.x + L.w; x += 20) if (((x - L.x) / 20 + (y - L.y) / 20) % 2 === 0) R(c, x, y, 20, 20, "#243044");
    R(c, L.x, L.y, L.w, 22, "#1c2133"); R(c, 620 + 0, L.y, 160, 3, "#0000"); R(c, 650, L.y - 2, 100, 8, C.hall);
    c.font = '700 12px "Space Grotesk", "DM Sans", sans-serif'; const lw = c.measureText("Lounge").width + 38; R(c, 424, 333, lw, 24, "#242a4e"); R(c, 424, 333, lw, 2, "#6872c0"); R(c, 433, 341, 8, 8, "#f59e0b"); c.fillStyle = "#e8edfb"; c.textBaseline = "middle"; c.fillText("Lounge", 448, 346);
    // sofa base, coffee table, cooler, copier, vending, round table
    R(c, 440, 354, 140, 38, "#566078"); R(c, 440, 354, 140, 8, "#6d7893"); R(c, 436, 358, 8, 34, "#47506a"); R(c, 576, 358, 8, 34, "#47506a");
    R(c, 470, 425, 64, 22, "#b68a56"); R(c, 470, 425, 64, 4, "#d9a468");
    R(c, 592, 350, 16, 36, "#9cc5e8"); R(c, 594, 336, 12, 16, "#3b82f6"); R(c, 590, 386, 20, 6, "#6b7a99");
    R(c, 764, 354, 40, 36, "#dfe4ee"); R(c, 764, 354, 40, 8, "#a9b4c8"); R(c, 770, 366, 28, 4, "#46506b");
    R(c, 866, 344, 30, 46, "#3a4a6a"); R(c, 870, 350, 16, 26, "#8fb4e8"); R(c, 889, 352, 4, 20, "#f59e0b"); R(c, 870, 380, 18, 5, "#10131f");
    R(c, 806, 476, 68, 52, "#0006"); c.fillStyle = C.woodDark; c.beginPath(); c.ellipse(840, 500, 38, 28, 0, 0, 7); c.fill(); c.fillStyle = C.wood; c.beginPath(); c.ellipse(840, 497, 38, 26, 0, 0, 7); c.fill();
    plant(c, 424, 572); plant(c, 976, 572); plant(c, 976, 360); R(c, 920, 550, 40, 14, "#2d6b45"); R(c, 920, 546, 40, 6, "#49c775");
  }
  function drawSeats(c) {
    for (const s of seats) { if (s.desk) desk(c, s.desk); }
    for (const s of seats) chairShape(c, s.x, s.y, s.face);
  }
  function buildStatic() {
    staticLayer = document.createElement("canvas"); staticLayer.width = cvs.width; staticLayer.height = cvs.height;
    const c = staticLayer.getContext("2d"); c.imageSmoothingEnabled = false; c.scale(scale, scale);
    R(c, 0, 0, W, H, "#0d1120");
    drawHallLounge(c); Object.values(ROOMS).forEach(r => drawRoom(c, r)); drawRoomDecor(c); drawSeats(c);
  }

  const S_SIZE = 50;
  function drawActor(c, a, t) {
    const im = img[a.sprite]; if (!im || !im.complete) return;
    const seated = a.state === "seated" || (a.state === "talking" && a.seat);
    const walking = a.state === "walking", moving = walking;
    const frame = moving ? Math.floor(t * (a.run ? 13 : 7) + a.phase) % 4 : 0;
    const row = ROWS[a.dir] ?? 0;
    let x = a.x, y = a.y, bounce = 0;
    if (moving && a.run) bounce = -Math.abs(Math.sin(t * 13 + a.phase)) * 4;
    else if (moving) bounce = -Math.abs(Math.sin(t * 7 + a.phase)) * 1.2;
    if (!moving && a.state === "talking") bounce = Math.sin(t * 9 + a.phase) > .6 ? -1.5 : 0;
    const dim = a.status === "paused";
    c.save(); if (dim) c.globalAlpha = .6;
    c.fillStyle = "#0006"; c.beginPath(); c.ellipse(x, y + 2, a.run ? 12 : 10, 4, 0, 0, 7); c.fill();
    if (seated) {
      const typing = a.status === "working" && a.state === "seated" && !a.seat.sofa;
      const bob = typing ? (Math.floor(t * 5 + a.phase) % 2) : 0;
      const sy = a.seat.sofa ? 6 : 12, dh = S_SIZE * 0.68;
      c.drawImage(im, 0, row * 128, 128, 128 * 0.68, x - S_SIZE / 2, y + sy - S_SIZE * 0.92 + bob * 1, S_SIZE, dh);
    } else {
      if (a.run) { c.save(); c.translate(x, y + bounce); c.rotate((a.dir === "left" ? -1 : a.dir === "right" ? 1 : 0) * 0.08); c.drawImage(im, frame * 128, row * 128, 128, 128, -S_SIZE / 2, -S_SIZE * 0.92, S_SIZE, S_SIZE); c.restore(); }
      else c.drawImage(im, frame * 128, row * 128, 128, 128, x - S_SIZE / 2, y - S_SIZE * 0.92 + bounce, S_SIZE, S_SIZE);
    }
    c.restore();
    if (a.run) { c.fillStyle = "#ffffff22"; for (let i = 1; i <= 3; i++) c.fillRect(x - (a.dir === "left" ? -1 : 1) * (10 + i * 7), y - 6 - i * 2, 6, 2); }
  }
  function drawLabel(c, a) {
    const y = a.y + (a.seat && !a.seat.sofa ? 24 : 14), label = a.name;
    c.font = '600 10px "DM Sans", sans-serif'; c.textBaseline = "middle";
    const w = c.measureText(label).width + 20, x = a.x - w / 2;
    c.fillStyle = hoverId === a.id ? "#1e2a52" : "#0d1020d8"; c.fillRect(x, y, w, 15); c.strokeStyle = hoverId === a.id ? "#60a5fa" : "#3a4468"; c.lineWidth = 1; c.strokeRect(x + .5, y + .5, w - 1, 14);
    c.fillStyle = STATUS_COLOR[a.status] || "#9aa5b8"; c.beginPath(); c.arc(x + 8, y + 7.5, 3, 0, 7); c.fill();
    c.fillStyle = "#e8edfb"; c.fillText(label, x + 15, y + 8);
    if (a.status === "paused") { c.fillStyle = "#cbd5e1"; c.font = "700 10px sans-serif"; c.fillText("z z", a.x + 8, a.y - 46 + Math.sin(clock * 2) * 2); }
  }
  function drawBubble(c, a) {
    if (!a.bubble) return;
    c.font = '500 10px "DM Sans", sans-serif'; c.textBaseline = "alphabetic";
    const words = a.bubble.text.split(" "), lines = []; let cur = "";
    for (const w of words) { if (c.measureText(cur + " " + w).width > 120 && cur) { lines.push(cur); cur = w; } else cur = cur ? cur + " " + w : w; }
    lines.push(cur);
    const w = Math.max(...lines.map(l => c.measureText(l).width)) + 14, h = lines.length * 13 + 9;
    let x = Math.min(W - w - 4, Math.max(4, a.x - w / 2)), y = a.y - (a.seat && !a.seat.sofa ? 54 : 58) - h;
    if (y < 2) y = 2;
    c.fillStyle = "#f4f6ff"; c.fillRect(x, y, w, h); c.fillRect(x + 2, y - 2, w - 4, 2); c.fillRect(x + 2, y + h, w - 4, 2);
    const tx = Math.max(x + 6, Math.min(x + w - 12, a.x - 3)); c.fillRect(tx, y + h + 2, 6, 3); c.fillRect(tx + 1, y + h + 5, 4, 2);
    c.fillStyle = "#1b2140"; lines.forEach((l, i) => c.fillText(l, x + 7, y + 14 + i * 13));
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!cvs || !cvs.isConnected) { stop(); return; }
    if (document.hidden) { last = now; return; }
    const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now; clock += dt;
    for (const a of actors.values()) think(a, dt);
    draw();
  }
  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cvs.width, cvs.height);
    if (staticLayer) ctx.drawImage(staticLayer, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.imageSmoothingEnabled = false;
    const occupied = new Map(); for (const a of actors.values()) if (a.seat && a.state !== "walking") occupied.set(a.seat.id, a);
    for (const s of seats) { if (s.screen) { const o = occupied.get(s.id); monitor(ctx, s.screen, !!o && o.status === "working", clock); } }
    const list = [...actors.values()].sort((p, q) => p.y - q.y);
    for (const a of list) drawActor(ctx, a, clock);
    // sofa front cushions overlap seated legs
    R(ctx, 440, 384, 140, 8, "#4a5470"); R(ctx, 440, 384, 140, 2, "#6d7893");
    for (const a of list) drawLabel(ctx, a);
    for (const a of list) drawBubble(ctx, a);
    if (!actors.size) { ctx.fillStyle = "#e8edfbcc"; ctx.font = '600 14px "DM Sans", sans-serif'; ctx.textAlign = "center"; ctx.fillText("The office is empty. Add employees and they will move in.", W / 2, 296 + 4); ctx.textAlign = "start"; }
  }

  /* ---------- Mount / interaction ---------- */
  function resize() {
    if (!cvs) return;
    const box = cvs.parentElement.getBoundingClientRect(), cssW = Math.max(320, Math.floor(box.width)), dpr = Math.min(2, window.devicePixelRatio || 1);
    cvs.style.height = `${Math.round(cssW * H / W)}px`;
    cvs.width = Math.round(cssW * dpr); cvs.height = Math.round(cssW * H / W * dpr); scale = cvs.width / W;
    buildStatic(); draw();
  }
  function toWorld(e) { const r = cvs.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H }; }
  function hit(p) { let best = null, bd = 28; for (const a of actors.values()) { const d = Math.hypot(a.x - p.x, a.y - 18 - p.y); if (d < bd) { bd = d; best = a; } } return best; }
  function onMove(e) { const a = hit(toWorld(e)); hoverId = a ? a.id : null; cvs.style.cursor = a ? "pointer" : "default"; }
  function onClick(e) { const a = hit(toWorld(e)); if (a && onSelect) onSelect(a.id); }
  let ro = null;
  function mount(canvas, people, select) {
    stop(); cvs = canvas; ctx = cvs.getContext("2d"); onSelect = select; sync(people);
    cvs.addEventListener("pointermove", onMove); cvs.addEventListener("click", onClick);
    if (window.ResizeObserver) { ro = new ResizeObserver(resize); ro.observe(cvs.parentElement); } else window.addEventListener("resize", resize);
    resize(); last = performance.now(); raf = requestAnimationFrame(frame);
  }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; if (ro) { ro.disconnect(); ro = null; } window.removeEventListener("resize", resize); if (cvs) { cvs.removeEventListener("pointermove", onMove); cvs.removeEventListener("click", onClick); } }
  function update(people) { sync(people); }
  function snapshot() { return [...actors.values()].map(a => ({ id: a.id, name: a.name, state: a.state, zone: a.zone, x: Math.round(a.x), y: Math.round(a.y), seated: !!a.seat, talking: !!a.convo })); }

  // Commands coordinate the simulated team without changing saved employee settings.
  function command(type) {
    const team = [...actors.values()].filter(a => a.status !== "paused");
    if (!team.length) return false;
    team.forEach(a => { if (a.convo) endConvo(a); a.bubble = null; a.timer = 36; a.urgent = false; });
    if (type === "focus") {
      team.forEach(a => { if (a.home) go(a, seatTarget(a.home), true); else go(a, spotTarget(roomFor(a.department).id, ...pick(roomFor(a.department).stand)), true); });
    } else if (type === "break") {
      team.forEach((a, i) => go(a, spotTarget("lounge", ...LOUNGE_SPOTS[i % LOUNGE_SPOTS.length]), false));
    } else if (type === "huddle") {
      team.forEach((a, i) => { const col = i % 5, row = Math.floor(i / 5); go(a, spotTarget("lounge", 650 + col * 54, 455 + row * 34), i % 3 === 0); a.timer = 28; });
      // Once gathered, the normal social simulation starts short pair conversations.
      team.forEach((a, i) => { a.huddlePending = true; a.huddleDelay = 5 + i * 0.35; });
    } else if (type === "wander") {
      team.forEach(a => { a.timer = 0.15 + Math.random() * 1.2; if (a.state !== "walking") a.state = a.seat ? "seated" : "idle"; });
    } else return false;
    return true;
  }

  window.NexusOffice = { mount, update, stop, snapshot, command, STATUS_COLOR, STATUS_LABEL, _tick: (dt, n = 1) => { for (let i = 0; i < n; i++) { clock += dt; for (const a of actors.values()) think(a, dt); } } };
})();
