---
title: "Überweisungen vorbereiten, erzeugen und wiederverwenden"
description: >-
  Überweisungen ohne Beleg, zwischen eigenen Konten, in Teilbeträgen, aus Vorlagen und an das Finanzamt vorbereiten, mehrere
  Termine in eine SEPA-Datei packen und sehen, welche die Bank ausgeführt hat.
---

# Überweisungen

Unter **Überweisungen** (Menü **Ausgaben**) steht alles, was zu überweisen ist. Daraus erzeugst du eine SEPA-Datei fürs Online-Banking oder [sendest sie über FinTS an deine Bank](ueberweisungen-senden.md). OpenBuch bucht dabei nichts: Bezahlt ist etwas erst, wenn der [Bankabgleich](bank-lastschriften.md#überweisungen-aus-haben) die Abbuchung zuordnet.

| Reiter | Inhalt |
| --- | --- |
| **Vorbereitet** | Offene Belege, festgeschriebene Löhne dieses und des vorigen Monats, [Steuern](#steuern) und was du selbst vorbereitet hast |
| **Erzeugt** | Jede einzelne Überweisung aus den Dateien mit ihrem Stand, auch [Beiträge und Lohnsteuer](lohn-buchung.md) von der Seite **Lohn** |
| **An die Bank** | [Gesendete Aufträge und Daueraufträge](ueberweisungen-senden.md), wenn du das Senden einschaltest |
| **Vorlagen** | Was du immer wieder überweist |
| **Einstellungen** | Zahlungsweg je Steuer, Sammelbuchung je Konto, Senden an die Bank und Sperrliste |

Wie Belege in die Liste kommen, welche IBAN gilt und wie Skonto abgezogen wird, steht unter [Belege überweisen](belege-ueberweisen.md).

## Vorbereiten

**Überweisung vorbereiten** bietet drei Wege:

- **Aus Foto oder Datei:** eine Rechnung, die noch nicht gebucht ist, siehe [Vor dem Buchen überweisen](#vor-dem-buchen-überweisen).
- **An einen Empfänger:** Kontakt suchen oder einen Namen eintippen. Der Kontakt bringt seine bevorzugte IBAN mit; eine neue speicherst du mit **IBAN im Kontakt speichern** gleich dort. Der Verwendungszweck hat höchstens 140 Zeichen, die Notiz steht nur in OpenBuch. Für eine Nachzahlung an jemanden im Betrieb setzt du den Haken [**Gehört zum Lohn**](#wer-darf-was).
- **Zwischen eigenen Konten:** Konten, Betrag und Termin wählen. Stehen beide Seiten in den Kontoauszügen, schlägt der Bankabgleich sie über die Referenz als [Geldtransit](bank-vorschlaege-ohne-rechnung.md) vor, auch wenn erst eine Seite da ist.

Bis sie in einer Datei stehen, änderst oder löschst du sie über das Menü an der Zeile. Danach sind sie unveränderlich.

### Direkt vom Beleg

Am gebuchten, offenen Beleg steht der Betrag mit **Jetzt überweisen**, nach **Buchen und weiter** auch über dem nächsten Beleg. Der Knopf öffnet die Liste nur mit dieser Überweisung, schon ausgewählt.

### Vor dem Buchen überweisen

Eine eilige Rechnung überweist du, bevor sie gebucht ist: am Beleg mit **Jetzt überweisen** oder unter **Überweisungen › Überweisung vorbereiten › Aus Foto oder Datei**. OpenBuch legt die Rechnung ab, liest sie aus und füllt Empfänger, IBAN, Betrag, Verwendungszweck, Fälligkeit und Skonto aus. Prüfe die Angaben, vor allem eine vom Beleg gelesene IBAN.

- Kennt der Kontakt eine andere IBAN, geht nichts hinaus, bis du am Beleg [entschieden hast, welche gilt](belege-iban.md). Hängt am Beleg kein Kontakt, gibt es aber einen gleichen Namens mit einer anderen IBAN, fragt die Liste nach. An der Zeile steht, woher die IBAN stammt: aus dem Kontakt, der E-Rechnung, dem GiroCode, vom Beleg gelesen oder von Hand eingetragen.
- Überwiesen wird an den Empfänger, den du einträgst, auch wenn am Beleg ein anderer Lieferant steht, etwa bei einer Factoring-Bank.
- Ändern sich danach Lieferant, IBAN oder Betrag am Beleg, fragt die Liste nach, bevor sie überweist. Ein schon angelegter Auftrag nennt die Änderung und lässt sich nur verwerfen und neu anlegen. Ist das Geld schon unterwegs, steht am Beleg der Rest oder was zu viel überwiesen ist.
- Steht der Beleg auf **Wird abgebucht**, überweist OpenBuch ihn nicht.
- Kommt die Abbuchung, bevor der Beleg gebucht ist, wartet sie im Bankabgleich [auf ihn](bank-abgleich.md#zahlung-vor-dem-beleg), gleich ob du mit OpenBuch, dem GiroCode oder der App deiner Bank bezahlt hast.
- Buchst du den Beleg, gilt die Überweisung als unterwegs. Die Abbuchung, die auf ihn gewartet hat, ordnet OpenBuch von selbst zu, wenn der Betrag genau stimmt und der Monat noch nicht gemeldet ist; sonst bestätigst du den Vorschlag im Bankabgleich.
- Einen überwiesenen Beleg kannst du nicht mehr löschen, eine nur vorbereitete Überweisung geht mit dem Beleg. Ablegen, auf privat oder auf bar umstellen geht, sobald das Geld nicht mehr an ihm hängt: Du hast die Überweisung als **Nicht ausgeführt** vermerkt, das Geld kam zurück, die Abbuchung ist einem anderen Beleg zugeordnet, oder dieselbe Rechnung ist schon als anderer Beleg gebucht, etwa aus der E-Mail neben dem Foto. Die Zahlung des abgelegten Belegs zählt dann für den gebuchten.

### Teilbeträge

**Betrag, Termin und Zweck ändern …** an einem Beleg überweist nur einen Teil. Der Dialog nennt Rechnungsbetrag, bezahlt, unterwegs und Rest. Nach dem Erzeugen steht der Rest von selbst wieder in der Liste. Skonto zieht es nur vom ganzen Rechnungsbetrag ab; der abgezogene Betrag gilt mit der Überweisung als erledigt und kommt nicht als Rest zurück.

### Anders bezahlt

Hast du etwas mit dem GiroCode oder vom privaten Konto bezahlt oder verrechnet es das Finanzamt, taucht es im Bankabgleich nie auf. **Als überwiesen vermerken …** im Menü der Zeile nimmt es aus der Liste, gebucht wird nichts. Unter der Liste nimmst du den Vermerk mit **Zurücknehmen** zurück. Bei einem Lohn vermerkst du auch nur einen Teil, der Rest bleibt in der Liste; zurück nimmst du dann alles auf einmal. Ein vermerkter Lohn bleibt das auch, wenn du die Abrechnung danach stornierst und neu erstellst, und lässt sich nicht mehr bar oder von der Seite **Lohn** aus zahlen. Das geht bei Steuern, Löhnen und Überweisungen ohne Beleg; einen Beleg vermerkst du als [privat bezahlt](belege-bezahlen.md) oder ordnest ihn im Bankabgleich zu.

## Mehrere Termine in einer Datei

Mit **Jede an ihrem eigenen Termin ausführen** bekommt jede Überweisung ihr eigenes Datum:

- mit Skonto den letzten Tag der Frist, sonst die Fälligkeit bzw. deinen Termin,
- fällt der Tag auf ein Wochenende oder einen Tag, an dem Banken keine Überweisungen ausführen, den Bankarbeitstag davor,
- ist er schon vorbei, den nächsten Bankarbeitstag,
- ohne Termin das Ausführungsdatum oben.

Die Datei enthält je Datum einen Block. Manche Banken nehmen nur einen Termin je Datei an, dann erzeugst du je Termin eine.

## Was die Bank ausgeführt hat

| Stand unter **Erzeugt** | Bedeutung |
| --- | --- |
| **Erzeugt** | Steht in einer Datei. Ob du sie hochgeladen hast, weiß OpenBuch nicht |
| **Von der Bank angenommen**, **Unklar** | Nur bei [gesendeten Aufträgen](ueberweisungen-senden.md) |
| **Im Kontoauszug** | Die Referenz der Überweisung steht in einem Umsatz des Kontos, die Bank hat sie ausgeführt |
| **Ausgeführt** | Der Auszug nennt die Referenz nicht, aber dieselbe Summe ist danach im Bankabgleich dem Beleg zugeordnet, oder du hast es vermerkt |
| **Nicht ausgeführt** | Von dir vermerkt, etwa weil du die Datei nie hochgeladen hast. Der Betrag ist wieder zu überweisen |
| **Zurückgekommen** | Du hast die Abbuchung im Bankabgleich mit der Rückgabe [verrechnet](bank-aufheben.md#gegenläufige-umsätze-verrechnen) oder die [Rückgabe eines Lohns](lohn-korrektur.md#wenn-eine-überweisung-zurückkommt) oder die Rückgabe einer [Reise](reisekosten.md#wer-das-geld-bekommt) zugeordnet. Der Betrag ist wieder zu überweisen |

**Nicht ausgeführt** geht nicht, solange eine passende Abbuchung ohne Referenz und ohne Zuordnung im Auszug steht. **Ausgeführt** geht bei Belegen und Voranmeldungen erst, wenn die Abbuchung zugeordnet ist; bis dahin zählt der Betrag als unterwegs.

**Noch einmal überweisen …** gibt es bei freien Überweisungen und Umbuchungen, etwa für die nächste Miete. Belege, Löhne und Steuern überweist du nur unter **Vorbereitet**, denn dort greift der Schutz vor doppelten Zahlungen; **Unter „Vorbereitet“ ansehen** führt hin. Die Erstattung einer Reise überweist du an der Reise. Hat die Bank einen Auftrag abgelehnt oder hast du ihn abgebrochen, steht jede seiner Überweisungen von selbst wieder dort, genau einmal. Solange ein Auftrag an die Bank läuft oder unklar ist, fehlt beides. **Als Vorlage speichern …** gibt es an jeder Zeile.

## Schutz vor doppelten Zahlungen

| Was OpenBuch zu einer Zahlung findet | Was dann gilt |
| --- | --- |
| Einen [Auftrag an die Bank](ueberweisungen-senden.md), der läuft, unklar oder angenommen ist | Sie geht auf keinem Weg noch einmal hinaus: nicht als Datei oder Auftrag, und bei einem Beleg auch nicht mit dem GiroCode, bar oder privat |
| Eine SEPA-Datei | OpenBuch fragt nach. Nur du weißt, ob du sie hochgeladen hast; wenn nicht, vermerke **Nicht ausgeführt** |
| Eine Abbuchung, die [zum Beleg gehört oder gehören kann](bank-abgleich.md#zahlung-vor-dem-beleg), oder eine vorgemerkte an dieselbe IBAN über denselben Betrag | OpenBuch fragt nach |
| Eine solche Abbuchung, die schon als Kategorie gebucht ist | „Am 17.09.2026 schon bezahlt und als Bürobedarf (4930) gebucht“: Du hängst die Zahlung mit einem Klick zum Beleg um oder überweist trotzdem |
| Zu einem Lohn, einer Steuer oder einer freien Überweisung eine Abbuchung an dieselbe IBAN über denselben Betrag, die noch nicht zugeordnet ist | OpenBuch fragt nach |
| Einen zweiten Beleg über dieselbe Rechnung, gebucht oder nicht: dieselbe Rechnungsnummer beim selben Lieferanten oder an dieselbe IBAN, bei gleichem Betrag auch anders geschrieben („RE-2026-0077“ und „2026-0077“). Fehlt einem die Nummer, genügen dieselbe IBAN und derselbe Betrag, wenn die Belege höchstens zehn Tage auseinanderliegen | OpenBuch fragt nach und nennt die erste Zahlung mit Betrag und Tag, auch wenn beide in derselben Datei stehen sollen |
| Einen stornierten Beleg, der so aussieht: derselbe Lieferant oder dieselbe IBAN, gleicher Betrag und gleiches Datum | Mit derselben Rechnungsnummer ist es dieselbe Rechnung, und ihre Überweisung zählt für den neuen Beleg. Mit einer anderen Nummer fragt OpenBuch nach |
| Eine Abbuchung mit der Referenz der Überweisung, die im Bankabgleich anders zugeordnet ist | Der Beleg gilt weiter als unterwegs, und die Zeile sagt, was aufzuheben ist |
| Dieselbe Überweisung ohne Beleg in den letzten zehn Tagen, auch als überwiesen vermerkt, oder zweimal in der Liste | OpenBuch fragt nach |
| Eine zugeordnete Lohnzahlung, die [zu niemandem sicher passt](lohn-korrektur.md#was-noch-zu-zahlen-ist) | OpenBuch fragt bei jedem Lohn nach, der es gewesen sein kann |
| Eine [Reise](reisekosten.md), an der weniger offen ist, als die vorbereitete Erstattung überweist | Sie geht nicht hinaus, bis der Betrag stimmt |
| Einen Dauerauftrag über denselben Betrag, den du in OpenBuch eingerichtet hast | Ein Hinweis steht an der Zeile |

**Trotzdem weiter** gilt nur für die Überweisung, die du gerade gewählt hast. Liegt dieselbe Rechnung zweimal da und du bezahlst eine, fragt die andere weiter und nennt die erste Zahlung. Zwei gelten erst dann als verschiedene Rechnungen, wenn du an der Zeile oder in der Rückfrage **Das sind zwei verschiedene Rechnungen** wählst oder beide mit demselben Klick bestätigst. Verwirfst du einen Auftrag davon, lehnt die Bank ihn ab oder vermerkst du die Überweisung als **Nicht ausgeführt**, fragt OpenBuch wieder.

Ein Auftrag, den du schon bestätigt hast, geht auch später hinaus. Ist die andere Rechnung inzwischen ohne einen Auftrag aus OpenBuch bezahlt, etwa mit der App deiner Bank, sagt er das beim Senden und bleibt liegen.

Eine Vertragsnummer, die jeden Monat auf der Rechnung steht, gilt hier nicht als Rechnungsnummer: wenn sie aus der [Vorlage](belege-dauerbelege.md) kommt oder derselbe Lieferant sie schon in mehreren früheren Monaten verwendet hat.

Was du mit der Banking-App oder dem GiroCode bezahlst, sieht OpenBuch erst, wenn die Abbuchung im Konto steht.

## Vorlagen

Eine Vorlage hat Namen, Empfänger, IBAN, Verwendungszweck und, wenn er immer gleich ist, den Betrag. Platzhalter im Verwendungszweck füllt OpenBuch beim Verwenden, gerechnet vom Fälligkeitstag, ohne ihn von heute:

| Platzhalter | Ergibt am 29.12.2026 |
| --- | --- |
| `{monat}` | Dezember 2026 |
| `{vormonat}` | November 2026 |
| `{quartal}` | 4. Quartal 2026 |
| `{jahr}` | 2026 |
| `{heute}` | 29.12.2026 |

Die Schreibweise `(MONAT)` aus anderen Programmen gilt ebenso.

## Steuern

Hat das Finanzamt oder die Gemeinde kein Lastschriftmandat von dir, stellst du die Steuer unter **Einstellungen › Steuern bezahlen** auf **Ich überweise selbst** und trägst Empfänger, IBAN und Steuernummer bzw. Kassenzeichen ein. Alle drei stehen auf dem Bescheid. OpenBuch bereitet dann vor, was ab dem Datum im Feld **Gilt für alles, was fällig wird ab** fällig wird:

| Steuer | Wann in der Liste | Fällig | Verwendungszweck |
| --- | --- | --- | --- |
| Umsatzsteuer-Voranmeldung | sobald sie gesendet oder vermerkt ist, mit dem offenen Betrag | [wie der offene Posten](umsatzsteuer-zahlung.md) | `198/113/10010 USt 11/2026` |
| Sondervorauszahlung | sobald sie angemeldet ist | mit der ersten Voranmeldung des Jahres | `198/113/10010 USt-Sondervorauszahlung 2026` |
| Einkommensteuer | 45 Tage vor dem Termin | 10. März, Juni, September, Dezember (§ 37 Abs. 1 EStG) | `198/113/10010 ESt-Vorauszahlung 4. Vj. 2026` |
| Körperschaftsteuer | 45 Tage vor dem Termin | wie Einkommensteuer (§ 31 KStG) | entsprechend |
| Gewerbesteuer | 45 Tage vor dem Termin | 15. Februar, Mai, August, November (§ 19 GewStG) | mit dem Kassenzeichen der Gemeinde |

- **Beträge der Vorauszahlungen** stehen im Vorauszahlungsbescheid. OpenBuch belegt sie mit der letzten zugeordneten Zahlung vor; ohne Betrag bereitet es nichts vor. Kommt ein neuer Bescheid, änderst du sie hier.
- **Teilzahlungen:** Ordnest du zu einem Termin weniger zu, als fällig ist, steht der Rest wieder in der Liste. Eine Zahlung zählt für den Termin, der höchstens 30 Tage danach kommt, sonst für den letzten davor. Eine Zahlung im Januar für den Dezember ordnest du dem alten Jahr zu.
- **Ausführungstag** ist der Bankarbeitstag vor der Fälligkeit. Die Steuer ist erst entrichtet, wenn sie dem Finanzamt gutgeschrieben ist (§ 224 Abs. 2 Nr. 2 AO).
- **GiroCode** im Menü der Zeile zeigt dieselbe Überweisung zum Scannen mit der Banking-App, ebenso die Seite der [Voranmeldung](umsatzsteuer-zahlung.md).
- **Bezahlt** ist sie, wenn du die Abbuchung im Bankabgleich zuordnest. Erstattungen überweist das Finanzamt auf das Konto, das es von dir kennt.

## Wer darf was

Mit dem Recht [**Überweisungen und Lastschriften**](rechte.md#bereiche) bereitet ein Mitarbeiter Überweisungen vor, erzeugt Dateien und [sendet und gibt frei](ueberweisungen-senden.md#zweite-person). Löhne sieht er in allen Listen nur mit dem Recht **Lohn**. Dasselbe gilt für eine Überweisung mit dem Haken **Gehört zum Lohn**; OpenBuch setzt ihn selbst, wenn sie an das Konto einer angestellten Person geht oder im Zweck etwa „Gehalt“ steht. Auch Vorlagen anderer und geholte Daueraufträge, die so aussehen, fehlen ohne das Recht. Den Reiter **Einstellungen** haben nur Inhaber.

## Länder

Überweisen kannst du in alle Länder des Europäischen Wirtschaftsraums und in die übrigen Länder des SEPA-Raums (Albanien, Andorra, Gibraltar, Moldau, Monaco, Montenegro, Nordmazedonien, San Marino, Schweiz, Serbien, Vatikanstadt und Vereinigtes Königreich). Für diese braucht OpenBuch die BIC des Empfängers, bei einem Beleg aus der [Bankverbindung](kontakte-bankdaten.md#bankverbindungen) des Lieferanten, und Straße, PLZ und Ort aus deinen Firmendaten: Außerhalb des EWR muss die Anschrift des Zahlers mitgehen. Löhne gehen nur an Konten im EWR.

Überwiesen wird immer in Euro.

## Schutz vor falschen Empfängern

- **Neue IBAN:** Steht eine IBAN erst seit höchstens 30 Tagen am Kontakt, in einer Vorlage oder beim Finanzamt und davor eine andere, warnt die Zeile, ebenso wenn du den Namen eines Kontakts mit einer IBAN eintippst, die dort nicht steht. Frag vor dem Überweisen über einen bekannten Weg nach, nicht über die Angaben aus der Rechnung. Die Warnung steht auch am Auftrag an die Bank.
- **Was du siehst, geht hinaus:** Haben sich IBAN oder Betrag geändert, seit du die Seite geöffnet hast, erzeugt und sendet OpenBuch nichts.
- **Sperrliste:** An eine IBAN auf der Sperrliste erzeugt OpenBuch keine Überweisung. Du trägst sie unter **Einstellungen** einzeln ein oder liest eine CSV-Datei ein, je Zeile eine IBAN und dahinter der Grund. Eine amtliche Liste zum Herunterladen gibt es nicht; Konten aus gefälschten Inkassoschreiben veröffentlicht die [Verbraucherzentrale](https://www.verbraucherzentrale.de/schwarzliste-inkasso).
- **Abweichende IBAN der E-Rechnung:** siehe [IBAN prüfen](belege-iban.md).

## Einzeln oder als Summe gebucht

Je Konto legst du unter **Einstellungen** fest, ob die Bank die Überweisungen einer Datei einzeln oder als eine Summe abbuchen soll. Einzeln ist voreingestellt, weil nur dann die Referenz jeder Überweisung im Kontoauszug steht. Bucht die Bank eine Summe, bleiben die Überweisungen unter **Erzeugt** auf „Erzeugt“, und du [teilst den Umsatz](bank.md) im Bankabgleich auf die Belege auf.
