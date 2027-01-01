---
title: "Direkt an DATEV übertragen"
description: >-
  Buchungen und Belegbilder eines Monats ohne Datei in den DATEV-Bestand der Kanzlei geben, jede Buchung nur einmal,
  mit Stand je Monat und je Beleg.
---

# Direkt an DATEV übertragen

OpenBuch kann die Buchungen eines Monats samt Belegbildern direkt an DATEV geben. Die Kanzlei findet den Stapel in Kanzlei-Rechnungswesen, jede Buchung mit ihrem Bild. Technisch nutzt OpenBuch zwei Datenservices von DATEV: den **Buchungsdatenservice** und den **Belegbilderservice**.

> [!IMPORTANT]
> Dafür brauchst du die Client-ID und den Clientschlüssel einer App, die DATEV geprüft und freigegeben hat. OpenBuch hat noch keine eigene Freigabe. Wer keine hat, sieht außer der Karte in den Einstellungen nichts davon und nutzt weiter [Stapel und Belegbilder als Datei](exporte-datev-belegbilder.md) oder die [Belege per E-Mail](kanzlei-belegversand.md).
>
> Die Verbindung ist nach der Beschreibung von DATEV gebaut und gegen einen nachgestellten Server getestet. Mit einem echten Mandanten lief sie noch nicht. Was für eine Freigabe fehlt, steht unter [Freigabe durch DATEV](entwicklung-datev.md).

## Was du brauchst

