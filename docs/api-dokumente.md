---
title: "REST-API: Listen abgleichen"
description: >-
  Alle Dokumente in einer Liste lesen, nach Nummer, Zeitraum und Fälligkeit filtern, sortieren und nur laden, was sich
  seit dem letzten Lauf geändert hat.
---

# Listen abgleichen

Adresse, Fehler und Grenzen: [Grundlagen](api-grundlagen.md). Rechte: [Einrichten](api.md#einrichten). `HABEN` und `TOKEN`: [Beispiele](api-beispiele.md#beispiele).

## Alle Dokumente

`GET /dokumente` listet Rechnungen, Stornos, Korrekturen, Angebote, Auftragsbestätigungen, Lieferscheine und Eingangsbelege zusammen, das neueste Belegdatum zuerst. Jede Zeile trägt dieselben Felder: `type`, `id`, `number`, `state` (`draft` oder `final`), `listStatus`, `date`, `dueDate`, `name`, `gross`, `open`, `overdue`, `updatedAt` und zwei Adressen: `apiUrl` für den Einzelabruf und `url` für die Seite in OpenBuch.

Ein Token sieht nur, was es auch einzeln lesen darf. Mit `angebote:lesen` stehen dort also nur Angebote. Fragst du mit `type` nach einer Art, zu der das Recht fehlt, kommt `403`.

```sh
# Überfällige Rechnungen und offene Belege
curl -sf "$HABEN/dokumente?type=rechnung,beleg&overdue=true&sort=dueDate" -H "Authorization: Bearer $TOKEN"
```

`type` nimmt mehrere Werte mit Komma: `rechnung`, `abschlagsrechnung`, `schlussrechnung`, `storno`, `korrektur`, `angebot`, `auftragsbestaetigung`, `lieferschein`, `beleg`. Dazu gibt es `state`, `contactId` und die Filter unten.

## Filter und Reihenfolge

Diese Angaben verstehen `/dokumente`, `/rechnungen`, `/angebote`, `/auftragsbestaetigungen`, `/lieferscheine` und `/belege`:

| Parameter | Bedeutung |
| --- | --- |
| `number` | nur der Beleg mit dieser Nummer, ohne Groß- und Kleinschreibung; bei `/belege` die Rechnungsnummer des Lieferanten |
| `dateFrom`, `dateTo` | Belegdatum von und bis, beide Tage eingeschlossen |
| `updatedSince` | nur, was sich ab diesem Zeitpunkt geändert hat, das Älteste zuerst; siehe [Nur Neues laden](#nur-neues-laden) |
| `cursor` | nur mit `updatedSince`: die nächste Seite, `nextCursor` aus der letzten Antwort |
| `sort` | `date`, `dueDate`, `number`, `gross`, `name` oder `updatedAt`; ein Minus davor kehrt um, etwa `-gross` |
| `overdue` | nur `/dokumente` und `/rechnungen`: `true` nur überfällige, `false` ohne sie |

`/kontakte` und `/artikel` kennen `number` (Kundennummer, Artikelnummer), `updatedSince` mit `cursor` und `sort` (`name`, `number`, `updatedAt`).

## Nur Neues laden

Ein Abgleich merkt sich, wann er zuletzt lief, und fragt beim nächsten Mal nur nach dem Unterschied. Mit `updatedSince` kommt die älteste Änderung zuerst, und jede Antwort nennt in `nextCursor`, wo es weitergeht. Bei `null` bist du fertig:

```sh
CURSOR=
while :; do
  SEITE=$(curl -sfG "$HABEN/dokumente" -H "Authorization: Bearer $TOKEN" \
    -d updatedSince=2026-07-01T06:00:00Z -d limit=500 ${CURSOR:+--data-urlencode "cursor=$CURSOR"}) || exit 1
  echo "$SEITE" | jq -c '.data[]'
  CURSOR=$(echo "$SEITE" | jq -r '.nextCursor // empty')
  [ -n "$CURSOR" ] || break
done
```

- `updatedSince` und die übrigen Filter bleiben auf jeder Seite gleich, dazu kommt nur `cursor`. Ändert sich zwischen zwei Seiten etwas, geht keine Zeile verloren; das Geänderte kommt am Ende noch einmal.
- `offset` und eine andere Reihenfolge gehen mit `updatedSince` nicht, dann kommt `400`: Verschiebt sich die Liste beim Blättern, fehlen sonst Zeilen.

- Als Änderung zählt auch, was am festgeschriebenen Beleg selbst nichts ändert: eine Zahlung und ihre Aufhebung, Skonto, Ausbuchung, Verrechnung, eine vereinbarte oder aufgehobene Ratenzahlung, Mahnung, Storno (auch eines Lieferscheins), eine Rechnung oder ein Lieferschein zur Auftragsbestätigung und die Antwort des Kunden auf ein Angebot.
- Setz den Zeitpunkt ein paar Minuten vor den letzten Lauf. Eine Änderung trägt die Zeit, zu der sie begann, und kann etwas später sichtbar werden.
- Gelöschte Entwürfe fehlen einfach. Willst du sie erfahren, nimm die [Webhooks](webhooks.md).
- Archivierte Kontakte und Artikel kommen nur mit `archived=true`.

[Zurück zur REST-API](api.md)
