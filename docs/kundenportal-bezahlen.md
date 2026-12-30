---
title: "Kundenportal: Rechnungen online bezahlen"
description: >-
  Kunden bezahlen Rechnungen über dein Konto bei Stripe, Mollie oder PayPal: Anbieter verbinden, Webhook, Skonto, QR-Code
  auf der Rechnung und wie die Zahlung gebucht wird.
---

# Rechnungen online bezahlen

## Anbieter verbinden

Auf der Seite einer offenen Rechnung steht **Online bezahlen**, sobald ein Zahlungsdienstleister verbunden ist. Der Kunde zahlt auf der Seite des Anbieters, das Geld geht direkt auf dein Konto dort. Du richtest es unter **Einstellungen › Rechnungen › Online bezahlen einrichten** ein:

| Anbieter | Zugang | Webhook |
| --- | --- | --- |
| Stripe | Eingeschränkter Schlüssel (`rk_live_…`): Schreiben auf Checkout Sessions, Lesen auf Payment Intents, Charges, Balance, Konto und Payment Method Configurations | `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired` |
| Mollie | Live-Schlüssel des Website-Profils (`live_…`) | nichts einzurichten |
| PayPal | Client-ID und Secret einer Live-App, mit **Transaction Search** für den Abruf der Umsätze | `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.PENDING`, `PAYMENT.CAPTURE.DENIED`, `PAYMENT.CAPTURE.REFUNDED` |

Welche Zahlungsarten der Kunde sieht, stellst du beim Anbieter ein. Schlüssel aus dem Testmodus nimmt OpenBuch nicht an.

## Webhook

Der **Webhook** ist freiwillig: Mit ihm erfährt OpenBuch sofort von einer Zahlung, ohne ihn, wenn der Kunde zurückkommt, sonst stündlich. Seine Adresse steht in den Einstellungen, etwa `https://kunden.example.de/api/eingang/zahlung/stripe`. Trag danach bei Stripe das Signaturgeheimnis (`whsec_…`) und bei PayPal die Webhook-ID ein. Eine Meldung ist nur ein Anstoß, den Stand holt OpenBuch immer selbst beim Anbieter.

## Welche Rechnungen und wie viel

**Welche Rechnungen:** alle in Euro ab 0,50 €, die per Überweisung zu zahlen und noch offen sind. Stornierte, abgetretene, bereits bezahlte Rechnungen und solche mit [Lastschrift](rechnungen-lastschrift.md) nicht. Die Vorgabe gilt für jede Rechnung; an der Karte **Online bezahlen** der Rechnung schaltest du sie einzeln aus oder ein.

**Wie viel:** was offen ist. Bis zum Ende der Frist zieht OpenBuch das [Skonto](rechnungen-zahlung.md#skonto) ab, bei [Ratenzahlung](rechnungen-raten.md#ratenzahlung) zahlt der Kunde fällige Raten, sonst die nächste. Ein [Sicherheitseinbehalt](rechnungen-bau.md#sicherheitseinbehalt) steht mit seinem Tag daneben und lässt sich erst bezahlen, wenn er fällig ist. Was schon eingegangen, aber noch nicht gebucht ist, zieht OpenBuch ab. Der Link einer Mahnung führt zur Rechnung; Mahngebühr und Zinsen sind darin nicht enthalten. Die Gebühr des Anbieters trägst du, OpenBuch schlägt sie nicht auf (§ 270a BGB).

## Link und QR-Code

In [E-Mails](kundenportal.md#links) mit `{kundenlink}` steht der Weg zum Bezahlen, auch `{zahlungslink}` führt dann dorthin. Mit **QR-Code zum Bezahlen auf neue Rechnungen drucken** steht er neben dem GiroCode, an der Stelle des [Zahlungslinks](rechnungen-zahlungswege.md#zahlungslink). Dafür braucht das Kundenportal eine Adresse mit `https://` und der Kunde eine Postleitzahl oder E-Mail-Adresse.

## Nach der Zahlung

Der Kunde sieht sofort, dass bezahlt ist. Gebucht wird, wenn der Umsatz über den [Abruf von Stripe, PayPal oder Mollie](bank-verbindungen-api.md) da ist; dafür verbindest du dasselbe Konto auch bei den Konten. OpenBuch ordnet die Zahlung der Rechnung zu, bucht Skonto aus, und die Gebühr kommt als eigener Umsatz. Bei Mollie braucht der Abruf einen [eigenen Zugang](bank-mollie-sumup-gocardless.md#mollie).

Bis dahin steht die Zahlung an der Rechnung auf **Eingegangen, noch nicht gebucht**. Der Kunde kann diesen Betrag nicht noch einmal bezahlen, nur weitere Raten, und die Rechnung lässt sich nicht mahnen. Lässt sich der Umsatz nicht buchen, etwa weil die Rechnung inzwischen überwiesen ist oder der Monat schon ans Finanzamt gemeldet, steht der Grund daneben, und OpenBuch versucht es stündlich wieder. Ordnest du ihn in der Bank selbst zu, merkt OpenBuch das, ebenso wenn auf der Rechnung entsprechend mehr Zahlungen liegen. Sonst sagst du es mit **als zugeordnet markieren**; gebucht wird dabei nichts.

Stornierst du die Rechnung oder geht eine Überweisung ein, während der Kunde die Seite zum Bezahlen offen hat, schließt OpenBuch sie beim Anbieter. Manche Zahlungsarten von Mollie lassen sich nicht abbrechen; bezahlt der Kunde dann trotzdem, steht die Zahlung an der Rechnung.

Eine SEPA-Lastschrift beim Anbieter braucht einige Tage. So lange steht die Zahlung an der Rechnung auf **In Bearbeitung**, und die Rechnung lässt sich nicht mahnen, höchstens 14 Tage lang. Scheitert die Lastschrift, ist die Rechnung wieder offen, und der Kunde kann neu bezahlen.

Erstattest du eine Zahlung, machst du das beim Anbieter; die Erstattung kommt als Umsatz. Ist die Zahlung noch nicht gebucht und ganz erstattet oder hat der Kunde sie zurückgebucht, ist die Rechnung wieder offen. OpenBuch fragt dafür drei Tage lang stündlich nach, danach bis zu 13 Monate einmal am Tag. Eine teilweise Erstattung steht an der Zahlung; was der Kunde danach noch schuldet, entscheidest du.
