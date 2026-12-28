// Mechanische Schachuhr mit zwei Werken.
//
// Ausrichtung: Die Zifferblätter schauen lokal nach +z, die Standfläche liegt
// auf y = 0, Mitte im Ursprung. WEISS' Zifferblatt und Drücker liegen lokal
// bei +x. Die Bühne dreht die Gruppe neben dem Brett um -90 Grad um Y
// (rotation.y = -Math.PI / 2): lokal +z zeigt dann nach -x (zum Brett) und
// lokal +x nach +z, also auf die Seite von Weiß.
//
// Zeiger: Wie im Turnier fällt das Blättchen, wenn der Minutenzeiger die 12
// erreicht. Angezeigt wird daher "12:00 minus Restzeit": 5 Minuten Rest =
// Minutenzeiger auf der 11, volle Stunde und abgelaufene Zeit = auf der 12.
import * as THREE from 'three';
import { DETAIL, MeshBuilder, Profile, profileOcclusion } from './pieces-geometry.js';
import { addExtrusion } from './pieces-turned.js';
import { WoodMaterial, WOODS, createNoiseVolume } from './pieces-wood.js';

const DIAL_X = 46, DIAL_Y = 47.5, DIAL_R = 33.5, FRONT = 23.5; // mm
const CASE_TOP = 92;
const BUTTON_TRAVEL = 2.6;

