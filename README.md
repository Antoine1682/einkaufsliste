# Einkaufsliste

Eine gemeinsame Einkaufsliste. Kein eigenes Konto für die Besucher. Die Seite ist statisch und speichert alles in Supabase.

Öffentliche Adresse, sobald GitHub Pages läuft: https://antoine1682.github.io/einkaufsliste/

## Einmal einrichten

1. Auf [supabase.com](https://supabase.com) ein Projekt anlegen.
2. Im SQL-Editor den gesamten Inhalt von `supabase/schema.sql` ausführen.
3. Unter Project Settings → API die Project URL und den **anon public** Key kopieren.
4. In `public/config.js` die beiden Platzhalter ersetzen. Den Service-Role-Key nicht in diese Datei schreiben.
5. Unter Database → Publications prüfen, dass `items`, `trips`, `trip_items` und `app_meta` bei `supabase_realtime` stehen. Das Skript fügt sie hinzu, falls die Publication existiert.
6. Optional: die Erweiterung `pg_cron` einschalten und `schema.sql` noch einmal ausführen. Ohne pg_cron löschen offene Browser den Papierkorb, sobald etwas älter als 24 Stunden ist.
7. Das Repo auf GitHub nach `Antoine1682/einkaufsliste` schieben. Unter Settings → Pages die Quelle **GitHub Actions** wählen. Jeder Push auf `main` veröffentlicht den Ordner `public`.

## Alte Liste übernehmen

Die JSON-Datei ist die Antwort von `GET /api/state` des alten Servers (`items`, `history`, `trash`).

```bash
SUPABASE_URL="https://DEIN_PROJEKT.supabase.co" \
SUPABASE_SERVICE_ROLE_KEY="service_role_key" \
node scripts/import-from-json.mjs state.json
```

Der Service-Role-Key bleibt nur in dieser Befehlszeile. IDs, Reihenfolge, Mengen, Liste oder Warenkorb, Verlauf und Papierkorb-Zeiten bleiben erhalten. Abgelaufener Papierkorb (älter als 24 Stunden) wird nicht importiert. Das Skript kann erneut laufen.

## Lokal ansehen

Den Ordner `public` mit einem kleinen Webserver öffnen, nicht als Datei. Zum Beispiel:

```bash
python3 -m http.server 8741 --directory public
```

Dann http://127.0.0.1:8741/

Ohne ausgefüllte `config.js` zeigt die Seite einen Hinweis statt einer leeren Liste.

## Tests

```bash
node --test
```

## Bedienung

- **Artikel hinzufügen** legt eine Zeile oben an. Nach dem Benennen rutscht sie nach unten.
- Der Stift bearbeitet Name und Anzahl. Antippen der Zeile wählt sie nur aus.
- Ziehen am Griff sortiert. Wischen nach links oder rechts legt in den Warenkorb bzw. zurück.
- **Artikel löschen** verschiebt in den Papierkorb. Nach 24 Stunden ist der Artikel weg.
- Im Papierkorb: einzeln wiederherstellen oder löschen. **Alle wiederherstellen** und **Papierkorb leeren** fragen vorher nach.
- **Einkauf beenden** leert Liste und Warenkorb und schreibt den Warenkorb in den Verlauf (runder Pfeil).
- **Live** bedeutet, dass die gemeinsame Liste gerade erreichbar ist.
- Der Kochmützen-Knopf sucht Rezepte auf Chefkoch. **Zutaten hinzufügen** legt sie auf die Liste und merkt das Rezept unter **Meine Rezepte**.

Die Rezeptsuche läuft über die Edge Function `chefkoch`:

```bash
supabase functions deploy chefkoch --no-verify-jwt
```

Zusätzlich zum ersten Schema die Datei `supabase/migrations/20261128150000_recipes.sql` im SQL-Editor ausführen, wenn das Projekt schon besteht. `schema.sql` enthält dieselbe Änderung für neue Projekte. Gespeicherte Rezepte lassen sich mit `supabase/migrations/20261128160500_delete_saved_recipe.sql` löschen. Standardprodukte kommen mit `supabase/migrations/20261128193000_staples.sql`.

## Einkaufsliste Familie

Eine zweite Seite mit einem gemeinsamen Familienkonto (Name und Passwort, keine E-Mail) liegt unter `familie/`. Sie nutzt dasselbe Supabase-Projekt, aber nur neue Tabellen mit dem Präfix `fam_`. Einrichtung, Auth-Einstellungen und die Seiten-Adresse stehen in `familie/README.md`. Die öffentliche Liste hier bleibt ohne Anmeldung.
