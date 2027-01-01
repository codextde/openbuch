---
title: "Registrierkasse: Abschlüsse einlesen und melden"
description: >-
  Tagesabschlüsse einer Kasse mit TSE aus dem Export nach DSFinV-K oder einer CSV-Tabelle buchen, und was du beim Finanzamt
  über die Kasse meldest.
---

# Registrierkasse

Diese Seite ist für eine Registrierkasse eines anderen Herstellers. Ohne eine kannst du mit der [Ladenkasse](ladenkasse-einrichten.md) von OpenBuch verkaufen. Jede elektronische Kasse muss einen Verkauf mit einer zertifizierten technischen Sicherheitseinrichtung absichern (TSE, [§ 146a AO](https://www.gesetze-im-internet.de/ao_1977/__146a.html)). Deine Registrierkasse zeichnet die Einzelverkäufe auf und druckt die Bons, OpenBuch übernimmt ihre Tagesabschlüsse in das [Kassenbuch](kasse.md).

## Abschlüsse einlesen

1. Exportiere in der Kasse die Daten nach **DSFinV-K** als ZIP. Diesen Export verlangt die Finanzverwaltung von jeder Kasse mit TSE; oft heißt er „Export für das Finanzamt“.
2. Öffne **Kasse › Kassenabschlüsse einlesen** und wähle die Datei. OpenBuch zeigt alle Tage und bucht noch nichts.
3. Nenne zu jeder Zahlart den Anbieter, der das Geld auszahlt, und prüfe den Namen der Kasse. Bei nur einer Kasse kann er leer bleiben, jede weitere braucht einen eigenen. OpenBuch merkt sich beides.
4. **Buchen** trägt die gewählten Tage ein, jeden wie eine [Tageseinnahme](kasse-laden.md#tageseinnahme-eintragen) von Hand. Lässt sich einer davon nicht buchen, nennt OpenBuch den Grund und bucht keinen.

Einen Abschluss, der schon im Kassenbuch steht, erkennt OpenBuch an der ID der Kasse und der Z-Nummer, auch wenn du die Kasse inzwischen umbenannt hast. Du kannst also jede Woche denselben Jahresexport wählen. Liegen mehrere Exporte in einem ZIP, zählt ein Abschluss, der in zweien gleich vorkommt, einmal; unterscheiden sich die Angaben, sind beide gesperrt.

Diese Tage kreuzt OpenBuch nicht von selbst an:

- **An dem Tag stehen schon Einnahmen**, etwa von Hand eingetragen. Buch ihn nur, wenn sie von einer anderen Kasse stammen.
- **Der Zeitraum ist beim Finanzamt schon gemeldet.** Buchst du den Tag trotzdem, gib danach eine berichtigte Meldung ab.

Bietet deine Kasse nur Listen, lade auf der Seite die **CSV-Vorlage** herunter und fülle je Tag eine Zeile aus: Datum, Z-Nummer, Umsatz brutto je Steuersatz, Kartenzahlungen und Trinkgeld auf Karte. Steht etwas in einer Spalte, die nicht zur Vorlage gehört, nennt OpenBuch sie und sperrt den Tag.

## Was der Import übernimmt

| Im Abschluss | In OpenBuch |
| --- | --- |
| Umsatz, Pfand, Rabatt, Aufschlag, Trinkgeld für dich | Umsatz je Steuersatz, 19 %, 7 % oder steuerfrei |
| Zahlarten ohne Bargeld | Kartenzahlungen je Anbieter |
| Trinkgeld für Angestellte | durchlaufender Posten, ausgezahlt oder noch offen |
| Privatentnahme | Entnahme |
| Geld zur Bank, Kassendifferenz | nur ein Hinweis: Trage es selbst ein, denn die Datei sagt nicht, wohin das Geld ging |

Diese Tage bucht der Import nicht und sagt, warum: Gutscheine und Guthabenkarten, Anzahlungen, Verkäufe auf Rechnung über die Kasse, Verkäufe für andere, andere Steuersätze, ein negativer Tagesumsatz, Kassen in fremder Währung und Tage in einem abgeschlossenen Jahr. Trage sie von Hand ein, soweit das noch geht.

OpenBuch prüft außerdem, ob Umsätze und Geldbewegungen des Abschlusses dieselbe Summe ergeben wie seine Zahlarten. Weichen sie ab, fehlt etwas im Export: Exportiere ihn neu.

> [!IMPORTANT]
> Die Tagessummen ersetzen die Einzelaufzeichnung nicht. Bewahre die Exporte der Kasse und der TSE so lange auf wie deine Buchführung (§ 147 AO). Der Import selbst behält die Datei nicht.

## Kasse beim Finanzamt melden

Eine elektronische Kasse mit TSE meldest du innerhalb eines Monats, nachdem du sie angeschafft oder außer Betrieb genommen hast, auch eine gemietete ([§ 146a Abs. 4 AO](https://www.gesetze-im-internet.de/ao_1977/__146a.html)). Das geht nur elektronisch, zum Beispiel mit dem Formular zu § 146a Abs. 4 AO in [Mein ELSTER](https://www.elster.de/eportal/start).

Hast du einen Export nach DSFinV-K eingelesen, zeigt OpenBuch darunter Hersteller, Modell und Seriennummer der Kasse und die Seriennummer der TSE zum Kopieren. Das Anschaffungsdatum und die Zertifizierungs-ID der TSE („BSI-K-TR-…“) stehen in den Unterlagen der Kasse. OpenBuch sendet die Meldung nicht.

Führst du eine offene Ladenkasse ohne elektronisches System, musst du nichts melden. Dann genügt das [Kassenbuch](kasse.md) mit einem [Zählprotokoll](kasse-zaehlen.md) je Tag.

**Ab 2028 reicht das vielen nicht mehr:** Liegt dein Gesamtumsatz über 100.000 € und gehen davon 12.000 € oder mehr bar ein, ist eine elektronische Kasse Pflicht (§ 146b AO, [BGBl. 2026 I Nr. 412](https://www.recht.bund.de/bgbl/1/2026/412/regelungstext.pdf?__blob=publicationFile&v=1)). Wer 2026 über beiden Grenzen lag, braucht sie ab dem 1. Januar 2028.
