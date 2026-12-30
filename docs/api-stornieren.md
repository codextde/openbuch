---
title: "REST-API: Stornieren, korrigieren und ohne Rechnung buchen"
description: >-
  Rechnungen stornieren und korrigieren, Belege löschen und stornieren, Ausgaben und Einnahmen ohne Rechnung erfassen,
  jeweils mit eigenem Recht, und Aufrufe gefahrlos wiederholen.
---

# Stornieren und korrigieren

Adresse, Fehler und Grenzen: [Grundlagen](api-grundlagen.md). `HABEN` und `TOKEN`: [Beispiele](api-beispiele.md#beispiele).

Was hier steht, bucht und lässt sich nicht zurücknehmen. Jede Zeile hat deshalb ein eigenes Recht unter **Weitere Rechte**, das ab Werk aus ist. Gib es einem eigenen Token, das du einzeln widerrufen kannst.

| Recht | Erlaubt |
| --- | --- |
| `rechnungen:stornieren` | Rechnungen der [Quelle des Tokens](api.md#einrichten) stornieren und korrigieren |
| `belege:stornieren` | ungebuchte Belege löschen, gebuchte stornieren |
| `einnahmen:buchen` | Einnahmen ohne eigene Rechnung und ihre Minderungen buchen |

## Rechnung stornieren

`POST /rechnungen/{id}/storno` mit dem Body `{}` schreibt eine Stornorechnung mit eigener Nummer, PDF, E-Rechnung und Gegenbuchung fest, wie [in OpenBuch](rechnungen-korrigieren.md). Festgeschriebene Korrekturen der Rechnung werden mit storniert. Versendet wird nichts; das PDF holst du unter `/rechnungen/{id}/pdf`.

Ist die Rechnung schon storniert, kommt das vorhandene Storno mit `200`. Eine Rechnung aus einer anderen Quelle ergibt `403`, ein Entwurf `409`, eine teilweise ausgebuchte oder verrechnete Rechnung `422`.

## Rechnung korrigieren

`POST /rechnungen/{id}/korrektur` nimmt ganze Positionen zurück:

```sh
curl -sf "$HABEN/rechnungen/$RECHNUNG/korrektur" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: retoure-4711" -d '{"positions":[2],"festschreiben":true}'
```

- `positions` nennt die Nummern der Positionen, ohne Angabe alle. `rest: true` nimmt bei einer Schlussrechnung den noch offenen Rest.
- Ohne `festschreiben` entsteht ein Entwurf. Darin passt du in OpenBuch Mengen und Preise an, etwa für zwei von fünf Stück.
- Mit `festschreiben: true` entstehen sofort Nummer, PDF, E-Rechnung und Buchung. Spricht etwas dagegen, kommt `422`, und es bleibt auch kein Entwurf stehen.

## Beleg löschen oder stornieren

`DELETE /belege/{id}` löscht einen ungebuchten Beleg samt Datei. Ist er gebucht, kommt `409`: Er bleibt aufbewahrt (§ 147 AO), und du stornierst ihn mit `POST /belege/{id}/storno` und einem `reason`. OpenBuch bucht dann zurück wie unter [Belege stornieren](belege-stornieren.md).

Ist der Beleg schon bezahlt, nennst du in `paymentIds` alle Zahlungen aus `GET /belege/{id}/zahlungen`; ihre Zuordnung wird mit aufgehoben. So hebt ein Programm nie eine Zahlung auf, von der es nichts wusste.

## Ausgabe ohne Rechnung

`POST /belege/eigenbeleg` (Recht `belege:anlegen`) erfasst eine Ausgabe, zu der es weder Rechnung noch Quittung gibt. Aus `documentDate`, `supplierName`, `purpose`, `reason`, `gross`, `category` und `payment` entsteht ein [Eigenbeleg](belege-ohne-rechnung.md) als PDF. Vorsteuer gibt es dafür nicht (§ 15 Abs. 1 Satz 1 Nr. 1 UStG).

Mit `buchen: true` und dem Recht `belege:buchen` ist der Beleg gleich gebucht. Geht das nicht, bleibt er als Entwurf, und `grund` sagt, was fehlt.

## Einnahme ohne Rechnung

`POST /einnahmen` bucht eine Einnahme, zu der es keine Rechnung aus OpenBuch gibt, oder mit `kind: "minderung"` eine Erstattung dazu:

```sh
curl -sf "$HABEN/einnahmen" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -H "Idempotency-Key: markt-2026-07-04" \
  -d '{"issueDate":"2026-07-04","contactId":null,"purpose":"Barverkauf Flohmarkt","taxTreatment":"regulaer","amounts":[{"taxRate":1900,"gross":11900}]}'
```

Ohne `contactId` steht sie am Sammelkontakt, ohne `number` vergibt OpenBuch eine. Danach findest du sie unter `/rechnungen`. Eine Rückfrage zur Kleinunternehmergrenze kann nur ein Mensch bestätigen; dann kommt `422`.

## Gefahrlos wiederholen

Reißt die Verbindung vor der Antwort ab, weiß dein Programm nicht, ob gebucht ist. Schick bei `POST` den Kopf `Idempotency-Key` mit einem Wert je Vorgang mit. Wiederholst du den Aufruf mit demselben Schlüssel und demselben Body, kommt einen Tag lang die erste Antwort noch einmal, mit `Idempotency-Replayed: true`, und es wird nichts doppelt gebucht.

- Derselbe Schlüssel mit einem anderen Body ergibt `422`.
- Läuft der erste Aufruf noch, kommt `409` mit `Retry-After`.
- Lehnt OpenBuch den Aufruf ab (`4xx`), ist nichts geschrieben; derselbe Schlüssel geht dann wieder.
- Bricht der erste Aufruf mit einem Fehler im Server ab (`5xx`), weiß OpenBuch nicht, wie weit er kam. Jede Wiederholung mit diesem Schlüssel bekommt dann `409` „Ergebnis unbekannt“ und bucht nichts. Sieh nach, ob es den Vorgang schon gibt, und nimm erst dann einen neuen Schlüssel.
- Gespeichert ist die Antwort verschlüsselt, nach einem Tag ist sie gelöscht.

Der Kopf geht bei jedem `POST` der API. Rechnungen, Angebote, Auftragsbestätigungen und Lieferscheine sicherst du besser mit der [externen Referenz](api-rechnungen.md#externe-referenz-eine-rechnung-je-bestellung), denn sie gilt ohne Frist.

[Zurück zur REST-API](api.md)
