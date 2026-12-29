---
title: "Überweisungen über FinTS an die Bank senden"
description: >-
  Überweisungen, Termin- und Echtzeitüberweisungen und Daueraufträge aus OpenBuch senden: einschalten, mit TAN freigeben,
  Namensabgleich, unklare Aufträge klären und eine zweite Person verlangen.
---

# Überweisungen an die Bank senden

Statt eine Datei hochzuladen, sendest du Überweisungen aus OpenBuch über FinTS an deine Bank und gibst sie dort frei. Ohne deine Freigabe führt die Bank nichts aus. **Das Senden ist nach der Installation ausgeschaltet.**

> [!WARNING]
> **Betreibst du OpenBuch für andere, etwa als Hoster oder IT-Dienstleister, schalte das Senden nicht ein.**
>
> Wer für andere Zahlungen auslöst, erbringt einen Zahlungsauslösedienst ([§ 1 Abs. 1 Satz 2 Nr. 7 ZAG](https://www.gesetze-im-internet.de/zag_2018/__1.html)) und braucht dafür eine Erlaubnis der BaFin ([§ 10 ZAG](https://www.gesetze-im-internet.de/zag_2018/__10.html)); ohne sie ist das strafbar ([§ 63 ZAG](https://www.gesetze-im-internet.de/zag_2018/__63.html)). Dasselbe gilt schon für den [Kontoabruf über FinTS](installation-fints.md#kontoabruf-über-fints). Für dich selbst, mit deinen eigenen Konten auf einem Server, über den du verfügst, ist es wie Online-Banking.

## Einschalten

1. Verbinde das Konto [über FinTS](installation-fints.md#kontoabruf-über-fints). Über Enable Banking verbundene Konten können nicht senden.
2. Öffne **Überweisungen › Einstellungen › Direkt an die Bank senden** und setze den Haken bei **Überweisungen über FinTS senden**.
3. Bestätige, dass du OpenBuch für dein eigenes Unternehmen betreibst, und speichere.

Was deine Bank für ein Konto annimmt, steht unter **Einstellungen › Bank › Stand und Zugang**: Überweisungen, mit Termin, in Echtzeit, Sammelaufträge, Daueraufträge. Was sie nicht anbietet, bietet OpenBuch nicht an.

## Senden

1. Unter **Überweisungen › Vorbereitet** auswählen und auf **An die Bank senden …** klicken. Je Ausführungstag entsteht ein Auftrag, mehrere Überweisungen gehen als Sammelauftrag hinaus.
2. Auf Wunsch **Als Echtzeitüberweisung** ankreuzen. Das Geld ist dann in Sekunden da, auch nachts und am Wochenende, und lässt sich nicht zurückholen.
3. **Jetzt senden**. Ist die PIN nicht gespeichert, fragt OpenBuch nach ihr.
4. Weicht der Name ab, erscheint zuerst der [Namensabgleich](#namensabgleich).
5. TAN eintippen oder in der App deiner Bank freigeben. Vergleiche dabei Betrag und IBAN mit der Anzeige der Bank.

Unter **An die Bank** steht danach jeder Auftrag mit der Antwort der Bank und ihrer Auftragsnummer. „Von der Bank angenommen“ heißt noch nicht ausgeführt: Bezahlt ist ein Beleg erst, wenn der Bankabgleich die Abbuchung zuordnet. Die Datei zu einem gesendeten Auftrag lässt sich nicht herunterladen, damit niemand sie zusätzlich hochlädt.

Ein Beleg, zu dem es einen Auftrag gibt, geht kein zweites Mal hinaus, weder als Auftrag noch als Datei; auch dann nicht, wenn du ihn stornierst und neu erfasst oder durch eine korrigierte Rechnung ersetzt. Dasselbe gilt für einen Lohn, auch wenn du die Abrechnung danach stornierst und neu erstellst; einen Unterschied bereitest du als eigene Überweisung vor. Hat die Bank einen angenommenen Auftrag doch nicht ausgeführt, etwa weil das Konto nicht gedeckt war, vermerkst du das unter [Erzeugt](ueberweisungen.md#was-die-bank-ausgeführt-hat); danach ist der Betrag wieder offen.

## Namensabgleich

Banken in der EU prüfen vor jeder Überweisung, ob Name und IBAN des Empfängers zusammenpassen ([Art. 5c der Verordnung (EU) Nr. 260/2012](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX:02012R0260-20240408)). OpenBuch zeigt das Ergebnis je Überweisung:

| Ergebnis | Was du tust |
| --- | --- |
| **Name passt** | Nichts, es geht gleich mit der Freigabe weiter |
| **Name ähnlich** | Die Bank nennt den richtigen Namen. **Diesen Namen übernehmen** ändert ihn in Überweisung und Kontakt und bricht den Auftrag ab; danach sendest du neu |
| **Name passt nicht** | Über einen bekannten Weg beim Empfänger nachfragen, nicht über die Angaben aus der Rechnung |
| **Kein Abgleich möglich** | Die Bank des Empfängers antwortet nicht; prüfe die IBAN selbst |

Mit **Trotzdem senden** gehst du über eine Abweichung hinweg. Kommt das Geld dann beim Falschen an, haftet deine Bank nicht. Bei einem Sammelauftrag kannst du auf den Abgleich verzichten (**Ohne Namensabgleich**), wenn deine Bank das erlaubt.

## Unklare Aufträge

Bricht die Verbindung ab, nachdem der Auftrag hinausging, weiß OpenBuch nicht, ob die Bank ihn ausführt. Der Auftrag steht dann auf **Unklar**. OpenBuch sendet ihn nie von selbst noch einmal, und seine Überweisungen bleiben gesperrt. So klärst du ihn:

1. Mindestens 15 Minuten warten.
2. Die Umsätze des Kontos abrufen.
3. Unter **An die Bank** auf **Klären …** klicken. Steht die Abbuchung im Kontoauszug, wähle **Ausgeführt**, sonst **Nicht ausgeführt**; dann stehen die Überweisungen wieder unter **Vorbereitet**.

**Nicht ausgeführt** nimmt OpenBuch erst an, wenn nach den 15 Minuten ein Abruf gelungen ist und keine der Überweisungen im Kontoauszug steht. Auch ein Auftrag, der bei der Freigabe in der App liegen blieb, wird unklar, weil du dort noch zustimmen könntest.

## Zweite Person

Senden darf nur, wer die Rolle **Inhaber** hat. Mit **Zweite Person ab Betrag in €** muss ab dieser Summe je Auftrag jemand anderes senden als die Person, die ihn angelegt hat. Sie findet ihn unter **An die Bank** und klickt auf **Senden …**. Dafür braucht es zwei Zugänge mit der Rolle Inhaber.

## Daueraufträge

Unter **An die Bank › Daueraufträge** holst du die Daueraufträge eines Kontos von der Bank, richtest neue ein und löschst alte, jeweils mit Freigabe. Sie liegen bei der Bank und laufen auch ohne OpenBuch weiter; OpenBuch speichert nur, was es selbst eingerichtet oder gelöscht hat. Ändern heißt löschen und neu einrichten.

## Grenzen

- Nur über FinTS mit pain.001.001.09. Senden über Enable Banking gibt es nicht.
- Über FinTS lässt sich eine gesendete Überweisung nicht zurückrufen. Das geht nur bei deiner Bank.
- chipTAN optisch (Flickergrafik) zeigt OpenBuch nicht; wähle chipTAN manuell, photoTAN oder die App deiner Bank.
