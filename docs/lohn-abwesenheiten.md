---
title: "Abwesenheiten: Krankheit, Lohnfortzahlung und Urlaubskonto"
description: >-
  Urlaub, Krankheit und Elternzeit eintragen, sechs Wochen Lohnfortzahlung zählen lassen, das Urlaubskonto
  führen und Resturlaub beim Austritt auszahlen.
---

# Abwesenheiten und Urlaub

Unter **Lohn › Abwesenheiten** siehst du den Monat aller Beschäftigten und trägst ein, wer fehlt. Ein Klick auf den Namen zeigt die Einträge, das Urlaubskonto und das ganze Jahr der Person.

| Eintrag | Lohn |
| --- | --- |
| Urlaub, bezahlt frei, Beschäftigungsverbot | läuft weiter |
| Krank | läuft bis zu sechs Wochen weiter, danach nicht mehr |
| Krank ohne Lohnfortzahlung, Kind krank ohne Lohn, Mutterschutz | fällt weg, die Krankenkasse zahlt |
| Elternzeit | fällt weg, außer solange die Person in Teilzeit arbeitet |
| Unbezahlt frei | fällt weg |

Fällt der Lohn weg, steht der Zeitraum als Anlass im [SV-Meldeportal](lohn-sv.md). Gehalt, Sozialversicherungstage und Meldungen folgen daraus, Entwürfe rechnet OpenBuch gleich neu. Ist ein Monat schon festgeschrieben, nennt die Seite ihn; die Änderung kommt mit einer [Korrektur](lohn-korrektur.md).

Schutzfristen, den Zuschuss zum Mutterschaftsgeld, Teilzeit in der Elternzeit und was die Krankenkasse dir zurückzahlt, erklärt [Mutterschutz und Erstattungen](lohn-erstattung.md).

