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

Auslagen, Kilometergeld und Tagespauschalen bewegen das Guthaben erst mit ihrer Erstattung und stehen vorher nicht im Konto. Nennt Pleo keinen Betrag in Euro, [wartet die Buchung](#wenn-buchungen-warten) auf dich.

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

OpenBuch rät keine Richtung. Jede Buchung braucht dafür einen Beleg: die Art, die der Anbieter beschreibt (eine Aufladung kann nicht hinausgehen), das Guthaben davor und danach oder deine Antwort. Fehlt er, wartet diese Buchung und fragt; alles andere kommt ins Konto.

- **Pleo** beschreibt nicht, woran eine Ausgabe zu erkennen ist. OpenBuch zeigt deine neuesten Buchungen und fragt einmal, ob das Geld raus oder rein ging.
- **Pliant** nennt nach jeder Buchung das Guthaben. Hat es sich um den Betrag verändert, steht die Richtung fest, auch bei einer Gutschrift auf einen Kauf. Gefragt wird nur nach Buchungen, bei denen das nicht aufgeht.

1. Fang beim ersten Tag mit der letzten Woche an.
2. Vergleiche die gezeigten Buchungen mit dem Anbieter: Ein Kauf ist **Geld raus**, eine Erstattung und eine Aufladung sind **Geld rein**. Wähle, was stimmt, und dann **So übernehmen**.
3. Vergleiche den Saldo des Kontos mit dem Guthaben beim Anbieter. Beide stehen auch an der Verbindung unter **Bearbeiten**. Den Anfangsbestand hat OpenBuch aus dem Guthaben und den Umsätzen errechnet; ändern kannst du ihn am [Konto](bank-konten.md).
4. Stimmt beides, wähle unter **Bearbeiten** einen früheren ersten Tag. Der nächste Abruf holt die älteren Umsätze und Belege und zieht den Anfangsbestand mit, solange du ihn nicht selbst geändert hast. Steht davor schon etwas aus einer Datei oder von Hand im Konto, beginnt der Abruf am Tag danach.

### Wenn Buchungen warten

Sie stehen auf der Seite **Bank** mit ihrem Grund, bis du antwortest:

| Grund | Was du antwortest |
| --- | --- |
| OpenBuch kennt die Art nicht, oder der Anbieter beschreibt ihre Richtung nicht | **Geld raus** oder **Geld rein**; das gilt auch für spätere Buchungen dieser Art |
| Der Anbieter schreibt nie ein Minus, oder das Guthaben lief bei Pleo andersherum | Dasselbe für die angekreuzten Buchungen |
| Bei Pliant änderte sich das Guthaben um einen anderen Betrag als genannt | **Wie im Guthaben übernehmen** |
| Der Betrag ist nicht in Euro, oder der Tag fehlt | Von Hand am Konto eintragen |

**Nicht übernehmen** lässt eine Buchung aus. Keine Antwort schaltet die Probe am Guthaben ab: Passt sie nicht dazu, wartet die Buchung weiter und sagt es. Eine Änderung, die keine Buchung erklärt, nennt der Abruf mit ihrem Betrag.

### Eine Antwort ändern

Solange das Guthaben deine Antwort noch nicht belegt hat, steht sie auf der Seite **Bank** mit dem Knopf **Alles umdrehen**. Später findest du alle Antworten unter **Einstellungen › Bank** im Menü der Verbindung unter **Richtung der Beträge**.

OpenBuch dreht dann die Umsätze um, die danach gelesen sind: Der alte bleibt mit einer Gegenzeile verrechnet stehen, der neue tritt an seine Stelle, und der errechnete Anfangsbestand passt sich an. Ist einer davon schon zugeordnet oder verrechnet, ändert sich nichts, und OpenBuch nennt jeden Umsatz, den du zuerst lösen musst.

### Was später noch kommt

Schließt der Anbieter eine Buchung nachträglich ab, trägt sie manchmal einen Tag, der schon abgerufen ist. Pliant nummeriert seine Buchungen, dort fällt jede auf. Bei Pleo merkt OpenBuch es am Guthaben und liest dann 90 Tage zurück. Eine Datei, die sich nicht laden lässt, hält die übrigen Belege nicht auf; der nächste Abruf versucht sie wieder.

[Zurück zu den Zahlungsdienstleistern](bank-zahlungsdienstleister.md)
