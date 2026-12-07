/**
 * Formation Matchday: the 3D match view (three.js).
 *
 * All 22 players are on the pitch. A chance is a live attacking move toward
 * the goal at z = 0: the player on the ball runs at goal, defenders press and
 * mark, and the Manager swipes toward a teammate to pass or toward goal to
 * shoot. The other side's chances play out by themselves.
 *
 * The engine (engine/moments.js) decides the numbers: how good each player's
 * chance is (their move over the market and SHO), how fast the keeper and the
 * press are. This file only turns them into a match you can see and play.
 *
 * World units are metres: x across the pitch (−34..34), z from the attacked
 * goal line (0) to the far one (105), y up.
 */
import * as THREE from 'three';

const PITCH_W = 68, PITCH_L = 105, HALF_GOAL = 3.66, GOAL_H = 2.44;
const KITS = {
  home: { shirt: 0xb8ff3c, shorts: 0x0b2416, socks: 0xb8ff3c, gk: 0xffb43c },
  away: { shirt: 0xe8394a, shorts: 0xf4f4f4, socks: 0xe8394a, gk: 0x8f6bff },
};
const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0x6b3e1e, 0xffdbac];
const HAIR = [0x1b1b1b, 0x3b2314, 0x6a4e2e, 0xd8b26e, 0x111111, 0x9a3b1b];
const SCALE = 1.25; // players drawn a little larger than life, for a phone screen
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const rand = (seed) => () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) ^ Math.imul(seed ^ (seed >>> 13), 3266489909)) >>> 0) / 4294967296;

