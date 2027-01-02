---
title: "Ladenkasse einrichten"
description: >-
  Die eigene zertifizierte TSE verbinden, in der Cloud oder im Drucker, eine Kasse anlegen, ein Kartengerät koppeln und die
  Kasse beim Finanzamt melden.
---

# Ladenkasse einrichten

Mit der Ladenkasse verkaufst du im Laden über OpenBuch: Artikel antippen oder scannen, bar oder mit Karte kassieren, Beleg geben. Jeden Verkauf signiert deine eigene Sicherheitseinrichtung, die TSE. Solange du nichts einrichtest, bleibt die Kasse aus, und das [Kassenbuch](kasse.md) funktioniert wie bisher.

> [!IMPORTANT]
> Die Ladenkasse ist Beta. Am 2. Januar 2027 lief sie mit einem Testkonto von fiskaly: 93 Belege an zwei Kassen, mit Storno, Abschluss und Export. 88 davon tragen eine Signatur, und jede stimmte mit dem überein, was fiskaly gespeichert hat. Für die übrigen fünf war die Verbindung zu fiskaly absichtlich getrennt: Sie tragen den Vermerk über den Ausfall. Noch nicht erprobt sind ein echter Vertrag mit fiskaly, eine TSE von Epson und die Kartengeräte von SumUp und Stripe. Fang mit einer **Testkasse** an und sprich vor dem ersten echten Verkauf mit deiner Steuerberatung.

## Was du brauchst

