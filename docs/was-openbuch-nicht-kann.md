---
title: "Was OpenBuch nicht selbst kann"
description: >-
  Funktionen, die eine Zulassung, eine Lizenz oder einen Vertrag brauchen, der Grund und der beste Weg, den OpenBuch
  stattdessen bietet.
---

# Was OpenBuch nicht selbst kann

Einiges darf eine freie Software zum Selbst-Betreiben nicht: Es braucht eine Zulassung, eine Lizenz oder einen Vertrag mit dem Anbieter. Hier steht, was das ist, warum, und wie du trotzdem ans Ziel kommst. Alles andere steht unter [Funktionen](funktionen.md).

## Finanzamt

| Nicht selbst | Warum | Stattdessen |
| --- | --- | --- |
| Direkt an ELSTER senden, ohne eigene Hersteller-ID | Die Finanzverwaltung gibt jedem Hersteller eine eigene Nummer; die Bibliothek ERiC dürfen wir nicht mitliefern | [Hersteller-ID selbst beantragen](einrichtung-elster.md), oder in [Mein ELSTER](elster-abgabe.md) abgeben: mit Datei, Browser-Erweiterung oder [Ausfüllliste](jahreserklaerung-gmbh.md) für jede Erklärung |
| Zusammenfassende Meldung senden, ohne Hersteller-ID | wie oben | [Datei für den Import](umsatzsteuer-zm.md) in Mein ELSTER |
| E-Bilanz senden, ohne Hersteller-ID | wie oben; Mein ELSTER hat dafür kein Formular | [XBRL-Datei](gmbh-abschluss-ebilanz.md) für die Kanzlei oder ein Programm, das E-Bilanzen übermittelt |
| Mitarbeiter bei den ELStAM an- und abmelden und Steuermerkmale abrufen, ohne Hersteller-ID | wie oben | [Werte zum Eintragen](lohn-elstam.md) in Mein ELSTER und ein Vermerk, was wann gemeldet und abgefragt ist |
| Lohnsteuerbescheinigung senden, ohne Hersteller-ID | wie oben | [Werte aller Zeilen](lohn-bescheinigung.md) für das Formular in Mein ELSTER, mit Vermerk und Ausdruck für die Person |
| Bescheide abholen, ohne Hersteller-ID | wie oben | Im Postfach von Mein ELSTER lesen und die [Bescheide](finanzamt.md) in OpenBuch eintragen |

## Lohn

| Nicht selbst | Warum | Stattdessen |
| --- | --- | --- |
| Meldungen und Beitragsnachweise an die Krankenkassen, Erstattung bei Krankheit und Mutterschaft, A1 | Nur Programme mit Systemprüfung der ITSG (§ 95b SGB IV) | [Ausfüllliste für das SV-Meldeportal](lohn-sv.md) mit Vermerk, was gemeldet ist |
| Krankmeldung abrufen (eAU), Verdienst- und Arbeitsbescheinigung | wie oben | [Ablauf mit allen Angaben](lohn-krankmeldung.md) zum Eintragen im Portal |
| Daten zur Betriebsprüfung der Rentenversicherung (euBP) | wie oben (§ 28p Abs. 6a SGB IV) | [Lohnbüro](lohnbuero.md) oder ein geprüftes Entgeltprogramm |

## Bank und Geld

