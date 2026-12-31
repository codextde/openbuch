---
title: "Belege scannen: Kamera, Zuschnitt, ohne Netz"
description: >-
  Mit dem Handy scannen: OpenBuch findet das Blatt, zieht es gerade und macht aus mehreren Seiten ein PDF, auf Wunsch
  auch ohne Verbindung.
---

# Belege scannen

Am Handy öffnest du den Scanner mit **Beleg scannen**, auf der Übersicht oder unter **Belege**. Er läuft im Browser und in der [installierten App](einrichtung-oberflaeche.md#als-app-installieren). Das Bild rechnet dein Gerät selbst; außer deinem Server bekommt es niemand.

1. **Aufnehmen:** Halte die Kamera über den Beleg. Sobald OpenBuch das Blatt erkennt, umrandet es ihn; liegt er kurz ruhig, löst die Kamera von selbst aus. **Auto** schaltet das ab, der runde Knopf löst immer aus.
2. **Weitere Seiten:** Leg das nächste Blatt hin, bis zu 40 Seiten werden ein Beleg.
3. **Durchsehen:** Mit **Weiter** siehst du die Seiten, wie sie im PDF stehen. Prüfe, ob alles lesbar ist.
4. **Hochladen:** Der Beleg liegt danach unter „Zu prüfen“, wie jeder [hochgeladene](belege-hochladen.md#was-nach-dem-hochladen-passiert). **Nächster Beleg** macht mit dem Stapel weiter.

Erkennt OpenBuch kein Blatt, etwa weißes Papier auf weißem Tisch, ziehst du die vier Ecken selbst zurecht. Hast du schon ein Foto, wählst du es mit **Fotos** aus.

## Seiten bearbeiten

| Knopf | Was er tut |
| --- | --- |
| Farbe | Papier wird weiß, Schatten verschwinden, Farben bleiben. Die Vorgabe. |
| Schwarz-Weiß | Kleinste Datei. Nicht für Belege, auf denen Farbe etwas bedeutet, etwa rote Minusbeträge oder ein farbiger Vermerk ([GoBD](https://www.lfst.bayern.de/fileadmin/RESSOURCEN/INFORMATIONEN/Steuerinfos/Weitere_Themen/Aussenpruefung/2019-11-28-GoBD-1.pdf), Rz. 137). |
| Foto | Begradigt, sonst wie aufgenommen. |
| Zuschneiden | Die vier Ecken verschieben, mit dem Finger oder den Pfeiltasten; **Ganzes Foto** nimmt alles. |
| Drehen | Eine Vierteldrehung nach rechts. |
| Nach vorn, Nach hinten | Ändert die Reihenfolge der Seiten. |

Die Fotos selbst hebt OpenBuch nicht auf, nur das PDF. Es ist meist kleiner als 2 MB. Ob du das Papier danach wegwerfen darfst, richtet sich nach deinem Ablauf für Papierbelege; beschreib ihn in der [Verfahrensdokumentation](verfahrensdokumentation.md#angaben-zum-betrieb) (GoBD, Rz. 136 bis 141).

## Ohne Netz scannen

Ohne Verbindung geht ein Beleg erst einmal nicht hinaus. Schalte dafür in der Liste nach dem Hochladen **Ohne Netz scannen** ein. Das gilt für dieses Gerät:

- **Der Scanner öffnet immer:** Antwortet dein Server nicht, kommt die Seite vom Gerät, auch beim Start der App.
- **Nichts geht verloren:** Fertige Belege und der angefangene warten auf dem Gerät, auch wenn du den Browser beendest oder der Akku leer ist.
- **Hochladen von selbst:** Sobald der Server erreichbar ist, gehen die Belege hinaus, in Chrome unter Android auch bei geschlossener App. Danach löscht OpenBuch sie vom Gerät.
- **Nie doppelt:** Reißt die Verbindung mitten im Hochladen ab, schickt das Gerät den Beleg noch einmal, und OpenBuch erkennt ihn wieder.

Einschalten geht nur mit Verbindung, weil OpenBuch dabei die Seite für unterwegs lädt. Ausschalten geht, wenn nichts mehr wartet; damit ist auch der Speicher auf dem Gerät leer. Ist der Schalter aus, bleibt ein Beleg nur im offenen Fenster, bis er hochgeladen ist. OpenBuch warnt, bevor du es schließt.

> [!NOTE]
> Auf iPhone und iPad löscht Safari die Daten einer Website, die du sieben Tage nicht öffnest. Für die App auf dem Home-Bildschirm gilt das nicht. Installiere OpenBuch dort, bevor du dich auf wartende Belege verlässt.

- **Verschlüsselt:** Die Scans liegen verschlüsselt im Speicher des Browsers. Der Schlüssel liegt im selben Browser: Das hilft gegen jemanden, der Dateien vom Gerät kopiert, nicht gegen jemanden mit deinem entsperrten Handy. Sperr es mit einem Code.
- **Abgemeldet oder gesperrt:** Meldest du dich ab, meldet sich jemand anderes an oder greift die [App-Sperre](handy.md#app-sperre), nimmt der Scanner ohne Netz weiter neue Belege auf. Von den wartenden zeigt er dann nur die Zahl, bis du wieder angemeldet bist.
- **Mehrere Zugänge:** Jeder Scan gehört dem Zugang, der ihn aufgenommen hat. Ein anderer sieht nur, dass welche warten.
- **Mehrere Fenster:** Jedes scannt seinen eigenen Beleg.
- **[Mehrere Firmen](mehrere-firmen.md):** Der Schalter gilt je Firma, und ein Scan geht immer in die, in der du ihn aufgenommen hast, auch wenn inzwischen eine andere offen ist.
- **Browserdaten löschen** entfernt auch wartende Belege.

## Wenn etwas nicht klappt

- **Kein Zugriff auf die Kamera:** Erlaube sie in den Einstellungen des Browsers für deine Adresse. Sie braucht HTTPS.
- **Nicht angenommen:** Der Grund steht am Beleg in der Liste. **Jetzt hochladen** versucht es noch einmal; mit dem Pfeil sicherst du das PDF.
- **Anmeldung abgelaufen:** Melde dich an, danach gehen die Belege von selbst hinaus.
