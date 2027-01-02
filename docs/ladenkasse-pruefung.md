---
title: "Ladenkasse: Für die Prüfung"
description: >-
  Was das Finanzamt bei einer Kassen-Nachschau sehen will, wie du Kassendaten und Aufzeichnungen der TSE herausgibst und was
  du wie lange aufbewahrst.
---

# Ladenkasse für die Prüfung

Das Finanzamt darf ohne Anmeldung in den Laden kommen und die Kasse ansehen (Kassen-Nachschau, seit 2027 [§ 146d AO](https://www.recht.bund.de/bgbl/1/2026/412/regelungstext.pdf?__blob=publicationFile&v=1)). Alles dafür steht unter **Ladenkasse › Für das Finanzamt**.

## Daten herausgeben

1. Lass dir den Dienstausweis zeigen.
2. Wähle die Kasse und den Zeitraum, höchstens ein Jahr, und tippe auf **Vorbereiten**. OpenBuch holt zuerst die neuesten Aufzeichnungen der TSE.
3. **Herunterladen** gibt dir eine ZIP-Datei, die du auf einen USB-Stick legst oder sendest.

Darin steht:

| Teil | Inhalt |
| --- | --- |
| DSFinV-K 2.4 | Alle Belege, Abbrüche und Abschlüsse in den Tabellen, die die Finanzverwaltung vorgibt |
| TSE | Die signierten Aufzeichnungen deiner TSE als TAR-Dateien |

`LIESMICH.txt` in der ZIP-Datei sagt, was die Tabellen nicht sagen, und du siehst es schon vor dem Herunterladen:

- Tage, die noch offen sind, und Aufzeichnungen der TSE, die fehlen
- Ausfälle mit jedem Grund und der Zahl der Belege ohne Signatur
- Vorgänge ohne Beleg, etwa weil die TSE die Signatur ablehnt
- Vorgänge, die nur die TSE kennt, etwa weil du eine ältere Datensicherung eingespielt hast, oder die jemand außerhalb von OpenBuch beendet hat
- Belege, bei denen die Uhren von Kasse und TSE über fünf Minuten auseinanderlagen
- Karten ohne Bestätigung vom verbundenen Gerät
- Geld von Kunden, das neben der Ladenkasse gebucht oder ausgezahlt ist, auch nachgetragenes und Kautionen
- Probesignaturen und Testkassen

Weglassen lässt sich davon nichts. Ansehen und herunterladen kann das, wer das [Recht](rechte.md) **Steuern vorbereiten** hat.

Will jemand einen Beleg prüfen, öffne ihn unter **Ladenkasse**: Der QR-Code darauf enthält alles, was das Prüfprogramm der Verwaltung braucht. OpenBuch hat die Signatur jedes Belegs schon beim Verkauf nachgerechnet.

## Ausfälle

Unter **Ausfälle der TSE** steht jeder mit Beginn, Ende, Grund und der Zahl der Belege ohne Signatur. Diese Liste gehört zu deinen Unterlagen, auch wenn du den Hinweis unter **Ladenkasse** schon als gesehen gemerkt hast.

## Aufbewahren

Kassendaten, Aufzeichnungen der TSE und Ausfälle bewahrst du zehn Jahre auf (§ 147 AO). In OpenBuch lässt sich nichts davon löschen oder ändern, das verhindert schon die Datenbank. Trotzdem gilt:

- **Sicherung:** Die Kassendaten stehen in deiner [Datensicherung](installation-backup.md). Prüfe, dass sie läuft.
- **TSE in der Cloud:** OpenBuch holt ihre Aufzeichnungen jede Nacht ins Archiv. Kündigst du den Vertrag, sichere sie vorher mit **Jetzt sichern**.
- **TSE im Drucker:** Sichere sie jeden Monat mit **Jetzt sichern**, nachdem du den Tag abgeschlossen hast. Vorher geht es nicht, denn währenddessen signiert sie nicht. OpenBuch löscht in der TSE nichts; behalte sie auch, wenn du sie nicht mehr benutzt.
- **Zertifikat:** Läuft es ab, signiert die TSE nicht mehr, und die Kasse verkauft erst mit einer neuen weiter. OpenBuch erinnert dich unter [Fristen](fristen.md).

## Was du selbst dokumentierst

Zu einer Kasse gehört eine kurze Beschreibung, wer wie kassiert und abschließt. Dafür passt die [Verfahrensdokumentation](verfahrensdokumentation.md). Hebe auch die Anleitung deiner TSE und die Belege ihrer Anschaffung auf.
