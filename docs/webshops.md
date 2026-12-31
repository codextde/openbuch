---
title: "WooCommerce, Shopify, Shopware und ePages verbinden"
description: >-
  OpenBuch holt Bestellungen und Erstattungen aus WooCommerce, Shopify, Shopware 6 und ePages, schreibt Rechnungen oder
  Sammelbelege mit der richtigen Umsatzsteuer und ordnet die Zahlungen zu.
---

# Webshops

OpenBuch verbindet sich mit WooCommerce, Shopify, Shopware 6 und ePages über deinen eigenen Schlüssel, ohne Dienst dazwischen. Bezahlte Bestellungen werden Rechnungen oder Sammelbelege, Erstattungen Korrekturen, und die Zahlungen stehen auf einem eigenen Verrechnungskonto. OpenBuch liest nur; am Shop ändert es nichts.

Du findest alles unter **Einstellungen › Erweiterungen**, dort **WooCommerce**, **Shopify**, **Shopware** oder **ePages**.

## WooCommerce verbinden

1. In WordPress unter **WooCommerce › Einstellungen › Erweitert › REST-API** einen Schlüssel mit der Berechtigung **Lesen** anlegen.
2. In OpenBuch **Shop verbinden** wählen und die Adresse des Shops, **Consumer Key** und **Consumer Secret** eintragen.

Der Shop muss über HTTPS erreichbar sein. Ohne geht es nur im eigenen Netz.

## Shopify verbinden