function roundedRect(w, h, r) {
  const s = new THREE.Shape(), x = w / 2;
  s.moveTo(-x + r, 0); s.lineTo(x - r, 0);
  s.absarc(x - r, r, r, -Math.PI / 2, 0, false);
  s.lineTo(x, h - r);
  s.absarc(x - r, h - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, h);
  s.absarc(-x + r, h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, r);
  s.absarc(-x + r, r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** Drehkörper als Geometrie in mm. */
function turned(profile, detail, segments = detail.segments) {
  const m = new MeshBuilder(), pts = profile.sample({ ...detail, angle: Math.min(detail.angle, 20) }, 0.12);
  m.lathe(pts, segments, { open: profileOcclusion(pts) });
  return m.finish(1);
}

function drawDial(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d'), R = size / 2, TAU = Math.PI * 2;
  g.translate(R, R);
  g.scale(R / 100, R / 100); // Zeichnung in Einheiten: Radius = 100
  const bg = g.createRadialGradient(-12, -16, 10, 0, 0, 102);
  bg.addColorStop(0, '#f7f0de'); bg.addColorStop(0.72, '#f1e7cf'); bg.addColorStop(1, '#ddcda8');
  g.fillStyle = bg; g.fillRect(-100, -100, 200, 200);
  const ink = '#1d1a18';
  g.strokeStyle = ink; g.fillStyle = ink;
  g.lineWidth = 0.7;
  for (const r of [94, 86.5]) { g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke(); }
  for (let i = 0; i < 60; i++) {
    g.save(); g.rotate(i / 60 * TAU);
    const five = i % 5 === 0;
    g.lineWidth = five ? 2.4 : 0.9;
    g.beginPath(); g.moveTo(0, -86.5); g.lineTo(0, -94); g.stroke();
    g.restore();
  }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '600 21px Georgia, "Times New Roman", "Liberation Serif", serif';
  for (let i = 1; i <= 12; i++) {
    const w = i / 12 * TAU;
    g.fillText(String(i), Math.sin(w) * 72, -Math.cos(w) * 72 + 1);
  }
  g.font = 'italic 8.5px Georgia, "Times New Roman", "Liberation Serif", serif';
  g.fillText('Schachuhr', 0, -29);
  // Kleine Sekunde
  g.save(); g.translate(0, 38);
  g.lineWidth = 0.6;
  for (const r of [18, 15]) { g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke(); }
  for (let i = 0; i < 12; i++) { g.save(); g.rotate(i / 12 * TAU); g.lineWidth = i % 3 ? 0.6 : 1.2; g.beginPath(); g.moveTo(0, -15); g.lineTo(0, -18); g.stroke(); g.restore(); }
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Schlanker Breguet-artiger Zeiger, Länge entlang +y. */
function handShape(length, width, tail) {
  const s = new THREE.Shape(), w = width / 2, e = length * 0.66;
  s.moveTo(-w * 0.8, -tail);
  s.quadraticCurveTo(0, -tail - 0.8, w * 0.8, -tail);
  s.lineTo(w * 0.55, 0);
  s.lineTo(w * 0.6, e - w * 1.9);
  s.quadraticCurveTo(w * 2.4, e, w * 0.5, e + w * 2.6);
  s.lineTo(0.14, length);
  s.lineTo(-0.14, length);
  s.lineTo(-w * 0.5, e + w * 2.6);
  s.quadraticCurveTo(-w * 2.4, e, -w * 0.6, e - w * 1.9);
  s.lineTo(-w * 0.55, 0);
  s.closePath();
  return s;
}

function extruded(shape, thickness, bevel, detail) {
  const m = new MeshBuilder();
  addExtrusion(m, shape, thickness, bevel, detail);
  return m.finish();
}

export function createClock({ renderer, quality = 'high' } = {}) {
  const detail = DETAIL[quality] ?? DETAIL.high;
  const coat = quality === 'low' ? 0 : 0.7;
  const group = new THREE.Group();
  group.name = 'schachuhr';
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };

  const volume = keep(createNoiseVolume());
  const wood = keep(new WoodMaterial({
    volume, wood: WOODS.mahogany,
    offset: new THREE.Vector3(17, 420, -8),
    grain: new THREE.Matrix3().set(0, 1, 0, 1, 0, 0, 0, 0, 1), // Maserung waagerecht (x)
    roughness: coat ? 0.42 : 0.3, clearcoat: coat, clearcoatRoughness: 0.12, simple: quality === 'low',
  }));
  const brass = keep(new THREE.MeshStandardMaterial({ color: 0xc79a4b, metalness: 1, roughness: 0.24 }));
  const steel = keep(new THREE.MeshStandardMaterial({ color: 0x141c33, metalness: 0.85, roughness: 0.3 }));
  const flagRed = keep(new THREE.MeshStandardMaterial({ color: 0x8e120c, metalness: 0.1, roughness: 0.42 }));
  const dialTexture = keep(drawDial(quality === 'low' ? 512 : 1024));
  if (renderer) dialTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const dialMaterial = keep(new THREE.MeshStandardMaterial({ map: dialTexture, roughness: 0.5, metalness: 0 }));
  const glass = keep(new THREE.MeshPhysicalMaterial({
    color: 0xffffff, transparent: true, opacity: 0.07, roughness: 0.03, metalness: 0,
    clearcoat: 1, clearcoatRoughness: 0.02, depthWrite: false,
  }));

  const addMesh = (geometry, material, { shadow = true, parent = group } = {}) => {
    keep(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // --- Gehäuse: Sockel, Korpus, Deckleiste ------------------------------------
  {
    const m = new MeshBuilder();
    const part = (w, y0, h, depth, r, bevel) => {
      const b = new MeshBuilder();
      addExtrusion(b, roundedRect(w - 2 * bevel, h - 2 * bevel, r), depth, bevel, detail);
      const g = b.finish(1);
      m.add(g, { matrix: new THREE.Matrix4().makeTranslation(0, y0 + bevel, 0) });
      g.dispose();
    };
    part(200, 2.2, 9.5, 55, 1.2, 1.5);
    part(196.5, 11.4, 2.4, 52, 0.4, 0.7);
    part(193, 13.2, CASE_TOP - 13.2, 47, 7, 1.8);
    addMesh(m.finish(), wood).name = 'uhr-gehaeuse';
  }

  // --- Messing: Lünetten, Füße, Führungshülsen, Rückseite ----------------------
  const brassParts = new MeshBuilder();
  const place = (g, matrix) => { brassParts.add(g, { matrix }); };
  const toFront = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  const toBack = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
  {
    const R = DIAL_R;
    const bezel = turned(new Profile(R + 4.2, -1)
      .l(R + 4.2, 0.9).a(R + 3.0, 2.0, 0.35).l(R + 2.7, 2.0).a(R + 0.9, 3.7, 0.7).l(R + 0.3, 3.7).a(R - 0.4, 3.0, 0.2).b(R - 0.6, 1.8, R - 0.9, 1.0, R - 1.2, 0.4).l(R - 1.2, -0.6), detail);
    const foot = turned(new Profile(0, 0).l(4.2, 0).a(4.0, 2.4, 0.5).l(0, 2.4), detail, Math.round(detail.segments / 2));
    const sleeve = turned(new Profile(7.4, -0.5).l(7.4, 0.9).a(6.6, 1.7, 0.3).l(5.9, 1.8).a(5.4, 3.0, 0.3).l(4.3, 3.1).l(4.3, -0.5), detail, Math.round(detail.segments * 0.7));
    const plate = turned(new Profile(R - 2, -0.5).l(R - 2, 0.6).l(0, 0.8), detail);
    const knob = turned(new Profile(1.8, 0).l(1.8, 3).l(4.6, 3.2).a(4.6, 6.4, 0.5).l(3.6, 6.8).b(2, 7.3, 1, 7.4, 0, 7.4), detail, Math.round(detail.segments / 2));
    const small = turned(new Profile(1.3, 0).l(1.3, 2.4).l(3.1, 2.6).a(3.1, 5.0, 0.4).l(0, 5.4), detail, Math.round(detail.segments / 2));
    for (const s of [-1, 1]) {
      place(bezel, toFront(s * DIAL_X, DIAL_Y, FRONT));
      place(sleeve, new THREE.Matrix4().makeTranslation(s * DIAL_X, CASE_TOP, 0));
      place(plate, toBack(s * DIAL_X, DIAL_Y, -FRONT));
      place(knob, toBack(s * DIAL_X - 11, DIAL_Y - 8, -FRONT - 0.6));
      place(small, toBack(s * DIAL_X + 11, DIAL_Y + 8, -FRONT - 0.6));
      for (const z of [-20, 20]) place(foot, new THREE.Matrix4().makeTranslation(s * 90, 0, z));
    }
    // Zierschraube zwischen den Blättern
    const stud = turned(new Profile(3.0, -0.5).l(3.0, 0.5).a(0, 1.5, 0.35), detail, Math.round(detail.segments / 2));
    place(stud, toFront(0, DIAL_Y + 26, FRONT));
    place(stud, toFront(0, DIAL_Y - 26, FRONT));
    for (const g of [bezel, foot, sleeve, plate, knob, small, stud]) g.dispose();
    addMesh(brassParts.finish(), brass).name = 'uhr-messing';
  }

  // --- Zifferblätter, Zeiger, Fallblättchen, Glas ------------------------------
  const seg = detail.segments;
  const dialGeometry = keep(new THREE.CircleGeometry((DIAL_R - 0.6) / 1000, seg));
  const glassGeometry = (() => {
    // Flach gewölbtes Uhrglas
    const g = turned(new Profile(DIAL_R - 0.3, 2.6).b(DIAL_R * 0.7, 4.0, DIAL_R * 0.35, 4.7, 0, 4.8), detail);
    g.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2)).scale(0.001, 0.001, 0.001);
    return keep(g);
  })();
  const hourGeometry = keep(extruded(handShape(18.5, 2.3, 4.5), 0.45, 0.12, detail));
  const minuteGeometry = keep(extruded(handShape(27.5, 1.7, 5.5), 0.45, 0.12, detail));
  const secondGeometry = keep(extruded(handShape(5.2, 0.55, 1.6), 0.25, 0.05, detail));
  const hubGeometry = keep((() => {
    const g = turned(new Profile(1.75, 0).l(1.75, 2.0).a(0, 2.7, 0.3), detail, Math.round(seg / 2));
    return g.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2)).scale(0.001, 0.001, 0.001);
  })());
  const flagGeometry = keep((() => {
    // Hängt lokal entlang -y, Drehpunkt im Ursprung
    const s = new THREE.Shape();
    s.moveTo(-0.45, 0.5); s.lineTo(0.45, 0.5); s.lineTo(0.5, -4.2); s.lineTo(1.5, -5.0);
    s.lineTo(0, -8.0); s.lineTo(-1.5, -5.0); s.lineTo(-0.5, -4.2); s.closePath();
    return extruded(s, 0.35, 0.08, detail);
  })());
  const buttonGeometry = keep((() => {
    const m = new MeshBuilder();
    const pts = new Profile(0, -8).l(3.9, -8).l(3.9, 6.2).l(4.8, 6.6).a(8.4, 8.0, -0.3).a(8.4, 11.0, 0.9).b(7.4, 12.6, 4.0, 13.2, 0, 13.3)
      .sample({ ...detail, angle: Math.min(detail.angle, 18) });
    m.lathe(pts, Math.round(seg * 0.8));
    return m.finish();
  })());

  const sides = {};
  for (const [color, s] of [['w', 1], ['b', -1]]) {
    const face = new THREE.Group();
    face.position.set(s * DIAL_X / 1000, DIAL_Y / 1000, FRONT / 1000);
    group.add(face);
    const put = (g, mat, z, shadow = true) => {
      const m = new THREE.Mesh(g, mat);
      m.position.z = z / 1000; m.castShadow = shadow; m.receiveShadow = true;
      face.add(m);
      return m;
    };
    put(dialGeometry, dialMaterial, 0.35, false);
    const second = put(secondGeometry, steel, 0.8);
    second.position.y = -0.38 * (DIAL_R - 0.6) / 1000;
    const hour = put(hourGeometry, steel, 1.1);
    const minute = put(minuteGeometry, steel, 1.9);
    put(hubGeometry, brass, 0.3);
    const flag = put(flagGeometry, flagRed, 2.5);
    flag.position.y = 0.0295;
    const lens = put(glassGeometry, glass, 0, false);
    lens.receiveShadow = false;
    lens.renderOrder = 2;
    const button = new THREE.Mesh(buttonGeometry, brass);
    button.castShadow = button.receiveShadow = true;
    button.position.set(s * DIAL_X / 1000, CASE_TOP / 1000, 0);
    group.add(button);
    sides[color] = { hour, minute, second, flag, button, ms: 0, fall: 0, press: 0, target: 0, lift: 0 };
  }

  let active = null, sinceSet = 0, first = true;

  function show(side) {
    const minutes = side.ms / 60000;
    // Uhrzeigersinn ist (von vorn gesehen) negative Drehung um z.
    side.minute.rotation.z = (minutes % 60) / 60 * Math.PI * 2;
    side.hour.rotation.z = (minutes % 720) / 720 * Math.PI * 2;
    side.second.rotation.z = (Math.ceil(side.ms / 200) * 0.2 % 60) / 60 * Math.PI * 2;
    // Der Minutenzeiger hebt das Blättchen auf den letzten drei Minuten an.
    side.lift = side.ms > 0 ? 1.45 * Math.max(0, 1 - side.ms / 180000) : 0;
  }

  function setTimes(whiteMs, blackMs, activeColor = null) {
    sides.w.ms = Math.max(0, whiteMs || 0);
    sides.b.ms = Math.max(0, blackMs || 0);
    active = activeColor === 'w' || activeColor === 'b' ? activeColor : null;
    sinceSet = 0;
    // Wer am Zug ist, dessen Drücker steht oben; der andere ist gedrückt.
    sides.w.target = active === null ? 0 : active === 'w' ? 1 : -1;
    sides.b.target = -sides.w.target;
    show(sides.w); show(sides.b);
    if (first) {
      first = false;
      for (const s of [sides.w, sides.b]) { s.press = s.target; s.fall = s.lift; }
      update(0);
    }
  }

  /** dt in Sekunden. */
  function update(dt) {
    const step = Math.min(Math.max(dt || 0, 0), 0.1);
    // Zwischen zwei setTimes-Aufrufen kurz weiterlaufen, damit nichts ruckelt.
    if (active && sinceSet < 1.2) {
      sinceSet += step;
      const s = sides[active];
      if (s.ms > 0) { s.ms = Math.max(0, s.ms - step * 1000); show(s); }
    }
    for (const s of [sides.w, sides.b]) {
      s.press += (s.target - s.press) * (1 - Math.exp(-step * 26));
      s.button.position.y = (CASE_TOP + 1.2 + s.press * BUTTON_TRAVEL) / 1000;
      s.fall += (s.lift - s.fall) * (1 - Math.exp(-step * (s.lift < s.fall ? 18 : 8)));
      s.flag.rotation.z = s.fall;
    }
  }

  setTimes(0, 0, null);
  first = true;

  return {
    group,
    setTimes,
    update,
    dispose() {
      group.removeFromParent();
      for (const d of disposables) d.dispose();
      disposables.length = 0;
    },
  };
}
