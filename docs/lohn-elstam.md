---
title: "Steuermerkmale (ELStAM) anmelden und abfragen"
description: >-
  Mitarbeiter bei der ELStAM-Datenbank an- und abmelden, in Mein ELSTER oder über ERiC, Steuerklassen ab ihrem Monat
  übernehmen, Änderungen jeden Monat abfragen und ohne Steuer-ID abrechnen.
---

# Steuermerkmale (ELStAM)

Steuerklasse, Faktor, Kinderfreibeträge, Kirchensteuer und Freibeträge kommen vom Finanzamt. Der Arbeitgeber meldet jede Person bei der ELStAM-Datenbank an, ruft die Merkmale ab und wendet sie an (§ 39e Abs. 4 und 5 EStG). **Lohn › Steuermerkmale (ELStAM)** zeigt für jede Person, was zu tun ist.

Dafür gibt es zwei Wege:

| Weg | Voraussetzung | Wer meldet und holt ab |
| --- | --- | --- |
| [Mein ELSTER](https://www.elster.de/eportal/formulare-leistungen/alleformulare/elstamag) | ELSTER-Zertifikat der Firma | Du. OpenBuch zeigt die Werte zum Eintragen und hält fest, wann du was erledigt hast |
| [Über ERiC](#über-eric-melden-und-abholen) | dazu ERiC und eine [eigene Hersteller-ID](einrichtung-elster.md#hersteller-id-beantragen) | OpenBuch auf deinen Knopfdruck |

## Arbeitgebersignal

Bevor du die erste Person anmeldest, muss das Finanzamt zu deiner Steuernummer speichern, dass du Arbeitgeber bist. Fehlt dieses Signal, weist die Datenbank jede Anmeldung zurück. Es kommt nicht von selbst: Unter **Lohn › Lohn einrichten** liegt dafür ein Schreiben mit deiner Steuernummer. Schick es über Mein ELSTER (**Sonstige Nachricht an das Finanzamt**) oder mit der Post. Lohnsteuer-Anmeldung und Lohnsteuerbescheinigung brauchen das Signal nicht.

## Anmelden

So geht es in Mein ELSTER:

1. Trag die Steuer-ID in den [Stammdaten](lohn-mitarbeiter.md) ein.
2. **Anmelden** zeigt Steuernummer, Steuer-ID, Geburtsdatum, Beginn der Beschäftigung und Referenzdatum. Ein Klick kopiert den Wert.
3. Wähle, ob die Firma Haupt- oder Nebenarbeitgeber ist. Nebenarbeitgeber heißt Steuerklasse VI; auf Wunsch der Person fragt er dabei einen Freibetrag ab (§ 39a Abs. 1 Nr. 7 EStG).
4. Trag den Tag der Anmeldung ein.

Meldest du die Person später als sechs Wochen nach dem Referenzdatum an, gelten die Merkmale erst ab dem Tag der Anmeldung ([Fragen und Antworten für Arbeitgeber](https://www.elster.de/elsterweb/attachments/elstam_(arbeitgeber)/FAQ-PDF_AG.pdf)). OpenBuch nennt den letzten Tag.

Bei [pauschaler Besteuerung](lohn-minijob.md#minijob-versteuern) braucht es keine Anmeldung.

## Merkmale übernehmen

**Merkmale eintragen** übernimmt die Werte ab ihrem Monat in die Lohndaten. Entwürfe ab diesem Monat rechnet OpenBuch neu. Gelten sie rückwirkend, zählen sie ab ihrem Monat, auch wenn sie den heutigen Werten gleichen. Festgeschriebene Monate ändern sich nicht; sie stehen mit dem Unterschied unter [**Lohn › Korrekturen**](lohn-korrektur.md#mehrere-monate-neu-rechnen).

Zum Freibetrag und zum Hinzurechnungsbetrag gehört immer auch der Jahresbetrag, die [Lohnsteuerbescheinigung](lohn-bescheinigung.md) braucht ihn. Neben einem Faktor gibt es keinen Freibetrag (§ 39f Abs. 1 Satz 3 EStG).

Bei privat Versicherten liefern die ELStAM seit 2026 auch die Beiträge zur Kranken- und Pflegeversicherung (§ 39 Abs. 4 Nr. 4 EStG). Trag sie mit ein: den Basisbeitrag für die Lohnsteuer, die beiden Beiträge für den Zuschuss der Firma.

## Jeden Monat abfragen

Heirat, Geburt oder ein neuer Freibetrag ändern die Merkmale. Die Firma muss die Änderungen monatlich abfragen (§ 39e Abs. 5 Satz 3 EStG). Ist der laufende Monat offen, steht das auf der Seite und unter **Prüfen und festschreiben**. Es sperrt nichts.

Der Lohn eines Monats folgt den Merkmalen, die an seinem letzten Tag gelten (R 39b.5 Abs. 1 LStR). Eine Heirat am 15. Mai zählt also schon für den Mai.

## Über ERiC melden und abholen

Mit ERiC, Zertifikat und eigener Hersteller-ID sieht die Seite anders aus:

1. **Anmelden** oder **Abmelden** sendet die Meldung nach einer Rückfrage. Die Person steht auf „Übermittelt“, noch nicht auf „Angemeldet“.
2. Die Finanzverwaltung antwortet nach höchstens fünf Werktagen. **Listen abholen** holt die Antwort und die Monatsliste und bestätigt die Abholung.
3. Ist die Meldung angenommen, vermerkt OpenBuch sie selbst. Ist sie abgelehnt, steht der Grund unter **Vom Finanzamt**, etwa ein Geburtsdatum, das nicht zur Steuer-ID passt. Danach sendest du sie neu.
4. Gelieferte Merkmale stehen unter **Vom Finanzamt**. Erst **Übernehmen** trägt sie ab ihrem Monat in die Lohndaten ein. Bis dahin erinnert **Prüfen und festschreiben** daran.

Mit der Monatsliste gilt der Monat als abgefragt. Sie liegt in seinen ersten Tagen bereit. Automatisch holt OpenBuch sie nicht.

- **Testfall:** Mit dem Haken **Nur Testübermittlung** geht die Meldung an den Testserver. Die Antwort zeigt OpenBuch an, ändert damit aber nichts.
- **Wechsel des Arbeitgebers:** Meldet sich eine andere Firma als Hauptarbeitgeber an, nennt die Monatsliste Steuerklasse VI und ein neues Referenzdatum. OpenBuch merkt sich das Datum für die spätere Abmeldung.
- **Keine Antwort:** Nach zwei Wochen kannst du neu senden oder die Meldung aus Mein ELSTER vermerken (**Weitere Aktionen › Anmeldung vermerken**).
- **Ein Zertifikat je Firma:** ELSTER liefert die Listen je Zertifikat. Nutzen zwei Firmen dasselbe, übernimmt OpenBuch nur, was zur eigenen Steuernummer gehört, verwirft den Rest ungelesen und sagt das an der Liste. Als eigen gilt die Steuernummer für die Lohnsteuer und jede, unter der OpenBuch schon echt gemeldet hat.
- **Früher andere Software:** Wen ein anderes Programm mit einem anderen Zertifikat angemeldet hat, liefert die Monatsliste nicht mit. Melde die Person dort ab und hier neu an, oder melde sie in Mein ELSTER um.

> [!NOTE]
> Gebaut ist das nach der Schnittstellenbeschreibung LAVENDEL 2.0.1 und den Schemas der ERiC-Dokumentation 45.2.6.0, geprüft gegen diese Schemas und einen nachgestellten Server. Mit einem echten Zertifikat hat es noch niemand gesendet. Sende die erste Meldung als Testfall.

## Ohne Steuer-ID

Fehlt die Steuer-ID, wählst du in den Stammdaten, wie OpenBuch bis dahin rechnet (§ 39c Abs. 1 EStG):

| Wahl | Wann | Folge |
| --- | --- | --- |
| nach Steuerklasse VI | Die Person nennt die Steuer-ID schuldhaft nicht | Höchste Steuer, ohne Frist |
| nach den voraussichtlichen Merkmalen | Die Steuer-ID fehlt ohne ihr Verschulden, etwa nach dem Zuzug aus dem Ausland | Höchstens drei Kalendermonate ab Eintritt, danach nur noch Klasse VI, auch rückwirkend |

Ohne Wahl lässt sich die Abrechnung nicht festschreiben. Sobald die Merkmale abgerufen sind, trägst du sie ab ihrem Monat ein und rechnest die festgeschriebenen Monate neu.

## Abmelden

Endet die Beschäftigung oder wechselt die Person in einen Minijob mit Pauschsteuer, steht sie auf „Abzumelden“. Melde sie nach der letzten Abrechnung ab, sonst bekommt der nächste Arbeitgeber nur Steuerklasse VI.

## Testlauf

**Testlauf** baut die amtliche Nachricht mit den Angaben der Person und lässt eine Simulation im selben Server antworten. So fällt eine falsche Steuer-ID oder Steuernummer auf, bevor du dich in Mein ELSTER anmeldest. Die Nachricht trägt den amtlichen Testmerker, wird nicht gesendet und nicht gespeichert; die Merkmale in der Antwort sind erfunden. Mit ERiC ersetzt ihn der Testfall.

## Nicht unterstützt

- Das Merkmal des Ehegatten zur Kirchensteuer: Den Halbteilungsgrundsatz bei konfessionsverschiedener Ehe rechnet OpenBuch nicht, die ganze Kirchensteuer geht an die Kirche der Person.
- Kirchensteuer anderer Religionsgemeinschaften als ev, lt, rf, rk und ak. Liefert die Liste eine andere, trägt OpenBuch die Merkmale nicht ein.
- Die Ummeldung von einem anderen Datenübermittler.
