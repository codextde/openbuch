---
title: "Reisekosten: Geschäftsreisen abrechnen"
description: >-
  Eine Reise mit Verpflegungspauschalen, Kilometergeld, Hotel und Nebenkosten erfassen, buchen und als Abrechnung drucken:
  für dich, für Gesellschafter und Geschäftsführer und für Mitarbeiter samt Auszahlung.
---

# Reisekosten

Unter **Ausgaben › Reisekosten** rechnest du eine ganze Reise auf einmal ab: Verpflegung, Fahrten mit dem privaten Fahrzeug, Übernachtungen, Belege und kleine Ausgaben ohne Rechnung. Einzelne Tage oder Fahrten eines Einzelunternehmers trägst du weiter unter [Pauschalen](pauschalen.md) ein.

## Reise erfassen

1. **Reise erfassen** und wählen, wer gereist ist. Mitarbeiter stehen zur Wahl, sobald sie unter Lohn angelegt sind und du das Recht „Lohn“ hast.
2. Ziel, Anlass, Beginn und Ende eintragen. Die Uhrzeiten zählen von der Wohnung oder dem Betrieb bis zurück dorthin. Zwei Termine an einem Tag trägst du als eine Reise ein und hakst **Zwischendurch zu Hause oder im Betrieb** an: Für mehr als 8 Stunden zählen beide zusammen, ohne die Zeit dazwischen.
3. Je Reisetag prüfen, was OpenBuch rechnet. Gestellte Mahlzeiten hakst du an, einen privaten Tag nimmst du über das Menü der Zeile heraus.
4. Fahrten, Belege und Ausgaben hinzufügen. Fahrten aus dem [Fahrtenbuch](fahrtenbuch.md) in der Zeit der Reise übernimmst du mit einem Klick.
5. **Buchen**, oder **Als Entwurf speichern** und später weitermachen. Eine geplante Reise speicherst du als Entwurf; gebucht wird erst nach der Rückkehr.

Jede gebuchte Reise bekommt eine Nummer wie RK-2026-0001 und eine **Abrechnung als PDF** mit Feldern für die Unterschriften. Über **Reise kopieren** beginnst du eine neue mit denselben Angaben.

## Wie OpenBuch rechnet

| Was | Betrag |
|---|---|
| Verpflegung im Inland | 14 € für An- und Abreisetag und ab mehr als 8 Stunden, 28 € für 24 Stunden |
| Verpflegung im Ausland | Pauschbeträge des Bundesfinanzministeriums für Land, Ort und Jahr ([Ausland](pauschalen-ausland.md)) |
| Gestelltes Frühstück | 20 % des Satzes für 24 Stunden weniger, im Inland 5,60 € |
| Gestelltes Mittag- oder Abendessen | je 40 % weniger, im Inland 11,20 € |
| Fahrt mit dem privaten Fahrzeug | 0,30 € je km mit dem Auto, 0,20 € mit anderen Fahrzeugen mit Motor |
| Übernachtung ohne Rechnung | 20 € im Inland, im Ausland der Pauschbetrag; nur für Mitarbeiter, Gesellschafter und Geschäftsführer |
| Übernachtung im Fahrzeug | 9 € je Kalendertag |

- Gestellte Mahlzeiten kürzen nur bei Mitarbeitern, Gesellschaftern und Geschäftsführern, höchstens bis auf 0 €. Eine eigene Zuzahlung mindert die Kürzung.
- Nach drei Monaten am selben Einsatzort gibt es keine Verpflegungspauschale mehr. Reisen an dasselbe Ziel zählt OpenBuch zusammen, solange weniger als vier Wochen dazwischenliegen. War die Person schon vor der ersten Reise dort, trägst du den ersten Tag ein.
- Steht ein Tag schon in einer anderen Reise oder unter Pauschalen, zählt nur die höhere Pauschale. Umgekehrt nimmt [Pauschalen](pauschalen.md) keinen Tag an, den eine Reise schon abrechnet.
- Für die Nacht nach einem privaten Tag gibt es keine Pauschale, und eine Fahrt aus dem Fahrtenbuch zählt nur in einer Reise.
- Eine Reise über den Jahreswechsel bucht OpenBuch auf beide Jahre.