1. Im [Dev Dashboard](https://dev.shopify.com/dashboard) eine eigene App anlegen mit den Rechten `read_orders`, `read_all_orders`, `read_shopify_payments_accounts` und `read_shopify_payments_payouts`, und sie in deinem Shop installieren.
2. In OpenBuch die Adresse auf `.myshopify.com`, **Client-ID** und **Client-Secret** eintragen.

Ohne `read_all_orders` gibt Shopify nur Bestellungen der letzten 60 Tage heraus. Ohne Freigabe für Kundendaten nennt es weder Namen noch Land; Bestellungen ohne Land stehen dann unter [Zu klären](#zu-klären).

## Shopware verbinden

Für Shopware 6 ab Version 6.5.7, selbst betrieben oder in der Cloud. Eine ältere lehnt OpenBuch beim Verbinden ab: Sie nennt die Zahlungsart nicht eindeutig, und eine Überweisung stünde dann doppelt da, auf dem Verrechnungskonto und auf der Bank.

1. In Shopware unter **Einstellungen › System › Benutzer & Rechte** eine Rolle erstellen, mit **Ansehen** bei **Bestellungen** und bei **Rückerstattungen**.
2. In derselben Rolle unter **Detaillierte Privilegien** bei `order_transaction_capture` und `order_transaction_capture_refund_position` **Lesen** wählen.
3. Unter **Einstellungen › System › [Integrationen](https://docs.shopware.com/de/shopware-6/konfiguration/einstellungen/system/integrationen/)** eine Integration mit dieser Rolle anlegen, ohne **Administrator**.
4. In OpenBuch die Adresse des Shops, **Zugangs-ID** und **Sicherheitsschlüssel** eintragen.

Ohne Schritt 2 geht alles außer Teilerstattungen: Shopware nennt ihren Betrag dann nicht.

**Erstattungen** liest OpenBuch aus drei Stellen: aus den Rückzahlungen der Zahlung, aus einer Gutschrift, die du nach der Zahlung in die Bestellung setzt, und aus dem Zustand **Erstattet**. Viele Zahlungs-Plug-ins setzen nur den Zustand. Bei **Erstattet** ist dann alles erstattet, bei **Teilweise erstattet** fehlt der Betrag, und die Bestellung steht unter [Zu klären](#zu-klären).

Nennt Shopware eine Erstattung an zwei Stellen, etwa erst als Gutschrift und später als Rückzahlung, zählt sie bei gleichem Betrag einmal. Sind die Beträge verschieden, bucht OpenBuch die Rückzahlung und fragt unter [Zu klären](#zu-klären), ob der Kunde den anderen Betrag zusätzlich bekommen hat.

## ePages verbinden

Für Shops mit ePages, auch unter dem Namen eines Anbieters wie Strato, IONOS oder Telekom.

1. In der Verwaltung des Shops **Apps** öffnen, dort **Private Apps**, und [eine App hinzufügen](https://developer.epages.com/apps/create-custom-app.html) mit dem Recht `orders_read`.
2. In OpenBuch die Adresse der Verwaltung (`…/epages/meinshop.admin`) oder der Schnittstelle (`…/rs/shops/meinshop`) und das **Access token** eintragen.

> [!NOTE]
> ePages beschreibt private Apps nur für **ePages Now**. Fehlt der Reiter bei dir, frag deinen Anbieter, ob dein Tarif ihn enthält.

**Erstattungen** kennt ePages nur als Gutschrift: Erstattest du ohne Gutschrift, sieht OpenBuch es nicht. Kommt eine Bestellung als zurückgesendet, aber ohne Gutschrift, steht sie unter [Zu klären](#zu-klären). OpenBuch sieht bei jedem Abgleich die Bestellungen des letzten Jahres durch, weil ePages nicht sagt, welche seither bezahlt wurden.

**Zahlungen** eines großen Shops holt OpenBuch beim ersten Mal in Teilen von 1.000 Bestellungen je Abruf, denn ePages [begrenzt die Abrufe je Stunde](https://developer.epages.com/apps/api-call-limit.html). Der nächste Abruf macht dort weiter, wo der letzte aufgehört hat.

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
- **Gutschein eingelöst:** Shopify nennt, was mit Gutschein oder Guthaben bezahlt ist. Dieses Geld kam schon mit dem Verkauf des Gutscheins, deshalb schreibst du die Rechnung von Hand. Shopware und ePages nennen einen Gutschein nur als Rabatt, WooCommerce nennt ihn nicht.
- **Weitere Erstattung:** Nennt der Shop zu einer Bestellung Erstattungen über verschiedene Beträge und ist nicht klar, ob die eine in der anderen steckt, wählst du **Zusätzlich übernehmen** oder **Nicht übernehmen**.
- **Sehr große Bestellung:** Eine Bestellung mit mehr als 1.000 Zeilen übernimmt OpenBuch nicht. Ihre Rechnung schreibst du von Hand.
- **Entwurf:** Ändert sich die Bestellung, solange ihr Entwurf wartet, bringt OpenBuch ihn auf den neuen Stand. Einen Entwurf, den du geändert hast, lässt es liegen; den schreibst du selbst fest.

## Zahlungen, Gebühren und Auszahlungen

Mit **Zahlungen, Gebühren und Auszahlungen abrufen** legt OpenBuch je Shop ein eigenes [Verrechnungskonto](bank-zahlungsdienstleister.md#verrechnungskonto) an und ordnet jede Zahlung ihrer Rechnung zu. Die [Auszahlung](bank-auszahlungen.md) verbindest du wie bei jedem Zahlungsdienstleister mit dem Eingang auf der Bank.

- **Shopify:** nur Shopify Payments. Zahlen Kunden auch mit PayPal, verbinde [PayPal](bank-paypal.md) zusätzlich.
- **WooCommerce, Shopware und ePages:** Zahlungen über Überweisung, PayPal und Stripe lässt OpenBuch aus. Die kommen über die Bank, [PayPal](bank-paypal.md) und [Stripe](bank-stripe.md) selbst. Gebühren und Auszahlungen nennen diese Shops nicht.

## Abgleich

OpenBuch gleicht jede Stunde ab, **Jetzt abgleichen** sofort. Einen großen Bestand holt es über mehrere Läufe. Schickt der Shop auf einmal mehr als 200 MB, bricht OpenBuch ab und nennt den Grund am Shop. Ändert der Shop eine Bestellung nachträglich, meldet OpenBuch das, ändert aber keine festgeschriebene Rechnung.

**Trennen** löscht den Schlüssel in OpenBuch. Belege, Umsätze und die Liste der übernommenen Bestellungen bleiben. Verbindest du denselben Shop wieder, kommt nichts doppelt.

## Verwendete Schnittstellen

| Shop | Beschreibung des Herstellers |
| --- | --- |
| WooCommerce | [REST API](https://woocommerce.github.io/woocommerce-rest-api-docs/) |
| Shopify | [GraphQL Admin API](https://shopify.dev/docs/api/admin-graphql) |
| Shopware | [Admin API](https://shopware.stoplight.io/docs/admin-api/twpxvnspkg3yu-quick-start-guide), [Anmeldung einer Integration](https://developer.shopware.com/docs/guides/development/integrations-api/), [Suche](https://developer.shopware.com/docs/guides/development/integrations-api/search-criteria.html) |
| ePages | [Bestellungen](https://developer.epages.com/apps/api-reference/get-shopid-orders.html), [Dokumente einer Bestellung](https://developer.epages.com/apps/api-reference/get-shopid-orders-orderid-documents.html), [Grenzen der Abrufe](https://developer.epages.com/apps/api-call-limit.html) |
