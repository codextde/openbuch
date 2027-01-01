---
title: "Wiederkehrende Rechnungen automatisch erstellen"
description: >-
  Für Pauschalen, Wartung oder Hosting eine Vorlage anlegen: Intervall, Leistungszeitraum, Platzhalter, Anhänge und was am Termin von selbst passiert.
---

# Wiederkehrende Rechnungen

Für Pauschalen, Wartungsverträge oder Hosting legst du eine Vorlage an. Haben erzeugt daraus zu jedem Termin eine Rechnung.

> [!WARNING]
> Mit **Sofort festschreiben** oder **Festschreiben und per E-Mail senden** entsteht die Rechnung ohne deine Prüfung. Eine festgeschriebene Rechnung änderst du nur über [Storno oder Korrektur](rechnungen-korrigieren.md). Willst du vorher prüfen, wähle **Als Entwurf anlegen**.

## Vorlage anlegen

Der Editor ist aufgebaut wie der für Rechnungen.

1. Unter **Rechnungen › Wiederkehrend › Neue Vorlage** eine Vorlage anlegen.
2. Oben **Name der Vorlage** und Kunde eintragen, dann die Termine, darunter die Positionen mit Summen. Artikel wählst du aus dem [Katalog](rechnungen-artikel.md#artikelkatalog). Ändert sich ihr Preis, [gleichst du die Vorlagen an](rechnungen-positionen-einfuegen.md#geänderte-artikel-in-vorlagen).
3. Zahlung, Steuer, Referenznummern, E-Rechnung, was am Termin passiert sowie Laufzeit und Kündigung stehen eingeklappt darunter.

### Aus einer Rechnung

Hast du die Rechnung schon einmal geschrieben, wähle an ihr oder in der Rechnungsliste **⋯ › Als wiederkehrende Rechnung**. An einem Entwurf geht es auch, nachdem du ihn gespeichert hast. Die neue Vorlage beginnt mit Kunde, Positionen, Texten und Bedingungen der Rechnung; gespeichert wird sie erst mit **Vorlage anlegen**.

- **Intervall und Leistungszeitraum** kommen aus dem Zeitraum der Rechnung: 01.09. bis 30.09. wird zu monatlich, 10.09. bis 09.12. zu vierteljährlich ab dem Rechnungstag. Der nächste Termin liegt ein Intervall nach der Rechnung, frühestens heute.
- **Texte:** „Wartung September 2026“ wird zu „Wartung {zeitraum}“, wenn die Rechnung diesen Zeitraum hat. Ein Datum wie „Vertrag vom 15. September 2026“ bleibt. Jede geänderte Zeile steht über dem Formular.
- **Skonto und Anhänge** der Rechnung kommen mit. Was an die eine Rechnung gehört, etwa ein Leistungsnachweis, nimmst du an der Vorlage wieder heraus.
- **Rabatte** stecken danach in den Einzelpreisen, denn eine Vorlage kennt keine. Kaution, Sicherheitseinbehalt, Lieferanschrift und eigene Erlöskonten kommen nicht mit. Was davon deine Rechnung betrifft, steht über dem Formular.

Aus Storno, Korrektur, Abschlags- und Schlussrechnung, Rechnungen in fremder Währung und Rechnungen ohne eigenen Kontakt entsteht keine Vorlage.

## Termine und Zeitraum

| Feld | Bedeutung |
|---|---|
| Name der Vorlage | für die Liste, Pflicht |
| Intervall | wöchentlich, alle 2 oder 4 Wochen, monatlich, alle 2 Monate, vierteljährlich, halbjährlich, jährlich oder mit eigenem Abstand **alle … Monate** bzw. **alle … Jahre** |
| Nächste Rechnung am | Rechnungsdatum des nächsten Termins. Fehlt der Tag im Zielmonat, gilt das Monatsende. |
| Letzte Rechnung bis | optional. Danach entstehen keine Rechnungen mehr, und die Vorlage wird inaktiv. |
| Leistungszeitraum | [Ganze Monate, von Rechnungstag zu Rechnungstag oder keiner](#leistungszeitraum) |
| Am Termin | [Entwurf, festschreiben oder senden](#was-am-termin-passiert) |

### Leistungszeitraum

- **Laufender Zeitraum:** ab dem Rechnungsmonat (Vorauszahlung).
- **Folgender Zeitraum:** ab dem Monat danach, bei Wochen ab dem nächsten Termin; er dauert ein Intervall (Vorauszahlung mit Vorlauf: Die monatliche Rechnung vom 17.12. nennt den Januar).
- **Vergangener Zeitraum:** die Monate davor (Abrechnung).
- **Bis zum Rechnungsmonat** (bei Wochen **Bis zum Rechnungsdatum**): bis einschließlich Rechnungsmonat.
- **Ab dem Rechnungstag:** bis zum Tag vor dem nächsten Termin. Die Rechnung vom 10.11. nennt den 10.11. bis 09.12.
- **Bis zum Tag vor der Rechnung:** derselbe Schritt rückwärts. Die Rechnung vom 10.11. nennt den 10.10. bis 09.11.
- **Kein Leistungszeitraum:** es gilt das Rechnungsdatum.

Die beiden Zeiträume ab und bis zum Rechnungstag gibt es bei jedem Abstand in Monaten und Jahren. Bei Wochen zählen **Laufender** und **Vergangener Zeitraum** schon so. **Nächste Rechnung** neben dem Formular zeigt, was herauskommt.

### Was am Termin passiert

- **Als Entwurf anlegen:** du prüfst und schreibst selbst fest.
- **Sofort festschreiben:** Nummer, PDF, E-Rechnung und Buchung.
- **Festschreiben und per E-Mail senden** schickt sie dazu an den Kunden ([Versand](rechnungen-versenden.md#per-e-mail-versenden)).

#### Text der E-Mail

Mit **Festschreiben und per E-Mail senden** wählst du darunter den **Text der E-Mail**:

- **Standardvorlage:** die Vorlage **Rechnung** aus den [E-Mail-Vorlagen](rechnungen-versenden.md#vorlagen), auf Wunsch die des Markenprofils.
- **Eine benannte Vorlage** in der Sprache des Kunden, mit den [Dateien](versand-dateien.md), die an ihr hängen.
- **Eigener Text**, nur für diese wiederkehrende Rechnung. Er kennt neben den Platzhaltern der Rechnungsmail auch [`{monat}`, `{jahr}`, `{quartal}` und `{zeitraum}`](#platzhalter-für-monat-und-zeitraum).

**Vorschau der E-Mail** zeigt Empfänger, Betreff und Text mit den Werten der nächsten Rechnung, bevor du speicherst.

Hat ein Platzhalter am Termin keinen Wert, etwa `{ansprechpartner}` ohne Ansprechpartner, oder ist die gewählte Vorlage gelöscht, geht keine E-Mail hinaus. OpenBuch setzt auch keinen anderen Text ein: Die Rechnung ist festgeschrieben, die Vorlage nennt den Platzhalter, und du sendest die Rechnung von Hand. Leer sein dürfen nur `{zahlbar}`, der Satzteil entfällt bei Lastschrift, und `{absender}` ohne eingetragenen Absendernamen. Hat die Rechnung keinen Zahlungslink, etwa bei Lastschrift, entfällt die Zeile mit `{zahlungslink}`, und mit ihr eine Ankündigung davor, die mit Doppelpunkt endet. Die Vorschau sagt es dir.

Ohne Häkchen bei **Vorlage aktiv** entstehen keine Rechnungen.

## Weitere Angaben

| Feld | Bedeutung |
|---|---|
| Kunde, [Ansprechpartner](kontakte-ansprechpartner.md#ansprechpartner), Kopftext, Positionen, Netto oder Brutto, Fußtext, Zahlungsziel, E-Rechnung, Umsatzsteuer, Aufbewahrungshinweis, § 35a EStG | wie im Rechnungseditor |
| [Zahlungsbedingung](zahlungsbedingungen.md), [Titel](belegtitel.md), [QR-Codes](zahlungsbedingungen.md#ohne-qr-code) | wie im Rechnungseditor. Ohne eigene Angabe gilt bei jedem Termin, was am Kunden steht. |
| Zahlungsart | Überweisung oder SEPA-Lastschrift ([Lastschrift](rechnungen-lastschrift.md#lastschrift)) |
| Referenznummern | [Nummern](rechnungen-angaben.md#referenznummern), die jede Rechnung der Vorlage trägt |
| Laufzeit und Kündigung | optional. Haben erinnert an den letzten Kündigungstag ([Vertragsfristen](fristen.md#vertragsfristen)). |
| Markenprofil | nur mit mehreren [Markenprofilen](beleggestaltung-marken.md#markenprofile), siehe unten |

- **Referenznummern:** Eine neue Vorlage beginnt mit Bestellung und Vertrag des Kunden; änderst du sie später am Kontakt, trag sie auch in der Vorlage ein.
- **Markenprofil:** **wie beim Kunden** (ab Werk, auch bei Vorlagen aus der [REST-API](api-weitere-rechnungen.md#wiederkehrende-rechnungen)) nimmt bei jedem Termin das Profil am Kontakt, sonst gilt das gewählte.

## Kostenstellen

Unter **Kostenstellen je Position** kannst du KOST1 und KOST2 für jede Position wählen. Hat das [Markenprofil](beleggestaltung-marken.md#umsatz-je-marke) welche, gelten sie, solange **Wie Markenprofil** gewählt ist.

Neue Rechnungen übernehmen die Zuordnung aus der Vorlage. Beim Festschreiben geht sie mit der jeweiligen Position ins Journal und in den DATEV-Export. Änderungen an der Vorlage gelten für künftige Rechnungen.

Ist eine zugeordnete Kostenstelle archiviert, zeigt die Vorlage den Fehler. Wähle eine verfügbare Kostenstelle oder entferne die Zuordnung. Der Termin bleibt fällig.

Bei eingeschalteten [Sphären](buchhaltung-sphaeren.md) braucht jede Position mit Erlös eine KOST1 mit Sphäre, aus der Vorlage oder vom Markenprofil, sonst lässt sich die Rechnung nicht festschreiben.

## Platzhalter für Monat und Zeitraum

In Kopftext, Überschriften, Textzeilen, Bezeichnung und Beschreibung der Positionen und Fußtext ersetzt Haben zusätzlich zu den [Platzhaltern für den Belegtext](rechnungen-platzhalter.md#platzhalter):

| Platzhalter | Beispiel |
|---|---|
| `{monat}` | November |
| `{jahr}` | 2026 |
| `{quartal}` | Q4 |
| `{zeitraum}` | November 2026, bei mehreren Monaten Oktober – Dezember 2026, bei Wochen 23.11.2026 – 29.11.2026 |

Bezug ist der Leistungszeitraum, sonst das Rechnungsdatum: „Wartung {monat} {jahr}“ wird zu „Wartung November 2026“. **Nächste Rechnung** neben dem Formular, in schmaleren Fenstern und neben der angehefteten Vorschau darunter, zeigt sie mit ihrem Leistungszeitraum.

## Vorschau der nächsten Rechnung

**Vorschau** im Kopf der Vorlage zeigt das Blatt der nächsten Rechnung, wie es gerade im Formular steht, mit eingesetzten Platzhaltern und allem, was am Termin vom Kunden kommt: Sprache, Skonto, Zahlungskonto und Markenprofil.

Bedienen lässt sie sich wie die [Vorschau der Rechnung](rechnungen-entwurf.md#vorschau), nur ohne **Gestaltung**. Sie legt nichts an und verbraucht keine Nummer; statt der Nummer steht „ENTWURF“ (englisch „DRAFT“), denn die Nummer entsteht erst beim Festschreiben.

Fehlt bei Zahlungsart Lastschrift ein gültiges Mandat, nennt die Vorschau denselben Grund, aus dem am Termin keine Rechnung entstünde. Liegt der nächste Termin hinter **Letzte Rechnung bis**, sagt sie, dass keine mehr entsteht.

## Vorlagen suchen

Das Suchfeld über der Liste findet Vorlagen nach Name, Kunde und dessen Adressen, Positionen, Kopf- und Fußtext, Betreff und Text der E-Mail, Intervall („vierteljährlich“) und Betrag, netto oder brutto. Die [Suche über alles](suche.md) sucht in denselben Feldern.

## Wann die Rechnungen entstehen

Fällige Rechnungen entstehen spätestens eine Stunde nach dem Termin; war Haben aus, holt es verpasste Termine mit ihrem Datum nach. **… fällige jetzt anlegen** in der Liste startet den Lauf sofort.

### Reihenfolge der Nummern

Der Lauf nimmt sich die Vorlagen nach **Nächste Rechnung am** vor, bei gleichem Datum nach dem Namen.

Mit **Sofort festschreiben** bekommen die Rechnungen in dieser Reihenfolge ihre Nummern; die nachgeholten Termine einer Vorlage sind alle dran, bevor die nächste Vorlage folgt.

Vor einer gemeinsamen Rechnung kommen erst die früheren Termine der weiteren Vorlagen. Eine [gemeinsame Rechnung](#vorlagen-mit-demselben-termin) ist mit der ersten ihrer Vorlagen dran.

### Wenn etwas scheitert

- **Festschreiben:** Scheitert es, etwa weil die IBAN oder die Angabe zu einem neuen [Pflichtfeld](rechnungen-artikel.md#pflichtfelder) fehlt, bleibt ein Entwurf.
- **Versand:** Scheitert nur der Versand, ist die Rechnung festgeschrieben und du schickst sie von Hand.

Die Vorlage zeigt den Fehler.

## Vorlage beenden

Eine Vorlage mit erzeugten Rechnungen kannst du deaktivieren, eine ohne löschen (**⋯ › Vorlage löschen**).

Vorlagen aus Lexware Office, sevDesk, FastBill und MOCO kommen pausiert an ([Lexware Office](lexoffice.md#serienvorlagen), [sevDesk](sevdesk-vorlagen.md#wiederkehrende-rechnungen), [FastBill](fastbill.md#wiederkehrende-rechnungen), [MOCO](moco.md#wiederkehrende-zusatzleistungen)).

## Vorlagen mit demselben Termin

Fallen aktive Vorlagen desselben Kunden auf denselben Tag, entsteht eine Rechnung mit den Positionen aller. Dafür muss Folgendes gleich sein:

- Zahlungsart, Zahlungsziel, E-Rechnung, Umsatzsteuer, Netto oder Brutto, [Referenznummern](rechnungen-angaben.md#referenznummern), Ansprechpartner, Markenprofil (**wie beim Kunden** und dasselbe fest gewählte Profil gelten als verschieden) und bei Vorlagen, die versenden, der [Text der E-Mail](#text-der-e-mail),
- der Monat, in dem der Leistungszeitraum endet, ohne Zeitraum der des Rechnungsdatums. Bei Soll-Versteuerung bestimmt er, in welche Voranmeldung die ganze Rechnung gehört ([Leistungstag](umsatzsteuer-kennzahlen.md#leistungstag-bei-soll-versteuerung)).

Eine Monatsvorlage (**Laufender Zeitraum**) passt zu einer Jahresvorlage, deren Zeitraum im selben Monat endet, etwa mit **Bis zum Rechnungsmonat**, aber nicht zu einer, die ein Jahr im Voraus abrechnet.

### Was die gemeinsame Rechnung enthält

- Sie nennt, wenn eine der Vorlagen einen Leistungszeitraum hat, die ganze Spanne und unter jeder Position den Zeitraum oder das Leistungsdatum ihrer Vorlage.
- Sie hat die Kopf- und Fußtexte aller Vorlagen, gleiche nur einmal, und alle Anhänge.
- Sie bleibt Entwurf, sobald eine Vorlage **Als Entwurf anlegen** hat, und geht nur per E-Mail raus, wenn alle sie versenden. Wird sie deshalb nach dem Festschreiben nicht versendet, steht der Hinweis an den Vorlagen, die versenden wollten.

Klappt die gemeinsame Rechnung nicht:

- **Fehler:** Scheitert das Anlegen der gemeinsamen Rechnung, etwa wegen einer archivierten Kostenstelle in einer der Vorlagen, entsteht für diesen Termin jede für sich. Die betroffene Vorlage zeigt den Fehler.
- **Zu groß:** Passen die Vorlagen nicht zusammen auf eine Rechnung (zu viele Positionen oder Anhänge, zu langer Text), bekommt eine Vorlage, die nicht mehr passt, eine eigene.

Sollen zwei Vorlagen getrennt bleiben, gib ihnen etwa verschiedene Termine.

**Nächste Rechnung** und **Vorschau** an der Vorlage zeigen nur deren eigene Positionen.

## Anhänge an der Vorlage

PDF-Dateien hängst du an die gespeicherte Vorlage, in zwei Abschnitten unter den Positionen:

- **Anhänge an jeder Rechnung:** bleiben an der Vorlage, etwa AGB oder eine Leistungsbeschreibung.
- **Anhänge an der nächsten Rechnung:** gelten nur für einen Zeitraum, etwa der Leistungsnachweis des Monats. Die nächste Rechnung nimmt sie mit, danach stehen sie nicht mehr an der Vorlage.

Holt Haben mehrere Termine nach, bekommt die nur einmaligen Anhänge der früheste. Löschst du diesen Entwurf, sind sie mit weg.

An der Rechnung sind es dann gewöhnliche [Anhänge](rechnungen-versenden.md#zusätzliche-anhänge). Versendet Haben sie am Termin, gehen alle mit. Sind sie dafür zu groß (Microsoft 365: [2,5 MB](einrichtung-email-microsoft.md#e-mail-über-microsoft-365)), scheitert der Versand; beim Versand von Hand kannst du Anhänge abwählen.

Erlaubt sind [dieselben Dateien](rechnungen-versenden.md#zusätzliche-anhänge) wie an der Rechnung bis 20 MB, zusammen höchstens zehn je Vorlage. Entfernst du einen Anhang an der Vorlage, behalten ihn die schon erzeugten Rechnungen.
