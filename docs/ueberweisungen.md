---
title: "Überweisungen vorbereiten, erzeugen und wiederverwenden"
description: >-
  Überweisungen ohne Beleg, zwischen eigenen Konten, in Teilbeträgen und aus Vorlagen vorbereiten, mehrere Termine in eine
  SEPA-Datei packen und sehen, welche die Bank ausgeführt hat.
---

# Überweisungen

Unter **Überweisungen** (Menü **Ausgaben**) steht alles, was zu überweisen ist. Daraus erzeugst du eine SEPA-Datei fürs Online-Banking. OpenBuch bucht dabei nichts: Bezahlt ist etwas erst, wenn der [Bankabgleich](bank.md#überweisungen-aus-haben) die Abbuchung zuordnet.

| Reiter | Inhalt |
| --- | --- |
| **Vorbereitet** | Offene Belege, festgeschriebene Löhne dieses und des vorigen Monats und was du selbst vorbereitet hast |
| **Erzeugt** | Jede einzelne Überweisung aus den Dateien mit ihrem Stand |
| **Vorlagen** | Was du immer wieder überweist |
| **Einstellungen** | Sammelbuchung je Konto und Sperrliste |

Wie Belege in die Liste kommen, welche IBAN gilt und wie Skonto abgezogen wird, steht unter [Belege überweisen](belege-ueberweisen.md).

## Vorbereiten

**Überweisung vorbereiten** bietet zwei Wege:

- **An einen Empfänger:** Kontakt suchen oder einen Namen eintippen. Der Kontakt bringt seine bevorzugte IBAN mit; eine neue speicherst du mit **IBAN im Kontakt speichern** gleich dort. Der Verwendungszweck hat höchstens 140 Zeichen, die Notiz steht nur in OpenBuch.
- **Zwischen eigenen Konten:** Konten, Betrag und Termin wählen. Stehen beide Seiten in den Kontoauszügen, schlägt der Bankabgleich sie über die Referenz als [Geldtransit](bank.md#vorschläge-ohne-rechnung-und-geldtransit) vor, auch wenn erst eine Seite da ist.

Bis sie in einer Datei stehen, änderst oder löschst du sie über das Menü an der Zeile. Danach sind sie unveränderlich.

### Teilbeträge

**Betrag, Termin und Zweck ändern …** an einem Beleg überweist nur einen Teil. Der Dialog nennt Rechnungsbetrag, bezahlt, unterwegs und Rest. Nach dem Erzeugen steht der Rest von selbst wieder in der Liste. Ist der ganze offene Betrag schon unterwegs, fragt OpenBuch nach, bevor es dafür eine zweite Überweisung erzeugt. Skonto zieht es nur vom ganzen Rechnungsbetrag ab.

## Mehrere Termine in einer Datei

Mit **Jede an ihrem eigenen Termin ausführen** bekommt jede Überweisung ihr eigenes Datum:

- mit Skonto den letzten Tag der Frist, sonst die Fälligkeit bzw. deinen Termin,
- fällt der Tag auf ein Wochenende oder einen Tag, an dem Banken keine Überweisungen ausführen, den Bankarbeitstag davor,
- ist er schon vorbei, den nächsten Bankarbeitstag,
- ohne Termin das Ausführungsdatum oben.

Die Datei enthält je Datum einen Block. Manche Banken nehmen nur einen Termin je Datei an, dann erzeugst du je Termin eine.

## Was die Bank ausgeführt hat

| Stand unter **Erzeugt** | Bedeutung |
| --- | --- |
| **Erzeugt** | Steht in einer Datei. Ob du sie hochgeladen hast, weiß OpenBuch nicht |
| **Im Kontoauszug** | Die Referenz der Überweisung steht in einem Umsatz des Kontos, die Bank hat sie ausgeführt |
| **Nicht ausgeführt** | Von dir vermerkt, etwa weil du die Datei nie hochgeladen hast. Der Betrag ist wieder zu überweisen |

An jeder Zeile gibt es **Noch einmal überweisen …** und **Als Vorlage speichern …**.

## Vorlagen

Eine Vorlage hat Namen, Empfänger, IBAN, Verwendungszweck und, wenn er immer gleich ist, den Betrag. Platzhalter im Verwendungszweck füllt OpenBuch beim Verwenden, gerechnet vom Fälligkeitstag, ohne ihn von heute:

| Platzhalter | Ergibt am 29.12.2026 |
| --- | --- |
| `{monat}` | Dezember 2026 |
| `{vormonat}` | November 2026 |
| `{quartal}` | 4. Quartal 2026 |
| `{jahr}` | 2026 |
| `{heute}` | 29.12.2026 |

Die Schreibweise `(MONAT)` aus anderen Programmen gilt ebenso.

## Länder

Überweisen kannst du in alle Länder des Europäischen Wirtschaftsraums und in die übrigen Länder des SEPA-Raums (Albanien, Andorra, Gibraltar, Moldau, Monaco, Montenegro, Nordmazedonien, San Marino, Schweiz, Serbien, Vatikanstadt und Vereinigtes Königreich). Für diese braucht OpenBuch die BIC des Empfängers, bei einem Beleg aus der [Bankverbindung](kontakte.md#bankverbindungen) des Lieferanten, und Straße, PLZ und Ort aus deinen Firmendaten: Außerhalb des EWR muss die Anschrift des Zahlers mitgehen. Löhne gehen nur an Konten im EWR.

Überwiesen wird immer in Euro.

## Schutz vor falschen Empfängern

- **Neue IBAN:** Steht eine IBAN erst seit höchstens 30 Tagen am Kontakt und davor eine andere, warnt die Zeile. Frag vor dem Überweisen über einen bekannten Weg nach, nicht über die Angaben aus der Rechnung.
- **Sperrliste:** An eine IBAN auf der Sperrliste erzeugt OpenBuch keine Überweisung. Du trägst sie unter **Einstellungen** einzeln ein oder liest eine CSV-Datei ein, je Zeile eine IBAN und dahinter der Grund. Eine amtliche Liste zum Herunterladen gibt es nicht; Konten aus gefälschten Inkassoschreiben veröffentlicht die [Verbraucherzentrale](https://www.verbraucherzentrale.de/schwarzliste-inkasso).
- **Abweichende IBAN der E-Rechnung:** siehe [IBAN prüfen](belege-iban.md).

## Einzeln oder als Summe gebucht

Je Konto legst du unter **Einstellungen** fest, ob die Bank die Überweisungen einer Datei einzeln oder als eine Summe abbuchen soll. Einzeln ist voreingestellt, weil nur dann die Referenz jeder Überweisung im Kontoauszug steht. Bucht die Bank eine Summe, bleiben die Überweisungen unter **Erzeugt** auf „Erzeugt“, und du [teilst den Umsatz](bank.md) im Bankabgleich auf die Belege auf.
