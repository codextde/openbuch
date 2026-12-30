---
title: "Buchhaltung für die Genossenschaft (eG)"
description: "Geschäftsguthaben der Mitglieder und Rücklagen buchen, Jahresabschluss und E-Bilanz einer eG, was OpenBuch dabei nicht abnimmt."
---

# Genossenschaft (eG)

Eine eingetragene Genossenschaft bucht in OpenBuch wie eine [GmbH](gmbh.md): doppelte Buchführung, Bilanz und Körperschaftsteuer. Statt eines Stammkapitals hat sie Geschäftsguthaben ihrer Mitglieder.

## Einrichten

1. Wähle unter **Einstellungen › Firma › Steuern** die Rechtsform **Genossenschaft (eG)**, vor der ersten Buchung.
2. Trag unter **Unternehmen** den Namen mit dem Zusatz eG ein.
3. Ergänze unter **Handelsregister** Sitz, Registergericht und Registernummer. Sie stehen danach mit Vorstand und Aufsichtsratsvorsitz auf Briefen und Rechnungen ([§ 25a GenG](https://www.gesetze-im-internet.de/geng/__25a.html)).

## Eigenkapital

Zahlt ein Mitglied auf seinen Geschäftsanteil ein, ordnest du die Zahlung in der Bank dem **Mitglied (Verrechnungskonto)** zu. Danach buchst du sie als [manuelle Buchung](buchhaltung-manuell.md) auf das Geschäftsguthaben um: Verrechnungskonto (SKR03 0730, SKR04 3510) im Soll, Geschäftsguthaben im Haben. Rücklagen buchst du ebenso von Hand, wenn die Generalversammlung sie beschlossen hat.

| Wofür | SKR03 | SKR04 |
| --- | --- | --- |
| Geschäftsguthaben der verbleibenden Mitglieder | 0810 | 2901 |
| Geschäftsguthaben der ausscheidenden Mitglieder | 0811 | 2902 |
| Geschäftsguthaben aus gekündigten Anteilen | 0812 | 2903 |
| Gesetzliche Rücklage ([§ 7 Nr. 2 GenG](https://www.gesetze-im-internet.de/geng/__7.html)) | 0846 | 2930 |
| Satzungsmäßige Rücklagen | 0851 | 2950 |
| Andere Ergebnisrücklagen | 0852 | 2937 |

Die Guthaben ausgeschiedener Mitglieder nennt die Bilanz gesondert ([§ 337 HGB](https://www.gesetze-im-internet.de/hgb/__337.html)). Buche sie deshalb zum Jahresende um.

## Abschluss und Steuern

- **Jahresabschluss:** [Bilanz und GuV](gmbh-abschluss-bilanz.md) wie bei der GmbH. OpenBuch kürzt auf die Posten einer Kleinstgesellschaft; Anhang und Lagebericht schreibt der Vorstand mit dem Prüfungsverband.
- **E-Bilanz:** [prüfen und senden](gmbh-abschluss-ebilanz.md#e-bilanz-gmbh-und-ug), mit Geschäftsguthaben und Ergebnisrücklagen auf ihren eigenen Posten.
- **Körperschaft- und Gewerbesteuer:** OpenBuch rechnet beide und zeigt die Werte in der [Jahreserklärung](jahreserklaerung-gmbh.md). Senden kann es die Erklärungen einer Genossenschaft nicht. Gib sie in Mein ELSTER oder über die Steuerberatung ab und [vermerke die Abgabe](jahreserklaerung-vermerken.md).

## Was fehlt

- **Mitgliederliste** und Geschäftsanteile je Mitglied. Führ sie außerhalb, sie ist Pflicht ([§ 30 GenG](https://www.gesetze-im-internet.de/geng/__30.html)).
- **Genossenschaftliche Rückvergütung:** Was davon den Gewinn mindert, hängt am Geschäft mit Mitgliedern ([§ 22 KStG](https://www.gesetze-im-internet.de/kstg_1977/__22.html)). OpenBuch rechnet das nicht aus.
- **Prüfung und Offenlegung:** Der Prüfungsverband prüft mindestens alle zwei Jahre ([§ 53 GenG](https://www.gesetze-im-internet.de/geng/__53.html)), den Abschluss reicht der Vorstand beim Unternehmensregister ein ([§ 339 HGB](https://www.gesetze-im-internet.de/hgb/__339.html)). Eine Datei dafür erzeugt OpenBuch nicht.