// Formation spots for an attacking 4-4-2, relative to the move's start line z0.
const ATTACK_SPOTS = {
  GK: [[0, 42]],
  DEF: [[-15, 15], [-5, 18], [5, 18], [15, 15]],
  MID: [[-14, -3], [-5, 2], [5, 2], [14, -3]],
  FWD: [[-5, -12], [5, -12]],
};
// Defending 4-4-2: x across, and which line it holds.
const DEFEND_SPOTS = {
  GK: [[0, 'gk']],
  DEF: [[-10.5, 'def'], [-3.5, 'def'], [3.5, 'def'], [10.5, 'def']],
  MID: [[-12, 'mid'], [-4, 'mid'], [4, 'mid'], [12, 'mid']],
  FWD: [[-5, 'fwd'], [5, 'fwd']],
};

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ── Stadium ─────────────────────────────────────────────────────────────────
function buildStadium(scene) {
  // Pitch: one texture for grass stripes and markings, 80 × 121 m.
  const S = 10; // px per metre
  const tex = canvasTexture(80 * S, 121 * S, (g, w, h) => {
    for (let i = 0; i * 5.25 * S < h; i++) { g.fillStyle = i % 2 ? '#2f8a3a' : '#38983f'; g.fillRect(0, i * 5.25 * S, w, 5.25 * S + 1); }
    g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(0, 0, 6 * S, h); g.fillRect(w - 6 * S, 0, 6 * S, h);
    const X = (x) => (x + 40) * S, Z = (z) => (z + 8) * S;
    g.strokeStyle = 'rgba(255,255,255,.92)'; g.lineWidth = 0.14 * S;
    g.strokeRect(X(-34), Z(0), 68 * S, 105 * S);
    g.beginPath(); g.moveTo(X(-34), Z(52.5)); g.lineTo(X(34), Z(52.5)); g.stroke();
    g.beginPath(); g.arc(X(0), Z(52.5), 9.15 * S, 0, Math.PI * 2); g.stroke();
    for (const [z0, dir] of [[0, 1], [105, -1]]) {
      g.strokeRect(X(-20.16), Math.min(Z(z0), Z(z0 + dir * 16.5)), 40.32 * S, 16.5 * S);
      g.strokeRect(X(-9.16), Math.min(Z(z0), Z(z0 + dir * 5.5)), 18.32 * S, 5.5 * S);
      g.fillStyle = '#fff'; g.beginPath(); g.arc(X(0), Z(z0 + dir * 11), 0.25 * S, 0, Math.PI * 2); g.fill();
      g.beginPath();
      const a = Math.acos(5.5 / 9.15);
      if (dir > 0) g.arc(X(0), Z(11), 9.15 * S, Math.PI / 2 - a, Math.PI / 2 + a);
      else g.arc(X(0), Z(94), 9.15 * S, -Math.PI / 2 - a, -Math.PI / 2 + a);
      g.stroke();
    }
    g.fillStyle = '#fff'; g.beginPath(); g.arc(X(0), Z(52.5), 0.25 * S, 0, Math.PI * 2); g.fill();
  });
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(80, 121), new THREE.MeshLambertMaterial({ map: tex }));
  pitch.rotation.x = -Math.PI / 2; pitch.position.set(0, 0, 52.5);
  scene.add(pitch);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(200, 260), new THREE.MeshLambertMaterial({ color: 0x245e2c }));
  apron.rotation.x = -Math.PI / 2; apron.position.set(0, -0.02, 52.5);
  scene.add(apron);

  // Crowd: tilted banks around the pitch.
  const crowd = canvasTexture(1024, 256, (g, w, h) => {
    g.fillStyle = '#1d2a36'; g.fillRect(0, 0, w, h);
    const colors = ['#b8ff3c', '#e8394a', '#f4f4f4', '#7fd8ff', '#ffb43c', '#c9b4ff', '#3a4a5a', '#56677a'];
    const r = rand(7);
    for (let y = 4; y < h; y += 9) for (let x = (y / 9) % 2 * 4; x < w; x += 8) {
      g.fillStyle = colors[Math.floor(r() * colors.length)]; g.fillRect(x, y, 5, 6);
      g.fillStyle = '#e0b48a'; g.fillRect(x + 1, y - 3, 3, 3);
    }
    g.fillStyle = 'rgba(10,20,30,.55)'; for (let y = 0; y < h; y += 36) g.fillRect(0, y, w, 3);
  });
  crowd.wrapS = THREE.RepeatWrapping;
  const crowdMat = (rep) => { const t = crowd.clone(); t.needsUpdate = true; t.wrapS = THREE.RepeatWrapping; t.repeat.set(rep, 1); return new THREE.MeshLambertMaterial({ map: t }); };
  const bank = (w, x, z, rotY, rep) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 26), crowdMat(rep));
    m.position.set(x, 9, z); m.rotation.order = 'YXZ'; m.rotation.y = rotY; m.rotation.x = -0.55;
    scene.add(m);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w, 1, 10), new THREE.MeshLambertMaterial({ color: 0x9fb3c4 }));
    roof.position.set(x, 21, z); roof.rotation.y = rotY; roof.translateZ(-8);
    scene.add(roof);
  };
  bank(110, 0, -16, 0, 4);               // behind the attacked goal
  bank(140, -50, 52.5, Math.PI / 2, 5);  // left side
  bank(140, 50, 52.5, -Math.PI / 2, 5);  // right side
  bank(110, 0, 121, Math.PI, 4);         // far end

  // Advertising boards: our own name and the data credit.
  const ads = canvasTexture(2048, 64, (g, w, h) => {
    g.fillStyle = '#0a1f13'; g.fillRect(0, 0, w, h);
    g.font = '700 38px "Barlow Condensed", Arial Narrow, sans-serif'; g.textBaseline = 'middle';
    const items = [['FORMATION MATCHDAY', '#b8ff3c'], ['DATA BY COINGECKO API', '#ffffff'], ['PLAY YOUR WALLET', '#7fd8ff'], ['BUILT ON SOLANA', '#c9b4ff']];
    let x = 20;
    while (x < w) for (const [text, color] of items) { g.fillStyle = color; g.fillText(text, x, h / 2); x += g.measureText(text).width + 60; }
  });
  ads.wrapS = THREE.RepeatWrapping;
  const board = (w, x, z, rotY) => {
    const t = ads.clone(); t.needsUpdate = true; t.wrapS = THREE.RepeatWrapping; t.repeat.set(w / 40, 1);
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.9, 0.2), new THREE.MeshBasicMaterial({ map: t }));
    m.position.set(x, 0.45, z); m.rotation.y = rotY; scene.add(m);
  };
  board(60, 0, -5, 0); board(105, -38, 52.5, Math.PI / 2); board(105, 38, 52.5, -Math.PI / 2); board(60, 0, 110, Math.PI);

  // Goals.
  for (const [z, dir] of [[0, -1], [105, 1]]) {
    const post = new THREE.MeshLambertMaterial({ color: 0xffffff });
    for (const x of [-HALF_GOAL, HALF_GOAL]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, GOAL_H), post);
      p.position.set(x, GOAL_H / 2, z); scene.add(p);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, HALF_GOAL * 2), post);
    bar.rotation.z = Math.PI / 2; bar.position.set(0, GOAL_H, z); scene.add(bar);
    const netTex = canvasTexture(128, 128, (g, w, h) => {
      g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 2;
      for (let i = 0; i <= w; i += 8) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, h); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(w, i); g.stroke(); }
    });
    netTex.wrapS = netTex.wrapT = THREE.RepeatWrapping;
    const netMat = (rx, ry) => { const t = netTex.clone(); t.needsUpdate = true; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); return new THREE.MeshBasicMaterial({ map: t, transparent: true, side: THREE.DoubleSide, depthWrite: false }); };
    const back = new THREE.Mesh(new THREE.PlaneGeometry(HALF_GOAL * 2, GOAL_H), netMat(7, 2.5));
    back.position.set(0, GOAL_H / 2, z + dir * 2); scene.add(back);
    const top = new THREE.Mesh(new THREE.PlaneGeometry(HALF_GOAL * 2, 2), netMat(7, 2));
    top.rotation.x = Math.PI / 2; top.position.set(0, GOAL_H, z + dir); scene.add(top);
    for (const x of [-HALF_GOAL, HALF_GOAL]) {
      const side = new THREE.Mesh(new THREE.PlaneGeometry(2, GOAL_H), netMat(2, 2.5));
      side.rotation.y = Math.PI / 2; side.position.set(x, GOAL_H / 2, z + dir); scene.add(side);
    }
  }
}

