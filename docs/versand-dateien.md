---
title: "Dateien, Vorlagen und Entwürfe per E-Mail"
description: >-
  Dateien nur für eine E-Mail mitschicken, Anhänge je Vorlage festlegen, einen Text als Vorlage übernehmen, einen Entwurf vorab senden und
  gesendete E-Mails ansehen.
---

# Dateien, Vorlagen und Entwürfe

Diese Seite ergänzt [Per E-Mail versenden](rechnungen-versenden.md#per-e-mail-versenden) um alles, was über den Beleg selbst hinausgeht.

## Dateien nur für diese E-Mail

Im Versandformular jeder E-Mail zu einem Beleg stehen unter **Dateien nur für diese E-Mail** die Anhänge der Vorlage, schon angehakt. Dazu nimmst du:

- **Datei hinzufügen:** PDF, JPEG oder PNG von deinem Gerät.
- **Aus den Unterlagen:** was in der Karte [Unterlagen](kontakte-notizen.md#unterlagen) des Kunden liegt, etwa der Rahmenvertrag, als PDF, JPEG oder PNG. Word, Excel und PowerPoint fehlen, weil viele Postfächer sie abweisen.

Mit dem Beleg und seinen Anhängen dürfen sie zusammen 20 MB groß sein. Anders als die [Anhänge des Belegs](rechnungen-versenden.md#zusätzliche-anhänge) hängen sie an der E-Mail, nicht am Beleg: Eine Rechnung bleibt, wie sie festgeschrieben ist.

Bei [Später senden](rechnungen-versenden.md#später-senden) gehen sie zum Termin mit. Ist eine Unterlage bis dahin gelöscht, geht die E-Mail nicht ohne sie hinaus, sondern steht mit dem Grund unter **Zu erledigen**. Wer Kontakte nicht sehen darf, sieht dort nur „Unterlage am Kontakt“; ändert er den Termin, bleibt sie dabei.

Lädt die Liste einmal nicht, sendest du trotzdem: Dann gehen die geplanten Dateien mit, sonst die der Vorlage.

### Hinter das PDF setzen

An Angebot und Lieferschein gibt es **Alle Anhänge hinter das PDF setzen**. Der Kunde bekommt dann eine einzige Datei, erst den Beleg, dahinter die Anhänge; Bilder kommen je auf eine Seite. Das gespeicherte PDF ändert sich nicht.

An Rechnungen geht das nicht: Ihr PDF ist zugleich die E-Rechnung (PDF/A-3 mit XML) und versiegelt.

## Anhänge je Vorlage

Unter **Einstellungen › E-Mail › E-Mail-Vorlagen** gehören zu jeder Vorlage eigene Anhänge, je Art und Sprache, etwa die AGB zum Angebot oder die Lieferbedingungen zum Lieferschein.

- Anhänge unter **Standard** gehen mit jeder E-Mail dieser Art mit, auch mit automatisch gesendeten.
- Anhänge einer benannten Vorlage kommen dazu, wenn du sie beim Versand wählst.
- Anhänge der allgemeinen Vorlage gelten auch für ihre Unterarten, die der Rechnung also auch für die Abschlagsrechnung.
- Beim Versand nimmst du mit dem Haken einzelne heraus.

Für Angebote gibt es daneben die [Standard-Anhänge](angebote-positionen.md#anhänge), die am Angebot selbst hängen.

Ein Anhang gilt sofort, auch ohne **Vorlagen speichern**. Beim [Umzug in eine neue Instanz](einrichtung-echtbetrieb.md) gehen die Anhänge der Vorlagen nicht mit; lade sie dort neu hoch.

## Vorschau

**Vorschau** unter einer Vorlage zeigt Betreff und Text für einen Kunden deiner Wahl: Anrede und Name kommen von ihm, Nummer, Beträge und Daten sind Beispiele. So siehst du etwa, bei wem keine persönliche [Anrede](rechnungen-platzhalter.md#anrede) steht.

## Als Vorlage übernehmen

Hast du den Text einer E-Mail angepasst und willst ihn wieder verwenden, öffnet **Als Vorlage übernehmen …** unter dem Text ein Fenster. Name, Nummer, Beträge und Daten des Belegs sind dort schon durch Platzhalter ersetzt; du siehst und änderst den Text, bevor er gespeichert wird.

Speichern lässt er sich als neue Vorlage mit Namen, als **Standard** oder an Stelle einer vorhandenen.

## Entwurf vorab senden

Will der Kunde vor der Rechnung noch einmal draufschauen, sendest du den Entwurf: **Entwurf senden** an einer Rechnung oder einem Angebot im Entwurf, unter **Per E-Mail**.

- Das PDF trägt den Stempel **ENTWURF** und hat weder Nummer noch E-Rechnung (XML). Eine Rechnung im Sinne von § 14 UStG ist das nicht.
- Der Beleg bleibt ein Entwurf; im Verlauf steht der Versand als **Entwurf**.
- Text und Anhänge kommen aus der Vorlage **Entwurf zur Durchsicht**.
- Gesendet wird der gespeicherte Stand. Planen lässt sich das nicht.

## Auftragsbestätigung und Lieferschein

Beide sendest du auf ihrer Seite unter **Per E-Mail**, mit eigener Vorlage und eigenem Verlauf. Der Lieferschein nennt keine Preise.

## Gesendete E-Mails ansehen

**Ansehen** im Verlauf unter **Versand** oder **Per E-Mail** zeigt den Text und die Dateien so, wie sie hinausgingen. OpenBuch hebt beides unveränderbar auf: Eine E-Mail an Kunden ist ein Handels- oder Geschäftsbrief und sechs Jahre aufzubewahren ([§ 147 Abs. 1 Nr. 3, Abs. 3 AO](https://www.gesetze-im-internet.de/ao_1977/__147.html), [§ 257 Abs. 1 Nr. 3, Abs. 4 HGB](https://www.gesetze-im-internet.de/hgb/__257.html)).

- Im [Verlauf des Kunden](kontakte-verlauf.md) stehen die Dateien an der E-Mail, mit Link zur gespeicherten Kopie.
- Links ins [Kundenportal](kundenportal.md#links) stehen dort gekürzt; sie öffnen den Beleg ohne Anmeldung.
- Bei einer gescheiterten E-Mail bleibt der Text, die Dateien nicht.
- Dateien aus den Unterlagen am Kontakt sieht nur, wer Kontakte sehen darf.
- E-Mails, die vor dieser Funktion hinausgingen, haben kein **Ansehen**.
- Die [Steuerberatung](steuerberatung.md) sieht den Verlauf, nicht den Wortlaut.

### Nach sechs Jahren löschen

Sind sechs Jahre nach dem Ende des Versandjahres vorbei, erscheint unter **Einstellungen › E-Mail** die Karte **Alte E-Mails**. Von selbst löscht OpenBuch nichts.

- **Text und Anhänge löschen** entfernt den Wortlaut und die Dateien, die sonst nirgends gebraucht werden. Der Beleg selbst bleibt, ebenso der Verlauf mit Zeitpunkt, Empfänger und Betreff.
- Warte damit, solange die E-Mails für eine Steuer noch wichtig sind, etwa während einer Betriebsprüfung. So lange läuft die Frist nicht ab (§ 147 Abs. 3 AO).
- Vor Ablauf der sechs Jahre lehnt auch die Datenbank das Löschen ab.
