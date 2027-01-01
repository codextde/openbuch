---
title: "Erweiterungen: alles, was sich mit OpenBuch verbinden lässt"
description: >-
  Alle Verbindungen von OpenBuch auf einer Seite: Banken, Zahlungsdienste, Shops, Belegordner, Archiv, n8n, KI-Assistenten
  und Adressbuch, mit Stand und Trennen.
---

# Erweiterungen

Unter **Einstellungen › Erweiterungen** steht alles, womit sich OpenBuch verbinden lässt, sortiert nach Bank und Zahlungen, Shops und Marktplätzen, Belegen, Automatisierung, Kontakten und E-Mail. Die Seite sehen nur Inhaber.

- **Suchen** findet auch Fachwörter wie „HBCI“ oder „DMS“, **Nur meine** zeigt, was verbunden ist.
- Unter jeder verbundenen Erweiterung steht jede Verbindung mit ihrem Stand: verbunden mit letztem Abruf, angehalten oder gestört mit dem Grund.
- **Verwalten** oder **Einrichten** führt zu den Einstellungen dieser Verbindung.
- **Trennen** löscht den Zugang in OpenBuch. Umsätze, Belege und Buchungen bleiben. Das Postfach für den Versand trennst du unter **Einstellungen › E-Mail**, kurz nach einer Anmeldung.

| Bereich | Erweiterungen |
| --- | --- |
| Bank und Zahlungen | [Enable Banking](bank-abruf.md), [FinTS](bank-fints.md), [Vivid](bank-vivid.md), [Qonto](bank-qonto.md), [PayPal](bank-paypal.md), [Stripe](bank-stripe.md), [Mollie, SumUp und GoCardless](bank-mollie-sumup-gocardless.md), [Klarna](bank-klarna.md), [Pleo und Pliant](bank-firmenkarten.md) |
| Shops und Marktplätze | [WooCommerce, Shopify, Shopware und ePages](webshops.md), [Etsy](bank-etsy.md), [eBay](bank-ebay.md), [Amazon](bank-amazon.md), [Google Play und App Store](bank-app-stores.md) |
| Belege | [Postfach](belege-email.md), [Ordner, Nextcloud und WebDAV](belegordner.md), [OneDrive, Google Drive und Dropbox](belegordner.md#cloud), [Lieferantenportale](belegordner.md#lieferantenportale), [Amazon Business](amazon-business.md), [Paperless-ngx](dokumentenarchiv.md) |
| Automatisierung | [n8n](webhooks.md), [KI-Assistenten](ki-assistenten.md), [REST-API](api.md), [Kimai](api-leistungen.md#zeitbuchungen-aus-kimai-holen) |
| Kontakte und E-Mail | [Adressbuch über CardDAV](adressbuch.md), [Versand über Google oder Microsoft](einrichtung-email-konto.md) |

Ein API-Token ordnet OpenBuch nach Namen und Rechten zu: Heißt es „n8n“ oder „Kimai“, steht es dort; darf es nur das Adressbuch lesen, steht es beim Adressbuch. Fehlt dir ein Dienst, verbindest du ihn über [n8n](webhooks.md) oder die [REST-API](api.md).
