---
title: "Umsätze zuordnen: Suche, Regeln, Beleg dazu"
description: >-
  Offene Rechnungen und Belege am Bankumsatz suchen, mehrere auf einmal zuordnen, markierte Umsätze gemeinsam buchen,
  eigene Regeln anlegen, zu einer Abbuchung gleich den Beleg hochladen und Umsätze mit Grund ausblenden.
---

# Umsätze zuordnen

Die Grundlagen stehen unter [Zuordnen](bank-zuordnen.md). Diese Seite beschreibt, was OpenBuch darüber hinaus kann.

## Offenen Posten suchen

Unter **Rechnung oder Beleg wählen** stehen die offenen Rechnungen, Belege und Voranmeldungen als Liste, die wahrscheinlichsten zuerst. Darunter steht, warum: gleicher Betrag, Nummer im Verwendungszweck, gleicher Name. Das Suchfeld findet Nummer, Name und Betrag, auch bei mehreren Hundert offenen Posten. `Enter` nimmt den ersten Treffer, die Pfeiltasten gehen durch die Liste.

Zahlt ein Kunde mehrere Rechnungen auf einmal, hakst du alle an. Unter der Liste steht, was noch fehlt oder zu viel ist. Je Posten kannst du den Teil ändern, den der Umsatz zahlt, und den Rest als Skonto ausbuchen. Gebucht wird alles oder nichts.

## Markierte Umsätze gemeinsam buchen

Jeder offene Umsatz lässt sich markieren. Über der Liste stehen dann Zahl und Summe und was du tun kannst:

