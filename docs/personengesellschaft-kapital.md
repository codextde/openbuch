---
title: "Kapitalkonten der Gesellschafter"
description: "Festes und variables Kapital, Verlust-, Darlehens- und Verrechnungskonto je Gesellschafter, vereinbarte Einlage buchen, umbuchen und ein gemeinsames Anfangskapital verteilen."
---

# Kapitalkonten der Gesellschafter

Mit Bilanz hat jeder Gesellschafter eigene Kapitalkonten. Unter **Buchhaltung › Gesellschafter › Kapitalkonten** siehst du je Person den Stand zu Beginn des Jahres, Einlagen, Entnahmen, Ergebnisanteil, Umbuchungen und den Stand am Ende. Mit EÜR rechnet OpenBuch den Kapitalstand ohne Buchungen, er steht in der [Feststellung](gbr-kapitalkonten.md).

## Welche Konten es gibt

DATEV führt alle Gesellschafter auf denselben Konten und trennt sie mit der Beteiligtennummer. So hält es auch OpenBuch: Die Person steht an der Buchung.

| Konto | Persönlich haftend (SKR03 / SKR04) | Kommanditist (SKR03 / SKR04) |
| --- | --- | --- |
| Festes Kapital, die vereinbarte Einlage | 0870 / 2000 | 0900 / 2050 |
| Variables Kapital | 0880 / 2010 | 9141 / 9141 |
| Verlustkonto | 9820 / 9820 | 0910 / 2060 |
| Darlehens- oder Verrechnungskonto | 0890 / 2020 | 0920 / 2070 |
| Entnahmen, Einlagen im Jahr | 1800, 1890 / 2100, 2180 | 1900, 1990 / 2500, 2580 |
| Ausstehende Einlage | 9930 / 0060 | 9950 / 0080 |

Wählst du bei Bank, Kasse oder Beleg eine Entnahme oder Einlage und dazu einen Kommanditisten, nimmt OpenBuch von selbst seine Konten. Sie zählen als Fremdkapital: Was er entnimmt, schuldet er der Gesellschaft, bis ein Gewinnanteil es ausgleicht. Bei persönlich Haftenden verändern Entnahmen und Einlagen den Kapitalanteil ([§ 120 Abs. 2 HGB](https://www.gesetze-im-internet.de/hgb/__120.html)).

Im neuen Jahr stehen Entnahmen, Einlagen und Ergebnisanteil auf dem Kapitalkonto selbst. Das macht OpenBuch beim Saldenvortrag, ohne Buchung.

## Vereinbarte Einlage buchen

Ist unter **Gesellschafter** eine Einlage eingetragen, die noch nicht gebucht ist, steht am Gesellschafter **Vereinbarte Einlage buchen**. OpenBuch bucht die ausstehende Einlage an das feste Kapital.

Kommt das Geld:

1. Buche den Bankumsatz als Einlage des Gesellschafters.
2. Öffne an ihm **Umbuchen**. Von und Nach sind vorbelegt, der Betrag ist die offene Einlage.
3. Bestätige mit **Umbuchen**. Die ausstehende Einlage ist ausgeglichen.

Mit **Umbuchen** verschiebst du auch sonst Guthaben zwischen den Konten einer Person, etwa stehen gelassene Gewinne auf das feste Kapital.

## Anfangskapital verteilen

Übernimmst du eine Eröffnungsbilanz, etwa aus einem DATEV-Stapel, steht das Kapital oft in einer Summe ohne Person. Dann nennt die Seite den Betrag, und mit **Verteilen** teilst du ihn auf die Gesellschafter auf, bei Bedarf auch auf Verlustkonten und ausstehende Einlagen. Die Summe muss auf den Cent stimmen. OpenBuch bucht das Kapital über das Konto 9000 aus und je Person wieder ein.

Buchst du die Eröffnung von Hand, geht es auch direkt: je Gesellschafter eine Buchung gegen 9000 mit der Person dazu.

## Einlagen und Entnahmen ohne Person

An Buchungen aus einem Import steht oft kein Gesellschafter. Die Seite nennt ihre Summe und führt zur Zuordnung. Ordnest du eine Entnahme einem Kommanditisten zu, bucht OpenBuch sie am selben Tag auf sein Konto um.

## Eigenkapital in der Bilanz

Der [Jahresabschluss](gmbh-abschluss.md) zeigt unter dem Eigenkapital die Kapitalanteile der persönlich Haftenden und der Kommanditisten getrennt ([§ 264c Abs. 2 HGB](https://www.gesetze-im-internet.de/hgb/__264c.html)). Ist ein Kapitalanteil negativ, steht er als „Nicht durch Vermögenseinlagen gedeckter Verlustanteil“ auf der Aktivseite.
