# Terminal – Einrichtung der Statistik

Die Statistik ist erst aktiv, wenn die D1-Datenbank und die drei Worker-Secrets eingerichtet und die Migration angewendet wurden.

## 1. D1-Datenbank erstellen

Erstelle in Cloudflare eine D1-Datenbank mit dem Namen `terminal-analytics`. Trage danach die von Cloudflare angezeigte Datenbank-ID in `wrangler.toml` ein:

```toml
[[d1_databases]]
binding = "DB"
database_name = "terminal-analytics"
database_id = "HIER_DIE_ECHTE_DATABASE_ID_EINTRAGEN"
```

Die Platzhalter-ID darf nicht so stehen bleiben.

## 2. Datenbankschema anwenden

Im Projektverzeichnis ausführen:

```bash
npx wrangler d1 migrations apply terminal-analytics --remote
```

Dadurch werden Besucherstatistik und Login-Sperre angelegt. Die Migration `0002_separate_ip_location_consent.sql` ergänzt getrennte Felder für IP- und Standortfreigabe.

## 3. Drei Worker-Secrets setzen

Lege einen neuen, langen und zufälligen Admin-Zugangscode fest. Verwende nicht den Code, der bereits in einem Chat geschrieben wurde. Setze ihn ausschließlich als Cloudflare-Secret:

```bash
npx wrangler secret put ADMIN_CODE
npx wrangler secret put ADMIN_SESSION_SECRET
npx wrangler secret put ADMIN_IPS
```

Bei jeder Eingabe fragt Wrangler den geheimen Wert ab. Für `ADMIN_SESSION_SECRET` verwende einen langen zufälligen Wert. Für `ADMIN_IPS` gib deine erlaubte öffentliche IPv4- und IPv6-Adresse als einen Wert ein, durch Komma getrennt. Die Werte werden nur als Cloudflare-Secret gespeichert und nicht in GitHub eingetragen. Cloudflare prüft die anfragende IP serverseitig über `CF-Connecting-IP`. Wenn sich eine Adresse ändert, muss das Secret aktualisiert werden. Speichere keinen dieser drei Werte in HTML, JavaScript, GitHub-Dateien oder öffentlichen Variablen.

## 4. Deployen

```bash
npx wrangler deploy
```

Die Website zeigt oben automatisch `Admin` oder `User` an. Das Admin-Dashboard liegt anschließend unter `/admin.html`. Nur die freigegebenen IP-Adressen dürfen sich dort zusätzlich mit dem Admin-Code anmelden. Die IP-Sperre ist eine zusätzliche Schranke, kein alleiniger Identitätsnachweis. Besucher können dort keine Daten abrufen: Die Daten-API verlangt eine gültige, serverseitig signierte Sitzung. Der Zugangscode wird serverseitig geprüft; nach acht Fehlversuchen innerhalb von 15 Minuten wird die IP für weitere Anmeldeversuche vorübergehend gebremst.

## Was gespeichert wird

- Nur bei Statistik-Einwilligung: zufällige Browserkennung, erster/letzter Besuch und Besuchszahl. Diese pseudonyme Besucherstatistik bleibt zustimmungspflichtig und wird nicht stillschweigend erfasst.
- Nur bei zusätzlicher IP-Freigabe: IP-Adresse.
- Nur bei zusätzlicher Standortfreigabe: ungefähre Cloudflare-Standortdaten.
- Browser-Agent, Passwörter, vollständiger Browserverlauf und Inhalte anderer Tabs werden nicht in der Statistikdatenbank gespeichert.

Ein Browserwechsel, das Löschen der Website-Daten oder ein privates Fenster kann als neuer Besucher gezählt werden. Es ist keine zuverlässige Identifizierung einer realen Person.

## Datenschutz

Cloudflare erhält die IP-Adresse technisch bereits beim Verbindungsaufbau. Ein Zustimmungsfeld kann diese Übermittlung an den Hosting-Anbieter nicht verhindern; es steuert hier nur, ob die Terminal-Anwendung IP- und Standortdaten zusätzlich in ihrer D1-Datenbank speichert. Vor einem Einsatz mit echten Kunden müssen Datenschutzhinweise, Rechtsgrundlage, Speicherdauer, Widerruf und Löschprozess geprüft werden. Bitte richte das nicht ohne eine verantwortliche erwachsene Person bzw. fachkundige Datenschutzprüfung für echte Kunden ein.
