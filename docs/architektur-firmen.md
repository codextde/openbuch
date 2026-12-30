---
title: "Architektur: Mehrere Firmen"
description: >-
  Wie OpenBuch mehrere Firmen in einer Installation trennt: eine Datenbank je Firma, die Zentrale für Zugänge, die
  Wahl der Firma je Anfrage und je Hintergrundlauf.
# Für Entwickler: nicht in der Suche der Website (entwicklung-befehle.md, „Navigation und Suche“)
search:
  exclude: true
---

# Mehrere Firmen

Aus Sicht der Nutzer steht das unter [Mehrere Firmen](mehrere-firmen.md). Kein Datensatz trägt eine Firmennummer: Jede Firma hat ihre eigene Datenbank mit dem ganzen Schema. Eine vergessene Bedingung in einer Abfrage kann deshalb keine fremden Zahlen liefern, Hash-Kette, Nummernkreise und Sperren gelten von selbst je Firma, und die Module bleiben, wie sie sind.

| Datenbank | Inhalt |
| --- | --- |
| `<name>` | Die erste Firma, unverändert seit vor der zweiten |
| `<name>_firma_<Nr>` | Jede weitere, `Nr` ab 2 |
| `<name>_zentrale` | Konten, Passwörter, Passkeys, zweiter Faktor und Sitzungen, dazu `openbuch_firmen` (Verzeichnis) und `openbuch_firmen_zugaenge` (wer wo einen Zugang hat, für den Umschalter) |

Mit nur einer Firma gibt es die beiden unteren nicht, und die Tabellen des Verzeichnisses sind leer.

## Welche Firma gilt

`server/firmen/kontext.ts` hält die Firma in einem `AsyncLocalStorage`. `db`, `env()` und jeder Merker aus `jeFirma` fragen dort nach. Gibt es mehrere Firmen und ist keine gewählt, wirft der Zugriff, statt die erste zu nehmen.

- **Anfragen:** `anfrage.ts` liest die Firma allein aus der Adresse `/f/<Kürzel>/…` und reicht die Anfrage ohne diesen Anfang weiter. Die Sitzung entscheidet nie, welche Firma gilt, nur ob die Person hinein darf. Auch der Inhalt einer Antwort entsteht in der Firma, etwa ein ZIP, das erst beim Lesen gebaut wird.
- **Ohne Kürzel:** Anmeldung, `/firmen` und die eingebaute Hilfe laufen in der Zentrale. Schnittstellen und Links mit Token gehören zur ersten Firma, ihre Adressen gab es schon vor der zweiten.
- **Unbekannt und ohne Zugang** antworten gleich: Eine erfundene Kennung läuft durch dieselbe App, in der Zentrale, wo sie nichts findet. Ohne Anmeldung nennt keine Weiterleitung eine Kennung.
- **Teilen und neue Tabs:** Das Cookie der zuletzt geöffneten Firma wählt nur für die Startseite, nie für einen Beleg. `NewTabLink` schreibt die Firma in die Adresse, und jede Firma hat ihr eigenes Manifest, also ihre eigene App.
- **Störungen:** Was mehrere Firmen liest (Umschalter, `/firmen`), geht über `wennErreichbar` (`erreichbar.ts`): vier Sekunden je Firma, danach eine halbe Minute Pause. Eine gesperrte Datenbank hält so keine andere Firma auf.
- **Geteilte Prozesse:** Was eine Warteschlange später aufruft, etwa der PDF-Leser zum Laden der nächsten Datei, liefe sonst im Rahmen des Auftrags davor. `pdf-leser.ts` bindet es an die eigene Anfrage, `merker.test.ts` meldet neue Stellen.
- **Hintergrund:** `inJederFirma` startet Scheduler und Abrufe je Firma, auch in einer, die im Betrieb dazukommt.
- **Befehle:** `firmaDesBefehls` und `jedeFirmaDesBefehls` in `verzeichnis.ts`, gesteuert über `HABEN_FIRMA`.
- **Oberfläche:** `openbuch/firmen/router.ts` setzt das `basepath` des Routers, `openbuch/vite-firmenpfad.ts` ergänzt beim Bauen den Anfang vor Adressen, die nicht durch den Router gehen (`href="/api/…"`, `fetch`).

