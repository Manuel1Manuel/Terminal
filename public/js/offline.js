// Meldet den Service Worker an und spielt neue Fassungen ein, sobald keine Partie läuft.
export async function richteOfflineEin(darfWechseln) {
  if (!('serviceWorker' in navigator)) return;
  let anmeldung;
  try {
    anmeldung = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  } catch (f) {
    console.warn('Offline-Betrieb nicht möglich:', f);
    return;
  }
  let angefragt = false;
  const versuche = () => {
    // Ohne bisherigen Controller ist es der erste Besuch: nichts zu wechseln.
    if (angefragt || !anmeldung.waiting || !navigator.serviceWorker.controller || !darfWechseln()) return;
    angefragt = true;
    anmeldung.waiting.postMessage('uebernehmen');
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (angefragt) location.reload(); });
  const beobachte = (sw) => sw?.addEventListener('statechange', () => { if (sw.state === 'installed') versuche(); });
  beobachte(anmeldung.installing);
  anmeldung.addEventListener('updatefound', () => beobachte(anmeldung.installing));
  versuche();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    versuche();
    anmeldung.update().catch(() => {}); // ohne Netz einfach beim nächsten Mal
  });
  // Bittet darum, die Dateien nicht wegzuräumen, wenn der Speicher knapp wird.
  navigator.storage?.persist?.().catch(() => {});
}
