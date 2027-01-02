---
title: "Benachrichtigungen: was du erfährst und wie"
description: >-
  Aufgaben, Kommentare, Zahlungseingänge, große Abbuchungen und Kartenzahlungen ohne Beleg: als Glocke in OpenBuch, per E-Mail
  oder als Mitteilung auf Handy und Rechner, für jede Person getrennt gewählt, mit Ruhezeit.
---

# Benachrichtigungen

Die Glocke oben in der Navigation zeigt, wie viel Neues es für dich gibt. Ein Klick öffnet die Liste; jeder Eintrag führt dorthin, wo etwas zu tun ist. Nach 90 Tagen verschwinden sie von selbst.

## Was du erfahren willst

Unter der Liste wählt jede Person für sich, was sie auf welchem Weg erfährt:

| Anlass | Wann |
| --- | --- |
| Neue Aufgabe für dich | Jemand gibt dir eine [Aufgabe](aufgaben.md) |
| Erinnerung an eine Aufgabe | zum Zeitpunkt, der an der Aufgabe steht |
| Kommentare | Jemand nennt dich mit `@Name` oder antwortet, wo du schon geschrieben hast |
| Neues unter „Meine Unterlagen“ | Für dich liegt eine neue Abrechnung oder Bescheinigung bereit; nur für [verbundene Mitarbeiter](meine-unterlagen.md#nachricht-bei-neuem) |
| Kundenportal | Ein Kunde nimmt ein Angebot an, lehnt es ab, widerruft oder bezahlt online |

Was du selbst tust, meldet OpenBuch dir nicht. Mitarbeiter erfahren nur, was sie auch [öffnen dürfen](rechte.md#aufgaben-kommentare-und-benachrichtigungen); für die Konten brauchen sie das Recht „Bank“, Störungen beim Abruf gehen an Inhaber.

### Von den Konten

| Anlass | Wann |
| --- | --- |
| Zahlungseingang | Geld kommt an, ab dem Betrag, den du einträgst |
| Größere Abbuchung | Mehr als dein Betrag geht ab; ab Werk 1.000 € |
| Kartenzahlung ohne Beleg | Es liegt noch kein freier Beleg über den Betrag da. Ein Tipp öffnet den Umsatz, dort nimmst du den Beleg gleich mit der Kamera auf |
| Rücklastschrift | Die Bank hat eine Lastschrift zurückgegeben, mit dem Grund, wenn sie ihn nennt |
| Niedriger Kontostand | Ein Geschäftskonto fällt unter deinen Betrag, einmal bis zur Erholung |
| Kontoabruf gestört | Eine Verbindung liefert seit zwei Tagen keine Umsätze oder will eine Freigabe, oder der Abruf eines Zahlungsdienstes ist zweimal nacheinander gescheitert |

OpenBuch sieht stündlich nach neuen Umsätzen; schneller als der [Abruf der Bank](bank-verbinden.md#täglicher-abruf) ist es damit nicht. Mehr als drei gleiche Meldungen auf einmal stehen in einer Zeile. Umsätze, die älter als zehn Tage sind, etwa aus einem hochgeladenen Kontoauszug, meldet es nicht, ebenso wenig private Konten und Umbuchungen zwischen deinen Konten, auch die Abrechnung der Kreditkarte und die Auszahlung von PayPal. Liefert die Bank einen Umsatz [vielleicht doppelt](bank-dubletten.md), kommt keine zweite Meldung, bis du ihn als eigenen Umsatz bestätigst.

**Löhne** bleiben außen vor: Zahlungen an Mitarbeiter und Krankenkassen, Lohnüberweisungen aus OpenBuch, Umsätze mit dem Namen eines Mitarbeiters und alles, was nach Gehalt, Bezügen, Weihnachtsgeld, Lohnsteuer oder Pfändung aussieht, meldet OpenBuch niemandem, auch nicht als größere Abbuchung oder wenn die Bank eine Zahlung zurückgibt.

### Belege und Termine

| Anlass | Wann |
| --- | --- |
| Neuer Beleg zu prüfen | Er kam [per E-Mail](belege-email.md), über ein Programm, oder jemand anderes hat ihn hochgeladen |
| Rechnung überfällig | Am Morgen nach der Fälligkeit |
| Steuertermin | An denselben Tagen vorher wie die [Erinnerung per E-Mail](fristen.md#erinnerungen-per-e-mail), und einmal, wenn er überfällig ist |
| Postfach für Belege gestört | Der [Abruf](belege-email.md#wenn-etwas-nicht-klappt) scheitert, und auch der nächste nach frühestens einer halben Stunde; ab Werk auch per E-Mail |
| Übertragung an DATEV braucht dich | DATEV hat einen Monat [abgelehnt](datev-direkt.md#wenn-etwas-nicht-klappt), die Anmeldung ist abgelaufen, es ist offen, ob ein Stapel ankam, oder einer steht dort doppelt; ab Werk auch per E-Mail |
| Belegversand an die Kanzlei gestört | Dein Postfach nimmt die [Belege an die Kanzlei](kanzlei-belegversand.md#was-nicht-ankommt) zweimal nacheinander nicht an; ab Werk auch per E-Mail |
| Ausfall der TSE an der Ladenkasse | Die [TSE](ladenkasse-verkaufen.md#fällt-die-tse-aus) fällt aus, und noch einmal, wenn es länger als einen Tag dauert; nur für den Inhaber, ab Werk auch per E-Mail |
| Jeden Morgen: was wartet | Belege zu prüfen, überfällige Rechnungen, Umsätze ohne Zuordnung, Termine und Störungen, wenn sich etwas geändert hat |
| Jeden Montag: was wartet | Dasselbe einmal in der Woche |

Die beiden Überblicke sind ab Werk aus. Wartet nichts, kommt nichts. Bei jeder Person zählt nur, was sie öffnen darf. Mehr als drei neue Belege auf einmal stehen in einer Zeile.

## Per E-Mail

Dafür muss der [E-Mail-Versand](einrichtung-email.md) eingerichtet sein. Die Mails gehen an die Adresse, mit der du dich anmeldest. **Gleich** schickt höchstens eine E-Mail je Viertelstunde, **Einmal am Tag** alles zusammen zur gewählten Stunde; liegt sie in der [Ruhezeit](#ruhezeit), kommt die E-Mail, sobald diese endet. Bei [zentraler Anmeldung](installation-sso.md) verschickt OpenBuch keine Benachrichtigungen per E-Mail.

Kommt eine E-Mail nicht durch, versucht OpenBuch es in wachsenden Abständen wieder. Weist der Empfänger deine Adresse ab, hört es auf und sagt es dir hier; die Meldungen stehen dann in der Liste. Speicherst du deine Auswahl, geht es von vorn los.

## Als Mitteilung auf dem Gerät

Unter **Mitteilungen auf deinen Geräten** schaltest du sie auf jedem Gerät einzeln ein; der Browser fragt dabei um Erlaubnis. Danach erscheinen sie auch, wenn OpenBuch zu ist. **Ausprobieren** schickt eine zur Probe.

- **iPhone und iPad:** Es geht erst, wenn OpenBuch auf dem Home-Bildschirm liegt und du es von dort öffnest, siehe [Als App installieren](einrichtung-oberflaeche.md#als-app-installieren).
- **Eigener Server:** Er braucht HTTPS und muss den Dienst des Browsers erreichen (Google, Mozilla, Apple oder Microsoft).
- **Abmelden:** Damit endet es auf diesem Gerät, bis du dich dort wieder anmeldest. **Überall abmelden**, ein neues Passwort und eine Sperre des Zugangs beenden es auf allen anderen; so schaltest du auch ein verlorenes Gerät aus.
- **[Mehrere Firmen](mehrere-firmen.md):** Du schaltest in jeder Firma einzeln ein. Der Name der Firma steht vorn, und ein Tipp öffnet sie. Abmelden beendet es für alle.
- **Kein Netz oder Störung beim Browserdienst:** Die Mitteilung kommt nach, sobald es wieder geht, höchstens einen Tag lang.

Der Text geht verschlüsselt an das Gerät. Der Dienst des Browsers, der ihn zustellt, sieht nur, wann etwas kommt und von welcher Adresse, nicht was.

## Ruhezeit

In der **Ruhezeit** bleibt es still; was in ihr geschieht, kommt danach, vieles davon in einer Mitteilung. In der Liste steht es sofort.

Die [Erinnerungen an Fristen](fristen.md#erinnerungen-per-e-mail) per E-Mail kommen unabhängig davon.
