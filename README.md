<div align="center">

# OpenBuch

**Buchhaltung, Rechnungen und Steuern für kleine Unternehmen in Deutschland. Open Source, auf deinem eigenen Rechner.**

![Status: Beta](https://img.shields.io/badge/Status-Beta-orange)
[![Lizenz: AGPL-3.0](https://img.shields.io/badge/Lizenz-AGPL--3.0-blue)](LICENSE)

[Installieren](#installieren) · [Funktionen](#funktionen) · [Was nicht geht](#was-nicht-geht-und-warum) · [Dokumentation](docs/ueberblick.md) · [English](#english)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/openbuch-uebersicht-dunkel.png">
  <img src="docs/openbuch-uebersicht.png" alt="Übersicht in OpenBuch: die nächsten Aufgaben, offene Forderungen und Verbindlichkeiten, Umsatz und Umsatzsteuer" width="900">
</picture>

</div>

**OpenBuch basiert auf [Haben by Tristan Teufel](https://github.com/Speicherstadt/haben).** Der größte Teil dieses Programms ist die Arbeit von Tristan Teufel und den Mitwirkenden an Haben. OpenBuch ist eine eigenständige Fassung davon und übernimmt Haben laufend.

## Für wen

Für Freiberufler, Selbstständige und Kleinunternehmer mit Einnahmenüberschussrechnung und für kleine Gesellschaften mit Bilanz: GmbH, UG, GbR, OHG, KG, Genossenschaft und Limited. Ist- oder Soll-Versteuerung, Kontenrahmen SKR03 oder SKR04, eine oder mehrere Firmen in einer Installation. Es gibt kein Abo; die Daten liegen bei dir und gehen nur an Dienste, die du selbst einschaltest.

> [!WARNING]
> **Beta.** OpenBuch ist jung und ändert sich schnell. Eine Steuerberatung hat es nicht geprüft, ein Testat zur GoBD gibt es nicht. Prüf jede Meldung ans Finanzamt, bevor du sie abschickst, und mach Backups. OpenBuch ersetzt keine Steuerberatung.

## Installieren

Auf einem Linux-Server oder einem Mac mit Docker:

```sh
curl -fsSL https://raw.githubusercontent.com/codextde/openbuch/main/deploy/einrichten.sh | sh
```

Der Befehl fragt nur, wo OpenBuch laufen soll: unter deiner Domain, nur in deinem Netz oder nur auf diesem Rechner. Am Ende zeigt er einen Link, unter dem du dein Konto anlegst.

Aktualisieren geht mit `./openbuch.sh update`: Backup, neue Version, Prüfung, und wenn sie nicht startet, von selbst zurück. Alles dazu steht im [Schnellstart](docs/schnellstart.md).

Andere Wege: [Docker Compose und Podman](docs/installation.md), [Synology](docs/synology.md), [TrueNAS](docs/truenas.md), [Unraid](docs/unraid.md), [Coolify](docs/coolify.md), [Plesk](docs/plesk.md), [Kubernetes](docs/kubernetes.md).

## Funktionen

| Bereich | Was geht |
| --- | --- |
| [Rechnungen](docs/rechnungen.md) | Editor mit Vorschau, E-Rechnung als ZUGFeRD und XRechnung, Storno, Abschlags-, Schluss- und wiederkehrende Rechnungen, Raten, Mahnungen mit Verzugszins, Versand per E-Mail, [eigene Vorlagen](docs/belegvorlagen.md) |
| [Bau](docs/rechnungen-bau.md) | Abschläge ohne Umsatzsteuer nach § 13b, Abrechnung nach Auftrag, Sicherheitseinbehalt, Freistellungsbescheinigung |
| [Angebote](docs/angebote.md) | Optionale Positionen, Zahlungsplan, Auftragsbestätigung und Lieferschein, daraus die Rechnung |
| [Kunden und Lieferanten](docs/kontakte.md) | [Verlauf](docs/kontakte-verlauf.md) mit allem, was zwischen euch war, Notizen, Dateien, [Aufgaben](docs/aufgaben.md), mehrere Anschriften und Ansprechpartner |
| [Kundenportal](docs/kundenportal.md) | Belege per Link ansehen, Angebote annehmen und unterschreiben, Rechnungen mit Stripe, Mollie oder PayPal bezahlen |
| [Webshops](docs/webshops.md) | WooCommerce, Shopify, Shopware 6 und ePages: Bestellungen werden Rechnungen oder Sammelbelege; dazu die Abrechnungen von [Amazon](docs/bank-amazon.md), [eBay](docs/bank-ebay.md) und [Etsy](docs/bank-etsy.md) |
| [Belege](docs/belege.md) | Hochladen, mit dem Handy scannen, [per E-Mail](docs/belege-email.md) oder aus einem [Ordner](docs/belegordner.md) auf dem Server oder in der Cloud abholen, Rechnungen von [Amazon Business](docs/amazon-business.md), E-Rechnungen auslesen, auf Wunsch [mit KI](docs/belege-ki.md) (auch mit einem Modell auf deinem Rechner), Dauerbelege, Bewirtung |
| [Reisekosten](docs/reisekosten.md) | Ganze Reisen mit Verpflegung, Fahrten, Hotel und Belegen, für dich und für Mitarbeiter; [Pauschalen](docs/pauschalen.md) für einzelne Fahrten und Homeoffice, [Fahrtenbuch](docs/fahrtenbuch.md) |
| [Bank](docs/bank.md) | Abruf über Enable Banking, Vivid, [Qonto](docs/bank-qonto.md) oder FinTS, Import von Kontoauszügen (CAMT.053, CAMT.052 und CSV vieler Banken), [PayPal, Stripe, Klarna, Mollie, SumUp und GoCardless](docs/bank-zahlungsdienstleister.md), [Pleo und Pliant](docs/bank-firmenkarten.md), Vorschläge mit Begründung, [Überweisungen](docs/ueberweisungen.md) als SEPA-Datei oder über FinTS an die Bank |
| [Umsatzsteuer](docs/umsatzsteuer.md) | Voranmeldung, Dauerfristverlängerung, Zusammenfassende Meldung und Jahreserklärung; jede Kennzahl führt zu ihren Buchungen |
| [ELSTER](docs/elster-abgabe.md) | Direkt senden mit eigener Hersteller-ID, oder über Mein ELSTER als Datei oder mit einer Browser-Erweiterung |
| [Buchhaltung](docs/buchhaltung.md) | Doppelte Buchführung, Journal, Kontenblätter, Saldenliste, eigene Konten, Kostenstellen, [Anlagen und Abschreibung](docs/anlagen.md), [Kasse](docs/kasse.md) |
| [Abschluss](docs/jahreserklaerung.md) | Anlage EÜR und Gewerbesteuer, [GmbH und UG](docs/gmbh.md) mit Bilanz, GuV, E-Bilanz und Körperschaftsteuer, [OHG, KG und GmbH & Co. KG](docs/personengesellschaft.md) mit Kapitalkonten, [Genossenschaft](docs/genossenschaft.md), [Limited](docs/limited.md) |
| [Auswertungen](docs/auswertungen.md) | EÜR, [BWA](docs/bwa.md) mit [Planung](docs/bwa-planung.md), offene Posten, [Liquidität](docs/liquiditaet.md), Umsatz und Zahlungsdauer je Kunde |
| [Lohn](docs/lohn.md) | Angestellte, Midijob, Minijob und Gesellschafter-Geschäftsführer, mit [Dienstwagen](docs/lohn-dienstwagen.md), [Betriebsrente](docs/lohn-betriebsrente.md), [Pfändung](docs/lohn-pfaendung.md), [Kurzarbeit](docs/lohn-kurzarbeit.md) und [Urlaub](docs/lohn-abwesenheiten.md): Abrechnung, Lohnsteuer-Anmeldung, Lohnkonto; für 2027 mit den [bekannten Werten](docs/lohn-jahreswerte.md), vorläufige sind so gekennzeichnet. Oder [Lohn vom Lohnbüro](docs/lohnbuero.md) buchen |
| [Mehrere Firmen](docs/mehrere-firmen.md) | Eine Anmeldung, jede Firma mit eigener Datenbank, Wechsel mit einem Klick |
| [Zusammenarbeit](docs/rechte.md) | Mitarbeiter und [Steuerberatung](docs/steuerberatung.md) mit Rechten je Bereich, [Fragen und Dateien austauschen](docs/austausch.md), [DATEV-Buchungsstapel](docs/exporte.md), Export für die Betriebsprüfung |
| [Umzug](docs/umzug.md) | Aus [Lexware Office](docs/lexoffice.md), [sevDesk](docs/sevdesk.md), [FastBill](docs/fastbill.md), [MOCO](docs/moco.md), [Papierkram](docs/papierkram.md), [BuchhaltungsButler](docs/buchhaltungsbutler.md), [Accountable](docs/accountable.md) und [per CSV](docs/csv-import.md), mit Abgleich der alten Jahre |
| [App](docs/app.md) | Belege scannen ohne Netz, Zahlen als Widget, dein ganzes OpenBuch: für Android bei [Google Play](https://play.google.com/store/apps/details?id=de.codext.openbuch), für iPhone und iPad in Prüfung bei Apple |
| [Schnittstellen](docs/api.md) | REST-API, [Webhooks](docs/webhooks.md), [KI-Assistenten über MCP](docs/ki-assistenten.md) |
| Sicherheit | Festgeschriebenes sperrt die Datenbank selbst, Änderungsprotokoll als Hash-Kette, Anmeldung mit Passkey oder [Single Sign-on](docs/installation-sso.md), tägliches [verschlüsseltes Backup](docs/installation-backup.md) mit wöchentlicher Probe |

Die vollständige Liste mit allem, was du dafür selbst anmeldest, steht unter [Funktionen](docs/funktionen.md). Jede Installation bringt diese Anleitung als Hilfe mit, unter `/hilfe/` und auch ohne Internet.

## Was nicht geht, und warum

| | Grund | Stattdessen |
| --- | --- | --- |
| Lohnmeldungen an Krankenkassen und Rentenversicherung (DEÜV, Beitragsnachweise) | Das dürfen nur Programme mit Systemprüfung der ITSG (§ 95b SGB IV) | Die Werte aus OpenBuch ins [SV-Meldeportal](https://info.sv-meldeportal.de/) eintragen, oder ein Lohnbüro |
| Ladenkasse ohne eigene TSE | Jeder Verkauf braucht deine zertifizierte Sicherheitseinrichtung (TSE, § 146a AO). Mit ihr [verkaufst du in OpenBuch](docs/ladenkasse-einrichten.md), erprobt ist das mit einem Testkonto von fiskaly, mit einem echten Vertrag noch nicht | Ein Kassensystem; seine [Tagesabschlüsse](docs/kasse-registrierkasse.md) liest OpenBuch ein |
| Geschäftskonto, Karten, Zahlungen annehmen | Dafür braucht es eine Erlaubnis der BaFin | Deine Bank; OpenBuch liest ihre Umsätze |
| Kontoabruf über FinTS, bis OpenBuch seine Nummer hat | Die Deutsche Kreditwirtschaft registriert jedes Programm einzeln, die [Nummer ist beantragt](docs/installation-fints.md#registrierungsnummer) | Enable Banking, Vivid oder Kontoauszüge als Datei |
| Direkt mit DATEV verbinden, bis OpenBuch eine Freigabe hat | DATEV lässt für echte Daten nur geprüfte Apps zu | Mit der Client-ID einer eigenen App [direkt übertragen](docs/datev-direkt.md); sonst [Belege von selbst per E-Mail](docs/kanzlei-belegversand.md), Buchungsstapel im DATEV-Format, Zugang für die Steuerberatung |
| ELSTER ohne eigene Anmeldung | Direkt senden darf nur, wer eine [Hersteller-ID](docs/einrichtung-elster.md) der Finanzverwaltung hat; die Bibliothek ERiC dürfen wir nicht mitliefern | Antrag stellen (dauert Tage bis Wochen) oder über Mein ELSTER abgeben |

Jede dieser Funktionen mit dem besten Weg stattdessen: [Was OpenBuch nicht selbst kann](docs/was-openbuch-nicht-kann.md).

### Noch nicht mit echten Konten erprobt

Diese Anbindungen sind nach der Beschreibung des Anbieters gebaut und gegen nachgestellte Server getestet. Mit einem echten Konto lief noch keine davon. Fang mit wenig an und vergleiche das Ergebnis:

- Webshops, Belegordner in der Cloud und Amazon Business
- Überweisungen über FinTS an die Bank
- Buchungen und Belege direkt an DATEV
- Mollie, SumUp, GoCardless, Qonto, Pleo und Pliant
- Online-Zahlung im Kundenportal
- Umzug aus Lexware Office über die API
- ELStAM und Lohnsteuerbescheinigung direkt über ERiC

Was wir wissen und was du zuerst probierst, steht unter [Noch nicht mit echten Konten erprobt](docs/was-openbuch-nicht-kann.md#noch-nicht-mit-echten-konten-erprobt). Lief es bei dir, schreib uns das gern in ein [Issue](https://github.com/codextde/openbuch/issues).

## Mitmachen

Fehler und Wünsche als [Issue](https://github.com/codextde/openbuch/issues), Sicherheitslücken bitte [vertraulich](SECURITY.md). Betrifft ein Fehler auch das Original, melde ihn gern gleich [bei Haben](https://github.com/Speicherstadt/haben/issues); davon haben beide etwas.

Zum Entwickeln brauchst du [Bun](https://bun.sh) und PostgreSQL 19, siehe [Entwicklung](docs/entwicklung.md) und [Architektur](docs/architektur.md):

```sh
bun install
cp apps/web/.env.example apps/web/.env   # Datenbank und zwei Schlüssel eintragen
bun run db:migrate
bun run dev                              # http://localhost:3000
```

Im Quelltext und in großen Teilen der Dokumentation heißt das Programm weiter „Haben“, damit wir Änderungen aus dem Original ohne Umwege übernehmen können. Den Namen OpenBuch setzt erst der Build ein.

## Lizenz und Herkunft

OpenBuch steht unter der [GNU Affero General Public License, Version 3](LICENSE). Du darfst es nutzen, ändern und weitergeben. Betreibst du eine veränderte Fassung für andere über das Netz, musst du ihnen deren Quellcode anbieten (§ 13 AGPL).

**Haben by Tristan Teufel:** <https://github.com/Speicherstadt/haben>, © 2026 Tristan Teufel und Mitwirkende. Ergänzungen von OpenBuch © 2026 Codext GmbH. Die Nennung von Haben mit Link ist Teil der Lizenz und muss in jeder weiteren Fassung stehen bleiben, siehe [NOTICE](NOTICE). OpenBuch ist kein Angebot von Tristan Teufel oder der Speicherstadt.

ELSTER ist eine Marke der Finanzverwaltung. Lexware Office, sevDesk, DATEV, FastBill, MOCO, Papierkram, BuchhaltungsButler, Accountable, WooCommerce, Shopify, Shopware, ePages, Amazon, eBay, Etsy, PayPal, Stripe, Klarna, Mollie, SumUp, GoCardless, Enable Banking, Vivid, Qonto, Pleo und Pliant sind Marken ihrer Inhaber und hier nur genannt, um zu beschreiben, woher Daten kommen oder wohin sie gehen. OpenBuch steht mit keinem dieser Unternehmen und nicht mit der Finanzverwaltung in Verbindung.

## English

OpenBuch is self-hosted, open-source bookkeeping for freelancers and small companies in Germany: invoices with e-invoicing (ZUGFeRD, XRechnung), receipts, web shops, bank reconciliation, VAT returns, payroll, profit and loss or balance sheet, ELSTER filing and DATEV export, for one or several companies. The app and its documentation are in German, and it follows German tax law only.

**Status:** beta. Not audited, no certification. Check every tax filing before you send it. Several connections (web shops, cloud folders, sending transfers, Mollie, SumUp, GoCardless, Qonto, Pleo, Pliant) were only tested against servers built from their documentation, not with real accounts.

**Install** on a Linux server or a Mac with Docker:

```sh
curl -fsSL https://raw.githubusercontent.com/codextde/openbuch/main/deploy/einrichten.sh | sh
```

It asks where OpenBuch should run (`your.domain`, `netz` for your local network, `lokal` for this computer only) and prints a link to create your account. Update with `./openbuch.sh update`; a failed update rolls back by itself.

OpenBuch is based on [Haben by Tristan Teufel](https://github.com/Speicherstadt/haben) and licensed under the [AGPL-3.0](LICENSE). Additions © 2026 Codext GmbH.
