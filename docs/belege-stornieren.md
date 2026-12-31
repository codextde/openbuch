---
title: "Gebuchten Beleg stornieren oder löschen"
description: >-
  Gebuchte Belege hebst du mit einem Storno auf und erfasst sie neu (GoBD). Gegenbuchung, Datum, Ausnahmen und das
  Löschen ungebuchter Belege.
---

# Stornieren und neu erfassen

Ein gebuchter Beleg lässt sich nicht mehr ändern oder löschen (GoBD). Hast du dich vertippt, etwa den Bruttobetrag ins Feld **Netto** geschrieben, hebst du ihn mit **Beleg stornieren** auf und erfasst ihn richtig neu, wie bei einer Stornorechnung.

1. Den gebuchten Beleg öffnen und **Beleg stornieren** klicken. Im Dialog stehen die Folgen des Stornos, die betroffenen Bankzuordnungen und das Feld **Grund** (optional, z. B. „Brutto als Netto erfasst“).
2. Im Dialog **Stornieren** klicken. Der Beleg zeigt danach „Storniert mit einer Gegenbuchung zum …“, in der Liste steht er als **Storniert**.
3. **Neu erfassen** legt einen neuen Entwurf mit derselben Datei und den Feldern des stornierten Belegs an.
    - Bei einer E-Rechnung auch mit IBAN, Skonto, Bestell- und Lieferscheinnummer.
    - Mit [Skonto, IBAN und Abbuchung](belege-zahlung.md), die du am Beleg eingetragen hast.
    - Bei einem [Dauerbeleg](belege-dauerbelege.md) auch mit Vorlage und Periode, damit der Termin in der Auswertung beim Namen der Vorlage bleibt.
    - **⋯ › Ablegen — kein Buchungsbeleg** geht bei ihr nicht: eine Neuerfassung eines Terminbelegs bleibt Buchungskandidat, wie der stornierte Beleg.
    - Du korrigierst ihn und buchst ihn wie jeden anderen. Gibt es den Entwurf schon, führt **Zur Neuerfassung** dorthin.
    - Bei einer [Gutschrift an einen Lieferanten](rechnungen-gutschrift.md#gutschrift-an-lieferanten) gibt es stattdessen **Neue Gutschrift**; dort steht auch, welches Datum ein Widerspruch setzt.

Hat dir der Lieferant eine korrigierte Rechnung geschickt, geht beides in einem Schritt: [Durch eine korrigierte Rechnung ersetzen](belege-e-rechnung.md#durch-eine-korrigierte-rechnung-ersetzen).

## Was beim Storno passiert

- **Gegenbuchung im richtigen Zeitraum.** Welches Datum sie bekommt, nennt der Hinweis vor dem Stornieren:
    - **Zeitraum der Belegbuchung noch nicht gemeldet:** am Datum der Belegbuchung. Ein Erfassungsfehler, etwa der 11.03. statt des 03.11., verschiebt so keine Vorsteuer in einen falschen Zeitraum.
    - **Schon gemeldet** (Voranmeldung gesendet oder vermerkt, Jahreserklärung gesendet oder Jahr abgeschlossen): mit heutigem Datum, frühestens am Belegdatum.
        - Die abgegebene Voranmeldung bleibt unberührt; der Storno mindert die Vorsteuer im laufenden Zeitraum (§ 17 Abs. 1 UStG).
        - Eine außerhalb von Haben abgegebene Voranmeldung kennt Haben nur mit [Abgabevermerk](umsatzsteuer-abgeben.md#abgabe-außerhalb-von-haben-vermerken); prüfe dann das Datum im Hinweis.
    - Ebenso die geschuldete Steuer bei § 13b (Kz 46/47 bzw. 84/85 und 67) und beim Erwerb (Kz 89/93 und 61), bei Ist- und Soll-Versteuerung gleich.
- **Der Beleg bleibt** gebucht, gesperrt und versiegelt; der Storno steht im Änderungsprotokoll.
- **EÜR:** Ein privat oder bar bezahlter Beleg zählt am Datum der Gegenbuchung mit umgekehrtem Vorzeichen, im Folgejahr dort.
- **Bar aus der Kasse:** Im [Kassenbuch](kasse.md) entsteht am Tag des Stornos eine Gegenzeile mit dem Betrag zurück in die Kasse.
- **Über das Geschäftskonto:** Bestätigte Bankzuordnungen und ein ausgebuchter Rest wie Skonto werden mit zurückgenommen, eine Aufteilung nur insgesamt; die Umsätze sind danach wieder offen.
    - Liegt die Zahlung nach dem Datum der Gegenbuchung, tragen ihre Gegenbuchungen den Tag der Zahlung.
    - Gespeicherte Voranmeldungen überschreibt Haben nicht: Prüfe, ob eine [berichtigte Anmeldung](umsatzsteuer-abgeben.md#berichtigte-anmeldung) nötig ist.

## Beleg mit Anlagegut

War die Anschaffung falsch erfasst, etwa mit einem Tippfehler im Betrag, stornierst du den Beleg wie jeden anderen.

- **Anlage:** Sie zählt nicht mehr im [Anlagenverzeichnis](anlagen.md) und in keiner Auswertung. Über das Journal erreichst du ihre Seite weiter.
- **Abschreibung:** Schon gebuchte AfA und Privatnutzung bucht OpenBuch an ihrem Tag zurück.
- **Neu erfassen** bringt Bezeichnung, Art, Abschreibung und Nutzungsdauer mit. Beim Buchen kommen private Nutzung, Sonderabschreibung und Notiz dazu, und das [Fahrtenbuch](fahrtenbuch.md) gehört zur neuen Anlage. Passt etwas nicht mehr zu den neuen Kosten, steht in der Notiz, was du neu einträgst.
- **Nachträgliche Anschaffungskosten** gehen zurück, solange für ihr Jahr noch keine AfA gebucht ist.

**Es geht nicht mehr,** wenn ein Jahr mit der Anlage abgeschlossen oder erklärt ist, oder wenn der Storno in der Bilanz einer GmbH, UG oder eines bilanzierenden Betriebs ins nächste Jahr fiele. Scheidet das Gerät aus, erfasst du dann seinen [Abgang](anlagen-abgang.md); eine falsche Anschaffung berichtigst du mit der Steuerberatung.

## Nicht stornieren lassen sich

| Fall | Was stattdessen |
| --- | --- |
| Separate Ausbuchung ohne zugehörige Bankzuordnung bleibt offen | Erst die Ausbuchung im [Bankabgleich](bank.md) aufheben, dann stornieren. |
| Der Beleg ist [verrechnet](belege-verrechnen.md) | Erst die Verrechnung am Beleg aufheben, dann stornieren. |
| Die Anlage aus dem Beleg hat einen Abgang, nachträgliche Kosten aus einem anderen Beleg, einen Investitionsabzugsbetrag oder einen gebuchten Privatanteil nach dem Fahrtenbuch | Erst das zurücknehmen; der Hinweis am Beleg nennt es. |
| Jahr der Anlage abgeschlossen oder erklärt | Siehe [Beleg mit Anlagegut](#beleg-mit-anlagegut). |
| Beim Umzug als offener Posten übernommen | Im bisherigen Programm korrigieren. |
| Jahr des Stornos oder der Zahlung abgeschlossen (GmbH, UG) | Mit einer Buchung im offenen Jahr korrigieren. |
| Kontenrahmen seit dem Buchen gewechselt | Die Kontonummern bedeuten im neuen Rahmen etwas anderes. |

- **Umzug:** Gemeint sind Posten aus Lexware Office, sevDesk, FastBill, BuchhaltungsButler, Accountable oder über den [JSON-Eingang](belegimport.md). Sie sind im bisherigen Programm gebucht, mit Vorsteuerabzug auch angemeldet.
- **Abgeschlossenes Jahr:** Dorthin bucht Haben nichts mehr. Korrigiere etwa mit einer Direktbuchung auf die betroffene Kategorie.

## Löschen

**Löschen** gibt es nur für Belege, die noch nicht gebucht sind. Haben fragt in einem Dialog nach; erst **Beleg löschen** löscht ihn. Einen gebuchten Beleg kannst du nur [stornieren](#stornieren-und-neu-erfassen).
