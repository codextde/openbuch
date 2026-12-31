---
title: "REST-API: Stammdaten, Ansprechpartner und Notizen"
description: >-
  Länder, Kategorien, Steuersätze, Einheiten und Angaben zur Firma nachschlagen; Ansprechpartner und interne Notizen an
  Kontakten pflegen, Kontakte und Artikel archivieren.
---

# Stammdaten

Adresse, Fehler und Grenzen: [Grundlagen](api-grundlagen.md). Rechte: [Einrichten](api.md#einrichten).

## Nachschlagen

| Endpunkt | Liefert | Recht |
| --- | --- | --- |
| `GET /firma` | Name, Anschrift, USt-IdNr., Kleinunternehmer, Soll oder Ist, Kontenrahmen, Preisart, eingeblendete Bereiche und mit `euConsumerTax`, ob Privatkunden im EU-Ausland deutsche Umsatzsteuer (`inland`) oder die ihres Landes (`zielland`) zahlen | `stammdaten:lesen` |
| `GET /zahlungsbedingungen` | [Zahlungsbedingungen](zahlungsbedingungen.md) mit Zahlungsziel, Skonto und eigenem Satz; trägt keine den Standard, stehen die Firmendaten als Eintrag mit `id: null` vorn | `stammdaten:lesen` |
| `GET /markenprofile` | [Markenprofile](beleggestaltung-marken.md) mit Namen | `stammdaten:lesen` |
| `GET /token` | Name, Rechte, Quelle und Ablauf des eigenen Tokens | jedes Recht der REST-API |
| `GET /laender` | Ländercode, Name deutsch und englisch, Inland, EU oder Drittland | jedes Recht der REST-API |
| `GET /kategorien` | Kategorien für Belege und Einnahmen mit Konto und kurzer Erklärung | jedes Recht der REST-API |
| `GET /steuersaetze` | Umsatzsteuersätze mit Gültigkeit und Rechtsgrundlage; mit `date` die an diesem Tag der Leistung, mit `country` die eines anderen EU-Landes für den [One-Stop-Shop](one-stop-shop.md) | jedes Recht der REST-API |
| `GET /einheiten` | eingebaute und eigene Einheiten mit ihrem Code | `stammdaten:lesen` oder ein Recht für Artikel, Angebote, Auftragsbestätigungen, Lieferscheine oder Rechnungen |

`GET /firma` nennt weder Steuernummer noch Bankverbindung.

`POST /einheiten` mit `label` und `code` (UN/ECE, ohne Angabe `C62` für Stück) legt eine eigene Einheit an und braucht `stammdaten:schreiben`. Schneller geht es mit `"createUnits": true` an einem Artikel, einem Rechnungs- oder einem Angebotsentwurf: OpenBuch legt die Einheiten an, die es noch nicht kennt. Auch dafür braucht das Token zusätzlich `stammdaten:schreiben`. Lehnt OpenBuch den Aufruf ab, legt es auch keine Einheit an.

Was OpenBuch an ELSTER übermittelt hat, listet `GET /elster` mit dem Recht `elster:lesen`: Formular, Zeitraum, Zeitpunkt und Transferticket, ohne Beträge und Namen. Lohnsteuer-Anmeldungen und Lohnsteuerbescheinigungen stehen nur für Tokens mit dem Recht `lohn:lesen` darin. Gesendet wird über die API nichts.

Die `id` eines Markenprofils nehmen Rechnungs- und Angebotsentwürfe als `letterheadProfileId`.

## Ansprechpartner

Mit `kontakte:lesen` listet `GET /kontakte/{id}/ansprechpartner` die Personen eines Kontakts, mit `kontakte:schreiben` legst du sie an und änderst sie:

```sh
curl -sf "$HABEN/kontakte/$KONTAKT/ansprechpartner" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Eva Beispiel","email":"eva@example.com","funktion":"Einkauf","isDefault":true}'
```

`PATCH …/ansprechpartner/{personId}` ändert nur die genannten Felder. `"active": false` deaktiviert die Person: Neue Belege bieten sie nicht mehr an, alte behalten sie. `DELETE` geht nur, solange kein Beleg und keine Vorlage sie nennt, sonst `422`.

An Rechnungs- und Angebotsentwürfen wählst du die Person mit `contactPersonId`.

## Notizen

Interne Notizen stehen nie auf einem Beleg und oft offener formuliert als alles andere. Deshalb zeigt `kontakte:lesen` sie nicht; sie haben das eigene Recht `kontakte:notizen` unter **Weitere Rechte**. Damit gehen `GET`, `POST`, `PATCH` und `DELETE` unter `/kontakte/{id}/notizen`, mit `{ "text": "…" }`.

## Unterlagen am Kontakt

Verträge, Vollmachten und was sonst zu keinem Beleg gehört, liegt als [Unterlage](kontakte-notizen.md#unterlagen) am Kontakt. In OpenBuch sieht sie nur der Inhaber; über die API haben sie zwei eigene Rechte unter **Weitere Rechte**:

- **`kontakte:ablegen`** legt ab und zeigt nichts. `POST /kontakte/{id}/unterlagen` nimmt ein Formular mit der Datei im Feld `datei`, dazu auf Wunsch `label` (sonst der Dateiname) und `date` (sonst heute). PDF, Bilder und Office-Dateien ohne Makros, höchstens 20 MB.
- **`kontakte:unterlagen`** liest: `GET /kontakte/{id}/unterlagen` listet auf, `GET /kontakte/{id}/unterlagen/{unterlageId}/datei` lädt herunter.

```sh
curl -sf "$HABEN/kontakte/$KONTAKT/unterlagen" -H "Authorization: Bearer $TOKEN" \
  -F datei=@wartungsvertrag.pdf -F label=Wartungsvertrag -F date=2026-03-01
```

Kennst du die ID nicht, etwa im [Kurzbefehl auf dem iPhone](handy.md#vom-iphone-teilen), schickst du dieselben Felder an `POST /kontakte/unterlagen` und dazu `kontakt`: Kundennummer, Lieferantennummer oder Name. Zuerst zählt der genaue Treffer, sonst ein Teil des Namens. Passt keiner, kommt `404`, passen mehrere, `409`.

Die Antwort nennt mit `contactName`, wo die Datei liegt. Dieselbe Datei noch einmal gibt die vorhandene Unterlage mit `200` zurück. Umbenennen und Löschen gehen nur in OpenBuch.

## Archivieren

`PATCH /kontakte/{id}` und `PATCH /artikel/{id}` nehmen `"archived": true` und holen mit `false` zurück. Belege mit dem Kontakt oder Artikel bleiben, wie sie sind. `DELETE /artikel/{id}` löscht einen Artikel, der auf keinem Beleg, in keiner Vorlage und in keinem Zeiteintrag steht, sonst kommt `409`. Einen Kontakt löschst du nur in OpenBuch.

[Zurück zur REST-API](api.md)
