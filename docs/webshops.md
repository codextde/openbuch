---
title: "WooCommerce und Shopify verbinden"
description: >-
  OpenBuch holt Bestellungen und Erstattungen aus WooCommerce und Shopify, schreibt Rechnungen oder Sammelbelege mit der
  richtigen Umsatzsteuer und ordnet die Zahlungen zu.
---

# Webshops

OpenBuch verbindet sich mit WooCommerce und Shopify über deinen eigenen Schlüssel, ohne Dienst dazwischen. Bezahlte Bestellungen werden Rechnungen oder Sammelbelege, Erstattungen Korrekturen, und die Zahlungen stehen auf einem eigenen Verrechnungskonto. OpenBuch liest nur; am Shop ändert es nichts.

Du findest alles unter **Einstellungen › Erweiterungen › WooCommerce** oder **Shopify**.

## WooCommerce verbinden

1. In WordPress unter **WooCommerce › Einstellungen › Erweitert › REST-API** einen Schlüssel mit der Berechtigung **Lesen** anlegen.
2. In OpenBuch **Shop verbinden** wählen und die Adresse des Shops, **Consumer Key** und **Consumer Secret** eintragen.

Der Shop muss über HTTPS erreichbar sein. Ohne geht es nur im eigenen Netz.

## Shopify verbinden

1. Im [Dev Dashboard](https://dev.shopify.com/dashboard) eine eigene App anlegen mit den Rechten `read_orders`, `read_all_orders`, `read_shopify_payments_accounts` und `read_shopify_payments_payouts`, und sie in deinem Shop installieren.
2. In OpenBuch die Adresse auf `.myshopify.com`, **Client-ID** und **Client-Secret** eintragen.

Ohne `read_all_orders` gibt Shopify nur Bestellungen der letzten 60 Tage heraus. Ohne Freigabe für Kundendaten nennt es weder Namen noch Land; Bestellungen ohne Land stehen dann unter [Zu klären](#zu-klären).

## Belege wählen

| Auswahl | Was OpenBuch schreibt |
| --- | --- |
| **Eine Rechnung je Bestellung** | Je bezahlte Bestellung eine festgeschriebene Rechnung, auf Wunsch gleich per E-Mail an den Kunden |
| **Ein Sammelbeleg je Tag** | Privatkunden im Inland stehen je Tag auf einem Beleg. Unternehmen und Kunden im Ausland bekommen eine Rechnung |
| **Der Shop schreibt die Rechnungen** | Nur Buchungen, je Tag ein Beleg, keine Rechnung |

> [!WARNING]
> Eine Bestellung darf nur eine Rechnung haben. Schreibt OpenBuch die Rechnungen, schalte sie im Shop ab, sonst schuldest du die Steuer doppelt ([§ 14c UStG](https://www.gesetze-im-internet.de/ustg_1980/__14c.html)).

**Bestellungen ab** legt den ersten Tag fest. Nimm den ersten Tag, den du noch nicht gebucht hast; ältere Bestellungen lässt OpenBuch liegen.

**Sobald verschickt** gibt es nur bei [Ist-Versteuerung](buchhaltung-versteuerung.md) und für Kleinunternehmer: Bei Soll-Versteuerung entsteht die Steuer einer vorausbezahlten Bestellung schon mit der Zahlung ([§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__13.html)).

## Umsatzsteuer

OpenBuch übernimmt die Steuer nicht ungeprüft, sondern vergleicht, was der Shop berechnet hat, mit Lieferland, USt-IdNr. und deinen Einstellungen:

- **Deutschland:** 19 % und 7 % je Position.
- **Privatkunden in der EU:** der Satz des Ziellands, wenn du den Wechsel unter [One-Stop-Shop](one-stop-shop.md) eingetragen hast; vorher der deutsche.
- **Unternehmen in der EU** und **Ausfuhr:** steuerfrei nur als Entwurf, den du nach dem Nachweis selbst festschreibst.
- **Kleinunternehmer:** ohne Steuer. Berechnet der Shop trotzdem welche, übernimmt OpenBuch die Bestellung nicht.

Passt etwas nicht zusammen, bucht OpenBuch nichts und nennt den Grund.

## Zu klären

Hier stehen Bestellungen und Erstattungen, die OpenBuch nicht allein entscheiden kann, je mit dem Grund und den möglichen Antworten, etwa eine Erstattung ohne Angabe des Steuersatzes, eine andere Währung oder ein Monat, den du dem Finanzamt schon gemeldet hast. **Nicht übernehmen** lässt den Vorgang liegen; er kommt nicht wieder.

## Zahlungen, Gebühren und Auszahlungen

Mit **Zahlungen, Gebühren und Auszahlungen abrufen** legt OpenBuch je Shop ein eigenes [Verrechnungskonto](bank-zahlungsdienstleister.md#verrechnungskonto) an und ordnet jede Zahlung ihrer Rechnung zu. Die [Auszahlung](bank-auszahlungen.md) verbindest du wie bei jedem Zahlungsdienstleister mit dem Eingang auf der Bank.

- **Shopify:** nur Shopify Payments. Zahlen Kunden auch mit PayPal, verbinde [PayPal](bank-paypal.md) zusätzlich.
- **WooCommerce:** Zahlungen über Überweisung, PayPal und Stripe lässt OpenBuch aus. Die kommen über die Bank, [PayPal](bank-paypal.md) und [Stripe](bank-stripe.md) selbst.

## Abgleich

OpenBuch gleicht jede Stunde ab, **Jetzt abgleichen** sofort. Ändert der Shop eine Bestellung nachträglich, meldet OpenBuch das, ändert aber keine festgeschriebene Rechnung.

**Trennen** löscht den Schlüssel in OpenBuch. Belege, Umsätze und die Liste der übernommenen Bestellungen bleiben. Verbindest du denselben Shop wieder, kommt nichts doppelt.
