---
title: "Steuern der Gesellschafter"
description: "Feststellung je Gesellschafter mit Vergütungen, Ergänzungsbilanz, Verlusten nach § 15a EStG und Haftung; Übergabe als PDF oder CSV für die Steuerberatung."
---

# Steuern der Gesellschafter

Eine Personengesellschaft zahlt keine Einkommensteuer. Das Finanzamt stellt fest, was auf jeden Gesellschafter entfällt, und jeder versteuert seinen Teil selbst ([§ 180 Abs. 1 AO](https://www.gesetze-im-internet.de/ao_1977/__180.html)). Unter **Buchhaltung › Gesellschafter › Steuern** steht diese Aufstellung für jedes Jahr, mit EÜR und mit Bilanz.

## Feststellung und Übergabe

Die Tabelle zeigt je Gesellschafter den Gewinnanteil, seine Vergütungen, den übrigen Sonderbetrieb und die Summe seiner Einkünfte. Spalten ohne Beträge fehlen.

OpenBuch sendet die Feststellungserklärung nicht. **Übergabe als PDF** oder **Als CSV** enthält alles, was die Steuerberatung dafür braucht:

- Gesellschaft und Gesellschafter mit Anschrift, Steuernummer und IdNr.
- den Weg vom Jahresergebnis zum steuerlichen Gewinn
- Gewinnanteile, Vergütungen, Sonderbetrieb und Ergänzungsbilanz
- mit Bilanz die Entwicklung der Kapitalkonten
- bei Kommanditisten Verluste und Haftung
- die Anteile an der Gewerbesteuer für [§ 35 EStG](https://www.gesetze-im-internet.de/estg/__35.html), sobald ein Hebesatz in der [Jahreserklärung](gbr-gewerbesteuer.md) steht
- Einlagen, Entnahmen, Spenden und das Sonderbetriebsvermögen

Wer die Erklärung selbst abgibt, überträgt die Werte in Mein ELSTER in die Erklärung zur gesonderten und einheitlichen Feststellung (ESt 1 B).

## Vergütungen an Gesellschafter

Gehalt, Darlehenszinsen oder Miete, die die Gesellschaft einem Gesellschafter zahlt, sind bei ihr Aufwand. Steuerlich gehören sie zu seinen Einkünften aus dem Betrieb ([§ 15 Abs. 1 Satz 1 Nr. 2 EStG](https://www.gesetze-im-internet.de/estg/__15.html)).

Mit Bilanz bucht **Vergütung buchen** sie auf eigene Konten:

| Wofür | SKR03 | SKR04 |
| --- | --- | --- |
| Tätigkeit | 4128 | 6028 |
| Darlehen | 2128 | 7328 |
| Miete für Räume und Grundstücke | 4219 | 6314 |
| Miete für Geräte und Fahrzeuge | 4959 | 6834 |
| Lizenzen und andere Rechte | 4948 | 6823 |

Ist die Zahlung schon gebucht, etwa als Miete, wähle ihr Konto: OpenBuch bucht den Betrag von dort um. Sonst schreibt es ihn dem Gesellschafter gut, die Auszahlung ist dann seine Entnahme. Umsatzsteuer gehört nicht in den Betrag.

Mit EÜR trägst du Vergütungen in der [Feststellung der Jahreserklärung](gbr-sonderbetrieb.md) ein. Dort stehen in jedem Fall auch Einnahmen und Ausgaben, die der Gesellschafter selbst hat.

## Ergänzungsbilanz

Wer einen Anteil über dem Buchwert kauft, führt den Mehrpreis in einer Ergänzungsbilanz. Mit **Angaben** trägst du je Gesellschafter ihr Ergebnis und ihr Kapital am Jahresende ein. OpenBuch rechnet die Ergänzungsbilanz nicht selbst.

## Verluste der Kommanditisten

Ein Kommanditist haftet nur begrenzt. Bringt ein Verlust sein Kapitalkonto unter null, kann er ihn deshalb nicht mit anderen Einkünften ausgleichen; der Verlust mindert nur spätere Gewinne aus dieser Beteiligung ([§ 15a EStG](https://www.gesetze-im-internet.de/estg/__15a.html)). Mit Bilanz stellt OpenBuch das Jahr für Jahr auf:

- **Sofort ausgleichsfähig** ist ein Verlust, soweit das Kapitalkonto reicht, und einmal bis zur offenen Haftung im Handelsregister.
- **Nur verrechenbar** ist der Rest. Er steht im nächsten Jahr als Vortrag bereit.
- **Zurechnung**: Entsteht das Minus durch Entnahmen oder sinkt die Haftsumme, rechnet das Gesetz den Betrag als Gewinn zu, höchstens bis zu den Verlusten, die in dem Jahr und den zehn Jahren davor ausgeglichen wurden.

Zum Kapitalkonto zählen festes und variables Kapital, das Verlustkonto und die Ergänzungsbilanz, aber nur gezahlte Einlagen. Das Verrechnungskonto zählt nicht mit. Es ist eine Schuld der Gesellschaft, solange der Vertrag nichts anderes sagt.

Gab es vor der ersten Bilanz in OpenBuch schon verrechenbare Verluste, trag den Stand aus dem letzten Bescheid mit **Angaben** ein. Er geht dem gerechneten Wert vor.

## Haftung der Kommanditisten

Gegenüber Gläubigern haftet ein Kommanditist bis zur Haftsumme, soweit er seine Einlage nicht geleistet hat ([§ 171 Abs. 1 HGB](https://www.gesetze-im-internet.de/hgb/__171.html)). Bekommt er sie zurück oder entnimmt er Gewinne, während sein Kapital durch Verluste unter der Einlage liegt, lebt die Haftung wieder auf ([§ 172 Abs. 4 HGB](https://www.gesetze-im-internet.de/hgb/__172.html)). Die Haftsumme trägst du beim [Gesellschafter](personengesellschaft.md#gesellschafter-eintragen) ein.

## Sonderbetriebsvermögen

Was einem Gesellschafter selbst gehört und dem Betrieb dient, etwa ein vermietetes Grundstück oder die Anteile eines Kommanditisten an der Komplementär-GmbH, gehört nicht in die Bilanz der Gesellschaft ([§ 264c Abs. 3 HGB](https://www.gesetze-im-internet.de/hgb/__264c.html)). Hier führst du eine Liste davon, dazu Darlehen dafür. Die Sonderbilanz macht die Steuerberatung.

## Grenzen

Die Aufstellung kommt aus den Büchern und ist keine Beratung. Sie nimmt die Handelsbilanz als Steuerbilanz und unterstellt, dass jeder Kommanditist am letzten Tag des Jahres im Handelsregister steht. Nicht enthalten sind nicht abziehbare Schuldzinsen (§ 4 Abs. 4a EStG), einbehaltene Kapitalertragsteuer, Beteiligungserträge (§ 3 Nr. 40 EStG), der Verkauf von Anteilen und der Wechsel von Gesellschaftern im Lauf eines Jahres.
