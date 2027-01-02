---
title: "Ladenkasse: Verkaufen und abschließen"
description: >-
  Artikel antippen oder scannen, bar und mit Karte kassieren, Belege geben und stornieren, Geld bewegen und den Tag
  abschließen.
---

# Verkaufen und abschließen

**Ladenkasse › Verkaufen** öffnet den Bildschirm für den Tresen: links die Artikel, rechts der Verkauf mit der Summe.

## Verkaufen

1. Tippe Artikel an, scanne sie oder suche nach Name und Nummer. Mit der ersten Zeile beginnt der Verkauf, auch bei der TSE.
2. Tippe auf **Bar** oder **Karte**.
3. Bar: Tippe auf den Schein, den der Kunde gibt. OpenBuch nennt das Rückgeld.
4. Gib den Beleg: gedruckt oder mit dem QR-Code, den der Kunde mit dem Telefon scannt. Der Kunde muss ihn nicht mitnehmen, du musst ihn aber anbieten (§ 146a Abs. 2 AO).

Im Suchfeld geht alles auch mit der Tastatur:

| Eingabe und Enter | Wirkung |
| --- | --- |
| `3*` | Der nächste Artikel zählt dreimal |
| `4,50` | Freier Betrag, du wählst Bezeichnung und Steuersatz |
| Nummer, Strichcode oder Name | Der Artikel kommt in den Verkauf |
| leer | Bar bezahlen |

Ein Steuersatz gehört zum Artikel. Steht der Kunde um Mitternacht noch da, geht sein Verkauf weiter und zählt zum alten Tag; abgeschlossen wird der danach. Erst was eine Stunde liegt oder über einen Tag offen ist, bricht die Kasse nach Mitternacht ab und sagt es beim Bezahlen. Was du streichst oder abbrichst, bleibt gespeichert: Auch ein abgebrochener Verkauf hat eine Nummer und eine Signatur.

## Mit Karte