- **Eine App im [Entwicklerportal von DATEV](https://developer.datev.de)**, Typ „Confidential“. Für die Testumgebung genügt die Registrierung. Für echte Daten prüft DATEV die App; das kostet derzeit 1.500 € und dauert.
- **OpenBuch unter einer öffentlichen Adresse mit https.** DATEV leitet nach der Anmeldung nur dorthin weiter.
- **Von der Kanzlei:** den Buchungsdatenservice, DATEV Belege online für deinen Mandanten, ein Anmeldemedium (SmartLogin, SmartCard oder mIDentity) und das Recht für diesen Mandanten.
- **In OpenBuch:** Berater- und Mandantennummer, [Stellen der Sachkonten](exporte-datev-belegbilder.md#an-die-kanzlei-anpassen) und Kontenrahmen wie in DATEV.

## Verbinden

1. Öffne **Einstellungen › Meine Steuerberatung › Verbindung zu DATEV**. Das darf nur ein Inhaber.
2. Kopiere die Weiterleitungsadresse in deine App bei DATEV und trag Client-ID und Clientschlüssel ein. OpenBuch legt den Schlüssel verschlüsselt ab.
3. Wähle, was hinausgeht: **Buchungen und Belege**, oder **Nur Belege**, wenn die Kanzlei selbst bucht.
4. **Mit DATEV verbinden** führt zur Anmeldeseite von DATEV. Danach prüft OpenBuch, ob der Mandant erreichbar ist und die Dienste frei sind. Erst dann steht dort **Verbunden**.

Die Anmeldung gilt zwei Jahre und verlängert sich mit jeder Übertragung. **Trennen** beendet den Zugriff hier und bei DATEV.

### Testumgebung

**Zur Testumgebung** schaltet auf die Sandbox von DATEV um, mit eigener App und eigener Anmeldung. Sie speichert nichts, und deine Kanzlei sieht nichts davon. Gesendet werden trotzdem deine echten Buchungen und Belege; nimm zum Ausprobieren am besten eine Firma mit Testdaten. Was du dort sendest, zählt nicht als übergeben. Welche Umgebung gerade gilt, steht oben auf jeder Seite.

## Einen Monat senden

Unter **Exporte › DATEV** steht jeder Monat mit seinem Stand. **Senden** zeigt vorher, was hinausgeht, und prüft Kontenrahmen, Stellen der Konten, Beginn des Wirtschaftsjahrs und die Nummern gegen das, was DATEV nennt. Passt etwas nicht, geht nichts hinaus.

Danach arbeitet OpenBuch im Hintergrund: erst die Belege, dann der Stapel, dann fragt es nach, ob DATEV ihn verarbeitet hat. Du kannst die Seite verlassen.

| Stand | Bedeutung |
| --- | --- |
| Noch nicht gesendet | Es gibt Buchungen oder Belege, aber noch keine Übertragung |
| Wird übertragen | Läuft gerade |
| Vollständig | DATEV hat den Stapel verarbeitet, und jeder Beleg ist da |
| Etwas kam dazu | Nach der Übertragung gebucht oder hochgeladen. **Senden** nimmt nur das Neue mit |
| Unvollständig | Der Stapel ist da, einzelne Belege nicht |
| Abgelehnt | DATEV hat den Stapel nicht angenommen. Der Grund steht dabei; danach kannst du neu senden |
| Bitte nachsehen | Ob der Stapel ankam, ist offen. Sieh mit der Kanzlei nach |

Ein Klick auf den Monat zeigt das Protokoll: jede Übertragung mit Person und Uhrzeit, den gesendeten Stapel zum Ansehen und jeden Beleg, der fehlt, mit Grund. Fehlende Belege sendest du einzeln nach. Hat die Kanzlei einen anders bekommen, hak ihn mit **Anders übergeben** ab.

### Keine Buchung zweimal

In DATEV lässt sich ein Stapel von hier aus nicht zurückholen. Deshalb gehört jede Buchung zu genau einer Übertragung:

- Reißt die Verbindung ab oder startet der Server neu, fragt OpenBuch zuerst DATEV, ob der Stapel schon da ist. Erst wenn er dort nach einer halben Stunde sicher nicht steht, geht dieselbe Datei noch einmal hinaus, höchstens einmal.
- Lässt es sich nicht klären, steht der Monat auf **Bitte nachsehen**. Dann entscheidest du, ob er angekommen ist.
- Steht eine Buchung schon in einer heruntergeladenen Datei, fragt OpenBuch vor dem Senden, ob sie noch einmal mitgehen soll.
- **Ganzen Monat noch einmal senden** geht nur mit der Bestätigung, dass die Kanzlei den ersten Stapel gelöscht oder nicht verarbeitet hat.

Monate, die die Kanzlei schon als Datei hat, vermerkst du mit **Schon anders übergeben**. Jede Übertragung steht im [Änderungsprotokoll](aenderungsprotokoll.md).

## Wenn etwas nicht klappt

| Meldung | Wer hilft |
| --- | --- |
| Anmeldung abgelaufen | Du: **Neu anmelden**. Offene Übertragungen warten so lange |
| Recht für den Mandanten fehlt, Dienst nicht freigeschaltet | Die Kanzlei, unter [Datenservices einrichten](https://go.datev.de/datenservices-einrichten) |
| DATEV kennt die Nummern nicht, Konten oder Wirtschaftsjahr passen nicht | Du, unter **Einstellungen › Export**. Frag die Kanzlei nach ihren Werten |
| Beleg zu groß, falsches Format, nicht lesbar | Du: kleinere oder neue Datei hochladen, dann einzeln senden. Mehr als 20 MB nimmt DATEV nicht an |
| DATEV ist gestört | Niemand. OpenBuch versucht es mit wachsendem Abstand weiter |

Fotos in WebP und HEIC wandelt OpenBuch für DATEV in ein PDF um. Das Original bleibt, wie es ist. Bleibt eine Übertragung hängen, bekommst du eine [Benachrichtigung](benachrichtigungen.md).

Schalte den [Versand per E-Mail](kanzlei-belegversand.md) ab, wenn du direkt überträgst, sonst bekommt die Kanzlei jeden Beleg zweimal.

Unter **Einstellungen › Verbindung zu DATEV** lädst du das technische Protokoll der letzten 30 Tage herunter. Es enthält weder Schlüssel noch Anmeldung.

[Zurück zur Übersicht](ueberblick.md)
