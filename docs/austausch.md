---
title: "Austausch mit der Steuerberatung"
description: >-
  Fragen zu Belegen, Umsätzen und Rechnungen in OpenBuch stellen und beantworten, Dateien mit der Steuerberatung
  austauschen, die Angaben zur Kanzlei pflegen und den Export so vorwählen, wie sie ihn haben möchte.
---

# Austausch mit der Steuerberatung

Statt E-Mails mit Belegkopien stehen Fragen dort, wo sie hingehören: am Beleg, am Bankumsatz oder an der Rechnung. Die Steuerberatung braucht dafür einen [Zugang](steuerberatung.md); Mitarbeiter brauchen das Recht [Austausch mit der Steuerberatung](rechte.md).

## Fragen stellen und beantworten

- **Am Beleg, am Umsatz oder an der festgeschriebenen Rechnung:** **Frage an die Steuerberatung**, Text schreiben, **Frage stellen**. Die Steuerberatung fragt an denselben Stellen dich.
- **Ohne Bezug:** unter **Austausch** auf **Frage stellen**.

Unter **Austausch** stehen alle offenen Fragen und die letzten 50 erledigten. An jeder steht, wer als Nächstes dran ist. **Erledigt** schließt eine Frage, eine neue Nachricht öffnet sie wieder. Fragen, die auf dich warten, stehen auch auf der **Übersicht** unter „Zu erledigen“, die der Steuerberatung auf ihrer Startseite.

Eine Frage lässt sich nicht löschen oder nachträglich ändern. Sie bleibt mit Namen und Zeit stehen, auch wenn der Zugang später entfernt wird, und jede Änderung steht im [Änderungsprotokoll](aenderungsprotokoll.md). An der Buchung ändert eine Frage nichts.

## Dateien

Was kein Beleg ist, etwa Lohnabrechnungen, Verträge, Bescheide oder Exporte, legt ihr unter **Austausch › Dateien** ab: **Dateien hochladen** oder hineinziehen, auf Wunsch mit Ordner („Lohn 2026“) und Notiz. Beide Seiten sehen alle Dateien, mit Größe, Zeit und wer sie abgelegt hat.

- **Bis 100 MB je Datei**, beliebig viele. Erlaubt sind PDF, Office- und Textdateien, Tabellen, Bilder, E-Mails, XML, DATEV-Dateien und ZIP; Programme und Office-Dateien mit Makros nicht.
- **Neu** steht an einer Datei der anderen Seite, bis sie dort jemand öffnet. An deinen eigenen siehst du, ob und wann das war. Neue Dateien stehen auch auf der **Übersicht** und auf der Startseite der Steuerberatung.
- **Exporte direkt ablegen:** Unter **Exporte** wählst du in der Karte **An die Steuerberatung** eine Datei für den gewählten Zeitraum, etwa Bankumsätze, Belegliste oder Jahresarchiv. Neben dem DATEV-Buchungsstapel, dem ZIP der Belege oder Rechnungen und der BWA steht **In den Austausch legen**. Beides erscheint, sobald die Steuerberatung einen Zugang hat. Was so im Austausch landet, ist die Fassung ohne Namen zum Lohn und ohne Angaben zu Zugängen, auch wenn du alles sehen darfst: Dort öffnen es alle mit dem Recht auf den Austausch.
- **Ein Beleg ist dabei?** Im Menü der Datei auf **Zu den Belegen verschieben**. Er liegt danach unter **Belege** und nicht mehr im Austausch. Das geht mit dem Recht auf Belege.
- **Löschen** kann die Firma jede Datei, die Steuerberatung ihre eigenen. Die Datei ist dann für beide weg; Name und Zeit bleiben im [Änderungsprotokoll](aenderungsprotokoll.md). OpenBuch prüft keine Aufbewahrungsfrist: Lade vorher herunter, was du aufbewahren musst ([§ 147 AO](https://www.gesetze-im-internet.de/ao_1977/__147.html)).

Die Dateien liegen auf deinem Server neben den Belegen, sind im [Backup](installation-backup.md) und mit `STORAGE_ENCRYPTION_KEY` [verschlüsselt](installation-konfiguration.md#belegdateien-verschlüsseln). Das Jahresarchiv enthält sie nicht.

## Zu klären

Umsätze, von denen niemand weiß, wofür sie waren, buchst du im [Bankabgleich](bank-direkt-buchen.md#zu-klären) als **Zu klären**. Unter **Austausch** stehen sie in einer Liste mit Notiz und offenen Fragen; **Neu zuordnen** hebt die Buchung auf und öffnet den Umsatz. Vor der Voranmeldung, der Jahreserklärung und dem Jahresabschluss erinnert OpenBuch daran. Offen bleibt das Jahr, in dem das Geld floss, auch wenn du den Umsatz erst im nächsten als „Zu klären“ buchst. Ist dieses Jahr schon abgeschlossen, bleibt ein Hinweis stehen; spätere Jahre lassen sich trotzdem abschließen.

Ein Beleg, zu dem noch etwas offen ist, bleibt dagegen ungebucht: Frage stellen, Antwort abwarten, dann buchen.

## E-Mail bei Neuem

Ist der [E-Mail-Versand](einrichtung-email.md) eingerichtet, bekommt die andere Seite eine E-Mail, wenn etwas Neues da ist, höchstens eine in der Stunde. Sie nennt nur, dass etwas da ist, nicht den Inhalt. Jeder schaltet sie unter **Austausch** für sich ab, und wer das Recht verliert, bekommt keine mehr. Im [SSO-Modus](installation-sso.md) gibt es keine, weil die Adressen dort dem Anmeldedienst gehören.

## Meine Steuerberatung

Unter **Einstellungen › Meine Steuerberatung** trägst du ein, wie ihr zusammenarbeitet, und die Kontaktdaten der Kanzlei. Darunter stehen ihre Zugänge und die Berater- und Mandantennummer für den [DATEV-Export](exporte-datev.md). Auf Wunsch gibt OpenBuch dort auch [jeden Beleg von selbst per E-Mail weiter](kanzlei-belegversand.md).

Hast du noch keine, führt der Link in das amtliche Steuerberaterverzeichnis der Bundessteuerberaterkammer.

## Empfehlung für den Export

Auf ihrer Startseite legt die Steuerberatung fest, welche Datei sie wie oft braucht und, beim Buchungsstapel, wie die Umsatzsteuer darin steht. Du siehst die Empfehlung beim Export; der DATEV-Download ist so vorgewählt, und du kannst ihn trotzdem anders herunterladen.

[Zurück zur Übersicht](ueberblick.md)