| Nicht selbst | Warum | Stattdessen |
| --- | --- | --- |
| Geschäftskonto, Karten, Einzahlungen, Kredite | Erlaubnis der BaFin (KWG, ZAG) | Deine Bank: OpenBuch [liest die Umsätze](bank-verbinden.md) und [sendet Überweisungen](ueberweisungen-senden.md) in deinem Auftrag |
| Kontoabruf über FinTS, bis OpenBuch seine Nummer hat | Die Deutsche Kreditwirtschaft registriert jedes Programm einzeln, die [Nummer ist beantragt](installation-fints.md#registrierungsnummer) | Enable Banking, Vivid oder [Auszüge als Datei](bank-import.md); nur für einen eigenen Build eine [eigene Nummer](installation-fints.md#eigene-nummer) |
| Überweisungen für andere auslösen | Zahlungsauslösedienst (§ 10 ZAG) | Senden nur für das eigene Unternehmen, sonst die [SEPA-Datei](ueberweisungen.md) |
| Lastschriften ohne Vertrag einziehen | Den Einzug erlaubt deine Bank, die Gläubiger-ID vergibt die Bundesbank | [So bekommst du beides](rechnungen-lastschrift.md#was-du-vorher-brauchst), OpenBuch erzeugt die Datei |
| Kartenzahlung und Onlinezahlung selbst abwickeln | Zahlungsdienst mit Erlaubnis | [Stripe, Mollie oder PayPal](kundenportal-bezahlen.md) im Kundenportal |
| Überweisung zurückrufen, Lastschrift zurückgeben, Karte reklamieren | Das kann nur die Bank | [Fertiges Schreiben](bank-klaeren.md) aus dem Umsatz, mit Frist |
| Bestätigung der Bank über eine Zahlung oder den Kontostand | Aussteller ist die Bank | [Eigener Zahlungsnachweis](bank-klaeren.md) und die [Kontoauszüge](bank-kontoauszuege.md) |

## Kasse

| Nicht selbst | Warum | Stattdessen |
| --- | --- | --- |
| Ladenkasse ohne eigene TSE | Jeder Verkauf muss durch eine zertifizierte Sicherheitseinrichtung (TSE, § 146a AO). Das Kassenprogramm braucht kein Zertifikat, und OpenBuch hat auch keins | Die [Ladenkasse](ladenkasse-einrichten.md) mit deiner TSE von fiskaly oder Epson. Was sie ablehnt, steht [dort](ladenkasse-einrichten.md#was-die-kasse-nicht-kann); dafür nimm eine Registrierkasse, OpenBuch [liest ihre Tagesabschlüsse](kasse-registrierkasse.md) |
| Kasse beim Finanzamt melden | Mitteilung nur elektronisch (§ 146a Abs. 4 AO), OpenBuch sendet sie nicht | Alle Angaben zum Kopieren in Mein ELSTER, für die [Ladenkasse](ladenkasse-einrichten.md#kasse-beim-finanzamt-melden) und aus dem Export einer [Registrierkasse](kasse-registrierkasse.md#kasse-beim-finanzamt-melden) |

## Kanzlei, Behörden und Register

| Nicht selbst | Warum | Stattdessen |
| --- | --- | --- |
| Belege und Buchungen ohne eigene App direkt an DATEV geben | Die Schnittstelle ist öffentlich beschrieben und in OpenBuch [gebaut](datev-direkt.md). Mit echten Daten lässt DATEV aber nur geprüfte Apps zu, und OpenBuch hat noch keine Freigabe | Client-ID einer eigenen freigegebenen App eintragen; sonst Belege [von selbst per E-Mail](kanzlei-belegversand.md) an die Upload-Adresse, [Buchungsstapel mit Belegbildern](exporte-datev-belegbilder.md), oder ein [Zugang für die Kanzlei](steuerberatung.md) |
| Belege und Buchungen direkt in ADDISON oder Agenda legen | Beide beschreiben ihre Schnittstelle nicht öffentlich | [Buchungsstapel und Belegbilder](kanzlei-belegversand.md#als-paket-einmal-im-monat) als Datei, oder ein [Zugang für die Kanzlei](steuerberatung.md) |
| Rechnungen über Peppol oder direkt in ein Behördenportal | Zugelassener Zugangspunkt, Konto des Absenders | [XRechnung hochladen oder per E-Mail](rechnungen-versenden.md#an-behörden) an die Plattform |
| Jahresabschluss beim Unternehmensregister einreichen | Schema und Zugang gibt der Verlag nur einzeln frei | [PDF und Werte](gmbh-abschluss-hinterlegung.md) zum Hochladen oder Eintragen |
| Meldung zum One-Stop-Shop senden | Das BZSt nimmt sie nur in seinem Portal an | [Datei für den Import](one-stop-shop.md) je Quartal, oder die Zeilen zum Abschreiben |

## Noch nicht mit echten Konten erprobt

Diese Anbindungen sind nach der Beschreibung des Anbieters gebaut und gegen nachgestellte Server getestet. Mit einem echten Konto lief noch keine davon, außer es steht dabei. Rechne beim ersten Mal mit Fehlern.

| Anbindung | Fang so an |
| --- | --- |
| [Webshops](webshops.md): WooCommerce, Shopify, Shopware 6, ePages | Bei **Bestellungen ab** mit gestern anfangen und die ersten Rechnungen mit dem Shop vergleichen. OpenBuch liest nur, im Shop ändert es nichts |
| [Belegordner](belegordner.md) in OneDrive, Google Drive, Dropbox und Nextcloud | Mit einem eigenen Ordner und zwei Dateien. OpenBuch verschiebt sie, gelöscht wird nichts |
| [Amazon Business](amazon-business.md) | Die ersten Belege mit der Bestellübersicht bei Amazon vergleichen |
| [Direkt an DATEV übertragen](datev-direkt.md) | In der Testumgebung, dann mit einem kleinen Monat. Lass die Kanzlei nachsehen, ob Buchungen und Bilder da sind, bevor du den nächsten sendest |
| [Überweisungen an die Bank senden](ueberweisungen-senden.md) | Eine Überweisung mit kleinem Betrag auf ein eigenes Konto. Die [SEPA-Datei](ueberweisungen.md) geht ohne diese Anbindung |
| [Mollie, SumUp, GoCardless](bank-mollie-sumup-gocardless.md), [Klarna](bank-klarna.md) und [Qonto](bank-qonto.md) | Nach dem ersten Abruf Summe und Stand mit dem Anbieter vergleichen |
| [Pleo](bank-firmenkarten.md) | Mit der letzten Woche anfangen und jede Buchung einzeln mit der Pleo-App vergleichen, bevor du sie übernimmst. Der Saldo stimmt am Anfang auch dann, wenn eine verkehrt herum steht; [Schritt für Schritt](bank-firmenkarten.md#der-erste-abruf) |
| [Pliant](bank-firmenkarten.md#pliant) | Mit der letzten Woche anfangen und die Umsätze einzeln mit Pliant vergleichen, vor allem eine bezahlte Abrechnung, eine Erstattung und einen Kauf in anderer Währung. Erst wenn sie stimmen, buchen und weiter zurückgehen; [Schritt für Schritt](bank-firmenkarten.md#der-erste-abruf) |
| [CAMT.052](bank-import.md#camt052-bericht-über-den-laufenden-tag) von Holvi | Erst einen Tag importieren, Umsätze und Kontostand mit Holvi vergleichen. Den Import kannst du [zurücknehmen](bank-abgleich.md#import-zurücknehmen) |
| [Ladenkasse](ladenkasse-einrichten.md) mit einem echten Vertrag bei fiskaly, einer TSE von Epson oder Kartengeräten von SumUp und Stripe. Nur mit einem Testkonto von fiskaly lief sie schon, am 02.01.2027 | Zuerst eine Testkasse. Danach mit der echten TSE einen Artikel verkaufen, stornieren, abschließen und den Export mit der Steuerberatung ansehen |
| [Online bezahlen](kundenportal-bezahlen.md) im Kundenportal | Eine eigene Rechnung über einen kleinen Betrag bezahlen und ansehen, ob die Zahlung gebucht wird. Testschlüssel nimmt OpenBuch nicht an |
| [Umzug aus Lexware Office](lexoffice-api.md) über die API | Kündige erst, wenn der Abgleich für jedes Jahr aufgeht |
| [ELStAM](lohn-elstam.md) und [Lohnsteuerbescheinigung](lohn-bescheinigung.md) direkt über ERiC | Die erste Meldung als Testübermittlung, danach das Protokoll in Mein ELSTER lesen |
| [Zusammenfassende Meldung als Datei](umsatzsteuer-zm.md) und [Kassenabschlüsse nach DSFinV-K](kasse-registrierkasse.md) | Nach dem Import die Summen mit der Meldung oder der Kasse vergleichen |

Beim Umzug aus [sevDesk](sevdesk.md), [FastBill](fastbill.md), [MOCO](moco.md) und [Accountable](accountable.md) steht auf der jeweiligen Seite, was an echten Daten geprüft ist.

## Prüfsiegel

OpenBuch trägt kein Testat eines Wirtschaftsprüfers (IDW PS 880) und wirbt mit keinem. Das Finanzamt verlangt auch keins: Es stellt [keine Bescheinigungen über Software aus](https://www.lfst.bayern.de/fileadmin/RESSOURCEN/INFORMATIONEN/Steuerinfos/Weitere_Themen/Aussenpruefung/2019-11-28-GoBD-1.pdf), und Testate Dritter binden es nicht (GoBD, Rz. 179 bis 181). Was bei einer Prüfung zählt, bekommst du aus OpenBuch: die [Verfahrensdokumentation](verfahrensdokumentation.md) für deinen Betrieb, [Hash-Kette und Siegel](buchhaltung-siegel.md) zum Nachrechnen und den [Export für die Betriebsprüfung](exporte-jahresarchiv.md).

## Ohne Ersatz

- **Beratung:** OpenBuch rechnet und bucht, ersetzt aber keine Steuerberatung und keine Rechtsberatung. Zugelassene Kanzleien stehen im [amtlichen Steuerberaterverzeichnis](https://steuerberaterverzeichnis.berufs-org.de/).
- **Versicherung, Finanzierung, Betrugsschutz am Konto:** Das bieten Banken und Versicherer. OpenBuch vermittelt nichts und bekommt für keinen Hinweis Geld.
- **Hosting durch uns:** OpenBuch läuft bei dir. Wie das ohne eigenen Server geht, steht unter [Gehostet](gehostet.md).

Eine Zulassung ändert das nur für den, der sie hat. Kommt eine dazu, steht es in der [Roadmap](roadmap.md#nicht-machbar-ohne-zertifizierung-oder-lizenz).

[Zurück zur Übersicht](ueberblick.md)
