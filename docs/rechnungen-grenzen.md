---
title: "Was Haben bei Rechnungen nicht kann"
description: >-
  Die Grenzen beim Rechnungsschreiben: Steuersätze, EU-Verkäufe, Skonto, Kaution, Positionen, Versandwege, Anhänge und fremde Rechnungen.
---

# Grenzen bei Rechnungen

Vor dem Start gut zu wissen: Das geht bei [Rechnungen](rechnungen.md) nicht oder nur eingeschränkt.

## Steuer und Ausland

- **Steuersätze:** Nur 19 %, 7 % und 0 %. Fremdwährung mit den Einschränkungen unter [Rechnungen in Fremdwährung](rechnungen-ausland.md#rechnungen-in-fremdwährung).
- **Innergemeinschaftliche Lieferungen** nur an Kunden mit USt-IdNr. Nicht unterstützt: Lieferungen an Abnehmer ohne USt-IdNr. und neue Fahrzeuge (Kz 44, 49), Dreiecksgeschäfte (§ 25b UStG), Lieferungen in ein Konsignationslager (§ 6b UStG) und das innergemeinschaftliche Verbringen eigener Ware.
- **Privatkunden in anderen EU-Ländern:** Haben zählt die [Schwelle von 10.000 €](rechnungen-eu-privatkunden.md), rechnet aber keine ausländischen Steuersätze aus und erstellt keine Erklärung für den One-Stop-Shop.
- **Getrennte Rechnungen:** Digitales oder Ware, Live-Angebote und andere Dienstleistungen gehen auf getrennte Rechnungen. Ware nach Nordirland zählt nicht mit.
- **Ausfuhr:** Für Ausfuhrlieferungen verwendet Haben die Kundenanschrift einschließlich erkannter oder bestätigter [Sondergebiete](umsatzsteuer-sondergebiete.md). Den Ausfuhrnachweis führst du selbst.
- **Bauleistung** (§ 13b UStG): Abschlags- und Schlussrechnung eines Auftrags brauchen dieselbe Umsatzsteuer. War der Kunde bei der Anzahlung noch kein Bauunternehmer, bei der Schlussrechnung aber schon, [klärst du das mit der Steuerberatung](rechnungen-bau.md#grenzen).

## Inhalt der Rechnung

- **Skonto** nur vom ganzen Rechnungsbetrag, höchstens drei Stufen, nur in Euro.
- **Zuschläge** auf Belegebene gibt es nicht; Abschläge auf Belegebene nur als [Gesamtrabatt](rechnungen-gliederung.md#rabatte).
- **[Kautionen](rechnungen-positionen.md#kaution):** Nur in normalen Rechnungen in Euro. Rückzahlung und Schaden buchst du als [sonstigen Posten](sonstige-posten.md#kaution-mit-schaden).
- **Positionen:** Höchstens 300 je Rechnung.
- **Referenznummern:** Je Art eine [Referenznummer](rechnungen-angaben.md#referenznummern) für die ganze Rechnung, keine je Position.
- **Wiederkehrende Rechnungen** ohne Lieferanschrift und Rabatte.
- **Leistungsnachweis:** Das Rechnungsdatum ersetzt ihn nicht, auch wenn bar bei der Leistung bezahlt und die Rechnung später ausgestellt wurde: Trag den Leistungstag vor dem Festschreiben ein (siehe [Vorauszahlung](rechnungen-abschlaege.md#vorauszahlung-auf-normale-rechnungen)).

## Versand und Anhänge

- **Versandwege:** Rechnungen gehen per E-Mail über deinen SMTP-Zugang, ein [verbundenes Google- oder Microsoft-Konto](einrichtung-email-konto.md) oder über [Microsoft 365](einrichtung-email-microsoft.md#e-mail-über-microsoft-365), nicht über Peppol und nicht von selbst an die Portale öffentlicher Auftraggeber; [an Behörden](rechnungen-versenden.md#an-behörden) reichst du sie dort selbst ein. Über Microsoft 365 gehen Anhänge nur bis 2,5 MB zusammen.
- **Anhänge** nur als PDF, PNG, JPEG, CSV, `.xlsx` und `.ods`, bis 20 MB je Datei und zehn je Rechnung. Viele Mailserver nehmen Mails ab etwa 25 MB nicht mehr an.
- **Anhänge einer Vorlage** hängst du nur in Haben an, nicht über die REST-API, und in die E-Rechnung kommen sie nur, wenn du das am Entwurf einschaltest.

Eine Auswahl der Anhänge gibt es nur im Formular:

- Wiederkehrende Rechnungen nehmen am Termin alle mit, die [REST-API](api-festschreiben.md#festschreiben-und-versenden) alle oder keinen.
- Bei der [gemeinsamen Freigabe](rechnungen-freigeben.md) mit Versand bleiben Entwürfe mit Anhängen liegen.
- Mahnungen gehen ohne die Anhänge der Rechnung.

## Fremde Rechnungen

- Vom Fremdsystem zu einer übernommenen Rechnung nur Stornos und Korrekturen mit E-Rechnung, die mindern; nach einer Korrektur kein Storno aus dem Fremdsystem.
- Zu einer Rechnung vor dem Start nur Minderungen mit E-Rechnung; war sie im alten Programm nur teilweise bezahlt, kennt Haben die Überzahlung nicht: Kläre die Minderung mit der Steuerberatung.