## Regeln für neuen Code

- **Zustand im Speicher** nie als Konstante im Modul: `jeFirma(() => …)` für Fachliches, `firmenGlobal(() => …)` für das, was wirklich allen gehört.
- **Dateien** über den Dateispeicher oder unter `env().DOCUMENTS_DIR`, das je Firma ein eigenes Verzeichnis ist.
- **Umgebungsvariablen:** `server/firmen/umgebung.test.ts` verlangt für jede neue eine Entscheidung, ob sie für alle Firmen gilt. Zugangsdaten gelten nur für die erste.
- **Adressen in Mails und an Dritte** aus `env().BETTER_AUTH_URL`, das den Anfang der Firma schon trägt.
- **Im Browser** teilen sich alle Firmen `localStorage` und Service Worker: Was je Firma gilt, trägt `firmenPfad()` im Schlüssel (Beispiel: `openbuch/benachrichtigung/geraet.ts`). Wartende Scans (`openbuch/scanner`) tragen Zugang, Nummer und Adresse ihrer Firma selbst; `POST /api/belege/scan` vergleicht die Nummer mit der Firma der Adresse und lehnt sonst ab.
- **Anmeldung und Konto** über `inZentrale`, Rolle und Rechte aus der Datenbank der Firma (`kontoInFirma`).

## Anlegen und Umzug der Zugänge

„Neue Firma“ schreibt eine Bestellung ins Verzeichnis und startet `migrate.ts` als Kindprozess. Der legt die Datenbank an, spielt alle Migrationen ein und verlegt bei der zweiten Firma die Zugänge in die Zentrale (`aufteilen.ts`), in einer Transaktion und so, dass keine Sitzung endet. Vorher hält die laufende App jede Anfrage an, die etwas ändert (`umzug.ts`): Ein neues Passwort oder ein neuer Passkey stünde sonst in der alten Datenbank, in der niemand mehr nachsieht. Danach schreibt `modules/firmen/fertigstellen.ts` Firmendaten, Vorlage und den ersten Inhaber. Jeder Schritt schaut zuerst, was schon da ist, ein abgebrochener Lauf geht beim nächsten weiter. Darf die Rolle der App keine Datenbank anlegen, übernimmt es der nächste Start.

Beim Start bringt `migrate.ts` alle Datenbanken auf denselben Stand. Eine Datenbank entsteht nur für eine Bestellung:

| Stand der Firma | Datenbank fehlt oder migriert nicht |
| --- | --- |
| `bestellt`, `bereit` | Grund steht am Auftrag, OpenBuch startet mit den vorhandenen Firmen |
| `aktiv` | OpenBuch startet nicht und nennt die Firma |
| `archiviert` | Grund steht an der Firma, die anderen starten; zurückholen geht erst, wenn sie wieder antwortet |

## Rechte

Die Zeile in `user` und `openbuch_rechte` in der Datenbank der Firma entscheidet bei jeder Anfrage über Rolle, Sperre und Rechte. `openbuch_firmen_zugaenge` ist nur ein Inhaltsverzeichnis: Steht dort eine Firma zu viel, endet der Aufruf mit 401. Firmen verwaltet, wer Inhaber der ersten ist (`firmenMiddleware`).

Ein Inhaber darf Links für ein neues Passwort schicken, solange die Person nur in seiner Firma ist. `firmen/eigener-zugang.ts` beendet mit der zweiten Firma alles, was andere über den Zugang bestimmen konnten: offene Links, und nach einer Einladung oder einem fremden Link auch Passwort, Passkeys und zweite Adresse. E-Mails zum Zugang gehen dann nur noch über den Versand der Installation (`modules/konto/post.ts`), denn wer den Postausgang einer Firma liest, könnte sonst mit dem Link aus „Passwort vergessen?“ in die anderen. Das Eintragen sperrt die Zeile in der Zentrale, damit kein Link daneben entsteht, und das Einlösen zählt die Firmen noch einmal.
