---
title: "Kundenportal: Angebote online annehmen und unterschreiben"
description: >-
  Kunden nehmen Angebote online an oder unterschreiben vor Ort auf deinem Gerät; Widerrufsbelehrung, AGB und Widerruf für
  Privatkunden.
---

# Angebote online annehmen

## Annehmen oder ablehnen

Der Kunde wählt optionale Positionen und je Alternative eine Variante; die Summe rechnet mit. Er gibt Namen und E-Mail-Adresse an, unterschreibt auf Wunsch mit dem Finger und nimmt an. Privatkunden bestellen mit **Zahlungspflichtig bestellen** (§ 312j Abs. 3 BGB), direkt darüber stehen Leistungen, Gesamtpreis und Laufzeit. Ob jemand privat bestellt, sagt die Kundenart am Kontakt; ist sie ungeklärt, wählt der Kunde. Änderst du AGB, Widerrufsbelehrung oder Preise, während er die Seite offen hat, muss er sie neu laden: Angenommen wird nur, was er gesehen hat.

Mit der Annahme

- steht das Angebot auf **Angenommen**, mit der Auswahl des Kunden, und der [Webhook](webhooks.md) geht hinaus,
- legt OpenBuch das Angebot mit einer zusätzlichen Seite ab: Name, Zeitpunkt, IP-Adresse, beauftragte Positionen, Unterschrift und der Prüfwert des Angebots; die Kennung des Browsers steht nur in der Datenbank,
- bekommt der Kunde dieses PDF per E-Mail, zusammen mit AGB und Widerrufsbelehrung, und du eine Nachricht.

Ein abgelaufenes oder ersetztes Angebot lässt sich nur noch ansehen. Lehnt der Kunde ab, kann er einen Grund nennen. Nimmst du die Antwort am Angebot zurück, kann er neu antworten; die alte Erklärung bleibt erhalten.

## Vor Ort unterschreiben lassen

**Unterschreiben lassen** am offenen Angebot öffnet eine eigene Seite ohne Menü, für dein Telefon oder Tablet. Der Kunde wählt, gibt Namen und Ort an und unterschreibt mit dem Finger. Das geht auch nach Ablauf des Angebots und ohne eingeschaltetes Kundenportal.

Mit der Unterschrift endet deine Sitzung auf diesem Gerät: Der Kunde sieht nur noch einen Dank, und du meldest dich mit **Zurück zu OpenBuch** neu an. Bis dahin bist du angemeldet, bleib also dabei, solange er das Gerät hält.

Schließt du mit Privatkunden außerhalb deiner Geschäftsräume, etwa bei ihnen zu Hause, brauchen sie Widerrufsbelehrung und Vertrag auf Papier; per E-Mail nur, wenn sie zustimmen (§ 312f Abs. 1 BGB). Die Seite verlinkt die Belehrung, das Papier bringst du mit.

## Verbraucher: Belehrung und Widerruf

Privatkunden können erst online annehmen, wenn eine Widerrufsbelehrung hinterlegt und der E-Mail-Versand eingerichtet ist. **Muster für Dienstleistungen** und **Muster für Waren** setzen den amtlichen Text mit deinen Firmendaten ein (Anlage 1 zu Art. 246a § 1 Abs. 2 EGBGB). Prüf, ob er zu deinen Verträgen passt: Für manche gibt es kein Widerrufsrecht (§ 312g Abs. 2 BGB), bei Waren kommt es auf die Kosten der Rücksendung an. AGB sind freiwillig. Beide gehen als Text oder PDF; jede Änderung ist eine neue Fassung, und an jeder Annahme steht, welche galt.

Auf der Seite eines online angenommenen Angebots steht für Privatkunden **Vertrag widerrufen** (§ 356a BGB). Sie nennen Namen und E-Mail-Adresse, auf Wunsch nur einen Teil, und bekommen sofort eine Eingangsbestätigung mit Datum und Uhrzeit. Du bekommst eine Nachricht. Ob die Frist noch lief, prüfst du; OpenBuch lehnt keinen Widerruf des ganzen Vertrags ab, Teilwiderrufe nimmt die Seite drei je Vertrag an. Widerruft der Kunde den ganzen Vertrag, steht das Angebot auf **Abgelehnt**, solange keine Rechnung daraus gilt.

Damit niemand über dein Portal Fremden schreibt, gehen Eingangsbestätigungen an Adressen, die weder am Angebot noch an der Annahme stehen, höchstens 20-mal am Tag hinaus. Der Widerruf gilt trotzdem; in der Nachricht an dich steht dann, dass du den Eingang selbst bestätigen musst.

Damit das geht, solange ein Widerruf möglich ist, gilt der Link nach der Annahme mindestens 12 Monate und 14 Tage, auch wenn du das Kundenportal ausschaltest.
