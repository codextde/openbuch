---
title: Prüfungen beim Lohn
description: Dateien für die Lohnsteuer-Außenprüfung (Digitale LohnSchnittstelle) und Unterlagen für die Betriebsprüfung der Rentenversicherung
---

# Prüfungen beim Lohn

Zwei Behörden prüfen deinen Lohn: das Finanzamt die Lohnsteuer (§ 42f EStG) und die Rentenversicherung mindestens alle vier Jahre die Beiträge (§ 28p SGB IV). Unter **Lohn › Prüfungen** lädst du für jedes Jahr, was sie sehen wollen.

## Lohnsteuer-Außenprüfung

**Datei laden** gibt dir die Lohnkonten im Format der Digitalen LohnSchnittstelle (DLS 2027.1). Jeder Arbeitgeber muss sie dem Finanzamt so bereitstellen (§ 41 Abs. 1 Satz 7 EStG, § 4 Abs. 2a LStDV). Das ZIP hat einen Ordner je Jahr mit sieben Tabellen und einer Beschreibung, die die Prüfsoftware des Finanzamts liest. Prüft das Finanzamt drei Jahre, gibst du ihm drei Dateien.

- **Korrekturen** stehen als Unterschied zur vorigen Abrechnung da, mit einem Zähler. Ein stornierter Monat verschwindet nicht.
- **Dezemberlohn mit Zahltag im Januar** steht in beiden Jahren. So verlangt es die Schnittstelle.
- **Lohnarten** haben je steuerlicher Behandlung eine eigene Nummer. Steuerfreies und pauschal Versteuertes nennt die Vorschrift dazu. Bei deinen eigenen Lohnarten kommt sie aus dem Feld „Rechtsgrundlage“.
- **Leere Felder:** Was OpenBuch nicht abrechnet, etwa Versorgungsbezüge oder Altersteilzeit, bleibt leer. Das ist vorgesehen.

Hat ein anderes Programm einen Teil des Jahres abgerechnet, holst du dir von dort die Datei für diese Monate. OpenBuch weist dich darauf hin. Fahrtenbücher für Firmenwagen lädst du [beim Fahrzeug](fahrtenbuch.md).

## Betriebsprüfung der Rentenversicherung

Die Rentenversicherung bekommt die Lohndaten elektronisch im Verfahren euBP. **Senden darf sie nur ein systemgeprüftes Lohnprogramm** (§ 28p Abs. 6a SGB IV); OpenBuch ist keines und sendet nichts. Du hast zwei Wege:

1. Ein Lohnbüro oder ein geprüftes Programm übernimmt die Tabellen und sendet sie.
2. Du sprichst mit dem Prüfdienst ab, dass er die Unterlagen direkt von dir bekommt. Ob er darauf eingeht, entscheidet er.

**Unterlagen laden** gibt dir dafür ein ZIP:

| Datei | Inhalt |
| --- | --- |
| Beitragsabrechnung (PDF und CSV) | je Monat und Einzugsstelle alle Beschäftigten mit Entgelt, Tagen, Beitragsgruppen und Beiträgen (§ 9 BVV) |
| DSAN, DSLA, DBKG, DBFZ | Stammdaten, Abrechnungen, Lohnarten, Kurzarbeit und Fehlzeiten, benannt wie in der euBP |
| DSUV | Entgelt und Stunden je Gefahrtarifstelle |
| Lohnkonten | je Person eine Tabelle |

Eine Korrektur steht hier mit den vollen neuen Beträgen und dem Kennzeichen K, die alte Abrechnung bleibt als storniert stehen. Verträge, Befreiungsanträge und Nachweise holst du aus der [Personalakte](lohn-personalakte.md).

Ist die Prüfung vorbei, trägst du unter **Einstellungen › Lohn** ein, bis zu welchem Monat geprüft ist. Danach richten sich die Fristen in der Personalakte.

??? info "Quellen"

    - BZSt, Digitale LohnSchnittstelle 2027.1 mit Datensatzbeschreibung, Fragen und Antworten und Beispielen: <https://www.bzst.de/DE/Unternehmen/Aussenpruefungen/DigitaleLohnschnittstelle/digitalelohnschnittstelle_node.html>
    - § 41 EStG: <https://www.gesetze-im-internet.de/estg/__41.html>; § 4 LStDV: <https://www.gesetze-im-internet.de/lstdv/__4.html>
    - § 28p SGB IV: <https://www.gesetze-im-internet.de/sgb_4/__28p.html>; §§ 8, 9 BVV: <https://www.gesetze-im-internet.de/beitrvv/__9.html>
    - Deutsche Rentenversicherung Bund, Datensätze und Verfahrensbeschreibung der euBP, Entgeltbuchhaltung 3.6.0 vom 22. Juni 2026: <https://www.informationsportal.de>
