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

**Bestellungen ab** legt den ersten Tag fest. Nimm den ersten Tag, den du noch nicht gebucht hast; ältere Bestellungen lässt OpenBuch liegen. Legst du ihn später vor, holt OpenBuch die Bestellungen und Zahlungen von damals nach.

**Kunden** legt OpenBuch nicht an: Der Käufer steht auf der Rechnung, sie zählt zum Sammelkontakt. Nur wer schon Kontakt ist, bekommt sie als dieser: mit gleicher E-Mail-Adresse und gleichem Namen, oder mit gleicher USt-IdNr. und dazu gleichem Namen oder gleicher Postleitzahl.

**Sobald verschickt** gibt es nur bei [Ist-Versteuerung](buchhaltung-versteuerung.md) und für Kleinunternehmer: Bei Soll-Versteuerung entsteht die Steuer einer vorausbezahlten Bestellung schon mit der Zahlung ([§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__13.html)).

## Umsatzsteuer

OpenBuch übernimmt die Steuer nicht ungeprüft, sondern vergleicht, was der Shop berechnet hat, mit Lieferland, USt-IdNr. und deinen Einstellungen:

- **Deutschland:** 19 % und 7 % je Position.
- **Privatkunden in der EU:** der Satz des Ziellands, wenn du den Wechsel unter [One-Stop-Shop](one-stop-shop.md) eingetragen hast; vorher der deutsche. Verkäufe mit deutscher Steuer zählen zur [Schwelle von 10.000 €](rechnungen-eu-privatkunden.md), auch wenn der Shop die Rechnungen schreibt: OpenBuch bucht sie dann je Land auf einen eigenen Beleg. Ist die Schwelle überschritten, bucht es keine weiteren und nennt den Grund.
- **Unternehmen in der EU** und **Ausfuhr:** steuerfrei nur als Entwurf, den du nach dem Nachweis selbst festschreibst.
- **Kleinunternehmer:** ohne Steuer. Berechnet der Shop trotzdem welche, übernimmt OpenBuch die Bestellung nicht.

Passt etwas nicht zusammen, bucht OpenBuch nichts und nennt den Grund.

### Steuer des Ziellands ohne Rechnung aus OpenBuch {#zielland-ohne-rechnung}

Schreibt der Shop die Rechnungen, steht ein Verkauf mit der Steuer des Ziellands nur in der Bank: OpenBuch bucht ihn mit seiner Zahlung auf dem Verrechnungskonto, mit Land, Satz und Leistungsdatum für die [Meldung zum One-Stop-Shop](one-stop-shop.md#ohne-rechnung), und eine Erstattung ebenso als Minderung. Kommt die Zahlung dort nie an, etwa bei PayPal oder Überweisung, steht der Verkauf gleich unter **Zu klären**, sonst nach fünf Tagen. Du buchst ihn dann von Hand, wo das Geld eingeht.

## Zu klären

Hier stehen Bestellungen und Erstattungen, die OpenBuch nicht allein entscheiden kann, je mit dem Grund und den möglichen Antworten, etwa eine Erstattung ohne Angabe des Steuersatzes, eine andere Währung oder ein Monat, den du dem Finanzamt schon gemeldet hast. **Nicht übernehmen** lässt den Vorgang liegen; er kommt nicht wieder.

Auch das meldet OpenBuch hier:

- **Storniert:** Eine stornierte Bestellung bucht OpenBuch nicht, solange sie nicht ganz erstattet ist. War sie schon gebucht, steht sie hier, bis du sie im Shop erstattest oder den Beleg berichtigst und **Erledigt** wählst.
- **Vor dem Versand erstattet:** Bei **Sobald verschickt** entsteht dafür kein Beleg. Zahlung und Erstattung verrechnest du in der Bank.
- **Gutschein eingelöst:** Shopify nennt, was mit Gutschein oder Guthaben bezahlt ist. Dieses Geld kam schon mit dem Verkauf des Gutscheins, deshalb schreibst du die Rechnung von Hand. WooCommerce nennt es nicht.
- **Entwurf:** Ändert sich die Bestellung, solange ihr Entwurf wartet, bringt OpenBuch ihn auf den neuen Stand. Einen Entwurf, den du geändert hast, lässt es liegen; den schreibst du selbst fest.

## Zahlungen, Gebühren und Auszahlungen

Mit **Zahlungen, Gebühren und Auszahlungen abrufen** legt OpenBuch je Shop ein eigenes [Verrechnungskonto](bank-zahlungsdienstleister.md#verrechnungskonto) an und ordnet jede Zahlung ihrer Rechnung zu. Die [Auszahlung](bank-auszahlungen.md) verbindest du wie bei jedem Zahlungsdienstleister mit dem Eingang auf der Bank.

- **Shopify:** nur Shopify Payments. Zahlen Kunden auch mit PayPal, verbinde [PayPal](bank-paypal.md) zusätzlich.
- **WooCommerce:** Zahlungen über Überweisung, PayPal und Stripe lässt OpenBuch aus. Die kommen über die Bank, [PayPal](bank-paypal.md) und [Stripe](bank-stripe.md) selbst.

## Abgleich

OpenBuch gleicht jede Stunde ab, **Jetzt abgleichen** sofort. Einen großen Bestand holt es über mehrere Läufe. Ändert der Shop eine Bestellung nachträglich, meldet OpenBuch das, ändert aber keine festgeschriebene Rechnung.

**Trennen** löscht den Schlüssel in OpenBuch. Belege, Umsätze und die Liste der übernommenen Bestellungen bleiben. Verbindest du denselben Shop wieder, kommt nichts doppelt.