- **Eine TSE, die dir gehört.** Jede elektronische Kasse braucht sie ([§ 146a AO](https://www.gesetze-im-internet.de/ao_1977/__146a.html)). Zertifiziert ist die TSE, nicht das Kassenprogramm: Für OpenBuch selbst gibt es kein Zertifikat, und es ist auch keins vorgesehen.
- **Firmendaten** mit Anschrift und Steuernummer oder USt-IdNr. unter **Einstellungen**.
- **Ein Tablet, Telefon oder Computer** mit Verbindung zu deinem OpenBuch. Ohne Verbindung verkauft die Kasse nichts.
- **Artikel** mit Preis und Steuersatz unter [Artikel](artikel.md); mit Strichcode findet sie der Scanner.

Verantwortlich für die Kasse bist du als Betreiber: für die TSE, die Meldung und die Aufbewahrung.

## TSE verbinden

Öffne **Ladenkasse › Einrichten**. Fehlt die Ladenkasse im Menü, schalte sie unter [Einstellungen › Bereiche](einrichtung-fragen.md#bereiche-ausblenden) ein. Zur Wahl stehen zwei Wege:

| | In der Cloud: fiskaly SIGN DE | Im Drucker: Epson |
| --- | --- | --- |
| Vertrag | Ja, direkt mit fiskaly, kostet je Monat | Nein, du kaufst die TSE einmal |
| Gerät | Keins | Bondrucker mit TSE oder EPS TSE Server |
| Wo OpenBuch laufen darf | Überall | Nur im selben Netz wie der Drucker |
| Aufzeichnungen sichern | Von selbst jede Nacht | Von Hand nach dem Tagesabschluss, am besten jeden Monat |

**fiskaly:**

1. Lege im HUB von fiskaly ein Konto und eine Organisation an, zum Ausprobieren unter [test.hub.fiskaly.com](https://test.hub.fiskaly.com), zum Verkaufen unter [hub.fiskaly.com](https://hub.fiskaly.com). „Live“ schaltet fiskaly erst mit einem Vertrag frei.
2. Lege dort unter **API Keys** einen Schlüssel an. fiskaly fragt dabei nach einer Gruppe (**Group**) und einer Einheit (**Unit**), lege beide gleich mit an, etwa deine Firma und deinen Laden.
3. Trage Key und Secret in OpenBuch ein, solange das Fenster bei fiskaly offen ist: Das Secret zeigt es nur einmal.
4. Wähle **Zugang prüfen** und bestätige. Ob es ein Test- oder ein echter Zugang ist, sagt fiskaly selbst. Nach einigen Sekunden ist die TSE in Betrieb, und OpenBuch zeigt dir Admin-PIN und PUK einmal.

**Epson:** Trage die Adresse des Druckers ein. OpenBuch zeigt die Zertifizierung des BSI und fragt nach, bevor es die TSE in Betrieb nimmt.

Notiere PIN und PUK und bewahre sie getrennt auf. Ohne sie lässt sich die TSE später nicht mehr verwalten. Zugangsdaten liegen verschlüsselt in deiner Datenbank.

**Echt heißt geprüft:** OpenBuch nimmt eine TSE nur mit einem Zertifikat der Aussteller von DARZ, Swissbit und der Telekom an. Bevor eine Kasse mit ihr verkauft, macht sie eine Probesignatur ohne Verkauf, und OpenBuch rechnet sie mit dem Schlüssel aus dem Zertifikat nach. Seriennummer, Schlüssel und Aussteller bleiben danach fest. Jede Probesignatur steht mit ihrem Ergebnis unter **Für das Finanzamt**.

**Testkasse:** Verbindest du einen Testzugang oder eine TSE ohne Zertifizierung, entsteht eine Testkasse. Ihre Belege tragen „TEST, kein Beleg“, und nichts davon kommt in die Bücher. Aus einer Testkasse wird nie eine echte: Lege dafür mit der echten TSE eine neue an. Solange eine echte Kasse läuft, verkauft keine Testkasse.

**Neuer API-Key oder andere Adresse des Druckers:** **Zugang ändern** an der TSE. Der neue Zugang gilt erst, wenn dieselbe TSE damit für jede ihrer Kassen signiert hat.

## Kasse anlegen

Gib ihr einen Namen, etwa „Tresen“, und trage ein, seit wann du sie hast und auf welchem Gerät sie läuft. Dem Finanzamt meldest du als Modell das Programm, „OpenBuch Ladenkasse“; das Gerät steht bei den Bemerkungen ([FAQ des BMF](https://www.bundesfinanzministerium.de/Content/DE/FAQ/FAQ-steuergerechtigkeit-belegpflicht.html), Frage 12).

Verkaufst du an mehreren Geräten, lege für jedes eine eigene Kasse an, sie dürfen dieselbe TSE benutzen. Die Meldung ans Finanzamt zählt jedes Gerät einzeln (AEAO zu § 146a, Nr. 1.16.2.4); ob ein zweiter Bildschirm an derselben Kasse dazugehört, kläre mit deiner Steuerberatung.

Mit dem Anlegen ist eine echte Kasse in Betrieb. Von da an geht Bargeld von Kunden nur noch über sie:

- [Rechnung bar bezahlt](kasse-rechnung.md) und [Bareinnahme ohne Rechnung](kasse-bareinnahme.md) lehnt das Kassenbuch ab.
- Zu Bargeld mit einem Datum vor der Kasse fragt es, warum du es erst jetzt einträgst.
- Eine [Tageseinnahme](kasse-laden.md#tageseinnahme-eintragen) nimmt es nur von einer anderen Kasse, mit deren Namen und Z-Nummer.
- Eine bar [erstattete Rechnung](ladenkasse-verkaufen.md#rechnung-bar-bezahlt-und-geld-bewegen) zahlst du an der Ladenkasse aus.
- „Privat erhalten“ an einer Rechnung fragt, ob es bar war.

Was so neben der Ladenkasse gebucht wird, steht unter **Für das Finanzamt**. Das prüft jede [Firma](mehrere-firmen.md) nur für sich: Führst du zwei Firmen in OpenBuch, gilt die Kasse der einen nicht für die andere.

Unter **Tasten** legst du fest, welche Artikel groß auf dem Bildschirm stehen. Einen Artikel mit 0 % Umsatzsteuer verkauft die Kasse erst, wenn dort unter [„Warum 0 %?“](artikel.md#angaben-am-artikel) steht, ob das der Nullsteuersatz oder eine Steuerbefreiung ist: Beides trägt im Export einen anderen Schlüssel. Wer verkaufen darf, regelst du mit den [Rechten je Person](rechte.md): Die Vorlage „Verkauf im Laden“ gibt nur die Kasse frei.

## Kartengerät

Ohne Anbindung tippt der Kassierer den Betrag in dein Kartengerät und bestätigt in der Kasse, dass es bezahlt ist. Verbindest du es unter **Kartengerät**, schickt die Kasse den Betrag selbst und wartet auf die Bestätigung. Nimmt jemand danach trotzdem eine Karte ohne das Gerät, verlangt sie einen Grund; du siehst ihn beim Abschluss.

- **SumUp Solo:** mit einem API-Schlüssel (`sup_sk_…`) und deiner Händlernummer. Ein neues Gerät koppelst du mit dem Code, den es unter **Verbindungen › API** zeigt.
- **Stripe Terminal:** mit einem Schlüssel aus deinem Stripe-Konto und einem Gerät, das selbst am Internet hängt (S700, S710, WisePOS E).

Konto, Gebühren und Auszahlung bleiben zwischen dir und dem Anbieter. Eine Testkasse nimmt nur ein Gerät aus dem Testmodus, eine echte Kasse nur ein echtes.

## Kasse beim Finanzamt melden

Melde jede echte Kasse innerhalb eines Monats, nachdem du sie angeschafft hast, auch wenn du erst später damit verkaufst, und ebenso, wenn du sie wechselst oder außer Betrieb nimmst (§ 146a Abs. 4 AO). Die Meldung geht nur elektronisch. OpenBuch sendet sie nicht:

1. Öffne **Ladenkasse › Für das Finanzamt**. Dort stehen alle Werte in der Reihenfolge des Formulars, jeder mit **Kopieren**.
2. Öffne in [Mein ELSTER](https://www.elster.de/eportal/start) das Formular „Mitteilung über elektronische Aufzeichnungssysteme (§ 146a Abs. 4 AO)“ und trage sie ein. Jede Meldung nennt alle Kassen des Betriebs, nicht nur die neue.
3. Trage in OpenBuch ein, wann du sie abgeschickt hast.

Bis dahin erinnert dich die Übersicht mit der Frist.

## Was ab 2028 gilt

Ab dem 1. Januar 2028 ist eine elektronische Kasse Pflicht, wenn dein Gesamtumsatz über 100.000 € liegt und davon 12.000 € oder mehr bar eingehen (§ 146b AO, [BGBl. 2026 I Nr. 412](https://www.recht.bund.de/bgbl/1/2026/412/regelungstext.pdf?__blob=publicationFile&v=1)). Das Datenformat, mit dem die TSE signiert, läuft Ende 2028 aus; OpenBuch verkauft danach erst wieder nach einem Update.

## Was die Kasse nicht kann

Sie lehnt ab, was sie nicht richtig aufzeichnen kann, und sagt es vorher:

- verkaufen ohne TSE oder ohne Verbindung zu OpenBuch
- Gutscheine, Pfand, Anzahlungen, Verkäufe für andere und fremde Währungen
- Rabatte, einzelne Artikel zurücknehmen (nur der ganze Beleg lässt sich stornieren), Waagen und Bruchteile
- ein Verkauf teils bar, teils mit Karte
- Tische und Bestellungen in der Gastronomie, Trinkgeld
- Körperschaften mit Sphären, etwa Vereine

Brauchst du das, nimm ein Kassensystem und [lies seine Abschlüsse ein](kasse-registrierkasse.md).