Rechtsgrundlage sind § 9 Abs. 1 Satz 3 Nr. 4a und 5a, Abs. 4a EStG, für Selbständige über § 4 Abs. 5 Satz 1 Nr. 5 EStG, und das BMF-Schreiben zu den Reisekosten von Arbeitnehmern vom 22. Dezember 2026.

## Belege zur Reise

Hotel, Bahn, Flug und Taxi lädst du unter [Belege](belege.md) hoch und wählst sie in der Reise aus; dort zählt auch die Vorsteuer. Hat die reisende Person selbst bezahlt, bleibt **ausgelegt** angehakt: Sie bekommt mit der Reise zurück, was am Beleg noch offen ist, und der Beleg gilt als bezahlt. Das geht auch mit einer Fahrkarte, die Wochen vor der Reise gekauft ist, und mit einer Rechnung ohne Umsatzsteuer nach § 13b. Belege, die der Betrieb bezahlt hat, stehen nur zum Nachweis dabei. Ein Beleg, der noch nicht gebucht ist, lässt sich zuordnen, aber erst nach dem Buchen erstatten; einer, zu dem ein Auftrag an die Bank läuft, gar nicht.

Hast du als Inhaber ausgelegt, trägst du unter **Bezahlt am** den Tag deiner Zahlung ein. In der EÜR zählt die Ausgabe in dem Jahr, in dem du bezahlt hast (§ 11 Abs. 2 Satz 1 EStG).

Unter **Ausgaben ohne Rechnung** stehen Parkuhr, Gepäckaufbewahrung oder Trinkgeld. Vorsteuer gibt es dafür nicht; Quittungen hebst du auf.

### Frühstück auf deiner Hotelrechnung

