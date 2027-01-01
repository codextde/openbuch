---
title: "Texterkennung für Scans und Fotos"
description: >-
  Text in Scans und Fotos auf dem eigenen Server erkennen: Wörter anklicken und einrahmen, im Beleg suchen, Belege über
  ihren Text finden. Einrichten in zwei Zeilen.
---

# Texterkennung für Scans und Fotos

Ein Scan oder Foto ist nur ein Bild. Mit der Texterkennung liest OpenBuch die Wörter darin auf deinem eigenen Server, ohne Cloud-Dienst. Sie ist wahlweise und läuft in einem eigenen Container.

## Was du davon hast

- **Übernehmen:** Du klickst Wörter an oder ziehst einen [Rahmen](belege-pruefen.md#wort-aus-dem-beleg-übernehmen) darum, wie bei einem PDF mit Text.
- **Finden:** Die [Suche](suche.md) findet den Beleg über seinen Text, die Vorschau eines gescannten PDF über **Im Beleg suchen**.
- **Vorschläge:** Skonto und IBAN aus dem Text stehen in den [Zahlungsangaben](belege-bezahlen.md) zum Übernehmen bereit.

Die [KI-Auslesung](belege-ki.md) bekommt weiter das Bild selbst; der erkannte Text geht nicht an sie.

## Einrichten

Mit dem [Schnellstart](schnellstart.md) trägst du zwei Zeilen in `.env` ein:

```sh
COMPOSE_PROFILES=texterkennung
TEXTERKENNUNG_URL=http://texterkennung:8080
```

Danach `./openbuch.sh start`. Der Container lädt einmal rund 160 MB und braucht beim Lesen bis zu 1 GB Arbeitsspeicher.

Betreibst du OpenBuch anders, startest du das Image `ghcr.io/codextde/openbuch-texterkennung` im selben Netz wie die App und nennst der App seine Adresse in `TEXTERKENNUNG_URL`. Er braucht kein Volume und kein Internet. Von außen darf er nicht erreichbar sein, denn er fragt nach keinem Passwort.

## So läuft es

- **Neue Belege** liest OpenBuch gleich nach dem Ablegen, eine Seite nach der anderen, je Seite einige Sekunden. Ist die Vorschau schon offen, steht so lange **Der Text des Belegs wird gerade gelesen** darüber.
- **Alte Belege** holt OpenBuch stündlich nach, die neuesten zuerst. Öffnest du einen, kommt er gleich dran.
- **Gelesen werden** Fotos und PDFs ohne eigenen Text, je Beleg die ersten 20 Seiten. Deutsch und Englisch, gedruckte Schrift.
- **Ist der Container aus** oder startet er noch, bleiben die Belege offen und sind beim nächsten Lauf dran. Nur wenn er einen Beleg dreimal nicht lesen kann, versucht OpenBuch es nicht mehr.
- **Drehst, ordnest oder löschst du Seiten,** liest OpenBuch den Beleg neu.
- **Mit dem Beleg gelöscht** wird auch sein erkannter Text.

> [!NOTE]
> Erkannter Text kann Lesefehler haben, vor allem bei Fotos im Halbdunkel, auf Thermopapier und bei Handschrift. Vergleiche übernommene Werte mit dem Beleg. Seiten, die auf der Seite oder auf dem Kopf liegen, liest OpenBuch meist auch. Auf Kassenbons und unscharfen Fotos fehlen dann aber oft Beträge; [dreh die Seiten](belege-dateien.md), und OpenBuch liest sie neu. Ist auf einer Seite fast nichts sicher zu erkennen, bleibt sie ohne Text.

## Verwandte Themen

- [Beleg prüfen](belege-pruefen.md)
- [Belege mit dem Handy scannen](belege-scannen.md)
- [KI-Auslesung](belege-ki.md)
