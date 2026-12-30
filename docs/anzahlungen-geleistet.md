---
title: "Geleistete Anzahlungen: im Voraus bezahlen und später abrechnen"
description: >-
  Eine Anzahlung an einen Lieferanten buchen, mit und ohne Rechnung, die Vorsteuer zur richtigen Zeit ziehen und die Anzahlung
  in der Schlussrechnung abziehen.
---

# Geleistete Anzahlungen

Zahlst du einem Lieferanten Geld, bevor er liefert, ist das mit Bilanz noch kein Aufwand, sondern eine Forderung auf seine Leistung. In der EÜR ist es sofort Ausgabe: Dort buchst du die Anzahlungsrechnung wie jeden Beleg mit der Kategorie der Leistung, und in der Schlussrechnung steht nur noch der Rest.

Der Rest dieser Seite gilt für GmbH, UG und Einzelunternehmen mit Bilanz. Anzahlungen deiner Kunden an dich stehen unter [Anzahlungen vor Leistung](buchhaltung-anzahlungen.md).

## Mit Rechnung

1. Die Anzahlungsrechnung als [Beleg](belege.md) hochladen, Kategorie **Geleistete Anzahlung** (1510 bzw. 1180).
2. Unter **Leistung** eintragen, wann geliefert wird. Bis dahin zählt die Vorsteuer erst, wenn du gezahlt hast: Rechnung und Zahlung müssen beide da sein (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG).
3. Buchen und die Zahlung im Bankabgleich zuordnen.

Unter **Geld › Sonstige Posten** siehst du, bei welchen Lieferanten noch Anzahlungen offen sind.

### Schlussrechnung

Die Schlussrechnung weist die ganze Leistung aus und zieht die Anzahlungen mit ihrer Steuer ab (§ 14 Abs. 5 Satz 2 UStG). Am Beleg trägst du die ganze Leistung als Position ein. OpenBuch zeigt darunter die offenen Anzahlungen dieses Lieferanten; **Abziehen** legt je Anzahlung eine Position mit Minus an.

Beispiel: 1.000 € netto angezahlt, die Leistung kostet 3.000 € netto.

| Buchung (SKR04) | Soll | Haben |
| --- | ---: | ---: |
| Aufwand | 3.000,00 | |
| 1406 Vorsteuer 19 % | 380,00 | |
| 1180 Geleistete Anzahlungen | | 1.000,00 |
| 3300 Verbindlichkeiten | | 2.380,00 |

Mehr abziehen, als zu diesem Steuersatz beim Lieferanten offen ist, lässt OpenBuch nicht zu. Lieferanten erkennt es am Kontakt oder am Namen auf dem Beleg. Eine Anzahlungsrechnung, die eine Schlussrechnung schon abzieht, stornierst du erst nach ihr.

## Ohne Rechnung

Hast du gezahlt und noch keine Rechnung, legst du unter [Sonstige Posten](sonstige-posten.md) eine **Anzahlung ohne Rechnung** an und ordnest ihr die Zahlung zu. Vorsteuer gibt es dafür nicht. Kommt die Rechnung, buchst du sie als Beleg und wählst am Posten **Mit Beleg verrechnen**: Der Beleg ist dann bis zu diesem Betrag bezahlt. Ist es eine Anzahlungsrechnung vor der Leistung, zählt ihre Vorsteuer ab diesem Tag.

## Grenzen

- Eine Anzahlung auf ein Anlagegut gehört in der Bilanz auf 0299 bzw. 0780 „Anzahlungen auf technische Anlagen“ oder ein ähnliches Konto (§ 266 Abs. 2 A. II. 4 HGB). OpenBuch bucht sie auf 1510 bzw. 1180; zum Jahresende buchst du sie [von Hand](buchhaltung-manuell.md) um.
- Belege in Fremdwährung lassen sich nicht mit einer Anzahlung ohne Rechnung verrechnen.
