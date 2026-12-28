// Browser-Speicher, der im privaten Modus oder bei vollem Speicher nie eine Ausnahme wirft.
const hole = (art) => {
  try { return globalThis[art] ?? null; } catch { return null; }
};

export function lies(schluessel, art = 'localStorage') {
  try { return JSON.parse(hole(art)?.getItem(schluessel) ?? 'null'); } catch { return null; }
}

export function schreib(schluessel, wert, art = 'localStorage') {
  try { hole(art)?.setItem(schluessel, JSON.stringify(wert)); } catch { /* gilt dann nur für diese Sitzung */ }
}

export function vergiss(schluessel, art = 'localStorage') {
  try { hole(art)?.removeItem(schluessel); } catch { /* nichts zu löschen */ }
}
