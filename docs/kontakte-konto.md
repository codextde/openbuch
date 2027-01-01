---
title: "Kundenkonto, Lieferantenkonto und Saldenbestätigung"
description: >-
  Umsatz, Offenes und Zahlungsdauer eines Kontakts, sein Konto mit laufendem Saldo als PDF und CSV und die Saldenbestätigung zum Jahresende.
---

# Zahlen und Konto eines Kontakts

Auf der Seite eines [Kontakts](kontakte.md) siehst du, wie ihr zueinander steht.

## Zahlen auf einen Blick

Oben am Kontakt stehen, sobald es sie gibt, vier Zahlen zum Kunden und eine zum Lieferanten:

| Zahl | Was zählt |
| --- | --- |
| Umsatz, Ausgaben | Festgeschriebene Rechnungen bzw. gebuchte Belege des laufenden Kalenderjahres netto, darunter das Vorjahr. Storno und Korrektur mindern im Jahr ihres Datums. Was aus dem Archiv eines Umzugs dazukommt, zeigt [die Liste je Jahr](kontakte-rechnungen.md#umsatz-und-ausgaben). |
| Offen | Summe der offenen Rechnungen, Korrekturen und Erstattungen wie in der Rechnungsliste, darunter der überfällige Teil |
| Aufträge ohne Rechnung | Angenommene Angebote und Auftragsbestätigungen netto, soweit noch keine festgeschriebene Rechnung sie abrechnet. Bei einer Bestätigung zählen die Mengen, bei einem Angebot gehen Abschläge ab. Laufende Positionen und Aufträge in anderer Währung zählen nicht. |
| Zahlt nach | Tage von der Rechnung bis zur letzten Zahlung, im Schnitt der bezahlten Rechnungen dieses und des letzten Jahres, wie unter [Auswertungen › Kunden](auswertungen.md) |

## Kundenkonto und Lieferantenkonto

**Kundenkonto** bzw. **Lieferantenkonto** oben am Kontakt zeigt alles, was zwischen euch gelaufen ist, in der Reihenfolge der Tage: Rechnungen, Storno und Korrekturen, Zahlungen, Skonto, Ausbuchungen und Verrechnungen, mit laufendem Saldo. Ein Kontakt mit beiden Rollen hat beide Konten. Der Zeitraum steht rechts oben; davor Gelaufenes steckt im Saldo zu Beginn.

- **Soll** ist zu deinen Gunsten (deine Rechnung, deine Zahlung an den Lieferanten), **Haben** zu Gunsten des anderen. Ein Saldo mit Plus heißt: Der andere schuldet dir etwas.
- Das Konto ist kein eigenes Buch. OpenBuch liest es aus den Rechnungen, Belegen und ihren Zahlungen; der Saldo von heute ist die Summe der offenen Posten. Eine Zahlung ohne Zuordnung in der [Bank](bank.md) fehlt deshalb.
- Privat oder bar bezahlte Belege stehen mit ihrer Zahlung am selben Tag da.
- Beträge stehen in Euro, auch bei Rechnungen in anderer Währung.
- Belege aus dem [Altbestand](lexoffice.md) fehlen, außer den offenen, die du übernommen hast.

**CSV** und **PDF** schreiben den gezeigten Zeitraum als Datei, das PDF im Briefbogen und in der Sprache des Kontakts.

**Saldenbestätigung** ist ein Brief zum Abstimmen der Bücher, üblich zum Jahresende: Er nennt den Saldo am letzten Tag des Zeitraums, höchstens am heutigen, die offenen Vorgänge dahinter und einen Abschnitt, in dem der Geschäftspartner den Saldo bestätigt oder seinen eigenen einträgt. Keine Antwort ist keine Bestätigung. Die Antwort hängst du als [Unterlage](kontakte-notizen.md#unterlagen) an den Kontakt; sie gehört zu den Handelsbriefen (§ 257 Abs. 1 Nr. 2 HGB, § 147 Abs. 1 Nr. 2 AO).

Hinter einem [Sammelkontakt](rechnungen-fremdsystem-kunden.md#empfänger) stehen mehrere Kunden, und keiner kann den Saldo der anderen bestätigen. Dort steht statt des Knopfs die Tabelle **Offen je Empfänger**: je Person ihr Saldo und ihre eigene Saldenbestätigung an die Anschrift auf der Rechnung. Als eine Person zählen gleicher Name und gleiche Anschrift. Fehlt die vollständige Anschrift, steht der Grund daneben.
