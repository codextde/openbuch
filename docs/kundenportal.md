---
title: "Kundenportal: Belege über einen Link zeigen"
description: >-
  Kunden öffnen Angebote, Rechnungen und Lieferscheine über einen geheimen Link: Links anlegen und zurückziehen, Schutz,
  Impressum und eine eigene Adresse für das Portal.
---

# Kundenportal

Mit dem Kundenportal öffnet ein Kunde einen Beleg über einen Link, ohne Konto und Passwort. Er sieht den Beleg am Handy oder am Rechner, lädt PDF, E-Rechnung und Anhänge herunter, [nimmt Angebote an](kundenportal-angebote.md) oder lehnt sie ab und [bezahlt Rechnungen online](kundenportal-bezahlen.md). Ab Werk ist es aus. Du schaltest es unter **Einstellungen › Rechnungen › Kundenportal einrichten** ein.

## Links

An jedem festgeschriebenen Angebot, jeder Auftragsbestätigung, jedem Lieferschein und jeder Rechnung steht dann die Karte **Kundenlink**. **Link kopieren** legt einen neuen Link an. OpenBuch zeigt ihn nur in diesem Moment, gespeichert ist nur ein Prüfwert; brauchst du ihn noch einmal, legst du einen neuen an. Alle Links eines Belegs gelten nebeneinander. Die Karte zeigt je Link, wann er entstand, an wen er ging, wann er zuletzt geöffnet wurde und bis wann er gilt. **Zurückziehen** sperrt ihn sofort.

In E-Mails setzt der Platzhalter `{kundenlink}` den Link ein, in den [Vorlagen](rechnungen-versenden.md#per-e-mail-versenden) oder von Hand im Formular. Er entsteht erst beim Senden, auch bei einem geplanten Versand. Mit **Link in jede E-Mail setzen** steht er von selbst vor der Grußformel, wenn die Vorlage ihn nicht nennt.

Links gelten 90 Tage, einstellbar von 7 bis 730, mindestens aber bis 14 Tage nach der Frist des Belegs.

## Schutz

- Zum Öffnen braucht der Kunde die Postleitzahl der Anschrift auf dem Beleg. Fehlt sie, schickt OpenBuch ihm einen Code per E-Mail, der zehn Minuten und einmal gilt.
- Nach fünf falschen Eingaben ist ein Link 15 Minuten gesperrt, nach 20 ganz, bis du ihn an der Karte freigibst. Wer den Beleg schon geöffnet hat, bleibt auf der Seite. Eine Adresse im Netz darf in einer Stunde 20-mal falsch liegen, über alle Links zusammen.
- Ob es einen Link gibt, verrät die Seite nicht: Sie fragt für jeden gleich und antwortet gleich.
- Nach dem Öffnen gilt ein Cookie für zwölf Stunden, nur für diesen einen Link. Mit deiner Anmeldung hat es nichts zu tun.
- Öffnen, Herunterladen und Antworten stehen im Verlauf des Links und im [Änderungsprotokoll](buchhaltung-unveraenderbar.md), dieselbe Datei höchstens einmal in der Stunde.

Im [Nur-Lesen-Betrieb](installation-konfiguration.md) lassen sich Belege ansehen, aber nicht beantworten.

## Impressum und Datenschutz

Die Seite nennt Firma, Anschrift, Kontakt, Register und USt-IdNr. aus deinen Firmendaten. Trag dazu die Adressen deines Impressums und deiner Datenschutzhinweise ein und nenn dort das Kundenportal: Nimmt ein Kunde ein Angebot an, speichert es Name, E-Mail-Adresse, IP-Adresse, Kennung des Browsers (User-Agent) und Unterschrift, um den Vertrag nachzuweisen, bei einem Widerruf Name, E-Mail-Adresse und IP-Adresse. Diese Angaben lassen sich nicht mehr löschen. Bei einer Ablehnung hält OpenBuch weder IP-Adresse noch Browser fest. Bezahlt der Kunde online, nenn auch den Zahlungsdienstleister; OpenBuch gibt ihm Rechnungsnummer und Betrag weiter.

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