- **… bestätigen** bucht die Vorschläge der markierten Umsätze, soweit sie [bestätigbar](bank-umsatzliste.md#vorschläge-bestätigen) sind.
- **Kategorie …** bucht alle auf dieselbe Kategorie, etwa zwölf Abbuchungen der Bank auf Gebühren. Vorher siehst du die Summe je Konto. Eingänge und Ausgänge gehen nicht zusammen.
- **⋯ › Als privat buchen …** bucht sie als Entnahme oder Einlage, auf einem privaten Konto kennzeichnet es sie als privat.
- **⋯ › Ausblenden …** nimmt sie [mit Grund aus der Liste](#umsätze-ausblenden).

Was sich nicht buchen ließ, etwa in einem festgeschriebenen Monat, nennt die Meldung mit Grund. Die übrigen sind gebucht.

## Vorschlag ablehnen

Passt ein Vorschlag nicht, wähle am Pfeil neben dem Hauptknopf **Vorschlag ablehnen**. Für diesen Umsatz kommt er nicht wieder; von Hand wählen kannst du den Posten weiter. Lehnst du dieselbe Buchung bei derselben Gegenpartei zweimal ab, schlägt OpenBuch sie dort gar nicht mehr vor.

### Am Handy wischen

Eine vorgeschlagene Rechnung, einen Beleg oder eine Voranmeldung nimmst du am Handy auch mit dem Finger an: Wisch auf dem Vorschlag **nach rechts**, um ihn zuzuordnen, **nach links**, um ihn abzulehnen. Die Knöpfe darunter bleiben.

- Fünf Sekunden lang steht dort **Rückgängig**. Erst danach bucht OpenBuch, ein Versehen hinterlässt also weder Buchung noch Storno.
- Änderst du in dieser Zeit den Betrag oder gehst zu einem anderen Umsatz, verfällt der Wisch, und der Umsatz bleibt offen. Wer nicht warten will, drückt den Knopf.
- Nach rechts gewischt wird genau das gebucht, was der Hauptknopf nennt, etwa mit Skonto.

## Eigene Regeln

Unter **Bank › ⋯ › Regeln für Umsätze** legst du fest, wie Umsätze ohne Rechnung gebucht werden: Name oder Verwendungszweck enthält einen Text, auf Wunsch mit Betrag von und bis und nur für ein Konto. Beim Schreiben siehst du, welche offenen Umsätze die Regel trifft. **Vorlagen** gibt es für Kontoführung, Kartenentgelte, Cashback, Software, Hosting, Telefon und Beiträge; sie gelten erst, wenn du sie übernimmst.

- Eine passende Rechnung oder ein passender Beleg geht jeder Regel vor. Eine Abbuchung, die zu einem [noch nicht gebuchten Beleg](#zahlung-vor-dem-beleg) gehört oder gehören kann, bucht keine Regel.
- Passen mehrere Regeln, gilt die mit den meisten Merkmalen.
- Trifft keine, gelten die [Buchungsregeln](bank-buchungsregeln.md) aus den Einstellungen. Sie kennen Vergleiche wie „ist nicht“ und eine eigene Reihenfolge, buchen aber nie von selbst.
- Ausgaben bucht eine Regel **ohne Vorsteuer**. Die gibt es nur mit der Rechnung (§ 15 Abs. 1 Satz 1 Nr. 1 UStG).
- **Neue Umsätze ohne Klick buchen** gilt nach jedem Abruf und Import für Umsätze, die nach dem Speichern der Regel dazukommen. Was schon offen steht, schlägt sie nur vor. Nicht von selbst bucht OpenBuch Umsätze in schon gemeldeten oder geschlossenen Monaten, Umsätze, die schon einmal zugeordnet waren, und solche einer [externen Quelle](bank-verbinden.md#externe-quelle).

Hast du dieselbe Gegenpartei dreimal gleich gebucht, bietet der Umsatz **Regel anlegen …** an. Was ohne Klick gebucht ist, zeigt der Filter **Automatisch zugeordnet**.

## Zahlung vor dem Beleg

Oft ist die Abbuchung da, bevor der Beleg gebucht ist. Buchst du sie dann als Kategorie und später den Beleg, steht die Ausgabe zweimal in der Buchhaltung. OpenBuch vergleicht deshalb jede Abbuchung mit den Belegen, die noch zu buchen sind:

| Status | Wann | Was du tust |
| --- | --- | --- |
| **Wartet auf Beleg** | Sie nennt die Kennung einer Überweisung aus OpenBuch, oder IBAN und Rechnungsnummer passen. Ebenso, wenn der Lieferant genau diesen Betrag mit der Gläubiger-ID einzieht, mit der er schon früher abgebucht hat. | **Beleg öffnen** und buchen, dann ordnet OpenBuch sie zu. Mit **Gehört nicht dazu** gibst du sie nach einer Rückfrage frei. |
| **Zu diesem Beleg?** | Der Betrag passt, auch mit Skonto, und dazu die Rechnungsnummer, die IBAN oder der Name des Lieferanten. Zieht ein Zahlungsdienst ein (PayPal, Klarna, Stripe, Amazon Pay), reicht der Name im Verwendungszweck. Sie nennt keine andere Rechnung, und kein zweiter Beleg kommt infrage. Der Name allein zählt vom Belegdatum bis 30 Tage nach der Fälligkeit. | **Ja, gehört dazu** hält sie für den Beleg fest. **Nein** gibt sie frei; OpenBuch fragt zu diesem Beleg nicht noch einmal. |
| **Schon bezahlt?** | Sie nennt eine Rechnung dieses Lieferanten, die über denselben Betrag schon bezahlt ist, und kommt [kurz danach](#doppelt-bezahlt). | [Zurückfordern](#doppelt-bezahlt) oder **Anders zuordnen**. |

- Eine andere IBAN schließt nichts aus: Viele Lieferanten ziehen von einem anderen Konto ein, als auf der Rechnung steht.
- Kürzel wie „RE“ oder „Rechnung“, Satzzeichen und führende Nullen zählen bei der Rechnungsnummer nicht, und die kürzere darf das Ende der längeren sein: „Rechnung 77“ passt zu RE-2026-0077.
- Eine Abbuchung, die eine andere Rechnung nennt oder zum Beleg eines anderen Monats gehört, hält OpenBuch nicht auf.
- Bucht die Bank mehrere Überweisungen einer Datei als eine Summe ab, fragt OpenBuch nach allen Belegen darin. Sind alle gebucht, teilt es die Abbuchung mit **Ja, gehört dazu** auf sie auf.

Ist die Abbuchung schon als Kategorie gebucht, wenn der Beleg kommt, steht das am Beleg, vor dem Buchen und vor dem Überweisen: „Am 17.09.2026 schon bezahlt und als Bürobedarf (4930) gebucht“. **Zahlung zu diesem Beleg umhängen** hebt die alte Zuordnung auf und ordnet die Zahlung dem Beleg zu, in einem Schritt; **Buchen und Zahlung umhängen** bucht den Beleg gleich mit. Ist der Monat schon gemeldet, gilt beides ab heute und die gemeldete Voranmeldung bleibt, wie sie ist.

### Doppelt bezahlt

Du hast überwiesen, und der Lieferant bucht trotzdem ab, oder eine Rechnung ging zweimal hinaus. Keine Regel bucht die zweite Zahlung als Ausgabe. Am Umsatz steht, seit wann die Rechnung bezahlt ist:

- **Als Forderung behalten** legt unter [Sonstige Posten](sonstige-posten.md) eine Rückforderung an den Lieferanten an und ordnet ihr die Abbuchung zu. Gewinn und Umsatzsteuer ändern sich nicht. Kommt das Geld zurück, ordnest du den Eingang diesem Posten zu.
- **Anders zuordnen**, wenn die Zahlung zu etwas anderem gehört. Danach fragt OpenBuch zu dieser Nummer und diesem Betrag nicht mehr.
- Eine Lastschrift gibst du acht Wochen lang ohne Grund zurück: **Weitere Möglichkeiten › Nachweisen oder reklamieren** ([Fristen](bank-klaeren.md)).

Gefragt wird, wenn die zweite Zahlung im selben Monat kommt, weniger als 25 Tage nach der ersten oder bis 14 Tage nach der Fälligkeit der Rechnung. Miete, Stromabschlag und Versicherung nennen jeden Monat dieselbe Nummer. Sie laufen ohne Frage weiter, und deine Regeln buchen sie:

- Die Nummer kam mit demselben Betrag schon in einem anderen Monat.
- Der Leistungszeitraum am Beleg umfasst mehrere Monate.
- Für den Lieferanten läuft ein [Dauerbeleg](belege-dauerbelege.md) mit dieser Nummer oder diesem Betrag.

Geht die Miete in einem Monat zweimal ab, fragt OpenBuch auch dann.

Liegt dein eigenes Konto beim Zahlungsdienst auch in OpenBuch, bezahlt den Beleg die Buchung dort. Die Abbuchung vom Girokonto füllt es nur auf.

## Beleg zur Abbuchung

An jeder offenen Abbuchung steht **Beleg hochladen**, am Handy auch **Foto aufnehmen**. Der Beleg weiß dann, zu welchem Umsatz er gehört:

- Liest ihn eine E-Rechnung oder die KI aus, gelten deren Angaben. Sonst füllt OpenBuch Lieferant, Datum und Betrag aus dem Umsatz vor, ohne Umsatzsteuer. Weist der Beleg sie aus, trägst du sie nach.
- **Buchen und zuordnen** am Beleg erledigt beides. Solange er nicht gebucht ist, steht er am Umsatz mit **Beleg prüfen**.
- Weicht der Betrag des Belegs vom Umsatz ab, sagt der Beleg das, statt zuzuordnen.

Gibt es keinen Beleg, etwa am Parkautomaten, legt **Kein Beleg …** einen Eigenbeleg als PDF an: Empfänger, wofür, warum es keinen gibt. Er wird gebucht und zugeordnet, immer ohne Vorsteuer (GoBD, Rz. 61).

## Beleg in Fremdwährung

Bucht die Bank eine Rechnung in US-Dollar in Euro ab, steht am Beleg der Umsatz, der innerhalb von zehn Tagen und drei Prozent dazu passt. **Buchen und zuordnen** rechnet den Beleg mit dem [Umsatzsteuer-Umrechnungskurs](belege-fremdwaehrung.md) um (§ 16 Abs. 6 UStG) und bucht den Unterschied zur Bank als Kursdifferenz. Den Kurs der Bank übernimmst du nur, wenn dir das Finanzamt den Tageskurs gestattet hat. Fehlt der Kurs des Monats noch, buchst du den Beleg ohne Umsatz und ordnest ihn später zu.

## Skonto, eigene Überweisungen und Karten

- **Skonto beim Lieferanten:** Fehlt genau das [Skonto des Belegs](belege-zahlung.md#mit-skonto-bezahlt), bucht der Vorschlag den Rest als erhaltenes Skonto.
- **Eigene Überweisungen:** Hast du eine SEPA-Datei aus OpenBuch ausgeführt, erkennt es die Abbuchung an der Kennung der Überweisung. Ist am Konto das automatische Zuordnen eingeschaltet, geschieht das ohne Klick, mit Skonto bleibt es ein Vorschlag.
- **Kartenzahlungen:** Zahlt ein Anbieter wie SumUp die Kartenumsätze aus der [Kasse](kasse-laden.md#kartenzahlungen-und-ihre-auszahlung) aus, stehen die passenden Tage am Umsatz zum Anhaken. Den Abzug bucht OpenBuch als Gebühr.

## Import zurücknehmen

Eine Datei im falschen Konto oder mit vertauschtem Vorzeichen nimmst du unter **Bank › ⋯ › Importierte Dateien …** am Konto zurück. Importierte Umsätze lassen sich nicht löschen. Deshalb bekommt jeder am selben Tag eine Gegenzeile, ist mit ihr verrechnet und zählt nirgends mehr. Der Kontostand ist danach wie vor dem Import, der Verlauf samt Grund bleibt sichtbar.

- **Nur Dateien:** Umsätze aus einem Abruf kämen beim nächsten Mal wieder. Einen Umsatz von Hand [stornierst](bank-von-hand.md) du einzeln.
- **Nur ganz:** Ist ein Umsatz der Datei zugeordnet, verrechnet, als privat gekennzeichnet oder auf einem [Kontoauszug](bank-kontoauszuege.md), sagt der Dialog das. Hebe es zuerst auf.
- **Auch in einer späteren Datei:** Umsätze, die schon da sind, legt ein Import nicht noch einmal an. Enthält eine spätere Datei welche davon, nimmst du erst sie zurück, dann die frühere, und importierst die spätere danach neu. Hat ein Abruf sie geliefert, bleibt der Import.
- **Dubletten:** Ist ein Umsatz der Datei als Dublette bestätigt oder das Original einer Dublette, nimmst du zuerst diese Entscheidung zurück.
- **Danach neu importieren:** Dieselbe Datei nimmt OpenBuch dann wieder an, auch in einem anderen Konto.

## Umsätze ausblenden

Manches in der Liste braucht keine Buchung, etwa ein doppelt vorhandener Umsatz oder einer, der schon in einer anderen Buchhaltung steht. Wähle am Umsatz **Weitere Möglichkeiten › Ausblenden …** oder markiere mehrere und nimm es aus dem Menü der Auswahl. OpenBuch fragt nach dem Grund.

- **Wo sie bleiben:** Unter dem Suchfeld stehen Zahl und Summe, der Klick darauf und der Filter **Ausgeblendet** zeigen sie. Am Umsatz stehen Grund und Tag, dort und im Menü der Auswahl geht **Wieder einblenden**.
- **Was sich ändert:** Der Umsatz steht nicht mehr unter „Offen“ und bekommt keine Vorschläge. Gebucht wird nichts. Ordnest du ihn doch zu, gilt er als zugeordnet.
- **Was du besser buchst:** Jeder Umsatz eines Geschäftskontos ist ein Geschäftsvorfall ([§ 146 Abs. 1 AO](https://www.gesetze-im-internet.de/ao_1977/__146.html)). Eine private Zahlung buchst du als [Entnahme oder Einlage](bank-direkt-buchen.md), eine Rückbuchung [verrechnest](bank-aufheben.md#gegenläufige-umsätze-verrechnen) du. Die Vorprüfung eines Monats, einer Voranmeldung und des Jahres nennt ausgeblendete Umsätze der Geschäftskonten deshalb mit Summe und Grund. Eingänge zählen weiter zum Gesamtumsatz der [Kleinunternehmergrenze](einrichtung-kleinunternehmer.md#kleinunternehmer).

## Beginn der Buchhaltung

Reichen die Umsätze der Bank weiter zurück als deine Buchhaltung in OpenBuch, trägst du am Konto unter **⋯ › Beginn der Buchhaltung …** den ersten Tag ein. Ältere Umsätze, die ganz offen sind, gelten als ausgeblendet. Einzelne holst du mit **Wieder einblenden** zurück; ohne Datum stehen alle wieder unter „Offen“. Gelöscht wird nichts, und der Kontostand bleibt derselbe.

Der Tag liegt nicht in der Zukunft und nicht nach dem ersten gebuchten Umsatz des Kontos. Prüfst du einen Zeitraum davor, nennt die Vorprüfung auch diese Umsätze mit Zahl und Summe.
