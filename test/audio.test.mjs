import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { DATEIEN, createSound } from '../public/js/audio/sound.js';

const ordner = new URL('../public/sounds/', import.meta.url);
const vorhanden = readdirSync(ordner).filter((n) => /\.(wav|mp3|m4a|ogg)$/.test(n)).sort();
const erwartet = Object.entries(DATEIEN)
  .flatMap(([g, [n, e]]) => Array.from({ length: n }, (_, i) => `${g}-${i + 1}.${e}`)).sort();

/** Liest ein 16-Bit-Mono-WAV und liefert Abtastrate und Werte. */
function liesWav(name) {
  const b = readFileSync(new URL(name, ordner));
  assert.equal(b.toString('latin1', 0, 4), 'RIFF', name);
  let rate = 0, kanaele = 0, bits = 0, daten = null;
  for (let p = 12; p + 8 <= b.length;) {
    const art = b.toString('latin1', p, p + 4), laenge = b.readUInt32LE(p + 4);
    if (art === 'fmt ') { kanaele = b.readUInt16LE(p + 10); rate = b.readUInt32LE(p + 12); bits = b.readUInt16LE(p + 22); }
    if (art === 'data') daten = b.subarray(p + 8, p + 8 + laenge);
    p += 8 + laenge + (laenge & 1);
  }
  assert.ok(daten, `${name}: keine Daten`);
  const werte = Float32Array.from({ length: daten.length >> 1 }, (_, i) => daten.readInt16LE(i * 2) / 32768);
  return { rate, kanaele, bits, werte };
}

test('Jede erwartete Klangdatei ist da, keine überzählige', () => {
  assert.deepEqual(vorhanden, erwartet);
});

test('Jede Klangdatei steht mit Herkunft in QUELLEN.md', () => {
  const zeilen = readFileSync(new URL('QUELLEN.md', ordner), 'utf8').split('\n');
  for (const name of vorhanden) {
    const zeile = zeilen.find((z) => z.startsWith(`| \`${name}\` |`));
    assert.ok(zeile, `${name} fehlt`);
    assert.match(zeile, /Q[1-5]|Synthese/, name);
  }
});

test('Der verlangte Lizenztext liegt bei', () => {
  const text = readFileSync(new URL('LIZENZ-KaTrain.txt', ordner), 'utf8');
  assert.match(text, /Permission is hereby granted, free of charge/);
  assert.match(text, /Copyright 2020 Sander Land/);
});

test('Alles zusammen bleibt unter 600 KB', () => {
  const summe = vorhanden.reduce((s, n) => s + statSync(new URL(n, ordner)).size, 0);
  assert.ok(summe < 600_000, `${summe} Byte`);
});

test('WAV-Dateien: mono, 44,1 kHz, ohne Vorlauf, nicht übersteuert, sauber ausgeblendet', () => {
  for (const name of vorhanden.filter((n) => n.endsWith('.wav'))) {
    const { rate, kanaele, bits, werte } = liesWav(name);
    assert.deepEqual([rate, kanaele, bits], [44100, 1, 16], name);
    const spitze = werte.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    assert.ok(spitze > 0.1 && spitze < 0.95, `${name}: Spitze ${spitze}`);
    const beginn = werte.findIndex((x) => Math.abs(x) > spitze * 0.05) / rate;
    assert.ok(beginn < 0.005, `${name}: beginnt nach ${beginn} s`);
    const schluss = werte.slice(-40).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    assert.ok(schluss < 0.01, `${name}: endet mit ${schluss}`);
  }
});

test('Ohne WebAudio (und vor unlock) wirft nichts', async () => {
  const ton = createSound({ enabled: true, volume: 0.5 });
  for (const kind of ['place', 'capture', 'gibt-es-nicht', undefined]) ton.play(kind, { strength: 0.5 });
  ton.play('place', null);
  await ton.preload();
  ton.unlock(); ton.setEnabled(false); ton.setVolume(NaN); ton.suspend(); ton.resume(); ton.dispose(); ton.dispose();
  ton.play('place');
});