// ── Players ─────────────────────────────────────────────────────────────────
function box(w, h, d, color) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
}

function makeFigure(kit, keeper, seed) {
  const r = rand(seed * 7919 + 1);
  const skin = SKIN[Math.floor(r() * SKIN.length)], hair = HAIR[Math.floor(r() * HAIR.length)];
  const shirt = keeper ? kit.gk : kit.shirt;
  const g = new THREE.Group();
  const limb = (x, y, parts) => {
    const pivot = new THREE.Group(); pivot.position.set(x, y, 0);
    let top = 0;
    for (const [h, w, color] of parts) { const m = box(w, h, w, color); m.position.y = -top - h / 2; pivot.add(m); top += h; }
    g.add(pivot); return pivot;
  };
  const legL = limb(-0.11, 0.86, [[0.3, 0.15, skin], [0.44, 0.14, kit.socks], [0.1, 0.17, 0x111111]]);
  const legR = limb(0.11, 0.86, [[0.3, 0.15, skin], [0.44, 0.14, kit.socks], [0.1, 0.17, 0x111111]]);
  const shorts = box(0.42, 0.26, 0.26, kit.shorts); shorts.position.y = 0.92; g.add(shorts);
  const torso = box(0.46, 0.56, 0.27, shirt); torso.position.y = 1.32; g.add(torso);
  const armL = limb(-0.31, 1.56, [[0.22, 0.13, shirt], [0.34, 0.1, keeper ? 0x222222 : skin]]);
  const armR = limb(0.31, 1.56, [[0.22, 0.13, shirt], [0.34, 0.1, keeper ? 0x222222 : skin]]);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 14, 10), new THREE.MeshLambertMaterial({ color: skin }));
  head.position.y = 1.76; g.add(head);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.142, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshLambertMaterial({ color: hair }));
  cap.position.y = 1.78; cap.rotation.x = -0.25; g.add(cap);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.02; g.add(shadow);
  const band = box(0.48, 0.08, 0.29, 0xffffff); band.position.set(0, 1.42, 0); band.visible = false; g.add(band);
  g.scale.setScalar(SCALE);
  return { g, legL, legR, armL, armR, band, phase: r() * 6 };
}

function animate(f, speed, dt, mode) {
  f.phase += dt * (2 + speed * 2.2);
  const swing = Math.sin(f.phase) * clamp(speed / 5, 0, 1) * 0.8;
  if (mode === 'celebrate') {
    f.legL.rotation.x = f.legR.rotation.x = 0;
    f.armL.rotation.z = -2.7 + Math.sin(f.phase * 2) * 0.2; f.armR.rotation.z = 2.7 - Math.sin(f.phase * 2) * 0.2;
    f.armL.rotation.x = f.armR.rotation.x = 0;
    return;
  }
  f.armL.rotation.z = mode === 'keeper' ? -0.5 : 0; f.armR.rotation.z = mode === 'keeper' ? 0.5 : 0;
  f.legL.rotation.x = swing; f.legR.rotation.x = -swing;
  f.armL.rotation.x = -swing * 0.8; f.armR.rotation.x = swing * 0.8;
}

// ── The game ────────────────────────────────────────────────────────────────
/**
 * opts.afterRender(view): called after every frame with the WebGL canvas and
 * the visible name tags ({x, y, symbol, e, big, color} in CSS pixels), so a
 * page can composite the picture with captions and record it.
 */
