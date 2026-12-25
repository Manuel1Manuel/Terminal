# Terminal – Einrichtung der Statistik

Die Statistik ist aktiv, sobald die D1-Datenbank eingerichtet, alle drei SQL-Migrationen angewendet und das Worker-Secret gesetzt wurden.

## 1. D1-Datenbank

Die D1-Datenbank heißt `terminal-analytics`. Ihre ID ist bereits in `wrangler.toml` hinterlegt.

## 2. Datenbankschema

Die Tabellen werden durch die Migrationen angelegt:

- `0001_create_visitors.sql`
- `0002_separate_ip_location_consent.sql`
- `0003_create_visitor_events.sql`

Führe alle drei SQL-Migrationen in der Cloudflare-D1-Konsole aus. Die dritte Migration legt die einzelnen Besuchszeitpunkte für die Diagramme an.

## 3. Ein einziges Worker-Secret setzen

Lege einen langen, zufälligen Admin-Code fest und speichere ihn ausschließlich als Cloudflare-Secret mit dem Namen:

```text
ADMIN_CODE
```

In der Cloudflare-Oberfläche findest du das unter **Workers & Pages → terminal → Settings → Variables and Secrets**. Wähle **Add** und anschließend den Typ **Secret**. Trage als Namen `ADMIN_CODE` und als Wert deinen geheimen Code ein.

Der Admin-Code wird serverseitig geprüft und zugleich als Schlüssel zur Signierung der Admin-Sitzung verwendet. Er wird nicht in HTML, JavaScript oder GitHub-Dateien gespeichert. Die Admin-Sitzung ist auf acht Stunden begrenzt und wird als HttpOnly-, Secure- und SameSite-Cookie gesetzt.

Es gibt keine IP-Allowlist und kein separates Session-Secret. Für den Admin-Zugang wird keine IP-Adresse gespeichert oder als Zugangsvoraussetzung verwendet. Besucher-IP- und Standortdaten bleiben davon getrennt und werden nur nach der jeweiligen ausdrücklichen Einwilligung in der Statistikdatenbank gespeichert.

## 4. Deployen

Nach dem Speichern des Secrets kann Cloudflare den neuesten GitHub-Commit erneut deployen. Alternativ:

```bash
npx wrangler deploy
```

Das Admin-Dashboard liegt unter `/admin.html`. Auf der Hauptseite wird **Admin** angezeigt, wenn eine gültige Admin-Sitzung besteht; andernfalls **User**.

## Was gespeichert wird

- Nur bei Statistik-Einwilligung: zufällige Browserkennung, erster/letzter Besuch, Besuchszahl und einzelne Besuchszeitpunkte. Das Admin-Dashboard zeigt daraus pro Besucher ein Tagesdiagramm.
- Die Auswahl wird nach ausdrücklicher Bestätigung im jeweiligen Browserprofil gespeichert und bei weiteren Besuchen nicht erneut abgefragt. Über **Datenschutzeinstellungen ändern oder widerrufen** kann sie geändert werden. Die Kennung gilt nur für dieses Browserprofil, nicht für alle Geräte mit derselben IP-Adresse.
- Nur bei zusätzlicher IP-Freigabe: IP-Adresse.
- Nur bei zusätzlicher Standortfreigabe: ungefähre Cloudflare-Standortdaten.

Ein Browserwechsel, das Löschen der Website-Daten oder ein privates Fenster kann als neuer Besucher gezählt werden. Die Besucherkennung identifiziert keine reale Person zuverlässig.

## Datenschutz

Cloudflare erhält die IP-Adresse technisch bereits beim Verbindungsaufbau. Die Zustimmungsfelder steuern, ob die Terminal-Anwendung IP- und Standortdaten zusätzlich in ihrer D1-Datenbank speichert. Vor einem Einsatz mit echten Kunden müssen Datenschutzhinweise, Rechtsgrundlage, Speicherdauer, Widerruf und Löschprozess geprüft werden. Bitte richte das nicht ohne eine verantwortliche erwachsene Person bzw. fachkundige Datenschutzprüfung für echte Kunden ein.
