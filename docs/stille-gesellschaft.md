---
title: "Typisch stille Gesellschaft buchen: Einlage, Gewinnanteil, Kapitalertragsteuer"
description: "Einen stillen Gesellschafter aufnehmen: Einlage als Schuld führen, den Gewinnanteil als Aufwand buchen, 25 % Kapitalertragsteuer einbehalten."
---

# Stille Gesellschaft

Beteiligt sich jemand still an deinem Betrieb, bleibt deine Rechtsform, wie sie ist. Die Einlage geht in dein Vermögen über, nach außen handelst und haftest nur du ([§ 230 HGB](https://www.gesetze-im-internet.de/hgb/__230.html)). Eigene Bücher führt die stille Gesellschaft nicht.

OpenBuch kennt die **typisch** stille Gesellschaft: Der stille Gesellschafter bekommt einen Teil vom Gewinn und am Ende seine Einlage zurück. Für ihn sind das Einkünfte aus Kapitalvermögen (§ 20 Abs. 1 Nr. 4 EStG), für dich ist der Anteil Betriebsausgabe.

## Einlage führen

1. Leg unter **Geld › Sonstige Posten** einen Posten **Einlage eines stillen Gesellschafters** an, etwa „Stille Beteiligung Muster“. Die Art gibt es nur mit Bilanz.
2. Kommt das Geld, ordnest du es im [Bankabgleich](bank.md) mit **Direkt buchen › Kaution, Darlehen oder anderer Posten** dem Posten zu.
3. Den Vertrag legst du beim Posten unter **Unterlagen** ab.

Die Einlage steht auf SKR03 0760, SKR04 3520 unter den sonstigen Verbindlichkeiten.

## Gewinnanteil

1. Steht der Gewinn des Jahres fest, wählst du am Posten **Gewinnanteil gutschreiben**, zum Ende des Geschäftsjahres und mit dem Betrag vor Steuer.
2. OpenBuch nennt, was davon ans Finanzamt geht: 25 % Kapitalertragsteuer und darauf 5,5 % Solidaritätszuschlag ([§ 43 Abs. 1 Satz 1 Nr. 3](https://www.gesetze-im-internet.de/estg/__43.html), [§ 43a Abs. 1 EStG](https://www.gesetze-im-internet.de/estg/__43a.html)). Aus 1.000,00 € werden 250,00 € und 13,75 €, auszuzahlen sind 736,25 €.
3. Beide Überweisungen, an den stillen Gesellschafter und an das Finanzamt, ordnest du dem Posten als Rückzahlung zu. Danach ist wieder nur die Einlage offen.

Den Aufwand bucht OpenBuch auf SKR03 2493, SKR04 7399. Zur Gewerbesteuer zählt er in der [Hinzurechnung](gmbh-abschluss-steuern.md#hinzurechnung-nach--8-nr-1-gewstg) mit (§ 8 Nr. 1 Buchst. c GewStG), in der E-Bilanz steht er auf eigener Position. Zahlst du einen Anteil im laufenden Jahr ohne Gutschrift aus, wählst du im Bankabgleich **Wofür: Gewinnanteil**.

> [!IMPORTANT]
> Regelt der Vertrag nichts anderes, gilt der Anteil am Tag nach der Aufstellung der Bilanz als zugeflossen, spätestens sechs Monate nach Ende des Geschäftsjahres. Bis zum 10. des Folgemonats meldest und zahlst du die Steuer ([§ 44 Abs. 1 und 3 EStG](https://www.gesetze-im-internet.de/estg/__44.html)).

## Was OpenBuch nicht macht

- **Kapitalertragsteuer anmelden** und die Steuerbescheinigung ausstellen: in Mein ELSTER oder mit der Steuerberatung.
- **Kirchensteuer** auf den Gewinnanteil: Das Merkmal fragst du beim Bundeszentralamt für Steuern ab, die Steuer rechnest du selbst.
- **Verlustanteile** des stillen Gesellschafters. Sie mindern seine Einlage ([§ 232 Abs. 2 HGB](https://www.gesetze-im-internet.de/hgb/__232.html)); lass sie von der Steuerberatung buchen.
- **Atypisch stille Gesellschaft:** Wer auch an Firmenwert und stillen Reserven beteiligt ist, ist Mitunternehmer (§ 15 Abs. 1 Satz 1 Nr. 2 EStG). Dafür braucht es eine gesonderte Feststellung, die OpenBuch nicht erstellt.
- **EÜR:** Ohne Bilanz führst du die Einlage unter [Darlehen](bank-darlehen.md). Eine Zeile für den Gewinnanteil hat die Anlage EÜR in OpenBuch nicht; besprich ihn mit der Steuerberatung.
