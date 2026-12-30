---
title: "Mollie, SumUp und GoCardless abrufen"
description: >-
  Zahlungen, Gebühren und Auszahlungen von Mollie, SumUp und GoCardless über die API in ein eigenes Konto holen: Zugang, Umfang und Grenzen je Anbieter.
---

# Mollie, SumUp und GoCardless

OpenBuch holt die Umsätze dieser drei Anbieter über ihre Schnittstelle, nur lesend und mit deinem eigenen Zugang. Einrichten, abrufen und entfernen geht wie bei jeder [Verbindung über die API](bank-verbindungen-api.md): **Einstellungen › Bank › Konten hinzufügen › Zahlungsdienstleister hinzufügen**.

Jede Zahlung steht mit ihrem vollen Betrag da, die Gebühr als eigene Zeile und die Auszahlung als Abgang. Ordnest du die Auszahlung dem Eingang auf dem Bankkonto zu, steht das Guthaben beim Anbieter wieder richtig.

| Anbieter | Zugang | Tag der Zahlung |
| --- | --- | --- |
| [Mollie](#mollie) | Zugriffstoken der Organisation (`access_…`) | Tag, an dem Mollie sie gutschreibt |
| [SumUp](#sumup) | API-Schlüssel (`sup_sk_…`) und Händlernummer | Tag der Auszahlung |
| [GoCardless](#gocardless) | Zugriffstoken nur zum Lesen (`live_…`) | Tag der Auszahlung |

## Mollie

1. Im Mollie-Dashboard unter **Entwickler › Zugriffstoken der Organisation** ein Token mit dem Recht `balances.read` anlegen.
2. In OpenBuch **Mollie** wählen, das Token eintragen und **Zugang prüfen**.

Der Schlüssel aus [Rechnungen online bezahlen](kundenportal-bezahlen.md) (`live_…`) gehört zu einer Website und darf das Guthaben nicht lesen; du brauchst beide. Bezahlt ein Kunde seine Rechnung über Mollie, ordnet OpenBuch die Zahlung nach dem Abruf selbst zu.

OpenBuch liest das Hauptguthaben in Euro. Reserven, Darlehensraten und Aufladungen übernimmt es nicht und meldet sie.

## SumUp

1. Bei SumUp unter **Einstellungen › API-Schlüssel** einen geheimen Schlüssel anlegen.
2. In OpenBuch **SumUp** wählen, Schlüssel und Händlernummer eintragen (sie steht im SumUp-Profil, etwa MH4H92C7).

SumUp nennt die Gebühr erst mit der Auszahlung. Deshalb kommen Kartenzahlungen, Gebühren, Erstattungen und Rückbelastungen gesammelt mit ihr, und danach steht das Konto wieder auf null. Enthält eine Auszahlung etwas, das OpenBuch nicht einordnet, bleibt sie ganz draußen und steht in den Meldungen des Abrufs.

> [!NOTE]
> Zahlt SumUp erst im neuen Jahr oder Monat aus, zählen die Kartenzahlungen dort. Willst du sie zum Tag des Verkaufs, erfasse sie in der [Kasse](kasse.md) mit Kartenzahlung.

## GoCardless

1. Im GoCardless-Dashboard unter **Developers** ein Token mit **Read-only access** anlegen.
2. In OpenBuch **GoCardless** wählen und das Token eintragen.

Zu jeder Auszahlung kommen die eingezogenen Lastschriften, Rückgaben und Erstattungen einzeln, die Gebühr in einer Summe. Eine Auszahlung, die noch unterwegs ist, holt OpenBuch später nach. Die einzelnen Lastschriften nennt GoCardless nur sechs Monate lang; weiter zurück reicht der Abruf nicht.

Lastschriften einziehen kannst du auch ohne GoCardless: OpenBuch schreibt die [SEPA-Datei für deine Bank](rechnungen-lastschrift.md).

## Klarna

Klarna ruft OpenBuch nicht ab. Leg **Anderer Zahlungsdienstleister** an und trag die Auszahlungen [von Hand](bank-von-hand.md) ein.

## Gebühren buchen

Die Rechnung des Anbieters über den Monat lädst du an einer Gebühr hoch, OpenBuch ordnet ihr dann [alle Gebühren des Monats](bank-gebuehren.md#sammelrechnung-der-gebühren) zu.
