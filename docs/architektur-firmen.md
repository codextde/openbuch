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
- **Ohne Kürzel:** Anmeldung und `/firmen` laufen in der Zentrale. Schnittstellen und Links mit Token gehören zur ersten Firma, ihre Adressen gab es schon vor der zweiten.
- **Hintergrund:** `inJederFirma` startet Scheduler und Abrufe je Firma, auch in einer, die im Betrieb dazukommt.
- **Befehle:** `firmaDesBefehls` und `jedeFirmaDesBefehls` in `verzeichnis.ts`, gesteuert über `HABEN_FIRMA`.
- **Oberfläche:** `openbuch/firmen/router.ts` setzt das `basepath` des Routers, `openbuch/vite-firmenpfad.ts` ergänzt beim Bauen den Anfang vor Adressen, die nicht durch den Router gehen (`href="/api/…"`, `fetch`).

## Regeln für neuen Code

- **Zustand im Speicher** nie als Konstante im Modul: `jeFirma(() => …)` für Fachliches, `firmenGlobal(() => …)` für das, was wirklich allen gehört.
- **Dateien** über den Dateispeicher oder unter `env().DOCUMENTS_DIR`, das je Firma ein eigenes Verzeichnis ist.
- **Umgebungsvariablen:** `server/firmen/umgebung.test.ts` verlangt für jede neue eine Entscheidung, ob sie für alle Firmen gilt. Zugangsdaten gelten nur für die erste.
- **Adressen in Mails und an Dritte** aus `env().BETTER_AUTH_URL`, das den Anfang der Firma schon trägt.
- **Anmeldung und Konto** über `inZentrale`, Rolle und Rechte aus der Datenbank der Firma (`kontoInFirma`).

## Anlegen und Umzug der Zugänge

„Neue Firma“ schreibt eine Bestellung ins Verzeichnis und startet `migrate.ts` als Kindprozess. Der legt die Datenbank an, spielt alle Migrationen ein und verlegt bei der zweiten Firma die Zugänge in die Zentrale (`aufteilen.ts`), in einer Transaktion und so, dass keine Sitzung endet. Danach schreibt `modules/firmen/fertigstellen.ts` Firmendaten, Vorlage und den ersten Inhaber. Jeder Schritt schaut zuerst, was schon da ist, ein abgebrochener Lauf geht beim nächsten weiter. Darf die Rolle der App keine Datenbank anlegen, übernimmt es der nächste Start.

Beim Start bringt `migrate.ts` alle Datenbanken auf denselben Stand. Misslingt das bei einer bestehenden Firma, startet OpenBuch nicht.

## Rechte

Die Zeile in `user` und `openbuch_rechte` in der Datenbank der Firma entscheidet bei jeder Anfrage über Rolle, Sperre und Rechte. `openbuch_firmen_zugaenge` ist nur ein Inhaltsverzeichnis: Steht dort eine Firma zu viel, endet der Aufruf mit 401. Firmen verwaltet, wer Inhaber der ersten ist (`firmenMiddleware`).
