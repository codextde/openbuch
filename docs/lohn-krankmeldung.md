---
title: "Krankmeldung und Bescheinigungen: eAU, Krankengeld, Arbeitsbescheinigung"
description: >-
  Wann du die elektronische Krankmeldung abfragst, was die Krankenkasse für Krankengeld und Mutterschaftsgeld
  braucht und wie du die Arbeitsbescheinigung beim Austritt ausfüllst.
---

# Krankmeldung und Bescheinigungen

Krankmeldung, Verdienstbescheinigung und Arbeitsbescheinigung gibt es nur noch elektronisch. Der direkte Weg dafür ist zertifizierten Programmen vorbehalten; OpenBuch übermittelt deshalb nichts. Es sagt dir, wann etwas zu tun ist, und stellt jeden Wert zum Kopieren für das [SV-Meldeportal](lohn-sv.md) bereit.

Du kommst dorthin über **Lohn › Abwesenheiten**, einen Klick auf den Namen und dann **Bescheinigungen** an der Krankheit.

## Krankmeldung abfragen

Die Praxis schickt die Krankmeldung an die Krankenkasse, dort fragst du sie ab (§ 109 SGB IV). Zu früh antwortet die Kasse nicht. OpenBuch plant die Abfrage deshalb:

| | Abfrage ab |
| --- | --- |
| Kein Attest eingetragen | zwei Tage nach dem Tag, an dem es vorliegen muss; nach dem Gesetz also fünf Tage nach dem Beginn |
| **Krankgeschrieben ab** eingetragen | zwei Tage nach diesem Tag |

Verlangt euer Arbeitsvertrag das Attest früher, stellst du den Tag unter **Einstellungen › Lohn** ein. Ist jemand kürzer krank, braucht es keine Abfrage. Am geplanten Tag steht sie unter **Lohn › Abwesenheiten › Zu erledigen**.

Die Antwort trägst du mit **Krankmeldung eintragen** ein und hängst das Protokoll an; es kommt in die [Personalakte](lohn-personalakte.md).

| Antwort | Was dann |
| --- | --- |
| Liegt vor | OpenBuch vergleicht die Zeiten mit deinem Eintrag und bietet an, sie zu übernehmen. Dauert die Krankheit länger, erinnert es an die Folgebescheinigung |
| Zwischenmeldung | Die Kasse prüft bis zu 14 Tage und meldet sich von selbst |
| Nicht vorhanden | Frag die Person, ob sie beim Arzt war und bei welcher Kasse sie versichert ist |
| Auf Papier | Bei privater Versicherung, Praxen ohne Kassenzulassung und Ärzten im Ausland |

Bei Minijobs fragst du bei der Krankenkasse der Person, nicht bei der Minijob-Zentrale. Trag sie in den [Stammdaten](lohn-mitarbeiter.md) ein, dann steht sie im Blatt. Eine Diagnose erfährst du nie, und sie gehört auch in keine Notiz.

## Vorerkrankungen

War die Person in den zwölf Monaten davor schon krank, zeigt die Seite die früheren Zeiten mit ihren Tagen. Ob es dieselbe Krankheit war und die Tage zusammenzählen, beantwortet nur die Krankenkasse. Trag ihre Antwort bei der Abwesenheit unter **Dieselbe Krankheit wie** ein, dann rechnet OpenBuch die [sechs Wochen](lohn-abwesenheiten.md#krankheit) neu.

## Verdienstbescheinigung

Endet die Lohnfortzahlung, rechnet die Krankenkasse das Krankengeld aus einer Verdienstbescheinigung. OpenBuch füllt sie aus den festgeschriebenen Abrechnungen: Brutto, beitragspflichtiges Brutto, Netto, Stunden und Tage der drei Monate davor und die Einmalzahlungen des letzten Jahres. Dieselbe Seite gibt es für Kinderkrankengeld und Mutterschaftsgeld. In Monaten mit [Kurzarbeit](lohn-kurzarbeit.md) stehen daneben der Lohn ohne den Ausfall und das fiktive Entgelt, aus dem nur du Beiträge zahlst; beides ist nicht gezahlt und steckt nicht im Brutto.

Enthält ein Monat eine Einmalzahlung, weist OpenBuch darauf hin: Gefragt ist das Netto ohne sie, das musst du selbst ausrechnen. Offen bleiben auch der letzte Arbeitstag und beim kranken Kind das ausgefallene Netto.

## Arbeitsbescheinigung

Nach dem Austritt will die Agentur für Arbeit wissen, wie lange und zu welchem Lohn jemand beschäftigt war (§ 312 SGB III). Trag bei der Person den Austritt ein, dann steht oben **Arbeitsbescheinigung**. OpenBuch zeigt die letzten zwölf Monate, bei weniger als 150 Tagen mit Lohn zwei Jahre, dazu Zeiten ohne Lohn und ausgezahlten Urlaub. Für Monate mit Kurzarbeit zeigt es auch den Lohn ohne den Ausfall, der fürs Arbeitslosengeld zählt (§ 151 Abs. 3 SGB III).

Aus der Kündigung trägst du selbst ein, wer wann und warum gekündigt hat, die Frist und eine Abfindung. Monate, die ein anderes Programm abgerechnet hat, ergänzt du von dort.

## Merkblatt für alle

Unter **Lohn › Lohn einrichten** gibt es ein **Merkblatt zur Krankmeldung** als PDF: wen man anruft, ab wann ein Attest nötig ist und wann doch Papier gebraucht wird. Telefonnummer und Frist kommen aus **Einstellungen › Lohn**.
