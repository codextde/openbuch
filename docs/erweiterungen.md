---
title: "Erweiterungen: alles, was sich mit OpenBuch verbinden lässt"
description: >-
  Alle Verbindungen von OpenBuch auf einer Seite: Banken, Zahlungsdienste, Shops, Belegordner, Archiv, n8n, KI-Assistenten
  und Adressbuch, mit Stand und Trennen.
---

# Erweiterungen

Unter **Einstellungen › Erweiterungen** steht alles, womit sich OpenBuch verbinden lässt, sortiert nach Bank und Zahlungen, Shops und Marktplätzen, Belegen, Automatisierung und Kontakten. Die Seite sehen nur Inhaber.

- **Suchen** findet auch Fachwörter wie „HBCI“ oder „DMS“, **Nur meine** zeigt, was verbunden ist.
- Unter jeder verbundenen Erweiterung steht jede Verbindung mit ihrem Stand: verbunden mit letztem Abruf, angehalten oder gestört mit dem Grund.
- **Verwalten** oder **Einrichten** führt zu den Einstellungen dieser Verbindung.
- **Trennen** löscht den Zugang in OpenBuch. Umsätze, Belege und Buchungen bleiben.

| Bereich | Erweiterungen |
| --- | --- |
| Bank und Zahlungen | [Enable Banking](bank-abruf.md), [FinTS](bank-fints.md), [Vivid](bank-vivid.md), [PayPal](bank-paypal.md), [Stripe](bank-stripe.md), [Mollie](kundenportal-bezahlen.md) |
| Shops und Marktplätze | [WooCommerce und Shopify](webshops.md), [Etsy](bank-etsy.md), [eBay](bank-ebay.md), [Amazon](bank-amazon.md), [Google Play und App Store](bank-app-stores.md) |
| Belege | [Postfach](belege-email.md), [Ordner, Nextcloud und WebDAV](belegordner.md), [Amazon Business](amazon-business.md), [Paperless-ngx](dokumentenarchiv.md) |
| Automatisierung | [n8n](webhooks.md), [KI-Assistenten](ki-assistenten.md), [REST-API](api.md), [Kimai](api-leistungen.md#zeitbuchungen-aus-kimai-holen) |
| Kontakte | [Adressbuch über CardDAV](adressbuch.md) |

Ein API-Token ordnet OpenBuch nach Namen und Rechten zu: Heißt es „n8n“ oder „Kimai“, steht es dort; darf es nur das Adressbuch lesen, steht es beim Adressbuch. Fehlt dir ein Dienst, verbindest du ihn über [n8n](webhooks.md) oder die [REST-API](api.md).
