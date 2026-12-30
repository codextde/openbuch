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
2. Tausche den `code` binnen 60 Sekunden mit `grant_type=authorization_code` und `code_verifier` gegen Tokens. Er gilt einmal. Mit Client-Secret meldest du dich per Basic-Header oder im Body an.
3. Lies in der Antwort `scope`: Dort stehen die erteilten Rechte, und es können weniger sein als verlangt. `GET /api/v1/token` nennt sie jederzeit.
4. Das Access-Token gilt eine Stunde. Hole mit `grant_type=refresh_token` ein neues. Jedes Refresh-Token gilt einmal; speichere immer das aus der letzten Antwort. Kommt ein altes noch einmal, gleich welches, oder ein schon eingelöster `code`, beendet OpenBuch die Verbindung, weil sie kopiert sein können.
5. Eine Verbindung endet, wenn du sie 30 Tage nicht erneuerst. Das gilt auch für [Webhooks](webhooks.md), die du mit ihr angelegt hast.

`/api/oauth/token` und `/api/oauth/revoke` nehmen je Adresse 30 Anfragen in der Minute an, `/api/oauth/register` zehn in der Stunde. Für die API gelten dieselben [Grenzen](api-grundlagen.md) wie für jedes Token.