export function createGame(container, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: !!opts.afterRender });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none';
  container.appendChild(renderer.domElement);
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
  container.appendChild(overlay);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9cc6ea);
  scene.fog = new THREE.Fog(0x9cc6ea, 110, 240);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x2d5a2d, 1.35));
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.6); sun.position.set(-40, 80, 30); scene.add(sun);
  buildStadium(scene);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  camera.position.set(0, 30, 80); camera.lookAt(0, 0, 50);

  function resize() {
    const w = container.clientWidth || 360, h = container.clientHeight || 600;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container); resize();

  // Twenty-two figures, built once: [0..10] home (lime), [11..21] away (red).
  const people = [];
  for (const [side, kit] of [['home', KITS.home], ['away', KITS.away]]) {
    for (let i = 0; i < 11; i++) {
      const f = makeFigure(kit, i === 0, people.length + (side === 'home' ? 3 : 101));
      scene.add(f.g);
      const tag = document.createElement('div');
      tag.style.cssText = 'position:absolute;transform:translate(-50%,-100%);font:700 12px "Barlow Condensed",sans-serif;padding:1px 6px;border-radius:8px;background:rgba(6,20,12,.78);white-space:nowrap;display:none';
      overlay.appendChild(tag);
      people.push({ f, side, slot: i, pos: new THREE.Vector3(), vel: new THREE.Vector3(), target: new THREE.Vector3(), speed: 0, mode: 'run', tag, info: null });
    }
  }
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 18, 14),
    new THREE.MeshLambertMaterial({ map: canvasTexture(64, 32, (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 32); g.fillStyle = '#1a1a1a'; for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(i * 12 + 4, (i % 2) * 14 + 8, 4, 0, Math.PI * 2); g.fill(); } }) }),
  );
  const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.22, 12), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.35, depthWrite: false }));
  ballShadow.rotation.x = -Math.PI / 2;
  scene.add(ball, ballShadow);
  const laneMat = { open: new THREE.LineBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.85 }), shut: new THREE.LineBasicMaterial({ color: 0xff4d5e, transparent: true, opacity: 0.6 }) };
  const lanes = Array.from({ length: 10 }, () => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), laneMat.open); l.visible = false; scene.add(l); return l; });

  // Camera rig.
  const cam = { pos: camera.position.clone(), look: new THREE.Vector3(0, 0, 50), wantPos: new THREE.Vector3(0, 30, 80), wantLook: new THREE.Vector3(0, 0, 50) };
  let state = null; // the move in progress
  let last = performance.now();
  let celebration = null;

  const team = (side) => people.filter((p) => p.side === side);
  const flat = (v) => new THREE.Vector3(v.x, 0, v.z);

  function placeFigure(p, dt) {
    const v = p.vel;
    p.f.g.position.copy(p.pos);
    const sp = Math.hypot(v.x, v.z);
    if (p.face) p.f.g.rotation.y = Math.atan2(p.face.x, p.face.z);
    else if (sp > 0.3) p.f.g.rotation.y = Math.atan2(v.x, v.z);
    animate(p.f, sp, dt, p.mode);
  }

  function moveToward(p, target, maxSpeed, dt) {
    const d = target.clone().sub(p.pos); d.y = 0;
    const dist = d.length();
    const sp = Math.min(maxSpeed, dist * 2.5);
    const want = dist > 0.05 ? d.multiplyScalar(sp / dist) : new THREE.Vector3();
    p.vel.lerp(want, clamp(dt * 6, 0, 1));
    p.pos.addScaledVector(p.vel, dt);
  }

  /** Overview between chances: both teams in shape, a wide broadcast angle. */
  function overview(home, away) {
    state = null; celebration = null;
    for (const p of people) {
      p.info = (p.side === 'home' ? home : away)[p.slot] ?? null;
      p.mode = p.slot === 0 ? 'keeper' : 'run'; p.face = null; p.f.band.visible = !!p.info?.captain;
      p.tag.style.display = 'none';
    }
    const spots = { GK: [[0, 4]], DEF: [[-24, 18], [-8, 16], [8, 16], [24, 18]], MID: [[-22, 34], [-7, 32], [7, 32], [22, 34]], FWD: [[-6, 48], [6, 48]] };
    const roles = ['GK', 'DEF', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD'];
    const count = {};
    for (let i = 0; i < 11; i++) {
      const role = roles[i]; const k = (count[role] = (count[role] ?? -1) + 1);
      const [x, z] = spots[role][k];
      const a = people[i], b = people[11 + i];
      b.pos.set(x, 0, z); b.target.copy(b.pos);          // away defends the near goal
      a.pos.set(-x, 0, PITCH_L - z); a.target.copy(a.pos); // home at the far end
    }
    ball.position.set(0, 0.2, PITCH_L / 2);
    lanes.forEach((l) => (l.visible = false));
    cam.wantPos.set(-34, 26, 70); cam.wantLook.set(0, 0, 50);
    cam.pos.copy(cam.wantPos); cam.look.copy(cam.wantLook);
  }

  /**
   * Plays one chance. attack/defend: 'home' or 'away'. players: per slot
   * {symbol, e, sho, pac, def, captain, role, quality, keeper}. Resolves with
   * { result, by }: result is goal | saved | blocked | wide | over | tackled |
   * intercepted | gone, and by is the last player to touch the ball.
   */
  function playChance(opts) {
    return new Promise((resolve) => {
      const { attack, attackers, defenders, startSlot, distance, press, keeper, interactive, scores, minute, shooterSlot } = opts;
      const atk = team(attack), def = team(attack === 'home' ? 'away' : 'home');
      const r = rand(minute * 97 + startSlot);
      const z0 = 20 + distance * 26;
      const bx = clamp((r() - 0.5) * 30, -22, 22);
      const roleCount = {};
      atk.forEach((p, i) => {
        p.info = attackers[i]; p.mode = i === 0 ? 'keeper' : 'run'; p.face = null; p.f.band.visible = !!p.info?.captain;
        const role = p.info.role; const k = (roleCount[role] = (roleCount[role] ?? -1) + 1);
        const [x, dz] = ATTACK_SPOTS[role][k];
        p.home = new THREE.Vector3(clamp(x + bx * 0.35, -30, 30), 0, clamp(z0 + dz, 7, 100));
        p.pos.copy(p.home); p.vel.set(0, 0, 0);
      });
      const carrier0 = atk[startSlot];
      carrier0.pos.set(bx, 0, z0); carrier0.home = carrier0.pos.clone();
      // Keep teammates from starting on top of the ball carrier.
      for (const p of atk) if (p !== carrier0 && p.pos.distanceTo(carrier0.pos) < 6) p.pos.x += p.pos.x > bx ? 6 : -6;
      const lineZ = { gk: 0.8, def: clamp(z0 - 8, 8, 32), mid: clamp(z0 + 1, 14, 50), fwd: clamp(z0 + 11, 24, 70) };
      const defCount = {};
      def.forEach((p, i) => {
        p.info = defenders[i]; p.mode = i === 0 ? 'keeper' : 'run'; p.face = null; p.f.band.visible = false;
        const role = p.info.role; const k = (defCount[role] = (defCount[role] ?? -1) + 1);
        const [x, line] = DEFEND_SPOTS[role][k];
        p.base = new THREE.Vector3(i === 0 ? 0 : clamp(x + bx * 0.3, -30, 30), 0, lineZ[line]);
        p.pos.copy(p.base); p.vel.set(0, 0, 0);
      });
      // The nearest defenders press, fewer and slower for a better chance.
      const pressers = [...def].slice(1).sort((a, b) => a.pos.distanceTo(carrier0.pos) - b.pos.distanceTo(carrier0.pos)).slice(0, press.count);
      pressers.forEach((p, i) => { p.presser = true; p.pos.lerp(carrier0.pos, 0.35 - i * 0.1); });
      def.forEach((p) => { if (!pressers.includes(p)) p.presser = false; });
      for (const p of people) {
        p.tag.style.display = p.side === attack || p.slot === 0 ? 'block' : 'none';
        p.tag.style.color = p.side === 'home' ? '#b8ff3c' : '#ffb0b8';
      }
      ball.position.set(bx, 0.2, z0);
      cam.wantPos.set(bx * 0.6, 23, z0 + 17); cam.wantLook.set(bx * 0.5, 0, z0 - 10);
      cam.pos.copy(cam.wantPos); cam.look.copy(cam.wantLook);

      state = {
        attack, atk, def, carrier: carrier0, flight: null, done: false, t: 0, timer: interactive ? 12 : 99,
        keeper, press, interactive, scores, shooterSlot, script: interactive ? null : { phase: 0, at: 0 },
        finish(result, scorer) {
          if (this.done) return;
          this.done = true;
          lanes.forEach((l) => (l.visible = false));
          const by = (scorer ?? this.lastTouch ?? this.carrier)?.info ?? null;
          if (result === 'goal' && scorer) {
            celebration = { p: scorer, t: 0 };
            scorer.mode = 'celebrate';
            setTimeout(() => { celebration = null; scorer.mode = 'run'; scorer.face = null; resolve({ result, by }); }, 2200);
          } else setTimeout(() => resolve({ result, by }), 900);
        },
      };
    });
  }

  // ── Actions ───────────────────────────────────────────────────────────────
  function release(kind, target, power, receiver) {
    const s = state; if (!s || s.flight || s.done) return;
    const from = ball.position.clone();
    const shooter = s.carrier;
    s.lastTouch = shooter;
    if (kind === 'pass') {
      const pace = 15 + (shooter.info.pac ?? 50) / 12;
      const dist = from.distanceTo(target);
      s.flight = { kind, from, to: target.clone().setY(0.2), T: dist / pace, t: 0, receiver, shooter };
    } else {
      const speed = 19 + power * 5 + (shooter.info.sho ?? 50) / 12;
      const height = 0.25 + power * 0.58;
      const to = new THREE.Vector3(target.x, Math.min(height, 4), -1.2);
      const dist = from.distanceTo(to);
      // Keeper: reacts after a delay and moves at a speed set by the chance.
      const k = shooter.info.keeper ?? s.keeper;
      s.flight = {
        kind, from, to, T: dist / speed, t: 0, shooter, over: height > GOAL_H + 0.05,
        wide: Math.abs(target.x) > HALF_GOAL - 0.12,
        kDelay: s.interactive ? 0.1 + 0.32 * (1 - k) : s.scores ? 0.6 : 0, kSpeed: s.interactive ? 2.5 + 7.5 * k : s.scores ? 0.5 : 12,
        kFrom: s.def[0].pos.x,
      };
    }
    s.carrier = null;
  }

  // Swipe input: ground points under the start and end of the swipe.
  const ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  function groundAt(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(ground, hit) ? hit : null;
  }
  let down = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { if (state?.interactive && state.carrier) down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    const s = state; if (!down || !s?.carrier || s.done) { down = null; return; }
    const dx = e.clientX - down.x, dy = e.clientY - down.y, dt = Math.max(16, performance.now() - down.t);
    const a = groundAt(down.x, down.y), b = groundAt(e.clientX, e.clientY);
    down = null;
    if (Math.hypot(dx, dy) < 24 || !a || !b) return;
    const dir = flat(b.clone().sub(a)).normalize();
    const from = s.carrier.pos;
    const power = clamp((Math.hypot(dx, dy) / dt) * (800 / renderer.domElement.clientHeight), 0.3, 4);
    // The teammate closest to the swipe's direction, or the goal.
    let best = null, bestAngle = 0.5;
    for (const p of s.atk) {
      if (p === s.carrier || p.slot === 0) continue;
      const to = flat(p.pos.clone().sub(from)); const d = to.length();
      if (d < 3 || d > 45) continue;
      const ang = dir.angleTo(to.normalize());
      if (ang < bestAngle) { bestAngle = ang; best = p; }
    }
    const toGoal = flat(new THREE.Vector3(0, 0, 0).sub(from));
    const goalAngle = dir.angleTo(toGoal.clone().normalize()) - (toGoal.length() < 26 ? 0.12 : 0);
    if (best && bestAngle < goalAngle) return release('pass', best.pos.clone(), power, best);
    if (dir.z >= -0.1) return;
    const t = -from.z / dir.z;
    release('shot', new THREE.Vector3(from.x + dir.x * t, 0, 0), power);
  });

  // ── Simulation ───────────────────────────────────────────────────────────
  function step(dt) {
    const s = state;
    if (celebration) {
      const p = celebration.p; celebration.t += dt;
      p.vel.set(0, 0, 0); p.face = new THREE.Vector3(0, 0, 1);
      // Figures face +z at rest, so the close-up stands in front of the scorer.
      cam.wantPos.set(p.pos.x + 1.8, 3, p.pos.z + 6.5); cam.wantLook.set(p.pos.x, 1.7, p.pos.z);
    }
    if (s && !s.done) {
      s.t += dt;
      if (s.interactive && s.t > s.timer && s.carrier) return s.finish('gone');
      // The script for the other side's chance: carry, pass to the shooter, shoot.
      if (s.script && s.carrier && !s.flight) {
        const sc = s.script;
        if (sc.phase === 0 && s.t > 1.1) {
          sc.phase = 1;
          const target = s.atk[s.shooterSlot];
          if (target !== s.carrier) release('pass', target.pos.clone(), 1, target);
        } else if (sc.phase === 1 && s.t > sc.at + 0.6 && s.carrier === s.atk[s.shooterSlot]) {
          sc.phase = 2;
          const corner = (s.carrier.pos.x > 0 ? -1 : 1) * (HALF_GOAL - 0.6);
          release('shot', new THREE.Vector3(s.scores ? corner : corner * 0.5, 0, 0), s.scores ? 1.6 : 1.4);
        } else if (sc.phase === 1 && s.carrier === s.atk[s.shooterSlot] && !sc.at) sc.at = s.t;
      }
      // Ball carrier runs at goal.
      if (s.carrier) {
        const c = s.carrier;
        const goalward = new THREE.Vector3(c.pos.x * 0.85, 0, Math.max(c.pos.z - 8, 9));
        moveToward(c, goalward, 3.4 + (c.info.pac ?? 50) / 40, dt);
        const face = flat(c.vel).normalize();
        ball.position.set(c.pos.x + face.x * 0.55, 0.2, c.pos.z + face.z * 0.55);
        ball.rotation.x -= c.vel.length() * dt * 2;
        // A presser who gets there wins the ball.
        for (const d of s.def) if (d.presser && d.pos.distanceTo(c.pos) < 1.1 && s.interactive) return s.finish('tackled');
      }
      // Teammates make runs; they hold the defensive line when ahead of it.
      const defLine = Math.min(...s.def.slice(1).map((d) => d.pos.z));
      for (const p of s.atk) {
        if (p === s.carrier) continue;
        if (p.slot === 0) { moveToward(p, p.home, 2, dt); continue; }
        if (s.flight?.receiver === p) { moveToward(p, s.flight.to, 6, dt); continue; }
        const tz = Math.max(p.home.z - s.t * 1.2, defLine - 0.6, 6);
        moveToward(p, new THREE.Vector3(p.home.x + Math.sin(s.t + p.slot) * 1.5, 0, tz), 4.5, dt);
      }
      // Defenders: pressers close down, the rest mark and hold their line.
      const ballFlat = flat(ball.position);
      for (const d of s.def) {
        if (d.slot === 0) {
          if (s.flight?.kind === 'shot') {
            const f = s.flight;
            const since = f.t - f.kDelay;
            const want = f.to.x;
            const x = since > 0 ? f.kFrom + Math.sign(want - f.kFrom) * Math.min(Math.abs(want - f.kFrom), since * f.kSpeed) : f.kFrom;
            d.pos.x = clamp(x, -HALF_GOAL - 0.5, HALF_GOAL + 0.5); d.vel.set(0, 0, 0);
            d.f.g.rotation.z = clamp((x - f.kFrom) * 0.5, -1.2, 1.2);
          } else {
            d.f.g.rotation.z = 0;
            moveToward(d, new THREE.Vector3(clamp(ballFlat.x * 0.2, -2.5, 2.5), 0, 0.8), 3, dt);
          }
          d.face = new THREE.Vector3(0, 0, 1);
          continue;
        }
        if (s.flight?.kind === 'pass') {
          // The nearest defender to the pass's path goes for it.
          const f = s.flight;
          const near = nearestOnSegment(f.from, f.to, d.pos);
          if (d === f.chaser || (!f.chaser && near.distanceTo(d.pos) < 6)) { f.chaser ??= d; moveToward(d, near, 5.5, dt); continue; }
        }
        if (d.presser && s.carrier) { moveToward(d, s.carrier.pos, s.press.speed, dt); continue; }
        const mark = nearest(s.atk.slice(1), d.base);
        const goalSide = mark ? mark.pos.clone().lerp(new THREE.Vector3(0, 0, 0), 0.12) : d.base;
        moveToward(d, d.base.clone().lerp(goalSide, 0.55), 4.2, dt);
      }
      // Ball in flight.
      if (s.flight) {
        const f = s.flight; f.t += dt;
        const k = clamp(f.t / f.T, 0, 1);
        ball.position.lerpVectors(f.from, f.to, k);
        if (f.kind === 'shot') ball.position.y = f.from.y + (f.to.y - f.from.y) * k + Math.sin(Math.PI * k) * 0.6;
        ball.rotation.x -= dt * 20;
        if (f.kind === 'pass') {
          if (s.interactive && f.chaser && f.chaser.pos.distanceTo(flat(ball.position)) < 0.9 && k > 0.15) return s.finish('intercepted');
          if (k >= 1) { s.carrier = f.receiver; s.flight = null; s.carrier.vel.multiplyScalar(0.3); }
        } else {
          if (s.interactive || !s.scores) {
            for (const d of s.def.slice(1)) {
              if (ball.position.y < 1.9 && d.pos.distanceTo(flat(ball.position)) < 0.75 && k > 0.08) { f.result = 'blocked'; break; }
            }
          }
          if (!f.result && k >= 1 - 1.3 / Math.max(f.from.z, 1.3) && !f.checked) {
            f.checked = true;
            const kx = s.def[0].pos.x;
            if (f.over) f.result = 'over';
            else if (f.wide) f.result = 'wide';
            else if (Math.abs(kx - f.to.x) < 1.05 + (f.to.y < 1.6 ? 0.25 : 0)) f.result = 'saved';
          }
          if (f.result && f.result !== 'goal-pending') {
            const r = f.result; f.result = 'goal-pending';
            if (r === 'saved' || r === 'blocked') { f.from = ball.position.clone(); f.to = ball.position.clone().add(new THREE.Vector3((r === 'saved' ? Math.sign(f.to.x || 1) : 0.3) * 6, 0, r === 'saved' ? 3 : 6)).setY(0.2); f.t = 0; f.T = 0.6; }
            s.finish(r);
          } else if (k >= 1 && !s.done) s.finish('goal', f.shooter);
        }
      }
      updateLanes();
    }
    // Everyone else drifts or stands; animate all.
    for (const p of people) placeFigure(p, dt);
    ballShadow.position.set(ball.position.x, 0.03, ball.position.z);
    // Camera follows the ball from behind, keeping the goal in shot.
    if (s && !celebration) {
      const b = flat(ball.position);
      // High behind the play, like a broadcast camera: most of both teams in shot.
      cam.wantPos.set(b.x * 0.6, 23, b.z + 17);
      cam.wantLook.set(b.x * 0.5, 0, Math.max(b.z - 10, -2));
    }
    const ease = clamp(dt * (celebration ? 6 : 3), 0, 1);
    cam.pos.lerp(cam.wantPos, ease); cam.look.lerp(cam.wantLook, ease);
    camera.position.copy(cam.pos); camera.lookAt(cam.look);
  }

  function updateLanes() {
    const s = state;
    lanes.forEach((l) => (l.visible = false));
    if (!s?.carrier || !s.interactive) return;
    let i = 0;
    for (const p of s.atk) {
      if (p === s.carrier || p.slot === 0 || i >= lanes.length) continue;
      const d = p.pos.distanceTo(s.carrier.pos);
      if (d > 40 || p.pos.z > s.carrier.pos.z + 12) continue;
      const shut = s.def.slice(1).some((x) => nearestOnSegment(s.carrier.pos, p.pos, x.pos).distanceTo(x.pos) < 1.4);
      const l = lanes[i++];
      l.material = shut ? laneMat.shut : laneMat.open;
      l.geometry.setFromPoints([s.carrier.pos.clone().setY(0.05), p.pos.clone().setY(0.05)]);
      l.visible = true;
    }
  }

  function updateTags() {
    const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
    const v = new THREE.Vector3();
    const visible = [];
    for (const p of people) {
      if (p.tag.style.display === 'none' || !p.info) continue;
      v.copy(p.pos).setY(2.5 * SCALE).project(camera);
      if (v.z > 1) { p.tag.style.visibility = 'hidden'; continue; }
      visible.push({ x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h, symbol: p.info.symbol, e: p.info.e ?? 0, big: state?.carrier === p, color: p.side === 'home' ? '#b8ff3c' : '#ffb0b8' });
      p.tag.style.visibility = 'visible';
      p.tag.style.left = `${((v.x + 1) / 2) * w}px`; p.tag.style.top = `${((1 - v.y) / 2) * h}px`;
      const onBall = state?.carrier === p;
      const e = p.info.e ?? 0;
      const label = `${p.info.symbol}${p.slot === 0 && p.side !== state?.attack ? ' (GK)' : ''} <span style="color:${e >= 0 ? '#b8ff3c' : '#ff6b78'}">${e >= 0 ? '+' : ''}${(e * 100).toFixed(1)}%</span>`;
      if (p.tag.innerHTML !== label) p.tag.innerHTML = label;
      p.tag.style.fontSize = onBall ? '15px' : '11px';
      p.tag.style.zIndex = onBall ? 2 : 1;
      p.tag.style.outline = onBall ? '2px solid currentColor' : 'none';
    }
    return visible;
  }

  function frame(now) {
    const dt = clamp((now - last) / 1000, 0, 0.05); last = now;
    step(dt);
    renderer.render(scene, camera);
    const tags = updateTags();
    opts.afterRender?.({ canvas: renderer.domElement, tags, width: renderer.domElement.clientWidth, height: renderer.domElement.clientHeight });
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return { overview, playChance, canvas: renderer.domElement, overlay, get busy() { return !!state && !state.done; } };
}

function nearestOnSegment(a, b, p) {
  const ab = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
  const t = clamp(((p.x - a.x) * ab.x + (p.z - a.z) * ab.z) / Math.max(ab.lengthSq(), 1e-6), 0, 1);
  return new THREE.Vector3(a.x + ab.x * t, 0, a.z + ab.z * t);
}
function nearest(list, to) {
  let best = null, bd = Infinity;
  for (const p of list) { const d = p.pos.distanceTo(to); if (d < bd) { bd = d; best = p; } }
  return best;
}
