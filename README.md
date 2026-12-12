# agridoc Redaktion – PWA

Single-User-Cockpit für Peter. Kein Login, kein Backend, keine WordPress-Anmeldung. Fine-grained GitHub-Token im Browser, alles über Git.

## Start

```bash
python3 -m http.server 8080
```

Dann `http://localhost:8080/` öffnen. Für die Installation als PWA braucht es HTTPS (GitHub Pages) oder localhost.

## Token

Fine-grained PAT nur für `chillyconcane/agridoc-intern`:

- Contents: Read and write
- Pull requests: Read and write
- Issues: Read and write
- Actions: Read and write

Der Token liegt nur im `localStorage` (`agridoc.token`), wird nur an `api.github.com` gesendet und kann über „Token löschen“ entfernt werden.

## Was die App macht

- **Beiträge:** Liste aus `redaktion/drafts/*.json` mit Region-Filter. Ein Klick öffnet den Beitrag auf einer eigenen Seite (`#/draft/<id>`): Titel/Teaser/Region/Inhalt bearbeiten (der Inhalt steht als gerenderte Vorschau da, der Quellcode klappt unter „Quellcode (HTML) bearbeiten" auf), QAD-Preview (Quellen, Aussagen, Blocker, `auto_publish_ok`), **Speichern (automerge)** committet direkt auf den Default-Branch, Freischalten ruft die Action. Über den Feldern steht das **Beitragsbild** als Vorschau: dieselbe Karte, die `automation/beitragsbild.py` rendert, live aus Titel, Rubrik und Region (Systemschrift; das fertige Bild nutzt Inter und Logo). Zurück über „← Alle Beiträge" oder die Browsertaste.
- **Kasten „Was bedeutet das?“:** eigene Vorschau mit Satzzähler (2–4) neben dem Fließtext, damit Doppelungen auffallen; zu jedem Befund-Code steht ein kurzer Reparaturhinweis (`box_too_long`, `box_too_short`, `box_repeats_body` und die übrigen).
- **Freischalten:** ruft die GitHub Action `freischalten.yml` per `workflow_dispatch` auf. Die Action prüft die QAD und veröffentlicht mit den WordPress-Secrets. Die PWA hat keine WP-Zugangsdaten.
- **Region:** Badge und Filter (AT/DE/CH/EU · Bundesland/Kanton); Korrektur im Draft-Formular; `recht`/`foerderung` brauchen eine sichere Jurisdiktion.
- **Feeds:** `automation/feeds.json` bearbeiten; Speichern committet.
- **Rubriken:** `stil/rubriken.json` (auto_publish, human_review, Bildpolitik); Speichern committet.
- **Themenprofil:** `automation/topic-profile.json` als JSON; Speichern committet.
- **Zeitplan:** Cron und Trockenlauf in `.github/workflows/feed-drafts.yml`; Speichern committet. „Jetzt aktualisieren“ startet `feed-drafts` mit `dry_run=false`.
- **Status:** letzte Workflow-Läufe und Commits.

Alles ist **online-only**. Es gibt keine Offline-Warteschlange und keine WordPress-REST-Aufrufe in der PWA. Der Service Worker cached nur die App-Hülle; `api.github.com` wird nie gecacht.

## Daten

- `redaktion/drafts/<id>.json`: Draft + QAD. Wird von der Automation bzw. `scripts/import_drafts_to_git.py` geschrieben.
- `redaktion/qad/` ist optional; aktuell steckt die QAD im Draft.
- Die WordPress-Entwürfe sind nur das Ergebnis der Freischalten-Action.

## Deploy

Dieses Repo enthält nur die Hülle; Daten liegen in `chillyconcane/agridoc-intern`.

Deploy über GitHub Pages: `.github/workflows/pages.yml` baut die Hülle bei jedem Push auf `main`.

- Einmalig in den Repo-Einstellungen unter „Pages" die Quelle „GitHub Actions" wählen; die API nimmt dafür keine App-Tokens an.
- Adresse: https://chillyconcane.github.io/agridoc-pwa/
- HTTPS kommt von GitHub, damit ist die PWA installierbar.
- Der frühere FTP-Upload nach `/redaktion/` auf der WordPress-Site entfällt.

## Sicherheit

- Keine Drittanbieter-Skripte, keine CDNs; CSP im `index.html`.
- Keine WordPress-Zugangsdaten, keine GitHub-Tokens im Repo.
- Der Token ist ein Fine-grained PAT; bei Verlust sofort widerrufen.
- Auto-Publish bleibt in der OpenHands-Automation; die PWA zeigt nur den Status.
