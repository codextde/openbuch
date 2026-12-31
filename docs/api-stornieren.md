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
| `rechnungen:stornieren` | Rechnungen der [Quelle des Tokens](api.md#einrichten) stornieren und korrigieren, [freie Korrekturen](#freie-korrektur) anlegen |
| `belege:stornieren` | ungebuchte Belege löschen, gebuchte stornieren |
| `einnahmen:buchen` | Einnahmen ohne eigene Rechnung und ihre Minderungen buchen |

## Rechnung stornieren

`POST /rechnungen/{id}/storno` mit dem Body `{}` schreibt eine Stornorechnung mit eigener Nummer, PDF, E-Rechnung und Gegenbuchung fest, wie [in OpenBuch](rechnungen-korrigieren.md). Festgeschriebene Korrekturen der Rechnung werden mit storniert. Versendet wird nichts; das PDF holst du unter `/rechnungen/{id}/pdf`.

Ist die Rechnung schon storniert, kommt das vorhandene Storno mit `200`. Eine Rechnung aus einer anderen Quelle ergibt `403`, ein Entwurf `409`, eine teilweise ausgebuchte oder verrechnete Rechnung `422`.

## Rechnung korrigieren

`POST /rechnungen/{id}/korrektur` nimmt ganze Positionen oder einen Teil ihrer Menge zurück:

```sh
curl -sf "$HABEN/rechnungen/$RECHNUNG/korrektur" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: retoure-4711" -d '{"quantities":[{"position":2,"quantity":2000}],"festschreiben":true}'
```

- `quantities` nennt je Position die Menge in Tausendsteln, hier zwei Stück. Rabatte mindern sich im Verhältnis.
- Festgeschriebene Korrekturen zählen mit, auch die aus der App: Sind von fünf Stück schon zwei zurück, gehen noch drei, sonst kommt `422`. Von zwei gleichzeitigen Aufrufen bucht nur, was noch offen ist.
- Die Korrektur mit dem letzten Stück nimmt genau, was von der Position übrig ist. Geht das Teilen nicht auf, steht dafür eine Zeile „Rundung“ mit einem Cent darauf: 3 × 3,33 € mit 10 % Rabatt sind 8,99 € und kommen als 3,00 €, 3,00 € und 2,99 € zurück.
- Hat eine frühere Korrektur nur den Preis der Position gemindert, legst du die nächste in OpenBuch an. Hebt die letzte eine unbezahlte Rechnung ganz auf, nimm den Storno.
- `positions` nimmt die genannten Positionen ganz zurück, ohne beides alle. `rest: true` nimmt bei einer Schlussrechnung den noch offenen Rest. Nur eines der drei geht.
- Ohne `festschreiben` entsteht ein Entwurf, in dem du in OpenBuch auch Preise anpasst.
- Mit `festschreiben: true` entstehen sofort Nummer, PDF, E-Rechnung und Buchung. Spricht etwas dagegen, kommt `422`, und es bleibt auch kein Entwurf stehen.

## Freie Korrektur

`POST /rechnungen/freie-korrektur` schreibt dem Kunden etwas gut, ohne dass die Rechnung in OpenBuch steht: Jahresbonus, nachträglicher Rabatt oder eine Rechnung aus dem früheren Programm. Es gelten die Regeln der [freien Korrektur](rechnungen-freie-korrektur.md) in OpenBuch.

```sh
curl -sf "$HABEN/rechnungen/freie-korrektur" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: bonus-2026" -d '{"contactId":"'"$KUNDE"'","serviceFrom":"2026-01-01","serviceTo":"2026-12-31",
  "lines":[{"description":"Jahresbonus 2026","amount":10000,"taxRate":1900}],"reason":"Jahresbonus"}'
```

- `lines` nennt je Steuersatz einen Betrag in Cent ohne Minus, nach `priceMode` netto (Vorgabe) oder brutto.
- `concerns` nennt die betroffenen Rechnungen mit `number` und `issueDate`, sonst gibst du den Zeitraum an. Steht eine davon in OpenBuch, kommt `422`: Korrigiere sie an der Rechnung selbst.
- `taxTreatment` ist ohne Angabe `regulaer`, bei Kleinunternehmern `kleinunternehmer`; möglich sind auch `bauleistung_13b`, `reverse_charge`, `ig_lieferung` und `drittland`.
- Mit `festschreiben: true` braucht das Token Rechte für **alle** Rechnungen, denn eine freie Korrektur kommt aus keiner Quelle.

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
