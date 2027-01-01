---
title: "Mahnen: Erinnerung, Mahnung und Verzugszinsen"
description: >-
  Überfällige Rechnungen mahnen: drei Stufen, Mahngebühr, Verzugszinsen und Verzugspauschale, Mahnlauf nach Plan, Mahnungen zurücknehmen und Kunden ausnehmen.
---

# Mahnen

Zahlt ein Kunde nicht bis zur [Fälligkeit](rechnungen-zahlung.md#fälligkeit), erinnerst oder mahnst du ihn.

## Wer überfällig ist

Die folgenden Einstiege zum Mahnen erscheinen, wenn **Mahnwesen** unter [Einstellungen › Bereiche](einrichtung-fragen.md#bereiche-ausblenden) eingeschaltet ist. Bereits erstellte Mahnungen kannst du weiterhin als PDF öffnen.

Unter **Rechnungen › Mahnwesen** stehen alle überfälligen Rechnungen: festgeschrieben, nicht storniert, mit offenem Betrag und abgelaufener Fälligkeit.

Ob eine Rechnung bezahlt ist, ergibt sich aus den Zuordnungen im [Bankabgleich](bank.md), auch zu [von Hand eingetragenen](bank-von-hand.md) Umsätzen, und den Bareinnahmen im [Kassenbuch](kasse-rechnung.md#rechnung-bar-bezahlt).

Je Rechnung siehst du, auch am Handy, ihre Nummer mit Link auf die Rechnung, wie viele Tage sie überfällig ist, den offenen Betrag und die letzte Mahnung mit ihrer Frist.

Der Knopf rechts schlägt die nächste Stufe vor:

| Stufe | Titel auf dem Schreiben |
|---|---|
| Zahlungserinnerung | Zahlungserinnerung |
| 1. Mahnung | Mahnung |
| Letzte Mahnung | Letzte Mahnung, mit Hinweis auf gerichtliche Schritte |

Läuft die Frist der letzten Mahnung noch, steht unter „Zuletzt“ „Frist läuft bis …“. Mahnen kannst du trotzdem.

Bei einer aus sevDesk übernommenen Rechnung zählt die Mahnstufe aus sevDesk mit ([Mahnungen aus sevDesk](sevdesk-vorlagen.md#mahnungen)).

Rechnungen, die ein eigener Dienst über die REST-API anlegt, kann er mit eigenem Recht auch selbst mahnen, nie aber, solange eine passende Zahlung im Bankabgleich auf ihre Zuordnung wartet ([Rechnungen mahnen](api-mahnen.md)).

Gemahnt wird der volle offene Betrag, bei einer [Ratenzahlung](rechnungen-raten.md#ratenzahlung) nur, was an Raten fehlt, und bei einem [Sicherheitseinbehalt](rechnungen-bau.md#sicherheitseinbehalt) nur, was schon fällig ist.

Das Schreiben nennt dann jede fehlende Rate mit ihrem Termin.

Sind alle gemahnten Raten bezahlt, beginnt die nächste verpasste wieder mit der Zahlungserinnerung.

Bot die Rechnung [Skonto](rechnungen-zahlung.md#skonto) an, ist dessen Frist bei der Mahnung vorbei, denn sie endet spätestens mit dem Zahlungsziel. Das Schreiben sagt deshalb unter der Zahlungsaufforderung, dass das Skonto entfallen ist.

## Mahnung erstellen

Im Formular legst du fest:

| Feld | Bedeutung |
|---|---|
| Stufe | Vorschlag ist die nächste, frühere sind gesperrt; beim Wechsel tauscht Haben Einleitung und Schluss gegen die Vorlage der Stufe |
| Neue Zahlungsfrist | Vorschlag: heute plus die Frist aus den Einstellungen (10 Tage) |
| Mahngebühr | Vorschlag je Stufe aus den Einstellungen, höchstens 1.000 € |
| Verzugszinsen | Basiszinssatz plus Aufschlag, [siehe unten](#verzugszinsen) |
| Verzugspauschale | 40 € nach § 288 Abs. 5 BGB, nur gegenüber Geschäftskunden. Von Mahngebühr und Pauschale zählt nur der höhere Betrag. |
| Einleitung und Schluss | Vorlage je Stufe oder der [Standard-Textbaustein](rechnungen-texte.md#standard-je-belegart) der Stufe, frei änderbar, auch [fett, kursiv und Listen](rechnungen-texte.md#fett-kursiv-unterstrichen-und-listen). Die Anrede ist die erste Zeile der Einleitung. Du kannst sie ändern oder löschen |

### Verzugszinsen

- **Geschäftskunde:** Basiszinssatz plus 9 Prozentpunkte.
- **Verbraucher:** Basiszinssatz plus 5 Prozentpunkte (§ 288 BGB).
- **Zeitraum:** taggenau ab dem Tag nach der Fälligkeit bis heute, auf 365 Tage, auf den offenen Betrag.
- **Raten:** auf jede fehlende ab dem vereinbarten Termin, auch wenn du den Rest früher fällig gestellt hast (§ 286 BGB).
- **Sicherheitseinbehalt:** nie vor dem Tag, an dem er fällig ist.
- **Voraussetzung:** nur mit Basiszinssatz in den Einstellungen.

### Vorschau und erstellen

Die Karte **Forderung** zeigt den Gesamtbetrag. Oben rechts im Kopf, am Handy in der Leiste unten:

- **Vorschau** zeigt das Blatt der Mahnung, während du änderst ([wie bei der Rechnung](rechnungen-entwurf.md#vorschau)).
- **Entwurf als PDF herunterladen** im Menü **⋯** lädt sie mit dem Vermerk „ENTWURF“ herunter, ohne zu speichern ([Entwurf als PDF](rechnungen-entwurf.md#entwurf-als-pdf)).
> [!WARNING]
> Eine erstellte Mahnung ist wie ein verschicktes Schreiben unveränderlich; eine falsche [nimmst du zurück](#mahnung-zurücknehmen) und erstellst sie neu.

- **… erstellen** (am Handy **Erstellen**) fragt nach, speichert dann die Mahnung mit PDF und öffnet es: im Briefbogen der Rechnung mit Rechnungsnummer und -datum, Fälligkeit, offenem Betrag, Gebühren und Zinsen, Gesamtbetrag und Zahlungsaufforderung mit IBAN.

    Hat sich inzwischen der Betrag geändert, etwa durch eine Teilzahlung, oder der Name des Kunden, speichert Haben nichts und fragt mit den neuen Angaben erneut nach.

    Ist nichts mehr offen oder die Frist verstrichen, meldet Haben das stattdessen. Deine Texte bleiben dabei stehen.

Auf der Seite der Rechnung stehen alle Mahnungen mit Link zum PDF, bei überfälligen, nicht [ausgenommenen](#vom-mahnen-ausnehmen) Rechnungen auch der Knopf für die nächste Stufe.

Jede Mahnung lässt sich auf der Seite der Rechnung **per E-Mail** schicken, mit dem PDF der Mahnung im Anhang (siehe [Per E-Mail versenden](rechnungen-versenden.md#per-e-mail-versenden)). Daneben steht [**Teilen**](rechnungen-liste.md#teilen), wenn dein Browser das kann.

## Gebühren und Zinsen buchen

Mahngebühren und Verzugszinsen sind keine Rechnung und erhöhen nicht die Forderung.

Zahlt der Kunde mehr als die Rechnung, ordnest du im Bankabgleich die Rechnung und den Rest als **Mahngebühren und Verzugszinsen** zu. Gebucht wird Bank an 2650 bzw. 7100 „Sonstige Zinsen und ähnliche Erträge“, ohne Umsatzsteuer (Schadensersatz, kein Entgelt).

Zur Zuordnung in der EÜR siehe [Einnahmen ohne gesonderte Umsatzsteuer](auswertungen-euer.md#einnahmen-ohne-gesonderte-umsatzsteuer). Hat der Kunde nur zu viel überwiesen und bekommt es zurück, ist der Rest eine [Überzahlung](bank-ueberzahlung.md#überzahlung-eines-kunden).

## Mahnung zurücknehmen

War eine Mahnung ein Irrtum, etwa weil die Zahlung schon da war, nimmst du sie auf der Seite der Rechnung mit **Zurücknehmen** und einem Grund zurück.

- Das Schreiben bleibt mit PDF, Datum und Grund stehen. Löschen lässt es sich nicht.
- Es zählt für keine Stufe mehr: Die nächste Mahnung beginnt dort, wo die Rechnung ohne es stünde. Gebühr und Pauschale daraus verlangt OpenBuch nicht mehr.
- Es geht nicht mehr per E-Mail hinaus, und sein [Kundenlink](kundenportal.md) öffnet nicht mehr.
- **Kunden informieren** öffnet eine E-Mail nach der Vorlage „Mahnung zurückgenommen“. Dein Grund steht nicht darin, er ist nur intern.
- Mit **Nicht mahnen bis** nimmst du die Rechnung gleich vom Mahnen aus. Ohne Datum steht dieselbe Stufe wieder im [Mahnlauf](#freigeben), mit dem Grund daneben. Von selbst sendet OpenBuch sie nicht mehr, auch wenn sie auf automatisch steht.

Zurücknehmen lässt sich nicht rückgängig machen.

## Mahnlauf

Mit einem Mahnplan stellt OpenBuch dir jeden Tag zusammen, welche Mahnung ansteht, über alle drei Stufen. Ab Werk ist keine Stufe eingeschaltet.

### Mahnplan einstellen

Unter **Einstellungen › Rechnungen › Mahnlauf** legst du je Stufe fest:

| Feld | Bedeutung |
|---|---|
| Im Mahnlauf | **nicht im Mahnlauf**, **zur Freigabe vorbereiten** oder **automatisch senden** |
| Tage nach Fälligkeit | bei der Zahlungserinnerung, 1 bis 60; leer gelten die Tage aus **Firma › Mahnwesen** (7) |
| Tage nach letzter Frist | bei den Mahnungen: Abstand zum Ablauf der Frist, die das vorige Schreiben nennt; leer 7 |
| Neue Frist in Tagen | leer gilt die Zahlungsfrist aus **Firma › Mahnwesen** (10) |
| Gebühr | leer gilt die Gebühr der Stufe aus **Firma › Mahnwesen** |
| Verzugszinsen, Pauschale von 40 € | nur bei den Mahnungen; die Pauschale nur gegenüber Unternehmen |

Mit 7, 7 und 7 Tagen und je 10 Tagen Frist kommt die Zahlungserinnerung eine Woche nach der Fälligkeit, die 1. Mahnung 17 Tage danach und die Letzte Mahnung weitere 17 Tage später. Nach ihr endet der Lauf.

**Was der Lauf verlangt**, richtet sich nach dem Verzug:

- Die Zahlungserinnerung ist immer kostenlos. Kosten der Mahnung, die den Kunden erst in Verzug setzt, muss er nicht ersetzen (§ 280 Abs. 2, § 286 BGB).
- Eine Mahngebühr ist Schadensersatz: Setz nur an, was dich das Schreiben wirklich kostet, etwa Papier und Porto, nicht deine Arbeitszeit.
- Zinsen, Pauschale und Gebühr kommen erst dazu, wenn der Kunde im Verzug ist. Mit **Verzug beginnt: nach dem Gesetz** ist ein Unternehmen das 30 Tage nach Fälligkeit und Zugang der Rechnung, spätestens mit Ablauf der Frist der Zahlungserinnerung. Bei Privatkunden und Kunden ohne Kundenart zählt nur diese Frist, denn die 30 Tage gelten für Verbraucher nur, wenn die Rechnung darauf hinweist (§ 286 Abs. 3 BGB).
- **Ab Fälligkeit** wählst du nur, wenn das Zahlungsziel mit dem Kunden vereinbart ist. Dann zählen die Zinsen ab dem Tag nach der Fälligkeit, wie beim Mahnen von Hand.
- Unternehmen zahlen 9, Verbraucher 5 Prozentpunkte über dem Basiszinssatz (§ 288 BGB). Die Gebühr wird auf die Pauschale angerechnet.
- Der Basiszinssatz ändert sich am 1. Januar und 1. Juli (§ 247 BGB). Zinsen über so einen Tag hinweg stehen auf dem Schreiben je Satz in einer eigenen Zeile. Solange der neue Satz nicht eingetragen oder abgerufen ist, hält der Lauf Mahnungen mit Zinsen an.

### Freigeben

Was ansteht, steht unter **Rechnungen › Mahnwesen › Mahnlauf** mit Empfänger, Stufe, Kosten und Summe. **Zu erledigen** auf der Übersicht nennt die Zahl. Wähle ab, was nicht hinausgehen soll, und sende den Rest gesammelt.

- Gesendet wird mit den Texten und der E-Mail-Vorlage der Stufe, samt ihren [Anhängen](versand-dateien.md#anhänge-je-vorlage). Der Empfänger ist derselbe wie beim Mahnen von Hand: die Adresse für Mahnungen am Kunden, sonst die für Rechnungen. Bei einem [Sammelkontakt](rechnungen-fremdsystem-kunden.md#buchung-und-mahnung) zählt nur die E-Mail-Adresse des Empfängers auf der Rechnung; jeder Empfänger bekommt seine eigene E-Mail.
- Hinweise stehen an der Zeile. Nicht angehakt sind Mahnungen, die du dir erst ansehen sollst: Ihre Stufe wurde schon einmal zurückgenommen, sie gingen an eine Adresse, die weder die Rechnung bekommen hat noch am Kunden für Mahnungen eingetragen ist, nach einer Zahlung fehlen genau 15 % und der Kunde hat vielleicht [Bauabzugsteuer](rechnungen-zahlung-erfassen.md#bauabzugsteuer) einbehalten, oder die Rechnung oder letzte Mahnung kam [nicht an](rechnungen-versenden.md#nicht-zugestellt). Prüf dann die Adresse; nach **Abhaken** oder erneutem Senden geht es normal weiter.
- Ist die [Kundenart](kontakte-felder.md) nicht geklärt, gelten die Regeln für Verbraucher. Auch das steht an der Zeile, mit Link zum Kunden. Beim Sammelkontakt zählt der Empfänger der Rechnung: Er gilt nur mit eigener USt-IdNr. auf der Rechnung als Unternehmen, egal welche Kundenart am Sammelkontakt steht.
- Sind bei einem Kunden mehrere Rechnungen dran, bekommt er eine E-Mail mit allen Schreiben im Anhang, höchstens zehn. Ihr Text ist die Vorlage „Mehrere Mahnungen in einer E-Mail“.
- An der Rechnung steht die Mahnung wie jede andere, mit dem Zusatz „von OpenBuch vorbereitet“.

### Automatisch senden

Eine Stufe auf **automatisch senden** geht ohne Rückfrage hinaus, werktags zwischen 8 und 18 Uhr. Es gelten dieselben Bremsen wie bei der Freigabe; was dort nicht angehakt wäre, wartet auf dich. Im Änderungsprotokoll steht „system:mahnlauf“.

- Einschalten kann es, wer Einstellungen ändern und [Rechnungen abschließen](rechte.md) darf. Vor dem Speichern nennt OpenBuch, wie viele E-Mails damit gleich hinausgingen.
- In einer Stunde gehen höchstens 25 hinaus, der Rest folgt in der nächsten.
- Scheitert der Versand, versucht OpenBuch es am nächsten Werktag noch einmal. Hat der Mailserver nicht geantwortet, sendet es nicht von selbst erneut: Die E-Mail kann schon angekommen sein.

Schalt eine Stufe erst auf automatisch, wenn deine Umsätze verlässlich täglich kommen. Bei Mahnungen mit Kosten ist die Freigabe der bessere Weg.

### Eigener Plan für einen Kunden

Beim Kunden unter [Weitere Angaben](kontakte-felder.md#weitere-angaben) steht **Mahnplan ändern**: wie in den Einstellungen, ein eigener Plan oder **nicht im Mahnlauf**. Von Hand mahnen kannst du ihn immer.

### Wann OpenBuch anhält

Unter **Angehalten** steht mit Grund, was nicht hinausgeht:

- Im Bankabgleich wartet ein Eingang, der zur Rechnung passen kann, oder irgendeiner vom Kunden (beim Sammelkontakt vom [Empfänger](rechnungen-fremdsystem-kunden.md#empfänger)), auch über einen anderen Betrag oder erst vorgemerkt.
- Das Konto auf der Rechnung ist nicht im Bankabgleich, oder dort fehlen Umsätze:
    - Vom Rechnungsdatum bis vor höchstens drei Tagen müssen sie ohne Lücke da sein.
    - Umsätze von Hand und gefilterte Exporte zählen nicht.
    - Ein Abruf über FinTS zählt ab dem angefragten Tag, auch wenn die erste Buchung später kam.
    - Nennt eine Datei weder Zeitraum noch Saldo, etwa von N26, C24 oder der Commerzbank, zählen ihr erster und letzter Umsatz. Ob zwischen zwei solchen Dateien eine fehlt, erkennt OpenBuch nicht.
- OpenBuch hat die Rechnung nicht per E-Mail gesendet, auch wenn sie [als versendet markiert](rechnungen-versenden.md#anders-versendet) ist, oder bei einer höheren Stufe das vorige Schreiben nicht.
- Die Rechnung ist vom Mahnen [ausgenommen](#vom-mahnen-ausnehmen), abgetreten, als bereits bezahlt ausgestellt oder in fremder Währung oder wird per Lastschrift eingezogen.
- Der Plan verlangt Zinsen, und in den Firmendaten fehlt der Basiszinssatz oder der für das laufende Halbjahr.
- Am Kunden steht keine E-Mail-Adresse, oder beim Sammelkontakt fehlt auf der Rechnung die E-Mail-Adresse oder Anschrift des Empfängers.
- Die E-Mail-Vorlage der Stufe enthält einen Platzhalter, für den es bei diesem Kunden keinen Wert gibt, oder ihre Anhänge sind zu groß. Das prüft OpenBuch, bevor die Mahnung entsteht.
- Eine übernommene Mahnung nennt keine Frist, etwa eine aus sevDesk. Der Lauf weiß dann nicht, wann die nächste dran ist.

Beim Senden prüft OpenBuch jede Rechnung noch einmal. Ist inzwischen eine Zahlung da oder haben sich Betrag, Stufe oder Empfänger geändert, geht diese Mahnung nicht hinaus.

Scheitert der Versand, steht sie mit dem Grund unter **Nicht gesendet**. Solange sie nicht hinausging, zählt sie für keine Stufe. Beim nächsten Versuch geht dieselbe hinaus, wenn Betrag und Frist noch passen; sonst entsteht eine neue mit neuer Frist.

Hat der Mailserver nicht geantwortet, ist offen, ob die E-Mail ankam. Sieh in deinem Postfach unter **Gesendet** nach. Ist sie nicht dort, hakst du die Mahnung selbst an. Nach Ablauf ihrer Frist steht sie unter **Angehalten**.

## Zahlungserinnerungen vorbereiten lassen

Willst du ohne Mahnplan nur Kunden erinnern, die eine Rechnung gern übersehen, schalte bei ihnen unter [Weitere Angaben](kontakte-felder.md#weitere-angaben) **Zahlungserinnerungen vorbereiten** ein. Ab Werk ist das aus.

Ist eine Rechnung dieses Kunden 7 Tage überfällig, steht die Zahlungserinnerung im [Mahnlauf](#freigeben) zur Freigabe, kostenlos und mit denselben Bremsen. Die Tage änderst du unter **Einstellungen › Firma › Mahnwesen**. Hat der Kunde einen eigenen Mahnplan, gilt der Schalter nicht.

## Vom Mahnen ausnehmen

Beanstandet der Kunde eine Rechnung oder hat er die Zahlung zugesagt, nimmst du sie vom Mahnen aus, mit Datum und kurzem Grund.

**Nicht mahnen bis …** findest du in der Liste im Menü **⋯** der Zeile oder auf der Seite der überfälligen Rechnung.

- Die Rechnung bleibt offen und überfällig und zählt überall weiter mit. Gebucht wird nichts, die Voranmeldung ändert sich nicht.
- Bis einschließlich des Datums steht sie im Mahnwesen unter **Vom Mahnen ausgenommen**, mit Datum und Grund statt der letzten Mahnung. Es entsteht keine Mahnung, auch nicht als Entwurf oder über die [REST-API](api-mahnen.md), und eine vorhandene geht nicht per E-Mail hinaus.
- Am Tag danach ist sie von selbst wieder dabei. **Aufheben** geht jederzeit.
- Der Grund ist nur intern und steht auf keinem Schreiben. Setzen und Aufheben stehen im Änderungsprotokoll.

## Verjährung zum Jahresende

Ab dem 1. Oktober meldet die [Übersicht](einrichtung-oberflaeche.md#die-übersicht) offene Rechnungen, die **voraussichtlich** am 31.12. verjähren. Eine Mahnung allein hält die Verjährung nicht auf; hemmen kann sie etwa die Zustellung eines Mahnbescheids (§ 204 Abs. 1 Nr. 3 BGB).

Haben rechnet mit der regelmäßigen Frist: drei Jahre (§ 195 BGB) ab dem Ende des Jahres, in dem der Anspruch entstanden ist (§ 199 Abs. 1 BGB). Dafür nimmt es die Jahre von Leistung (ohne Angabe das Rechnungsdatum) und Fälligkeit, bei Raten die Fälligkeit laut Rechnung. Liegen sie in verschiedenen Jahren, zählt das frühere; der Hinweis kommt dann im Zweifel zu früh und im späteren Jahr nicht noch einmal.

Gezählt wird, was der Kunde noch schuldet, Korrekturen abgezogen. Ausgebuchte, bezahlte, stornierte und [abgetretene](rechnungen-zahlungswege.md) Rechnungen fehlen.

Eine Teilzahlung unterdrückt den Hinweis nicht. Sie kann als Anerkenntnis die Frist neu beginnen lassen (§ 212 Abs. 1 Nr. 1 BGB); darauf weist der Text hin.

> [!NOTE]
> Fachlich noch abzustimmen: dass bei verschiedenen Jahren das frühere zählt und dass der Hinweis auch nach einer Teilzahlung bleibt.

Der Hinweis ist keine Rechtsauskunft. Haben berücksichtigt nicht,

- eine Hemmung, etwa durch Verhandlungen (§ 203 BGB) oder Mahnbescheid (§ 204 BGB),
- einen Neubeginn (§ 212 BGB), auch durch ein anderes Anerkenntnis,
- andere Fristen, etwa zehn Jahre beim Kaufpreis für ein Grundstück (§ 196 BGB), oder vertraglich geänderte.

Ob eine Forderung verjährt ist, klärst du im Zweifel mit einer Anwältin oder einem Anwalt.
