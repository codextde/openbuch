---
title: "Firmenkarten: Pleo und Pliant verbinden"
description: >-
  Umsätze und Guthaben von Pleo und Pliant mit eigenem Zugang abrufen, bei Pleo auch Belege: Zugang, woran OpenBuch die Richtung der Beträge erkennt und Grenzen.
---

# Firmenkarten

OpenBuch holt, was das Guthaben deiner Firmenkarten bewegt, bei Pleo auf Wunsch auch die Belege dazu. Ein Zugang mit Leserecht genügt. Einrichten, abrufen und entfernen geht wie bei jeder [Verbindung über die API](bank-verbindungen-api.md): **Einstellungen › Bank › Konten hinzufügen › Zahlungsdienstleister hinzufügen**.

> [!NOTE]
> Mit einem echten Konto lief noch keiner der beiden Abrufe. Fang klein an: [So gehst du vor](#der-erste-abruf).

## Pleo

1. Bei Pleo unter **Settings › API Keys** einen Schlüssel für deine Firma anlegen, mit den Rechten `accounting-entries:read` und `company-balance:read`. Fehlt der Menüpunkt, schaltet ihn der Support von Pleo frei.
2. In OpenBuch **Pleo** wählen, den Schlüssel eintragen und **Zugang prüfen**.
3. Bei **Belege** festlegen, ob sie mitkommen.

Der Schlüssel läuft bei Pleo an dem Tag ab, den du beim Anlegen wählst. Danach meldet der Abruf einen abgelehnten Zugang, und du trägst unter **Bearbeiten** einen neuen ein.

### Was ins Konto kommt

- **Käufe** mit Händler, Notiz und dem Betrag in der Währung des Kaufs, am Tag der Abrechnung. Vorgemerktes kommt, sobald es abgeschlossen ist.
- **Erstattungen und Rückbelastungen**, erstattete Auslagen, bezahlte Rechnungen, Cashback, die Rechnung von Pleo selbst und die Kosten des Überziehungsrahmens.
- **Aufladungen und Auszahlungen.** Am Bankkonto schlägt OpenBuch dafür den Geldtransit zum Konto Pleo vor.

Auslagen, Kilometergeld und Tagespauschalen bewegen das Guthaben erst mit ihrer Erstattung und stehen vorher nicht im Konto. Nennt Pleo keinen Betrag in Euro, [wartet die Buchung](#wenn-buchungen-warten) auf deine Entscheidung.

### Belege

Nach den Umsätzen holt OpenBuch die Dateien, die seit dem letzten Abruf bei Pleo dazukamen, und legt sie unter [Belege](belege.md) zum Prüfen ab.

- **Mit Umsatz verbunden:** **Buchen und zuordnen** am Beleg erledigt beides. Belege zu Auslagen kommen ohne Umsatz.
- **Nichts doppelt:** Jede Datei kommt einmal. Liegt dieselbe schon in OpenBuch, entsteht kein zweiter Beleg, und eine gelöschte kommt nicht wieder. Hängt dieselbe Datei an zwei Käufen, bleibt sie beim ersten, und der Abruf nennt den zweiten.
- **Ersatzbeleg:** Schreibt Pleo für einen verlorenen Beleg einen Ersatz, bucht OpenBuch ihn ohne Vorsteuer.
- **E-Rechnungen** kommen als XML, wie sie hochgeladen wurden.
- Ein Abruf holt höchstens 100 Dateien, den Rest der nächste.

## Pliant

1. Bei Pliant einen Zugang zur API beantragen, mit Leserecht auf `financial-accounts` und `spend`. Pliant gibt ihn nur im [Tarif Custom](https://www.getpliant.com/de/preise) mit eigenem Vertrag und schickt dir dann Client-ID und Client-Secret.
2. In OpenBuch **Pliant** wählen, beides eintragen und **Zugang prüfen**.
3. Hast du mehrere Kartenkonten, den Namen unter **Kartenkonto** eintragen; leer nimmt OpenBuch das Standardkonto. Jedes weitere verbindest du einzeln.

Ins Konto kommt jede Buchung, die Pliant endgültig gebucht hat, am Buchungstag:

- **Käufe, Bargeld, Erstattungen und Rückabwicklungen** mit Händler, Notiz und dem Betrag in der Währung des Kaufs.
- **Bezahlte Abrechnungen, Aufladungen und Auszahlungen.** Am Bankkonto schlägt OpenBuch dafür den Geldtransit zum Konto Pliant vor.
- **Währungsgebühren** als eigener Umsatz, wenn sie zusätzlich vom Guthaben abgehen. Stecken sie schon im Betrag, stehen sie im Text.

Löst Pliant ein Kartenkonto durch ein neues ab, liest OpenBuch beide als eines weiter. Belege aus Pliant holt OpenBuch nicht. Ein Kartenkonto in anderer Währung als Euro lässt sich nicht verbinden.

## Der erste Abruf

Das Guthaben beim Anbieter entscheidet. Nach jedem Abruf muss gelten: Anfangsbestand, Umsätze und wartende Buchungen ergeben zusammen das Guthaben. Tun sie das nicht, steht der Unterschied mit seinem Betrag auf der Seite **Bank**, bis er gelöst ist.

- **Pleo** beschreibt nicht, woran eine Ausgabe zu erkennen ist. OpenBuch vergleicht zwei Abrufe: Erklären die neuen Buchungen die Änderung des Guthabens auf genau eine Weise, steht die Richtung fest, auch für die älteren. Beim ersten Abruf fehlt der Vergleich. Was da ist, wartet mit einem Vorschlag, bis du ihn bestätigst oder der nächste Kauf die Richtung zeigt.
- **Pliant** nennt das Guthaben nach jeder Buchung. Hat es sich um den Betrag verändert, steht die Richtung fest, auch bei einer Gutschrift auf einen Kauf. Es wartet nur, was nicht aufgeht.

1. Fang beim ersten Tag mit der letzten Woche an.
2. Vergleiche jede Buchung einzeln mit der App des Anbieters: Ein Kauf geht **Raus**, eine Erstattung und eine Aufladung kommen **Rein**. Stimmt es, wähle **So übernehmen**; ist alles verkehrt herum, zuerst **Alle umdrehen**.
3. Verlass dich dabei nicht auf das Guthaben. Den Anfangsbestand errechnet OpenBuch aus dem ersten Guthaben und den Umsätzen, die schon darin steckten; der Stand stimmt deshalb auch, wenn eine davon verkehrt herum steht. Zweifelst du an einer, [ändere deine Entscheidung](#eine-entscheidung-ändern).
4. Stimmen die Buchungen, wähle unter **Bearbeiten** einen früheren ersten Tag. Der nächste Abruf holt die älteren Umsätze und Belege und rechnet den Anfangsbestand neu. Steht davor schon etwas aus einer Datei oder von Hand im Konto, beginnt der Abruf am Tag danach.

### Wenn Buchungen warten

Sie stehen auf der Seite **Bank**, zusammen mit dem, was sie am Guthaben erklären sollen. Je Buchung wählst du **Raus**, **Rein** oder **Auslassen**; **So übernehmen** ruft gleich ab.

| Warum sie warten | Was hilft |
| --- | --- |
| Ein Guthaben davor ist nicht bekannt, etwa beim ersten Abruf | Vorschläge prüfen und übernehmen oder den nächsten Kauf abwarten |
| Die neuen Buchungen erklären die Änderung des Guthabens gar nicht oder auf zwei Weisen | Jede entscheiden. Solange eine offen ist, kommt keine davon ins Konto |
| Der Betrag ist nicht in Euro, oder Pliant zeigt am Guthaben einen anderen als genannt | Betrag in Euro eintragen; was am Guthaben fehlt, steht schon da |
| Der Tag liegt vor dem ersten Tag des Abrufs | Unter **Bearbeiten** den ersten Tag zurücklegen |
| Der Anbieter nennt keinen Tag | Auslassen und den Betrag von Hand eintragen |

Schreibt Pleo bei dir nie ein Minus, sieht eine Erstattung aus wie ein Kauf. Ältere Käufe warten dann auch, wenn die Richtung der übrigen Buchungen feststeht.

Deine Entscheidung steht nie über dem Guthaben. Zeigt es später, wie die Beträge zu lesen sind, liest OpenBuch falsch entschiedene Buchungen von selbst neu.

Läuft das Guthaben der Liste voraus, kann ein Betrag zufällig falsch herum passen, etwa ein Kauf, der gleich storniert wurde. Zeigen zwei Käufe nacheinander das Gegenteil, nimmt OpenBuch zurück, was nur daran hing, und liest es beim nächsten Abruf neu.

### Wenn etwas fehlt

Bleibt eine Differenz, nennt sie jeder Abruf wieder. Prüfe zuerst deine Entscheidungen und einen Anfangsbestand, den du selbst eingetragen hast; den rechnet OpenBuch nicht um. Standen vor dem Abruf schon andere Umsätze im Konto, errechnet OpenBuch keinen Anfangsbestand; trag ihn dann unter [**Name und Zweck …**](bank-konto-einstellungen.md#name-und-zweck) ein. Nennt der Anbieter eine Buchung nicht, wähle **Betrag eintragen**: Der Umsatz kommt ins Konto und trägt den Zusatz „von Hand eingetragen“.

### Eine Entscheidung ändern

Unter **Einstellungen › Bank** stehen im Menü der Verbindung unter **Entscheidungen** alle, die das Guthaben nicht selbst bestätigt hat. Änderst du eine, nimmt OpenBuch den Umsatz zurück und liest ihn neu: Der alte bleibt mit einer Gegenzeile verrechnet stehen, der neue tritt an seine Stelle, und der Anfangsbestand wird neu gerechnet. Ein Beleg, der daran hängt, zieht mit um, solange es eine Ausgabe bleibt. Ist ein betroffener Umsatz schon zugeordnet oder verrechnet, ändert sich nichts, und OpenBuch nennt jeden, den du zuerst lösen musst.

### Was später noch kommt

Schließt der Anbieter eine Buchung nachträglich ab, trägt sie manchmal einen Tag, der schon abgerufen ist. Bei Pliant fällt sie an der laufenden Nummer auf, bei Pleo am Guthaben; dann liest OpenBuch 90 Tage zurück. Sie ändert den Anfangsbestand nicht, weil sie im ersten Guthaben nicht enthalten war. Eine Datei, die sich nicht laden lässt, hält die übrigen Belege nicht auf; der nächste Abruf versucht sie wieder.

[Zurück zu den Zahlungsdienstleistern](bank-zahlungsdienstleister.md)