Gilt im Einzelunternehmen und in Personengesellschaften für deine eigenen Reisen. Dein Frühstück ist keine Ausgabe, denn dafür bekommst du die Verpflegungspauschale ([§ 4 Abs. 5 Satz 1 Nr. 5 EStG](https://www.gesetze-im-internet.de/estg/__4.html)). Die Vorsteuer darauf bleibt abziehbar.

Steht am Beleg eine Position „Reisekosten: Übernachtung“, bietet OpenBuch **Frühstück herausrechnen** an:

- **Mit eigenem Betrag:** Trag den Bruttobetrag laut Rechnung ein. Speisen haben seit 2026 wieder 7 %, Getränke 19 %; vorbelegt ist die übliche Aufteilung 70 zu 30 (UStAE 10.1 Abs. 12). Hotelrechnungen von 2024 und 2025 weisen es ganz mit 19 % aus.
- **Im Zimmerpreis oder in einer Pauschale:** Je Frühstück gehen 20 % der vollen Verpflegungspauschale ab, im Inland 5,60 €, im Ausland der Satz des Landes ([BMF-Schreiben vom 23. Dezember 2014, Rn. 11](https://esth.bundesfinanzministerium.de/esth/2025/B-Anhaenge/Anhang-16/XVII/inhalt.html)).

OpenBuch teilt die Positionen auf; Summe und Umsatzsteuer der Rechnung bleiben gleich. Der Anteil steht unter „Reisekosten: Eigene Verpflegung (nicht abziehbar)“ auf 4672 (SKR04 6672). Er mindert weder die EÜR noch die BWA; mit Bilanz rechnet ihn die Jahreserklärung dem Gewinn hinzu.

Bei Mitarbeitern, auch beim Geschäftsführer einer GmbH, bleibt die Hotelrechnung ganz Betriebsausgabe. Dort hakst du das Frühstück in der Reise als gestellt an.

## Wer das Geld bekommt

| Gereist | OpenBuch bucht gegen |
|---|---|
| Du selbst (Einzelunternehmen) | Privateinlage |
| Gesellschafter einer GbR, PartG, OHG, KG oder GmbH & Co. KG | seine Einlage, beim Kommanditisten auf dessen eigenem Konto |
| Gesellschafter oder Geschäftsführer einer GmbH oder UG, Mitglied oder Vorstand einer eG | Verrechnungskonto |
| Mitarbeiter | Verbindlichkeit gegenüber der Person, bis sie ausgezahlt ist |

Ist eine Gesellschaft beteiligt, etwa die Komplementär-GmbH einer GmbH & Co. KG, steht sie nicht zur Wahl: Ihre Geschäftsführung rechnet die Reise mit der GmbH ab.

Bei Mitarbeitern steht unter **Auszahlung**, was offen ist. **Überweisung vorbereiten** legt eine [Überweisung](ueberweisungen.md) an, **Bar auszahlen** bucht im Kassenbuch. Ist die Zahlung auf dem Konto, ordnest du sie im Bankabgleich mit **Direkt buchen › Reisekosten eines Mitarbeiters** der Reise zu; führst du auch Kautionen oder Darlehen, heißt der Eintrag **Kaution, Darlehen oder anderer Posten**. Kommt sie zurück, etwa wegen eines erloschenen Kontos, ordnest du die Rückgabe genauso zu; der Betrag ist dann wieder offen, und du überweist noch einmal. Die Erstattung ist in dieser Höhe steuerfrei und beitragsfrei (§ 3 Nr. 16 EStG, § 1 Abs. 1 Satz 1 Nr. 3 SvEV). In der EÜR zählt sie mit der Zahlung.

Solange eine Überweisung läuft oder ihre Abbuchung noch nicht zugeordnet ist, zahlt OpenBuch die Reise nicht noch einmal, auch nicht nach einer Korrektur. Passt eine vorbereitete Überweisung nicht mehr zum offenen Betrag oder zur IBAN der Person, steht das an der Reise und unter **Überweisungen**; über mehr, als offen ist, geht sie nicht hinaus.

Hat der Betrieb eine Mahlzeit gestellt, gehört der Großbuchstabe „M“ in Lohnkonto und Lohnsteuerbescheinigung. OpenBuch erinnert daran. Auch die steuerfreie Verpflegung aus gebuchten Reisen gehört in die Bescheinigung (Zeile 20, § 41b Abs. 1 Satz 2 Nr. 10 EStG). OpenBuch übernimmt sie nicht von selbst; ergänze die Summe des Jahres. Unter den [Bezügen im Lohn](lohn-bezuege.md#zuschüsse-und-fahrten) trägst du dieselbe Reise nicht noch einmal ein, sonst wird sie doppelt ausgezahlt.

## Ändern und stornieren

Eine gebuchte Reise änderst du mit **Korrigieren**: OpenBuch storniert sie und legt dieselben Angaben als Entwurf an. **Stornieren** nimmt nur die Buchung zurück. Ausgelegte Belege sind danach wieder offen, eine vorbereitete Überweisung wird gelöscht. Ist die Reise schon ausgezahlt, hebst du zuerst die Zahlung auf. Bei einer erzeugten Überweisung vermerkst du erst, ob die Bank sie ausgeführt hat.

Die Gegenbuchung steht am Tag der Buchung. Ist das Jahr inzwischen abgeschlossen, sagt der Dialog das, und Storno und korrigierte Reise stehen am heutigen Tag.

## Rechte

Reisen von Mitarbeitern sieht nur, wer das Recht „Lohn“ hat; die übrigen gehören zum Recht „Buchhaltung“. Zum Überweisen kommt „Zahlungen“ dazu, zum Auszahlen „Kasse“.

## Grenzen

- Verpflegung bei doppelter Haushaltsführung rechnet OpenBuch nicht als Reise.
- Mehr als die Pauschalen, etwa ein höheres Kilometergeld, gehört in den Lohn und wird dort versteuert.
- Eine Reise umfasst höchstens 100 Tage; eine längere teilst du auf.
