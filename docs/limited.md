---
title: "Limited (Ltd.) mit Sitz im Ausland und Zweigniederlassung in Deutschland"
description: "Rechtsform Limited einrichten, Pflichtangaben mit ausländischem Register und deutscher Zweigniederlassung, was OpenBuch für eine Ltd. nicht macht."
---

# Limited (Ltd.)

Die Limited in OpenBuch ist für Gesellschaften, die im Ausland eingetragen sind und von Deutschland aus geleitet werden. Dann zahlt sie hier Körperschaft- und Gewerbesteuer ([§ 1 Abs. 1 KStG](https://www.gesetze-im-internet.de/kstg_1977/__1.html)) und bucht wie eine [GmbH](gmbh.md): doppelte Buchführung, Bilanz, Geld vom und an den Gesellschafter auf dem Verrechnungskonto.

> [!WARNING]
> **Britische Limited:** Seit dem Brexit gilt für sie die Niederlassungsfreiheit der EU nicht mehr. Wird sie von Deutschland aus geleitet, behandelt das deutsche Gesellschaftsrecht sie nicht mehr als Gesellschaft mit beschränkter Haftung; ihre Gesellschafter können persönlich haften. An der Körperschaftsteuer ändert das nichts ([§ 8 Abs. 1 Satz 4 KStG](https://www.gesetze-im-internet.de/kstg_1977/__8.html)). Klär mit einer Anwältin oder einem Anwalt, ob du in eine GmbH wechselst.

Liegt nur eine Betriebsstätte in Deutschland und die Geschäftsleitung im Ausland, ist die Limited beschränkt steuerpflichtig (§ 2 Nr. 1 KStG). Dafür ist OpenBuch nicht gemacht.

## Einrichten

1. Wähle unter **Einstellungen › Firma › Steuern** die Rechtsform **Limited (Ltd.)**, vor der ersten Buchung.
2. Trag unter **Unternehmen** den Namen laut Register mit dem Zusatz Ltd. oder Limited ein. Fehlt der Zusatz, setzt OpenBuch „Rechtsform: Limited“ auf die Belege.
3. Unter **Register und Zweigniederlassung** stehen zwei Eintragungen:
    - **Sitz, Register im Gründungsstaat und Registernummer**, etwa Dublin, Companies Registration Office und die Nummer dort,
    - **Ort, Registergericht und Registernummer der Zweigniederlassung** im deutschen Handelsregister ([§ 13d](https://www.gesetze-im-internet.de/hgb/__13d.html) bis [§ 13g HGB](https://www.gesetze-im-internet.de/hgb/__13g.html)).
4. Nenne alle Geschäftsführer (directors), einen je Zeile, mit ausgeschriebenem Vornamen.

Das eingezahlte Kapital buchst du als [manuelle Buchung](buchhaltung-manuell.md) auf das gezeichnete Kapital: SKR03 0800, SKR04 2900. Ein Mindestkapital prüft OpenBuch nicht.

## Rechnungen, Briefe und E-Mails

Auf jeden Geschäftsbrief gehören beide Register und alle Geschäftsführer ([§ 35a Abs. 4 GmbHG](https://www.gesetze-im-internet.de/gmbhg/__35a.html)). OpenBuch setzt sie in den Fuß der Belege und unter E-Mails. Fehlt etwas, sagt es der Abschnitt in den Firmendaten. In einer [eigenen Fußzeile](beleggestaltung-fusszeile.md) steht dafür der Platzhalter `{zweigniederlassung}` bereit. Ist die Gesellschaft in Liquidation, gehört das ebenfalls darauf: Schreib den Zusatz in den Namen und die Liquidatoren zu den Geschäftsführern.

## Was OpenBuch nicht macht

- **E-Bilanz, Körperschaft- und Gewerbesteuererklärung senden.** Es rechnet Bilanz, GuV und Steuern und zeigt die Werte. Abgeben musst du in Mein ELSTER oder über die Steuerberatung; [vermerke die Abgabe](jahreserklaerung-vermerken.md) danach.
- **Gewinnausschüttungen** buchen. Ob und wie viel du ausschütten darfst, richtet sich nach dem Recht des Gründungsstaats; Kapitalertragsteuer fällt trotzdem an.
- **Gesellschafter-Geschäftsführer** im Lohn und Gesellschafterdarlehen als sonstiger Posten.
- **Offenlegung:** Für die Zweigniederlassung sind die Unterlagen aus dem Gründungsstaat offenzulegen ([§ 325a HGB](https://www.gesetze-im-internet.de/hgb/__325a.html)). Fristen und Meldungen dort, etwa an das Companies House, kennt OpenBuch nicht.
