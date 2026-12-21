import * as THREE from 'three';
import { PLANET_VARS, SurfaceExplorer, planetParams, type PlanetParams } from './surfaceExplorer';

export interface LandablePlanet { name: string; type: string; seed: number; position: () => THREE.Vector3 }
export interface SunControls { color: (hex: string) => void; size: (f: number) => void; gravity: (f: number) => void }

/** Zusatz-Oberfläche: Planetenwahl, Landen, Variablen für Planet und Sonne. */
export class ExplorerMode {
  active: SurfaceExplorer | null = null;
  extra: () => LandablePlanet[] = () => [];
  private root = document.createElement('div');
  private params: PlanetParams[];
  private index = 0;
  private sunColor = new THREE.Color(0xffa654);
  private sunSize = 1;
  private shadowsBefore = false;

  constructor(private renderer: THREE.WebGLRenderer, container: HTMLElement, private planets: LandablePlanet[], private keys: Record<string, boolean>, sun: SunControls) {
    this.params = planets.map((p) => planetParams(p.type, p.seed));
    this.root.style.cssText = 'position:fixed;inset:0;z-index:30;pointer-events:none;font:13px system-ui;color:#eee';
    const box = 'pointer-events:auto;position:absolute;background:rgba(8,10,20,.82);border-radius:10px;padding:8px 10px';
    this.root.innerHTML = `<div style="${box};right:10px;top:10px;max-height:70vh;overflow:auto">
      <button data-a="menu">Planeten &amp; Sonne</button> <button data-a="land">Landen (L)</button>
      <div data-id="menu" hidden><p><select data-id="sel">${planets.map((p, i) => `<option value="${i}">${p.name}</option>`).join('')}</select> <button data-a="random">Zufällig</button></p>
      <div>WASD bewegen, Pfeile umschauen, Shift schneller; F schaltet Flug um, Leertaste/Ctrl steigen/sinken</div><div data-id="vars"></div><hr><label>Sonnenfarbe <input type="color" data-s="color" value="#ffa654"></label><br>
      <label>Sonnengröße <input type="range" data-s="size" min=".4" max="2" step=".05" value="1"></label><br>
      <label>Sonnengravitation <input type="range" data-s="gravity" min="0" max="3" step=".1" value="1"></label></div></div>`;
    container.appendChild(this.root);

    this.root.querySelectorAll('button').forEach((b) => (b.style.cssText += ';font:inherit;color:#111;background:#e8e4dc;border:0;border-radius:7px;padding:7px 9px'));
    this.q('[data-a=menu]').onclick = () => (this.q('[data-id=menu]').hidden = !this.q('[data-id=menu]').hidden);
    this.q('[data-a=land]').onclick = () => (this.active ? this.takeOff() : this.land(this.index));
    this.q('[data-a=random]').onclick = () => {
      const p = this.params[this.index] as Record<string, number>;
      PLANET_VARS.forEach(([k, , a, b]) => (p[k] = a + Math.random() * (b - a)));
      p.seed = Math.floor(Math.random() * 1e5);
      this.refresh();
    };
    (this.q('[data-id=sel]') as HTMLSelectElement).onchange = (e) => { this.index = +(e.target as HTMLSelectElement).value; this.refresh(); };
    this.root.querySelectorAll<HTMLInputElement>('[data-s]').forEach((input) => (input.oninput = () => {
      if (input.dataset.s === 'color') { this.sunColor.set(input.value); sun.color(input.value); }
      else if (input.dataset.s === 'size') { this.sunSize = +input.value; sun.size(+input.value); }
      else sun.gravity(+input.value);
    }));
    // Fokus lösen, damit Leertaste und Pfeile nur das Spiel steuern
    this.root.addEventListener('click', (e) => { if (e.target instanceof HTMLButtonElement) e.target.blur(); });
    this.root.addEventListener('change', (e) => (e.target as HTMLElement).blur());
    this.vars();
  }

  private q(s: string) { return this.root.querySelector(s) as HTMLElement; }
  private vars() {
    const host = this.q('[data-id=vars]'); host.innerHTML = '';
    for (const [key, label, min, max] of PLANET_VARS) {
      const row = document.createElement('label'); row.style.display = 'block'; row.textContent = label + ' ';
      const input = Object.assign(document.createElement('input'), { type: 'range', min: String(min), max: String(max), step: String((max - min) / 200) });
      input.value = String(this.params[this.index][key]);
      input.onchange = () => { this.params[this.index][key] = +input.value; if (this.active) this.land(this.index); };
      row.appendChild(input); host.appendChild(row);
    }
  }
  private refresh() { this.vars(); if (this.active) this.land(this.index); }

  landNearest(from: THREE.Vector3) {
    if (this.active) return this.takeOff();
    for (const p of this.extra()) {
      const known = this.planets.findIndex((q) => q.name === p.name);
      if (known >= 0) { this.planets[known] = p; continue; }
      this.planets.push(p);
      this.params.push(planetParams(p.type, p.seed));
      this.q('[data-id=sel]').append(new Option(p.name, String(this.planets.length - 1)));
    }
    const dist = this.planets.map((p) => p.position().distanceToSquared(from));
    this.index = dist.indexOf(Math.min(...dist));
    (this.q('[data-id=sel]') as HTMLSelectElement).value = String(this.index);
    this.vars(); this.land(this.index);
  }

  land(i: number) {
    if (this.active) this.active.dispose(); else this.shadowsBefore = this.renderer.shadowMap.enabled;
    this.renderer.shadowMap.enabled = true;
    this.active = new SurfaceExplorer(this.params[i], this.sunColor, this.sunSize);
    this.q('[data-a=land]').textContent = 'Starten (L)';
  }

  takeOff() {
    this.active?.dispose(); this.active = null;
    this.renderer.shadowMap.enabled = this.shadowsBefore;
    this.q('[data-a=land]').textContent = 'Landen (L)';
    for (const k in this.keys) this.keys[k] = false;
  }

  render(dt: number) {
    const el = this.renderer.domElement;
    this.active!.update(dt, this.keys, el.clientWidth / el.clientHeight);
    this.renderer.render(this.active!.scene, this.active!.camera);
  }

  dispose() {
    this.takeOff();
    this.root.remove();
  }
}
