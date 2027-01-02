---
title: "Apps per OAuth verbinden: Zugriff mit einem Klick statt mit einem Token"
description: >-
  Eine App oder ein Dienst verbindet sich per OAuth 2.1 mit der REST-API von OpenBuch: App eintragen, Rechte zulassen,
  Zugang erneuern und trennen. Mit allen Adressen für Entwickler.
---

# Apps verbinden

Statt ein [API-Token](api.md#einrichten) zu kopieren, kannst du eine App mit einem Klick verbinden: Die App schickt dich zu OpenBuch, OpenBuch zeigt dir, welche Rechte sie möchte, und du lässt sie zu. Das geht mit jeder App, die OAuth 2.1 mit PKCE spricht.

## App eintragen

1. **Einstellungen › KI-Assistenten und API** öffnen; der Zugang muss eingeschaltet sein.
2. Unter **Apps verbinden (OAuth)** den Namen der App und ihre **Rücksprungadresse** eintragen. Die Adresse nennt dir die App, oft als „Redirect URI“ oder „Callback URL“. Sie muss mit `https://` beginnen; `http://` geht nur auf demselben Rechner (`localhost`).
3. **App eintragen** und Client-ID und Client-Secret in der App hinterlegen. Das Secret siehst du nur jetzt.
4. In der App auf „Verbinden“ klicken. OpenBuch fragt nach deiner Anmeldung und zeigt die Rechte.

Mit **Apps dürfen sich selbst anmelden** entfallen die Schritte 2 und 3 bei Apps, die sich nach RFC 7591 selbst registrieren. Ab Werk ist das aus. Zugriff bekommt eine App in jedem Fall erst mit deinem „Zulassen“. Schaltest du es wieder aus, laufen verbundene Apps weiter; neu verbinden kann sich dann nur eine eingetragene App.

## Rechte zulassen

- Jedes verlangte Recht steht einzeln da und lässt sich abwählen. Mehr, als hier steht, bekommt die App nie.
- Was ohne Klick in OpenBuch wirkt, etwa Festschreiben, Buchen, Stornieren, Mahnen und das Ändern der Bankverbindung eines Kontakts, steht unter einer eigenen Überschrift und ist ab Werk nicht angehakt. Für Rechte an Rechnungen einer Quelle wählst du die [Quelle](api-festschreiben.md) dazu.
- Zulassen geht nur in den ersten fünf Minuten nach der Anmeldung; sonst meldest du dich dort noch einmal an.
- Braucht die App später mehr, schickt sie dich wieder auf diese Seite. Neue Rechte sind mit „neu“ markiert. Mit „Zulassen“ gelten die Rechte, die dann angehakt sind; die alten Zugangsdaten gelten sofort nicht mehr. Lässt du dabei ein Recht weg, meldet OpenBuch der App auch die Ereignisse nicht mehr, die es brauchen; ein Webhook ohne übriges Ereignis ist gelöscht.

Die Verbindung steht unter **API-Tokens** mit ihren Rechten. **Widerrufen** trennt sie sofort. **Entfernen** bei der App trennt sie auch und sperrt ihre Client-ID.

## Für Entwickler

| Zweck | Adresse |
| --- | --- |
| Rechte und Autorisierungsserver (RFC 9728) | `GET /.well-known/oauth-protected-resource/api/v1` |
| Alle Endpunkte (RFC 8414) | `GET /.well-known/oauth-authorization-server` |
| Zustimmung | `/oauth/autorisieren` |
| Tokens holen und erneuern | `POST /api/oauth/token` |
| Trennen (RFC 7009) | `POST /api/oauth/revoke` |
| Selbst anmelden (RFC 7591), wenn der Inhaber es erlaubt | `POST /api/oauth/register` |

Ohne gültiges Token antwortet die API mit `401` und nennt im Header `WWW-Authenticate` die Adresse der Metadaten. Ein Nutzer muss also nur die Adresse seines OpenBuch eintragen.

1. Schicke den Nutzer zu `/oauth/autorisieren` mit `response_type=code`, `client_id`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method=S256` und `scope`. In `scope` stehen die [Rechte](api.md#einrichten) mit Leerzeichen getrennt, etwa `kontakte:schreiben rechnungen:entwuerfe`. Ein unbekanntes Recht gibt `invalid_scope`. PKCE ist Pflicht, auch mit Client-Secret.
2. Vergleiche `iss` in der Antwort Zeichen für Zeichen mit der Adresse des OpenBuch, zu dem du den Nutzer geschickt hast, ohne Schrägstrich am Ende. Nimm dafür die Adresse, die du selbst aufgerufen hast: In `issuer` seiner Metadaten kann ein fremder Server jede nennen. Fehlt `iss` oder weicht es ab, brich ab und schicke `code` und `code_verifier` an niemanden. Sonst kann ein fremder Server, der deinen Nutzer zu einem anderen OpenBuch weiterleitet, dessen Code einsammeln. Auch eine Antwort mit `error` trägt `iss` (RFC 9207).
3. Tausche den `code` binnen 60 Sekunden mit `grant_type=authorization_code` und `code_verifier` gegen Tokens. Er gilt einmal. Mit Client-Secret meldest du dich per Basic-Header oder im Body an.
4. Lies in der Antwort `scope`: Dort stehen die erteilten Rechte, und es können weniger sein als verlangt. `GET /api/v1/token` nennt sie jederzeit.
5. Das Access-Token gilt eine Stunde. Hole mit `grant_type=refresh_token` ein neues. Jedes Refresh-Token gilt einmal; speichere immer das aus der letzten Antwort. Kommt ein altes noch einmal, gleich welches, oder ein schon eingelöster `code`, beendet OpenBuch die Verbindung, weil sie kopiert sein können.
6. Eine Verbindung endet, wenn du sie 30 Tage nicht erneuerst. Das gilt auch für [Webhooks](webhooks.md), die du mit ihr angelegt hast.

`/api/oauth/token` und `/api/oauth/revoke` nehmen je Adresse 30 Anfragen in der Minute an, `/api/oauth/register` zehn in der Stunde. Für die API gelten dieselben [Grenzen](api-grundlagen.md) wie für jedes Token.

## Die OpenBuch-App

Die [App für Handys](app.md) ist ein eingebauter Client. Sie nutzt dieselben OAuth-Endpunkte; was hier steht, gilt nur für sie. Erlaubt ein Inhaber die App, geht das auch ohne den Zugang für die API. Eigene Programme verbindest du wie oben: Die Rechte `app:sitzung` und `app:mitteilungen` vergibt OpenBuch an keinen anderen Client.

| Eigenheit | Wert |
| --- | --- |
| `client_id` | `openbuch-app`, ohne Secret, mit PKCE |
| `redirect_uri` | nur `de.codext.openbuch://verbunden`; für alle anderen bleibt `https://` Pflicht |
| `scope` | `belege:anlegen uebersicht:lesen app:sitzung app:mitteilungen`, erteilt wird, was die Person darf |
| `geraet` | Name des Geräts bei `/oauth/autorisieren`, höchstens 60 Zeichen |
| Wer zustimmt | jede Person für ihr eigenes Gerät, nicht nur Inhaber |
| QR-Code | `https://<server>/app/verbinden`, mit [mehreren Firmen](mehrere-firmen.md) `https://<server>/f/<Kürzel>/app/verbinden`; alles davor ist die Basisadresse |
| Link in die App | `de.codext.openbuch://verbinden?adresse=<Basisadresse>` |

Jedes Verbinden legt eine neue Verbindung an. Die App beendet die alte selbst mit `DELETE /api/app/verbindung`.

`iss` ist für die App genau die Basisadresse, bei der sie den Versuch begonnen hat, ohne Schrägstrich am Ende. Sie merkt sich Basisadresse, `state` und `code_verifier` zusammen und bricht ab, wenn `iss` fehlt oder abweicht. Kommt die Adresse aus einem Link oder QR-Code, zeigt sie sie groß an und fragt, bevor sie den Browser öffnet.

`invalid_grant` beim ersten Einlösen heißt auch: Die Person hat sich im Browser inzwischen abgemeldet. Dann verbindet sie neu.

### Endpunkte

Alle liegen hinter der Basisadresse und antworten mit `Cache-Control: no-store`. Fehler haben die [übliche Form](api-grundlagen.md).

| Aufruf | Recht | Antwort |
| --- | --- | --- |
| `GET /api/app/info` | ohne Anmeldung | `produkt`, `version`, `schnittstelle`, `verbinden` (ob die Firma die App erlaubt) |
| `POST /api/app/sitzung` mit `{"ziel": "/belege"}` | `app:sitzung` | `url` für die Web-Ansicht, `gueltigBis` |
| `GET /api/app/kennzahlen?zeitraum=monat` | `uebersicht:lesen` | `zeitraum`, `von`, `bis`, `einnahmen`, `ausgaben`, `ergebnis`, `offen`, `ueberfaellig`, `ueberfaelligAnzahl`, `belegeZuPruefen`, `stand` |
| `GET /api/app/mitteilungen?nach=<cursor>` | `app:mitteilungen` | `data` mit `id`, `titel`, `text`, `pfad`, `zeit`, `gelesen`; dazu `cursor` |
| `GET /api/app/verbindung` | eines der vier | `firma`, `person`, `geraet`, `seit` |
| `DELETE /api/app/verbindung` | eines der vier | `204`; danach sind Tokens und Sitzung tot. Geht auch, wenn die Firma die App nicht mehr erlaubt |
| `POST /api/v1/belege` | `belege:anlegen` | wie in [Belege hochladen](api-belege.md), mit `Idempotency-Key` |

- **`zeitraum`:** `monat`, `vormonat`, `quartal`, `jahr` oder `vorjahr`. Beträge sind Cent und dieselben wie auf der Übersicht. `belegeZuPruefen` ist `null`, wenn die Person keine Belege sehen darf.
- **`nach`:** Ohne `nach` kommen die neuesten 50, mit `nach` nur, was seitdem dazukam. In der Ruhezeit der Person bleibt die Antwort mit `nach` leer und `cursor` stehen. `cursor` ist `null`, solange es noch keine Mitteilung gab.
- **Andere Endpunkte** der REST-API und `/api/mcp` nehmen das Token nicht an.

| Antwort | Heißt für die App |
| --- | --- |
| `401` mit frischem Token | getrennt, neu verbinden. Das passiert auch, wenn ein Inhaber die Rechte der Person ändert |
| `403 forbidden` | die Firma erlaubt die App nicht mehr, oder der Person fehlt das Recht; `info` zeigt, welches von beiden. Verbindung behalten |
| `403 anmeldung_noetig` | nur bei `sitzung` mit [Single Sign-on](installation-sso.md): letzte Anmeldung länger als zwölf Stunden her, neu verbinden |
| `429` | später noch einmal |

### Web-Ansicht

`url` aus `sitzung` gilt einmal und 60 Sekunden, je Gerät nur die zuletzt geholte. Sie setzt den Sitzungscookie und leitet auf `ziel` weiter. Das ist ein Pfad dieser Firma, sonst kommt `400 validation_failed`. Je Gerät gibt es eine Sitzung, die nächste beendet die vorige.

Die Kennung der Web-Ansicht endet mit `OpenBuchApp/<Version> (ios)` oder `(android)`. Ohne sie antwortet `url` mit `403`, ebenso in einem Browser mit [App-Sperre](handy.md#app-sperre) und auf jeden Aufruf, der von einer Seite ausgeht, auch von einer eigenen: Lade `url` immer als neue Adresse der Web-Ansicht, nie mit `location.assign`. Führt eine Seite auf `/login`, ist die Sitzung zu Ende: Die App holt eine neue und öffnet die Seite damit noch einmal. Ihre eigene Sperre fragt sie, bevor sie eine Sitzung holt.

Was in der App nicht geht, blendet OpenBuch aus: installieren, Scanner im Browser, Mitteilungen im Browser, Drucken, Abmelden und den Schalter der App-Sperre. Der Rest läuft über `window.ReactNativeWebView.postMessage`:

| Nachricht | Was die App tut |
| --- | --- |
| `{"art": "scannen"}` | ihren Scanner öffnen |
| `{"art": "datei", "url": "/api/…", "name": "…"}` | die Adresse mit den Cookies der Seite laden und die Vorschau des Handys zeigen. `url` ist immer ein Pfad dieses Servers, `name` nie ein Pfad; die App prüft beides selbst noch einmal. Nennt die Antwort im Header `Content-Disposition` einen Namen, gilt der |
| `{"art": "daten", "name": "…", "base64": "…"}` | dasselbe mit einer Datei, die erst auf der Seite entstanden ist |

### Tokens erneuern

Ein Handy verliert mitten in der Antwort das Netz. Deshalb darf die App das direkt vorige Refresh-Token zehn Minuten lang noch einmal einlösen, solange kein Token aus der verlorenen Antwort benutzt wurde; deren Paar gilt dann nicht mehr. Jedes ältere beendet die Verbindung wie bei allen anderen.

Solange die Firma die App nicht erlaubt, erneuert OpenBuch nichts. Abmelden geht trotzdem: Ist das Access-Token abgelaufen, nimmt `POST /api/oauth/revoke` das Refresh-Token an.
