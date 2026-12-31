---
title: "Ansprechpartner und Anschriften"
description: >-
  Personen beim Kunden sowie weitere Anschriften für Rechnung und Lieferung am Kontakt pflegen, mit Anrede, Titel, Standard und GLN.
---

# Ansprechpartner und Anschriften

Am [Kontakt](kontakte.md) hinterlegst du, an wen ein Beleg geht und wohin du lieferst.

## Ansprechpartner

Auf der Detailseite eines Kontakts steht die Karte **Ansprechpartner**: eine oder mehrere Personen mit Name, Anrede, E-Mail, Telefon, Funktion (etwa „Einkaufsleitung“) und Abteilung (etwa „Einkauf“).

Im Entwurf von Rechnung und Angebot und in der Vorlage einer [wiederkehrenden Rechnung](rechnungen-wiederkehrend.md#wiederkehrende-rechnungen) wählst du unter **Kunde** den **Ansprechpartner**; das Feld erscheint nur, wenn der Kunde Personen hat.

Gleich ausgewählt ist der Standard, ohne Standard der einzige aktive Ansprechpartner; mit **Keiner** wählst du ihn ab.

- **Anrede:** Freitext, etwa „Sehr geehrte Frau Muster“. Der [Platzhalter](rechnungen-platzhalter.md#platzhalter) `{anrede}` setzt sie in Rechnung und Angebot ein.
- **Standard:** Der Haken **Standard für neue Belege** im Formular der Person gilt für höchstens eine je Kontakt; setzt du ihn bei einer anderen, wechselt er dorthin.

    Bestehende Entwürfe und Vorlagen behalten ihre Auswahl. Eine Schlussrechnung, die du aus der Abschlagsrechnung vorbereitest, beginnt mit **Keiner**.
- **PDF:** Unter dem Firmennamen stehen die Abteilung, falls eingetragen, und der Name, englisch **FAO <Name>**, auf Rechnung, Angebot, Auftragsbestätigung, Lieferschein und Mahnung.
- **E-Rechnung:** Der Name steht als Ansprechpartner des Käufers darin.

    Die Abteilung steht nur im PDF; E-Mail, Telefon und Funktion der Person stehen weder in der E-Rechnung noch im PDF, die Anrede nur in den Texten, in die du `{anrede}` setzt.
- **Festschreiben:** Mit der Rechnung oder dem Angebot wird der **Stand der Person** festgehalten.

    Ändert sich später ihr Name oder ihre Abteilung, bleibt der Beleg unverändert; Storno, Korrektur, Mahnung und Lieferschein nennen dieselbe Person wie die Rechnung.
- **Deaktivieren:** nimmt eine Person aus der Auswahl; ein Entwurf, der sie schon gewählt hat, behält sie.

    War sie der Standard, hat der Kontakt danach keinen, auch nicht, wenn du sie wieder aktivierst.

    In der Vorlage einer wiederkehrenden Rechnung bleibt sie stehen, neue Rechnungen daraus entstehen aber ohne Ansprechpartner, bis du eine andere Person wählst oder sie wieder aktivierst.
- **Löschen:** geht nach einer Rückfrage, solange die Person auf keinem Angebot und keiner Rechnung steht, auch nicht im Entwurf, und in keiner Vorlage einer wiederkehrenden Rechnung gewählt ist.

    Sonst fehlt der Knopf, und du deaktivierst sie.

    Im [Änderungsprotokoll](buchhaltung-unveraenderbar.md#änderungsprotokoll) bleibt ihr letzter Stand mit Name, E-Mail und Telefon stehen.
- **Umzug:** Aus [FastBill](fastbill.md), [MOCO](moco.md) und [Papierkram](papierkram.md) kommen Ansprechpartner mit, ohne Standard, aus [Lexware Office](lexoffice.md#kontakte) über die Public API mit dem Hauptansprechpartner als Standard.
- **Nicht dabei:** die REST-API.

## Personen mit Anrede und Titel

Bei einer Privatperson oder einem Ansprechpartner trägst du statt eines Namensfelds Anrede, Titel, Vor- und Nachname ein: **Als Person mit Vor- und Nachname** unter dem Feld. Bei einem Namen, der schon dasteht, siehst du die Aufteilung als Vorschlag und speicherst sie erst nach dem Prüfen; **Name in einem Feld** führt zurück.

- **Anrede:** Frau, Herr, Familie oder frei bis 25 Zeichen. „Frau“ und „Herr“ stehen im Anschriftfeld vor dem Namen, sonst nirgends; eine andere Anrede wie „Familie“ gehört zum Namen.
- **Name auf dem Beleg:** Titel, Vor- und Nachname, auch in Listen, Suche, E-Rechnung und im [Adressbuch am Handy](adressbuch.md).
- **Briefanrede:** `{anrede}` bildet daraus „Sehr geehrte Frau Dr. Muster“, solange im Feld **Anrede** unter **Rechnungen** nichts anderes steht.

<a id="lieferanschriften"></a>

## Weitere Anschriften

Geht Ware an ein Lager oder eine Baustelle, oder soll die Rechnung an eine andere Stelle als den Sitz, legst du auf der Detailseite eines Kunden in der Karte **Weitere Anschriften** eine oder mehrere an, höchstens 50. **Gilt für** entscheidet, wo eine Anschrift zur Wahl steht: **Lieferung**, **Rechnung** oder beides. Dazu kommen auf Wunsch eine kurze **Bezeichnung** für die Auswahl, eine [GLN](kontakte-felder.md#steuernummer-gln) und bei Rechnungsanschriften eine **E-Mail**, an die der Beleg statt an die Adressen des Kontakts geht.

- **Vorgabe:** Je Verwendung ist höchstens eine **Vorgabe für neue Belege**; die erste ist es gleich, den Haken nimmst du bei Bedarf heraus. Eine Rechnungsanschrift als Vorgabe gilt auch für Rechnungen aus einer Vorlage, aus Zeiteinträgen und über die REST-API. Ohne Vorgabe gilt die Anschrift des Kontakts.
- **Im Entwurf** wählst du die Lieferanschrift unter **Lieferanschrift** › **Gespeicherte Anschrift** ([Lieferanschrift](rechnungen-angaben.md#lieferanschrift)) und die andere direkt unter dem Kunden im Feld **Rechnungsanschrift**, dort auch eine nur für diesen Beleg. Das Feld fehlt, solange der Kunde keine weitere Rechnungsanschrift hat.
- **Der Beleg speichert eine Kopie.** Ändern oder Löschen hier berührt ihn nicht; Mahnung, Storno und Lieferschein gehen an dieselbe Anschrift wie die Rechnung.
- **Umzug und API:** Aus Lexware Office kommen die Lieferadressen eines Kontakts mit, ohne Vorgabe ([Lexoffice](lexoffice-api.md#schritt-1-und-2-über-die-public-api)). Die [REST-API](api-kontakte.md) liest sie und nimmt am Entwurf `deliveryAddress` und `empfaenger`.
