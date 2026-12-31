---
title: "Lohn buchen und Zahlungen vorbereiten"
description: >-
  Wie Haben den Lohn ins Journal bucht, wie du Lohn, Steuer und Beiträge im Bankabgleich zuordnest und eine
  SEPA-Datei erzeugst.
---

# Buchung und Zahlung

## Buchung

Beim Festschreiben bucht Haben den Aufwand des Monats an die Verbindlichkeiten gegenüber Beschäftigtem, Finanzamt und Krankenkasse oder Minijob-Zentrale, auf den letzten Tag des abgerechneten Monats; ein Storno bucht dieselben Zeilen mit getauschten Seiten am selben Tag. Konten und Buchungssätze stehen unter [Buchungssätze](buchhaltung-buchungssaetze-lohn.md#buchung-der-lohnabrechnung).

Alle Abrechnungen des Monats nebeneinander, mit Summen und Abgleich zur Buchung, zeigt das [Lohnjournal](lohn-journal.md). Hat die Person eine [Kostenstelle](lohn-journal.md#kostenstellen), trägt der Aufwand sie.

Den Sachbezug für [Dienstwagen und Fahrrad](lohn-dienstwagen.md#buchung-und-umsatzsteuer) bucht Haben als eigenen Personalaufwand und zugleich als Erlös mit Umsatzsteuer.

**Bezahlen** ordnest du im [Bankabgleich](bank-direkt-buchen.md) mit **Direkt buchen** zu:

- „Lohn/Gehalt an Mitarbeiter“,
- „Lohnsteuer-Anmeldung (Zahlung oder Erstattung)“,
- „SV-Beiträge an Krankenkasse oder Minijob-Zentrale“,
- „Einbehalte vom Lohn an Dritte“ für Betriebsrente, Versorgungswerk und Pfändung,
- „Vermögensbildung für Mitarbeiter“ für vermögenswirksame Leistungen.

Die Zuordnung bucht die Verbindlichkeit an Bank. Das geht erst, wenn es eine festgeschriebene Abrechnung gibt; ein Ausgang geht höchstens über den offenen Betrag, ein Eingang höchstens über eine Überzahlung auf dem Konto.

Was offen ist und an den nächsten Zahltagen kommt, zeigt die [Liquiditätsvorschau](liquiditaet.md#liquiditätsvorschau).

**Entsandte:** Nach einem Abkommen oder dem Auslandstätigkeitserlass [freigestellter Lohn](lohn-ausland.md) steht auf dem Konto für Gehälter (4120, SKR04: 6020). Monate, die OpenBuch in einer älteren Version festgeschrieben hat, bleiben auf „Freiwillige soziale Aufwendungen, lohnsteuerfrei“ (4140, SKR04: 6130) und stehen nicht unter **Korrekturen**, denn Lohn, Steuer und Beiträge stimmen. Buche ihren Lohn vor dem Jahresabschluss 2026 um: die Summe mit einer [Buchung von Hand](buchhaltung-manuell.md) im Soll auf 4120 (6020), im Haben auf 4140 (6130). Bei fünf Monaten mit 5.000 € sind das 25.000 €. Andere steuerfreie Zuwendungen auf dem Konto bleiben dort.

**Nebenbuch:** Die Lohnkonten (Aufwand und Verbindlichkeiten) bebucht nur die Lohnabrechnung; eine [manuelle Buchung](buchhaltung-manuell.md) darauf lehnt Haben ab. Die Konten für den Sachbezug bleiben frei bebuchbar.

Ausnahme ist die Eröffnung: Offene Lohnverbindlichkeiten aus der bisherigen Buchhaltung, etwa die Lohnsteuer für Dezember, übernimmst du dort und bezahlst sie im neuen Jahr über die Bank.

**Einzelunternehmen:** Die [EÜR](auswertungen-euer.md) zählt den Lohn bei Zahlung, nicht bei der Abrechnung.

- Was du als Lohn, Lohnsteuer oder SV-Beiträge im Bankabgleich zuordnest, zählt am Tag der Zahlung als „Löhne und Gehälter einschließlich Lohnsteuer und Sozialversicherung“, in der Anlage EÜR in der Zeile „Ausgaben für eigenes Personal“.
- Liegt eine Lohnzahlung zwischen 22. Dezember und 10. Januar, weist die Jahreserklärung darauf hin: Regelmäßig wiederkehrende Ausgaben gehören dann in das Jahr, zu dem sie wirtschaftlich gehören (§ 11 Abs. 2 Satz 2 EStG). Haben ordnet sie nicht selbst um.
- Einen Gesellschafter-Geschäftsführer gibt es im Einzelunternehmen nicht; seine Abrechnung lässt sich dort nicht festschreiben.

Nicht gebucht werden die Beiträge zur Berufsgenossenschaft (jährlich nach Bescheid, als Beleg der Kategorie „Beiträge“ oder von der Steuerberatung auf SKR03 4138 bzw. SKR04 6120).

## Zahlungen vorbereiten

Sobald eine Abrechnung festgeschrieben ist, erzeugst du unter **Personal › Lohn** im abgerechneten Monat eine SEPA-Datei (pain.001) für dein Online-Banking: Konto und Ausführungsdatum wählen, Personen ankreuzen, **SEPA-Datei erzeugen**.

Überwiesen wird die Auszahlung an die IBAN aus den Stammdaten, mit dem Verwendungszweck „Lohn“ samt Monat. Hat sich eine IBAN geändert, seit du die Seite geöffnet hast, entsteht keine Datei: Lad die Seite neu und prüf sie. Bei Beiträgen und Lohnsteuer gilt das auch für den Betrag.

Haben bucht dabei nichts; die Abbuchung ordnest du wie oben im Bankabgleich zu. Die Datei liegt auch unter [Überweisungen](belege-ueberweisen.md#überweisen-sepa-datei) bei den erzeugten Dateien.

Gegen doppeltes Zahlen steht an der Person **Überweisung erzeugt am …**, auch wenn die damalige Abrechnung inzwischen storniert ist; **Alle ohne Hinweis auswählen** lässt sie aus, ebenso Löhne, bei denen erst eine [unklare Zahlung](lohn-korrektur.md#was-noch-zu-zahlen-ist) zu prüfen ist. Gesperrt wird sie nicht: Ob die Bank die Datei ausgeführt hat, weiß Haben nicht. Hat OpenBuch den Lohn dagegen [an die Bank gesendet](ueberweisungen-senden.md) oder ist er unter **Überweisungen** als überwiesen vermerkt, gibt es für den Monat weder eine Datei noch eine Auszahlung aus der Kasse.

Ist für den Monat auf dem Konto der Lohnverbindlichkeiten weniger offen, als seine Abrechnungen ergeben, etwa weil du ohne Datei bezahlt hast, steht das über der Liste. Ist gar nichts mehr offen, steht dort, dass der Lohn des Monats laut Buchhaltung bereits bezahlt ist.

Haben rechnet dabei die ältesten Monate als zuerst bezahlt. Was von früheren Monaten noch offen ist, zählt deshalb mit und kann den Hinweis verdecken.

## Beiträge und Lohnsteuer zahlen

Darunter stehen die Beträge an Krankenkassen, Minijob-Zentrale und Finanzamt zu den Abrechnungen des Monats, nach Fälligkeit. Ankreuzen und **SEPA-Datei erzeugen** wie bei den Löhnen.

| | Betrag | Fällig | Verwendungszweck |
|---|---|---|---|
| Beiträge | laut [Beitragsnachweis](lohn-sv.md#sv-meldeportal): der als abgegeben vermerkte, sonst der aus der Liste | drittletzter Bankarbeitstag des Monats (§ 23 Abs. 1 SGB IV) | deine Betriebsnummer und der Monat |
| Lohnsteuer | laut [Lohnsteuer-Anmeldung](lohn-steueranmeldung.md) | am 10. nach dem Anmeldungszeitraum | deine Steuernummer und der Zeitraum |

- **Bankverbindung:** bei der Kasse unter **Personal › [Krankenkassen](lohn-krankenkassen.md)**, auch für die Minijob-Zentrale; beim Finanzamt unter **Einstellungen › Lohn**.
- **Lastschrift:** Wer abbucht, steht mit „Lastschrift“ da und kommt in keine Datei. Bei einer Kasse gilt das ab dem Tag des Mandats.
- **Ausführungsdatum:** Vorgeschlagen ist der Bankarbeitstag vor der Fälligkeit, denn die Beiträge müssen am Fälligkeitstag angekommen sein.
- **Nicht doppelt zahlen:** Stand ein Betrag schon in einer Datei, sagt das die Zeile. Ist er seitdem gestiegen, etwa weil die Beiträge erst geschätzt waren, überweist die nächste Datei nur den Rest.
- **Guthaben** steht zur Information da; die Kasse verrechnet oder erstattet es.

### Zahlungen an Dritte

Ist eine Abrechnung mit [Betriebsrente, vermögenswirksamen Leistungen](lohn-betriebsrente.md), [Versorgungswerk](lohn-besondere-gruppen.md#versorgungswerk) oder [Pfändung](lohn-pfaendung.md) festgeschrieben, stehen auch diese Beträge in der Liste, je Vertrag und Gläubiger einer, fällig am Zahltag. IBAN und Verwendungszweck kommen vom Vertrag bei der Person; ohne eigenen Zweck nimmt OpenBuch Vertragsnummer oder Aktenzeichen, Name und Monat.

Sinkt der Betrag durch eine [Korrektur](lohn-korrektur.md), nachdem du ihn überwiesen hast, steht der Unterschied dort als **Guthaben**. Bei einer Pfändung [zählt er auf die Forderung](lohn-pfaendung.md#nach-einer-korrektur); sonst forderst du ihn zurück oder verrechnest ihn mit dem Empfänger. Eine Überweisung, die die Bank nicht ausgeführt hat, vermerkst du unter [Überweisungen](ueberweisungen.md#was-die-bank-ausgeführt-hat); dann zählt sie nicht.

Diese Überweisungen und ihre Umsätze sieht im [Bankabgleich](bank-abgleich.md) nur, wer das Recht **Lohn** hat. Die [Liquiditätsvorschau](liquiditaet.md#liquiditätsvorschau) rechnet sie noch nicht ein.

**Zahlungsliste:** Unten an der Karte gibt es alle Zahlungen des Monats als PDF oder CSV, mit Bankverbindung und dem Stand jeder Zahlung.

## Lohn bar auszahlen

Unter ⋯ an der Person trägst du mit **Bar auszahlen** ein, dass du den Lohn aus der Kasse gezahlt hast. Dafür muss die Abrechnung gebucht sein und das Geld in der [Kasse](kasse.md) liegen.

- OpenBuch schreibt die Ausgabe ins Kassenbuch, dort mit dem Monat und ohne Namen, und bucht die Lohnverbindlichkeit an Kasse.
- An der Person steht danach **Quittung**: ein PDF, das die Person unterschreibt. Hebe es bei den Lohnunterlagen auf.
- In eine SEPA-Datei kommt dieser Lohn nicht mehr. Hast du dich vertan, stornierst du die Zeile im Kassenbuch; danach ist der Lohn wieder offen.
- Stornierst du die Abrechnung nach der Barzahlung, zählt das gezahlte Geld bei der neuen Abrechnung mit: Bar und per Datei gibt es nur noch den Rest.
- Mehr, als laut Buchhaltung an Lohn offen ist, zahlt OpenBuch nicht aus, weder bar noch per Datei.