Mit einem [verbundenen Kartengerät](ladenkasse-einrichten.md#kartengerät) erscheint der Betrag von selbst am Gerät, und der Beleg entsteht, sobald der Anbieter die Zahlung bestätigt. Bleibt die Antwort aus, sieh am Gerät nach und sag der Kasse, was es zeigt. Ohne Anbindung tippst du den Betrag in dein Gerät und danach auf **Bezahlt**.

Die Auszahlung des Anbieters ordnest du später wie jede [Kartenzahlung](kasse-laden.md#kartenzahlungen-und-ihre-auszahlung) zu.

## Stornieren

Öffne den Beleg unter **Ladenkasse** und wähle **Stornieren**. Es entsteht ein zweiter, signierter Beleg über den negativen Betrag. Bargeld nimmst du aus der Kasse, eine Kartenzahlung erstattest du am Kartengerät. Löschen oder ändern lässt sich ein Beleg nie.

Bist du Kleinunternehmer, warnt die Kasse vor dem Verkauf, mit dem dein Umsatz im Jahr über 100.000 € geht. Schon dieser Verkauf ist mit Umsatzsteuer (§ 19 Abs. 1 UStG). Nimm zuerst den Haken **Kleinunternehmer** heraus, mit dem heutigen Tag bei [Regelbesteuerung ab](einrichtung-kleinunternehmer.md#wechsel-zur-regelbesteuerung), und schließe danach den Kassentag ab. Andersherum geht es nicht: Ist am Tag des Wechsels schon etwas steuerfrei gebucht, lehnt OpenBuch ihn ab.

## Rechnung bar bezahlt und Geld bewegen

- **Rechnung kassieren** nimmt Bargeld für eine offene Rechnung an. Gib die Nummer und den Betrag ein, die darauf stehen. Der Beleg nennt die Rechnung, und sie gilt sofort als bezahlt. Zurück geht das nur mit einem Storno an der Kasse.
- **Bar erstatten:** Hast du eine bezahlte Rechnung storniert oder nach unten korrigiert, gibst du genauso die Nummer der Stornorechnung oder Korrektur ein. Die Kasse zahlt das Geld mit einem signierten Beleg aus; im Kassenbuch geht das nicht mehr von Hand.
- **Geld bewegen** hält fest, was ohne Verkauf geschieht: Geld zur Bank, Wechselgeld von der Bank, und bei Einzelunternehmen Privatentnahme und Privateinlage. In einer Gesellschaft bucht Privates die [Kanzlei](steuerberatung.md) oder das [Kassenbuch](kasse.md). Holst du Wechselgeld aus dem Kassenbuch und steht dort weniger, warnt die Kasse: Trag erst ein, woher das Geld kommt.

Ausgaben zahlst du wie bisher über das [Kassenbuch](kasse-belege.md).

## Fällt die TSE aus

Die Kasse wartet fünf Sekunden auf die TSE und beim zweiten Versuch noch einmal zwei. Antwortet sie nicht, darfst du weiterverkaufen: Der Beleg trägt dann den Vermerk „Sicherheitseinrichtung ausgefallen“, und OpenBuch hält Beginn, Ende und Grund fest. Als Ausfall gilt auch, wenn ihr Anbieter sie als defekt meldet oder gerade überlastet ist, wenn bei ihr zu viele Vorgänge zugleich offen sind oder wenn ihre Signatur nicht zum Zertifikat passt. Kümmere dich sofort darum, denn erlaubt ist das nur, bis der Fehler behoben ist ([AEAO zu § 146a](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Weitere_Steuerthemen/Abgabenordnung/AO-Anwendungserlass/2023-06-30-AEAO-Par-146a.html), Nr. 1.14.3 und 1.14.4). Von Hand lässt sich ein Ausfall nicht eintragen.

Der Inhaber bekommt eine [Benachrichtigung](benachrichtigungen.md), sobald der Ausfall beginnt, und noch eine, wenn er länger als einen Tag dauert. Ist er vorbei, steht unter **Ladenkasse**, von wann bis wann die TSE fehlte und wie viele Belege keine Signatur tragen, mit dem Weg zur [Liste der Ausfälle](ladenkasse-pruefung.md#ausfälle). Der Hinweis bleibt, bis der Inhaber **Gesehen** wählt. Fällt sie in wenigen Tagen mehrmals kurz aus, nennt er auch das: Dann wackelt meist die Verbindung.

Reißt die Verbindung zwischen deinem Gerät und OpenBuch ab, sagt die Kasse „OpenBuch antwortet nicht“. Tippe noch einmal auf dieselbe Zahlung, sobald sie wieder da ist: Der Verkauf entsteht nur einmal. Hast du inzwischen etwas anderes eingegeben, etwa einen anderen Betrag unter **Geld bewegen**, sagt die Kasse, welcher Beleg schon feststeht. Du öffnest ihn, stornierst ihn oder erfasst das Neue zusätzlich.

Kein Ausfall ist es, wenn die TSE antwortet und nicht signieren darf. Dann verkauft die Kasse nicht, und der angefangene Verkauf wartet:

- **Falsche PIN oder gesperrter API-Key:** Der Inhaber ändert unter **Einrichten** den Zugang.
- **Abgelaufenes Zertifikat oder abgeschaltete TSE:** Sie signiert nie wieder. Verbinde eine neue TSE und wechsle die Kasse dorthin. Das Ende des Zertifikats steht vorher unter [Fristen](fristen.md).

Beendet jemand einen Vorgang bei fiskaly von Hand, signiert die Kasse den Verkauf neu. Beides steht in den Daten für die [Prüfung](ladenkasse-pruefung.md#daten-herausgeben).

## Abschließen

Am Ende des Tages zählst du die Kasse unter **Ladenkasse › Abschließen**, trägst den Betrag ein und wählst **Tag abschließen**. Weicht er vom Bestand laut Kasse ab, entsteht dafür ein eigener Beleg. Ins Kassenbuch kommt die Differenz erst, wenn du unter **Kasse** auf [**Differenz buchen …**](kasse-laden.md#differenz-buchen) die Ursache nennst; bis dahin erinnert dich die Kasse daran.

Nach Mitternacht geht das genauso: Gezählt wird der Tag, der noch offen ist. Vergisst du es, schließt OpenBuch ihn vier Stunden nach dem letzten Beleg selbst ab, ohne gezähltes Bargeld. Zähle trotzdem regelmäßig: Der Bestand im Kassenbuch muss jederzeit zu dem passen, was in der Kasse liegt.

Gleich danach und unter **Letzte Abschlüsse** gibt es ihn auch als Blatt: mit **Drucken** auf 80 mm breitem Papier wie die Belege oder als **PDF**. Darauf stehen Kasse, Nummer und Tag, erster und letzter Beleg, Umsatz nach Steuersatz und Zahlart, das Bargeld mit gezähltem Betrag und Differenz, Stornos, Belege ohne Signatur und die Seriennummer der TSE. Wer nur verkaufen darf, bekommt das Blatt zu den Tagen, die er selbst abgeschlossen hat.

Jeder Abschluss hat eine fortlaufende Nummer und wird von selbst zur [Tageseinnahme](kasse-laden.md#tageseinnahme-eintragen): Umsatz je Steuersatz, Karten an Geldtransit, der Rest bleibt in der Kasse. Nimmt das Kassenbuch ihn gerade nicht an, etwa weil das Jahr schon abgeschlossen ist, steht er unter **Letzte Abschlüsse** als noch nicht gebucht, mit dem Grund und einem Knopf zum Nachholen.
