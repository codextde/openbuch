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

Passt etwas nicht zusammen, fehlt etwa eine Aufzeichnung der TSE, sagt OpenBuch es vor dem Herunterladen.

Will jemand einen Beleg prüfen, öffne ihn unter **Ladenkasse**: Der QR-Code darauf enthält alles, was das Prüfprogramm der Verwaltung braucht. OpenBuch rechnet die Signatur jedes Belegs selbst nach und meldet, wenn eine nicht stimmt.

## Ausfälle

Unter **Ausfälle der TSE** steht jeder mit Beginn, Ende, Grund und der Zahl der Belege ohne Signatur. Diese Liste gehört zu deinen Unterlagen.

## Aufbewahren

Kassendaten, Aufzeichnungen der TSE und Ausfälle bewahrst du zehn Jahre auf (§ 147 AO). In OpenBuch lässt sich nichts davon löschen oder ändern, das verhindert schon die Datenbank. Trotzdem gilt:

- **Sicherung:** Die Kassendaten stehen in deiner [Datensicherung](installation-backup.md). Prüfe, dass sie läuft.
- **TSE in der Cloud:** OpenBuch holt ihre Aufzeichnungen jede Nacht ins Archiv. Kündigst du den Vertrag, sichere sie vorher mit **Jetzt sichern**.
- **TSE im Drucker:** Sichere sie jeden Monat mit **Jetzt sichern** nach Ladenschluss. OpenBuch löscht in der TSE nichts; behalte sie auch, wenn du sie nicht mehr benutzt.
- **Zertifikat:** Läuft es ab, signiert die TSE nicht mehr. OpenBuch erinnert dich unter [Fristen](fristen.md).

## Was du selbst dokumentierst

Zu einer Kasse gehört eine kurze Beschreibung, wer wie kassiert und abschließt. Dafür passt die [Verfahrensdokumentation](verfahrensdokumentation.md). Hebe auch die Anleitung deiner TSE und die Belege ihrer Anschaffung auf.