Einen Monat ganz ohne Lohn vermerkst du zusätzlich bei der Person als [ruhend](lohn-mitarbeiter.md). Für den [Beitragsnachweis](lohn-krankenkassen.md#beitragsnachweis-vor-der-abrechnung) zählt er auch ohne den Vermerk als Monat ohne Beiträge.

## Krankheit

Trag den ersten Tag ein, an dem die Person ganz fehlt. Ohne letzten Tag gilt sie als weiter krank. OpenBuch zählt 42 Kalendertage (§ 3 EFZG):

- **Dieselbe Krankheit** noch einmal: Die Tage zählen zusammen. Neu beginnen sie nach sechs Monaten ohne diese Krankheit oder zwölf Monate nach ihrem ersten Beginn. Wähl dafür die frühere Krankheit aus. Ob es dieselbe ist, beantwortet die Krankenkasse; eine Diagnose trägst du nie ein.
- **Eine andere Krankheit** hat eigene sechs Wochen. Beginnt sie, solange die erste noch dauert oder am Tag danach, bleibt es bei den ersten sechs Wochen. Hat die Person dazwischen gearbeitet oder hätte sie es gekonnt, lass einen Tag Abstand. Kommt eine der beiden später wieder, zählen nur ihre eigenen Tage.
- **Neu im Betrieb:** In den ersten vier Wochen zahlt die Krankenkasse. Diese Tage verbrauchen die sechs Wochen nicht.
- **Austritt:** Mit der Beschäftigung enden Abwesenheiten, Lohnfortzahlung und Meldeanlässe; änderst du den Tag, folgen sie. Hast du wegen der Krankheit gekündigt, zahlst du bis zum Ende der sechs Wochen weiter (§ 8 EFZG).

Zwei Wochen vor dem Ende der Lohnfortzahlung steht die Person unter **Zu erledigen**, damit du die [Verdienstbescheinigung](lohn-krankmeldung.md#verdienstbescheinigung) für die Krankenkasse vorbereitest. Wann du die [Krankmeldung abfragst](lohn-krankmeldung.md#krankmeldung-abfragen), steht dort ebenso.

Für Gesellschafter-Geschäftsführer gelten die sechs Wochen nicht; dort kürzt OpenBuch nichts.

## Stundenlohn

Mit Stundenlohn zahlst du auch ausgefallene Stunden: an Feiertagen, im Urlaub und bei Krankheit. OpenBuch rechnet sie aus der Arbeitszeit je Wochentag und zeigt sie am Monat. **Stunden übernehmen** trägt sie als eigene [Bezüge](lohn-bezuege.md) ein, zum normalen Stundenlohn.

Zuschläge für Nacht, Sonntag und Feiertag laufen auch ohne Arbeit weiter; OpenBuch schlägt sie als [eigenen Bezug](lohn-bezuege.md#zuschläge-ohne-arbeit) vor, ebenso beim Gehalt. Schwankende Zulagen gehören in den Durchschnitt der letzten 13 Wochen (§ 11 BUrlG); dafür änderst du den Satz am Bezug. Bei wechselnden Arbeitstagen prüfst du die Stunden mit dem Dienstplan.

## Urlaubskonto

Den Anspruch nimmt OpenBuch aus den Stammdaten, ohne Angabe den gesetzlichen Mindesturlaub: viermal die Arbeitstage je Woche.

- **Eintritt oder Austritt im Jahr:** ein Zwölftel je vollem Monat. Weniger als der gesetzliche Urlaub wird es nicht, wenn die Person sechs Monate da ist und nicht vor Juli geht (§§ 4 und 5 BUrlG).
- **Teilzeit:** Ändern sich Arbeitstage oder Urlaubstage im Jahr, zählt jeder Monat mit seinem Wert.
- **Genommen** sind Arbeitstage ohne Feiertage. Wer im Urlaub mit Attest krank ist, bekommt die Tage zurück.
- **Resturlaub** aus der Zeit vor OpenBuch trägst du einmal ein, oder er kommt mit dem [Umstieg](lohn-umstieg.md). Der eingetragene Rest ersetzt den gerechneten.

Ist etwas anders vereinbart, trägst du eine Korrektur mit Grund ein, etwa Zusatzurlaub bei Schwerbehinderung. Für volle Monate in Elternzeit schlägt OpenBuch die erlaubte Kürzung vor.

Der Stand am Monatsende steht auf der Entgeltabrechnung, sobald jemand das Konto führt.

### Wann Urlaub verfällt

Resturlaub verfällt am 31. März des nächsten Jahres, aber nur, wenn die Firma die Person im Urlaubsjahr aufgefordert hat, ihn zu nehmen, und vor dem Verfall gewarnt hat (BAG 9 AZR 423/16). **Hinweisen** gibt dir den Text dafür; danach vermerkst du den Tag. Ohne Hinweis kommt der Rest zum Anspruch des nächsten Jahres dazu.

Wer am Stichtag krank ist, behält den Rest bis 15 Monate nach dem Ende des Urlaubsjahrs. Während Mutterschutz und Elternzeit verfällt nichts: Der Rest gilt danach noch im laufenden und im nächsten Jahr (§ 24 MuSchG, § 17 Abs. 2 BEEG). Einen späteren Stichtag oder gar keinen wählst du unter **Einstellungen › Lohn**.

### Beim Austritt auszahlen

Steht der Austritt in den Stammdaten und ist noch Urlaub übrig, zeigt das Konto die Tage. **Auszahlen** schlägt den Betrag vor, auch noch [nach dem Jahreswechsel](lohn-abrechnung.md#nach-dem-austritt), und trägt ihn als Einmalzahlung ein (§ 7 Abs. 4 BUrlG). Löschst du den Bezug, stehen die Tage wieder auf dem Konto.

## Feiertage

OpenBuch kennt die Feiertage deines Bundeslands. Gilt in deiner Gemeinde einer, der nicht im ganzen Land gilt, wählst du ihn unter **Einstellungen › Lohn**: Mariä Himmelfahrt in Bayern, Fronleichnam in Teilen von Sachsen und Thüringen, das Augsburger Friedensfest.

## Was OpenBuch nicht rechnet

- die Lohnfortzahlung nach dem Austritt, wenn du wegen der Krankheit gekündigt hast (§ 8 EFZG),
- die Quarantäne nach dem Infektionsschutzgesetz,
- den Durchschnitt aus wechselnden Zulagen und Provisionen für Urlaub und Krankheit.
