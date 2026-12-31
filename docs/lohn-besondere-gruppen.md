---
title: "Auszubildende, Studierende, Rentner und Geschäftsführung"
description: >-
  Beiträge und Schlüssel für Ausbildung, duales Studium, Praktikum, Werkstudenten, Schüler, Rentner, Versorgungswerk und
  Geschäftsführung ohne Beteiligung, dazu die Aktivrente.
---

# Besondere Gruppen

Nicht jeder zahlt in alle Zweige der Sozialversicherung ein. Du wählst die Gruppe bei der Person unter **Art der Beschäftigung** und die Rente unter **Meldedaten der Sozialversicherung**. Personengruppe, Beitragsgruppen, Beiträge und Umlagen folgen daraus.

## Ausbildung, Studium und Schule

| Auswahl | Schlüssel | Was gilt |
| --- | --- | --- |
| Auszubildende | 102, 1111 | Alle Zweige, nie Minijob oder Midijob. Auch ein duales Studium mit Ausbildungsvertrag |
| Duales Studium, praxisintegriert | 102, 1111 | Ohne Ausbildungsvertrag. Wie Auszubildende, aber ohne Umlagen U1 und U2 |
| Vorgeschriebenes Vor- oder Nachpraktikum | 105, 1111 | Wie Auszubildende |
| Vorgeschriebenes Praktikum im Studium | 190, 0000 | Keine Beiträge, egal wie viel Lohn; nur Umlagen |
| Werkstudent | 106, 0100 | Nur Rentenversicherung, auch im Übergangsbereich |
| Schüler einer allgemeinbildenden Schule | 101, 1101 | Ohne Arbeitslosenversicherung |

- **Bis 325 € im Monat** trägt der Betrieb in der Ausbildung alle Beiträge allein, mit Personengruppe 121. Führt eine Einmalzahlung darüber, teilen sich beide den Teil über 325 € (§ 20 Abs. 3 SGB IV).
- **Werkstudent** ist, wer in der Vorlesungszeit höchstens 20 Stunden in der Woche arbeitet, alle Jobs zusammen. OpenBuch erinnert daran an jeder Abrechnung, prüfen musst du es. Bis zur Minijob-Grenze wählst du **Minijob**.
- **Ein freiwilliges Praktikum** ist ein Minijob oder eine gewöhnliche Beschäftigung.
- **Den Mindestlohn** prüft OpenBuch in der Ausbildung und bei vorgeschriebenen Praktika nicht (§ 22 MiLoG), ebenso bei Schülern unter 18.

## Rente

Unter **Rente** steht, was die Person bezieht. Nach der Regelaltersgrenze braucht die Abrechnung diese Angabe, auch wenn es keine Rente gibt.

| Rente | Vor der Regelaltersgrenze | Danach |
| --- | --- | --- |
| Volle Altersrente | 120, 3111 | 119, 3321 |
| Volle Altersrente, zahlt weiter ein | 120, 3111 | 120, 3121 |
| Teilrente bis zwei Drittel, andere oder keine Rente | 101, 1111 | 101, 1121 |
| Teilrente über zwei Dritteln, ab 2027 | 101, 3111 | 101, 3121 |
| Altersrente aus einem Versorgungswerk | 119, 1311 | 119, 1321 |
| Volle Erwerbsminderung | 101, 3101 | 101, 3121 |

Steht an zweiter oder dritter Stelle eine 3 oder 2, zahlt nur der Betrieb. Eine 3 an erster Stelle ist der ermäßigte Beitrag zur Krankenversicherung, denn es gibt kein Krankengeld.

Will die Person trotz voller Altersrente weiter Beiträge zahlen, verzichtet sie dir gegenüber schriftlich auf die Versicherungsfreiheit (§ 5 Abs. 4 SGB VI). Trag dann den ersten Monat ein, in dem das gilt.

Im [Minijob](lohn-minijob.md) zahlt ein Vollrentner nach der Regelaltersgrenze keinen eigenen Beitrag zur Rentenversicherung, auch ohne Antrag auf Befreiung.

## Aktivrente

Ab dem Monat nach der Regelaltersgrenze sind bis zu 2.000 € Lohn im Monat steuerfrei (§ 3 Nr. 21 EStG), mit oder ohne Rente. OpenBuch rechnet das ohne Antrag; Beiträge fallen aus dem ganzen Lohn an.

- **Steuerklasse VI:** Hier braucht es die Bestätigung, dass kein anderer Arbeitgeber die Aktivrente berücksichtigt. Setz dafür den Haken bei den Steuermerkmalen.
- **Eintritt mitten im Monat:** Steuerfrei ist nur der Teil für die Tage der Beschäftigung, mit der Bestätigung der volle Betrag.
- **Nicht dabei** sind Minijobs, pauschal besteuerter Lohn und Abfindungen. Ein nicht genutzter Rest geht nicht in den nächsten Monat.
- **Einmalzahlungen im Jahr der Regelaltersgrenze** versteuert OpenBuch ganz. Den steuerfreien Teil bekommt die Person mit der Steuererklärung.

Abrechnung, Lohnkonto und [Lohnsteuerbescheinigung](lohn-bescheinigung.md) nennen den Betrag für sich. Auf der Bescheinigung stehen die Beiträge nur im Verhältnis des steuerpflichtigen Lohns.

## Versorgungswerk

Ärzte, Apotheker, Architekten, Anwälte und andere sind oft Mitglied eines Versorgungswerks und dafür von der Rentenversicherung befreit. Setz bei der Person den Haken und trag Name und Mitgliedsnummer ein.

- **Zuschuss:** Der Betrieb zahlt so viel, wie er sonst an die Rentenversicherung gezahlt hätte (§ 172a SGB VI).
- **Überweisung:** Entweder überweist der Betrieb den ganzen Beitrag; dann geht der Anteil der Person nach dem Netto ab, und die Zahlung steht unter [Zahlungen an Dritte](lohn-buchung.md#zahlungen-an-dritte). Oder die Person bekommt den Zuschuss mit dem Lohn und zahlt selbst.
- **Meldungen an das Versorgungswerk** macht OpenBuch nicht.

## Geschäftsführung ohne Beteiligung

Wer eine GmbH oder UG führt, ohne an ihr beteiligt zu sein, ist angestellt und sozialversicherungspflichtig. Wähl **Geschäftsführung ohne Beteiligung**: Die Umlage U1 entfällt, und das Gehalt steht auf dem Konto „Geschäftsführergehälter“ (SKR03 4127, SKR04 6027). Beteiligte Geschäftsführer sind meist [Gesellschafter-Geschäftsführer](lohn-mitarbeiter.md#gesellschafter-geschäftsführer).

## Was OpenBuch nicht rechnet

- Ausbildung oder Praktikum ohne Vergütung oder mit weniger als 50 € im Monat,
- Auszubildende mit privater oder freiwilliger Krankenversicherung,
- Ausbildung, Studium oder Schule neben einer eigenen Rente oder nach der Regelaltersgrenze,
- eine Pfändung neben Beiträgen zu einem Versorgungswerk, außer mit einem [festen Betrag](lohn-pfaendung.md#was-openbuch-nicht-rechnet).

In diesen Fällen sagt die Abrechnung, woran es liegt. Lass die Person dann extern abrechnen, ebenso pensionierte Beamte: Für ihre Pension gibt es keine Auswahl.
