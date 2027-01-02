---
title: "Unterschiede zwischen OpenBuch und Haben"
description: >-
  OpenBuch ist eine eigene Fassung von Haben by Tristan Teufel: was dazukommt, was gleich bleibt, wo der Name Haben
  weiter steht und wer wofür zuständig ist.
---

# Unterschiede zu Haben

OpenBuch ist eine eigenständige Fassung von [Haben by Tristan Teufel](https://github.com/Speicherstadt/haben). Der größte Teil des Programms und dieser Hilfe ist die Arbeit von Tristan Teufel und den Mitwirkenden an Haben. OpenBuch wird von der Codext GmbH gepflegt und ist kein Angebot von Tristan Teufel oder der Speicherstadt.

Beide stehen unter der [AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html). Der Quellcode dieser Fassung liegt unter [github.com/codextde/openbuch](https://github.com/codextde/openbuch).

## Was OpenBuch dazugibt

Diese Liste nennt, was OpenBuch über die übernommene Fassung von Haben hinaus enthält. Haben entwickelt sich weiter; einiges kann es dort inzwischen auch geben.

| Bereich | Dazu |
| --- | --- |
| Installation | [Ein Befehl](schnellstart.md) zum Einrichten, Aktualisieren und Zurückgehen, eigene Images, diese Hilfe in der Installation |
| Verkauf | [Kundenportal](kundenportal.md) mit Annahme, Unterschrift und Bezahlung, [Kunden ohne Kontakt](kontakte-einmalkunde.md), Preise mit vier Nachkommastellen, [Zahlungsbedingungen mit Namen](zahlungsbedingungen.md), [Einnahmen ohne Rechnung](rechnungen-ohne-rechnung.md), [One-Stop-Shop](one-stop-shop.md) |
| Kontakte | [Verlauf](kontakte-verlauf.md), [Aufgaben](aufgaben.md), Kommentare, [Benachrichtigungen](benachrichtigungen.md), [Aufräumen und Zusammenführen](kontakte-aufraeumen.md) |
| Belege | Prüfung eingehender [E-Rechnungen](belege-e-rechnung.md) nach den amtlichen Regeln, [mehrere Dateien](belege-dateien.md) je Beleg, [Ausgaben ohne Rechnung](belege-ohne-rechnung.md), [Zahlung am Beleg](belege-zahlung.md), [Reisekosten](reisekosten.md), [geleistete Anzahlungen](anzahlungen-geleistet.md) |
| Bank | [Suche, eigene Regeln und Sammelaktionen](bank-abgleich.md) beim Zuordnen, [Überweisungen](ueberweisungen.md) jeder Art, [Senden an die Bank](ueberweisungen-senden.md), [Qonto](bank-qonto.md), [Mollie, SumUp, GoCardless](bank-mollie-sumup-gocardless.md), [Klarna](bank-klarna.md), [Pleo und Pliant](bank-firmenkarten.md), [Töpfe](bank-toepfe.md), [Bankwechsel](bank-wechsel.md), [Kasse im Laden](kasse-laden.md) mit den [Abschlüssen der Registrierkasse](kasse-registrierkasse.md), [Ladenkasse](ladenkasse-einrichten.md) mit eigener TSE, [Zahlungsnachweis und Schreiben an die Bank](bank-klaeren.md), [Kautionen, durchlaufende Posten und Darlehen](sonstige-posten.md) |
| Lohn | [Angestellte mit Sozialversicherung](lohn-angestellte.md), [Krankenkassen und Umlagen](lohn-krankenkassen.md), [Bezüge und Lohnarten](lohn-bezuege.md), [Umstieg](lohn-umstieg.md) aus anderen Programmen, [Lohnbuchungen](lohnbuero.md) vom Lohnbüro |
| Buchhaltung und Auswertungen | [Wege mit dem Firmenwagen](anlagen-arbeitsweg.md), [Kontenplan und Salden je Kontakt](buchhaltung-kontenplan.md), [Offene-Posten-Liste](auswertungen-posten-liste.md), [EÜR und GuV mit Vorjahr](auswertungen-gewinn.md), [weitere Ansichten der BWA](bwa-ansichten.md), [Belegbilder für DATEV](exporte-datev-belegbilder.md), [Exporte für einen Zeitraum](exporte-zeitraum.md) |
| Zusammenarbeit | [Rechte je Person](rechte.md), [Austausch mit der Steuerberatung](austausch.md), [Belege von selbst an die Kanzlei](kanzlei-belegversand.md), [direkt an DATEV übertragen](datev-direkt.md), [Protokoll](aenderungsprotokoll.md), neues Passwort und neue Adresse [ohne Kommandozeile](zugang.md) |
| Schnittstellen | Mehr [Endpunkte](api.md) in der REST-API, [Apps verbinden](api-apps.md) mit OAuth, mehr Ereignisse für [Webhooks](webhooks.md) |

## Was gleich bleibt

Buchungsregeln, Kontenrahmen, Umsatzsteuer, Abschluss, ELSTER und die Sperren in der Datenbank kommen aus Haben. Neue Fassungen von Haben übernimmt OpenBuch laufend, auch Korrekturen zur Sicherheit.

Das Jahresarchiv und die Datei zum Übernehmen von Einstellungen haben denselben Aufbau.

## Wo „Haben“ weiter steht

- **Soll und Haben** auf Konten: Das ist die Buchführung, nicht das Programm.
- **Technische Namen:** Container (`haben-app`), Umgebungsvariablen (`HABEN_…`), Ordner (`/var/lib/haben`), der Befehl `haben` und Dateinamen wie `Haben-2026-….zip`. Sie bleiben, damit Änderungen aus dem Original ohne Umwege ankommen und Archive lesbar bleiben.
- **Die Browser-Erweiterung** „Haben für Mein ELSTER“ stammt aus dem Original und heißt in den Stores so.
- **Seiten über den Quelltext:** [Architektur](architektur.md), [Entwicklung](entwicklung.md), [Releases](releases.md) und [Roadmap](roadmap.md) beschreiben das Projekt Haben. Oben auf jeder steht ein Hinweis.

## An wen du dich wendest

- **Fehler und Wünsche zu OpenBuch:** als [Issue bei OpenBuch](https://github.com/codextde/openbuch/issues). Betrifft es auch das Original, melde es gern zusätzlich [bei Haben](https://github.com/Speicherstadt/haben/issues).
- **Sicherheitslücken:** vertraulich, wie in der [Sicherheitsrichtlinie](https://github.com/codextde/openbuch/blob/main/SECURITY.md) beschrieben.
- **Gehostet:** OpenBuch gibt es nur zum Selbst-Betreiben. Für das Original gibt es ein eigenes Angebot eines anderen Anbieters, siehe [Ohne eigenen Server](gehostet.md#das-original-gehostet).

## Von Haben zu OpenBuch wechseln

Eine laufende Installation von Haben auf die Images von OpenBuch umzustellen, haben wir nicht erprobt. OpenBuch ergänzt beim ersten Start eigene Tabellen in der Datenbank, und zurück führt dann nur ein Backup. Probier es deshalb nur an einer [wiederhergestellten Kopie](installation-wiederherstellen.md) aus.
