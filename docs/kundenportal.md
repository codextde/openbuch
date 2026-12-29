---
title: "Kundenportal: Angebote online annehmen, Rechnungen online bezahlen"
description: >-
  Kunden öffnen Angebote, Rechnungen und Lieferscheine über einen geheimen Link, nehmen Angebote online an, unterschreiben
  vor Ort oder bezahlen über Stripe, Mollie oder PayPal; Schutz, Widerrufsrecht und eigene Adresse.
---

# Kundenportal

Mit dem Kundenportal öffnet ein Kunde einen Beleg über einen Link, ohne Konto und Passwort. Er sieht den Beleg am Handy oder am Rechner, lädt PDF, E-Rechnung und Anhänge herunter, nimmt Angebote an oder lehnt sie ab und [bezahlt Rechnungen online](#online-bezahlen). Ab Werk ist es aus. Du schaltest es unter **Einstellungen › Rechnungen › Kundenportal einrichten** ein.

## Links

An jedem festgeschriebenen Angebot, jeder Auftragsbestätigung, jedem Lieferschein und jeder Rechnung steht dann die Karte **Kundenlink**. **Link kopieren** legt einen neuen Link an. OpenBuch zeigt ihn nur in diesem Moment, gespeichert ist nur ein Prüfwert; brauchst du ihn noch einmal, legst du einen neuen an. Alle Links eines Belegs gelten nebeneinander. Die Karte zeigt je Link, wann er entstand, an wen er ging, wann er zuletzt geöffnet wurde und bis wann er gilt. **Zurückziehen** sperrt ihn sofort.

In E-Mails setzt der Platzhalter `{kundenlink}` den Link ein, in den [Vorlagen](rechnungen.md#per-e-mail-versenden) oder von Hand im Formular. Er entsteht erst beim Senden, auch bei einem geplanten Versand. Mit **Link in jede E-Mail setzen** steht er von selbst vor der Grußformel, wenn die Vorlage ihn nicht nennt.

Links gelten 90 Tage, einstellbar von 7 bis 730, mindestens aber bis 14 Tage nach der Frist des Belegs.

## Schutz

- Zum Öffnen braucht der Kunde die Postleitzahl der Anschrift auf dem Beleg. Fehlt sie, schickt OpenBuch ihm einen Code per E-Mail, der zehn Minuten und einmal gilt.
- Nach fünf falschen Eingaben ist ein Link 15 Minuten gesperrt, nach 20 ganz, bis du ihn an der Karte freigibst. Eine Adresse im Netz darf in einer Stunde 20-mal falsch liegen, über alle Links zusammen.
- Ob es einen Link gibt, verrät die Seite nicht: Sie fragt für jeden gleich und antwortet gleich.
- Nach dem Öffnen gilt ein Cookie für zwölf Stunden, nur für diesen einen Link. Mit deiner Anmeldung hat es nichts zu tun.
- Wer einen Beleg öffnet, herunterlädt oder beantwortet, steht im Verlauf des Links und im [Änderungsprotokoll](buchhaltung.md).

Im [Nur-Lesen-Betrieb](installation-konfiguration.md) lassen sich Belege ansehen, aber nicht beantworten.

## Angebote annehmen

Der Kunde wählt optionale Positionen und je Alternative eine Variante; die Summe rechnet mit. Er gibt Namen und E-Mail-Adresse an, unterschreibt auf Wunsch mit dem Finger und nimmt an. Privatkunden bestellen mit **Zahlungspflichtig bestellen** (§ 312j Abs. 3 BGB), direkt darüber stehen Leistungen, Gesamtpreis und Laufzeit. Ob jemand privat bestellt, sagt die Kundenart am Kontakt; ist sie ungeklärt, wählt der Kunde.

Mit der Annahme

- steht das Angebot auf **Angenommen**, mit der Auswahl des Kunden, und der [Webhook](webhooks.md) geht hinaus,
- legt OpenBuch das Angebot mit einer zusätzlichen Seite ab: Name, Zeitpunkt, IP-Adresse, beauftragte Positionen, Unterschrift und der Prüfwert des Angebots,
- bekommt der Kunde dieses PDF per E-Mail, zusammen mit AGB und Widerrufsbelehrung, und du eine Nachricht.

Ein abgelaufenes oder ersetztes Angebot lässt sich nur noch ansehen. Lehnt der Kunde ab, kann er einen Grund nennen. Nimmst du die Antwort am Angebot zurück, kann er neu antworten; die alte Erklärung bleibt erhalten.

## Vor Ort unterschreiben lassen

**Unterschreiben lassen** am offenen Angebot öffnet eine eigene Seite ohne Menü, für dein Telefon oder Tablet. Der Kunde wählt, gibt Namen und Ort an und unterschreibt mit dem Finger. Das geht auch nach Ablauf des Angebots und ohne eingeschaltetes Kundenportal.

Schließt du mit Privatkunden außerhalb deiner Geschäftsräume, etwa bei ihnen zu Hause, brauchen sie Widerrufsbelehrung und Vertrag auf Papier; per E-Mail nur, wenn sie zustimmen (§ 312f Abs. 1 BGB). Die Seite verlinkt die Belehrung, das Papier bringst du mit.

## Verbraucher: Belehrung und Widerruf

Privatkunden können erst online annehmen, wenn eine Widerrufsbelehrung hinterlegt und der E-Mail-Versand eingerichtet ist. **Muster für Dienstleistungen** und **Muster für Waren** setzen den amtlichen Text mit deinen Firmendaten ein (Anlage 1 zu Art. 246a § 1 Abs. 2 EGBGB). Prüf, ob er zu deinen Verträgen passt: Für manche gibt es kein Widerrufsrecht (§ 312g Abs. 2 BGB), bei Waren kommt es auf die Kosten der Rücksendung an. AGB sind freiwillig. Beide gehen als Text oder PDF; jede Änderung ist eine neue Fassung, und an jeder Annahme steht, welche galt.

Auf der Seite eines online angenommenen Angebots steht für Privatkunden **Vertrag widerrufen** (§ 356a BGB). Sie nennen Namen und E-Mail-Adresse, auf Wunsch nur einen Teil, und bekommen sofort eine Eingangsbestätigung mit Datum und Uhrzeit. Du bekommst eine Nachricht. Ob die Frist noch lief, prüfst du; OpenBuch lehnt keinen Widerruf ab. Widerruft der Kunde den ganzen Vertrag, steht das Angebot auf **Abgelehnt**, solange noch keine Rechnung daraus entstanden ist.

Damit das geht, solange ein Widerruf möglich ist, gilt der Link nach der Annahme mindestens 12 Monate und 14 Tage, auch wenn du das Kundenportal ausschaltest.

## Online bezahlen

Auf der Seite einer offenen Rechnung steht **Online bezahlen**, sobald ein Zahlungsdienstleister verbunden ist. Der Kunde zahlt auf der Seite des Anbieters, das Geld geht direkt auf dein Konto dort. Du richtest es unter **Einstellungen › Rechnungen › Online bezahlen einrichten** ein:

| Anbieter | Zugang | Webhook |
| --- | --- | --- |
| Stripe | Eingeschränkter Schlüssel (`rk_live_…`): Schreiben auf Checkout Sessions, Lesen auf Payment Intents, Charges, Balance, Konto und Payment Method Configurations | `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired` |
| Mollie | Live-Schlüssel des Website-Profils (`live_…`) | nichts einzurichten |
| PayPal | Client-ID und Secret einer Live-App, mit **Transaction Search** für den Abruf der Umsätze | `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.PENDING`, `PAYMENT.CAPTURE.DENIED` |

Welche Zahlungsarten der Kunde sieht, stellst du beim Anbieter ein. Schlüssel aus dem Testmodus nimmt OpenBuch nicht an.

Der **Webhook** ist freiwillig: Mit ihm erfährt OpenBuch sofort von einer Zahlung, ohne ihn, wenn der Kunde zurückkommt, sonst stündlich. Seine Adresse steht in den Einstellungen, etwa `https://kunden.example.de/api/eingang/zahlung/stripe`. Trag danach bei Stripe das Signaturgeheimnis (`whsec_…`) und bei PayPal die Webhook-ID ein. Eine Meldung ist nur ein Anstoß, den Stand holt OpenBuch immer selbst beim Anbieter.

**Welche Rechnungen:** alle in Euro ab 0,50 €, die per Überweisung zu zahlen und noch offen sind. Stornierte, abgetretene, bereits bezahlte Rechnungen und solche mit [Lastschrift](rechnungen-zahlung.md#lastschrift) nicht. Die Vorgabe gilt für jede Rechnung; an der Karte **Online bezahlen** der Rechnung schaltest du sie einzeln aus oder ein.

**Wie viel:** was offen ist. Bis zum Ende der Frist zieht OpenBuch das [Skonto](rechnungen-zahlung.md#skonto) ab, bei [Ratenzahlung](rechnungen-zahlung.md#ratenzahlung) zahlt der Kunde fällige Raten, sonst die nächste. Der Link einer Mahnung führt zur Rechnung; Mahngebühr und Zinsen sind darin nicht enthalten. Die Gebühr des Anbieters trägst du, OpenBuch schlägt sie nicht auf (§ 270a BGB).

**Link und QR-Code:** In [E-Mails](#links) mit `{kundenlink}` steht der Weg zum Bezahlen, auch `{zahlungslink}` führt dann dorthin. Mit **QR-Code zum Bezahlen auf neue Rechnungen drucken** steht er neben dem GiroCode, an der Stelle des [Zahlungslinks](rechnungen-zahlung.md#zahlungslink). Dafür braucht das Kundenportal eine Adresse mit `https://` und der Kunde eine Postleitzahl oder E-Mail-Adresse.

**Danach:** Der Kunde sieht sofort, dass bezahlt ist. Gebucht wird, wenn der Umsatz über den [Abruf von Stripe oder PayPal](bank-zahlungsdienstleister.md#verbindungen-über-die-api) da ist; dafür verbindest du dasselbe Konto auch bei den Konten. OpenBuch ordnet die Zahlung der Rechnung zu, bucht Skonto aus, und die Gebühr kommt als eigener Umsatz. Umsätze von Mollie ruft OpenBuch nicht ab: Dort ordnest du die Auszahlung auf dem Bankkonto zu.

Eine SEPA-Lastschrift beim Anbieter braucht einige Tage. So lange steht die Zahlung an der Rechnung auf **In Bearbeitung**, und die Rechnung lässt sich nicht mahnen, höchstens 14 Tage lang. Scheitert die Lastschrift, ist die Rechnung wieder offen, und der Kunde kann neu bezahlen. Erstattest du eine Zahlung, machst du das beim Anbieter; die Erstattung kommt als Umsatz.

## Impressum und Datenschutz

Die Seite nennt Firma, Anschrift, Kontakt, Register und USt-IdNr. aus deinen Firmendaten. Trag dazu die Adressen deines Impressums und deiner Datenschutzhinweise ein und nenn dort das Kundenportal: Es verarbeitet Name, E-Mail-Adresse, IP-Adresse und Unterschrift, um den Vertrag nachzuweisen. Bezahlt der Kunde online, nenn auch den Zahlungsdienstleister; OpenBuch gibt ihm Rechnungsnummer und Betrag weiter.

## Eigene Adresse

Das Kundenportal muss für deine Kunden erreichbar sein, der Rest von OpenBuch nicht. Trag unter **Eigene Adresse** einen Namen ein, etwa `https://kunden.example.de`, der auf dieselbe Instanz zeigt. Unter ihm liefert OpenBuch nur das Kundenportal aus, keine Anmeldung und keine anderen Seiten. Am Proxy davor gibst du am besten nur diese Pfade frei:

```
kunden.example.de {
	@portal path /k/* /api/k/* /api/eingang/zahlung/* /assets/* /favicon.svg /apple-touch-icon.png
	handle @portal {
		reverse_proxy app:3000
	}
	handle {
		respond 404
	}
}
```

Der Proxy muss den Host-Namen weiterreichen (Caddy und Traefik tun das von selbst) und die Adresse des Kunden in `X-Forwarded-For` schreiben, sonst zählen die Grenzen für alle Kunden zusammen.
