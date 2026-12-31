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

Einschalten kann es nur ein Inhaber und nur in den ersten fünf Minuten nach der Anmeldung. Alle Inhaber bekommen darüber eine Meldung auf der Übersicht und eine E-Mail.

Was deine Bank für ein Konto annimmt, steht unter **Einstellungen › Bank › Stand und Zugang**: Überweisungen, mit Termin, in Echtzeit, Sammelaufträge, Daueraufträge. Was sie nicht anbietet, bietet OpenBuch nicht an.

## Senden

1. Unter **Überweisungen › Vorbereitet** auswählen und auf **An die Bank senden …** klicken. Je Ausführungstag entsteht ein Auftrag, mehrere Überweisungen gehen als Sammelauftrag hinaus.
2. Auf Wunsch **Als Echtzeitüberweisung** ankreuzen. Das Geld ist dann in Sekunden da, auch nachts und am Wochenende, und lässt sich nicht zurückholen.
3. Die Liste prüfen: jeder Empfänger mit IBAN, Betrag, Verwendungszweck und Warnungen.
4. **Jetzt senden**. Ist die PIN nicht gespeichert, fragt OpenBuch nach ihr und nennt dabei Bank und Server, an die sie geht.
5. Weicht der Name ab, erscheint zuerst der [Namensabgleich](#namensabgleich).
6. TAN eintippen oder in der App deiner Bank freigeben. Vergleiche dabei Betrag und IBAN mit der Anzeige der Bank.

Senden geht nur in den ersten 15 Minuten nach der Anmeldung, dann aber für mehrere Aufträge. Ist deine Anmeldung älter, fragt OpenBuch im selben Fenster noch einmal nach Passwort oder Passkey, bevor es den Auftrag anlegt; deine Auswahl bleibt.

Wartet ein Auftrag länger, prüft OpenBuch direkt vor dem Senden alles noch einmal, wie unter **Vorbereitet**: Ist etwas inzwischen bezahlt, storniert, gesperrt oder auf Lastschrift umgestellt, hat sich Betrag oder IBAN geändert oder ist eine Abbuchung dazu aufgetaucht, geht nichts hinaus. Verwirf den Auftrag dann und lege ihn neu an.

Ohne Termin führt die Bank an dem Tag aus, an dem der Auftrag hinausgeht. Gibt eine zweite Person ihn erst am nächsten Tag frei, gilt dieser Tag, und das steht am Auftrag. Ein Auftrag mit Termin geht nach seinem Termin nicht mehr hinaus.

Unter **An die Bank** steht danach jeder Auftrag mit der Antwort der Bank und ihrer Auftragsnummer. „Von der Bank angenommen“ heißt noch nicht ausgeführt: Bezahlt ist ein Beleg erst, wenn der Bankabgleich die Abbuchung zuordnet. Die Datei zu einem gesendeten Auftrag lässt sich nicht herunterladen, damit niemand sie zusätzlich hochlädt.

Ein Beleg, zu dem es einen Auftrag gibt, geht [kein zweites Mal hinaus](ueberweisungen.md#schutz-vor-doppelten-zahlungen), weder als Auftrag noch als Datei, mit dem GiroCode, bar oder privat; auch dann nicht, wenn du ihn stornierst und neu erfasst oder durch eine korrigierte Rechnung ersetzt. Dasselbe gilt für einen Lohn, auch bar aus der Kasse. Zahlt die Abrechnung nach einer [Korrektur](lohn-korrektur.md#was-noch-zu-zahlen-ist) mehr aus, steht unter **Vorbereitet** nur der Unterschied. Hat die Bank einen angenommenen Auftrag doch nicht ausgeführt, etwa weil das Konto nicht gedeckt war, vermerkst du das unter [Erzeugt](ueberweisungen.md#was-die-bank-ausgeführt-hat); danach ist der Betrag wieder offen. Kam das Geld zurück, steht am Auftrag **Zurückgekommen**, sobald du [Abbuchung und Rückgabe verrechnet](ueberweisungen.md#was-die-bank-ausgeführt-hat) hast. Zahlst du einen Beleg auf anderem Weg, während ein Termin dazu noch aussteht, sagt der Auftrag, dass am Beleg weniger offen ist; lösche den Termin dann im Online-Banking.

## Namensabgleich

Banken in der EU prüfen vor jeder Überweisung, ob Name und IBAN des Empfängers zusammenpassen ([Art. 5c der Verordnung (EU) Nr. 260/2012](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX:02012R0260-20240408)). OpenBuch zeigt das Ergebnis je Überweisung:

| Ergebnis | Was du tust |
| --- | --- |
| **Name passt** | Nichts, es geht gleich mit der Freigabe weiter. Das gilt nur, wenn die Bank es zu jeder Überweisung ausdrücklich sagt |
| **Name ähnlich** | Die Bank nennt den richtigen Namen. **Diesen Namen übernehmen** ändert ihn in Überweisung, Kontakt oder beim Finanzamt und bricht den Auftrag ab; danach sendest du neu. Bei Löhnen und eigenen Konten änderst du ihn dort, wo er herkommt |
| **Name passt nicht** | Über einen bekannten Weg beim Empfänger nachfragen, nicht über die Angaben aus der Rechnung |
| **Kein Abgleich möglich** | Die Bank des Empfängers antwortet nicht oder nicht eindeutig; prüfe die IBAN selbst |

Mit **Trotzdem senden** gehst du über eine Abweichung hinweg. Kommt das Geld dann beim Falschen an, haftet deine Bank nicht. Bei einem Sammelauftrag kannst du auf den Abgleich verzichten (**Ohne Namensabgleich**), wenn deine Bank das erlaubt.

## Unklare Aufträge

Bricht die Verbindung ab, nachdem der Auftrag hinausging, weiß OpenBuch nicht, ob die Bank ihn ausführt. Der Auftrag steht dann auf **Unklar**. OpenBuch sendet ihn nie von selbst noch einmal, und seine Überweisungen bleiben gesperrt. So klärst du ihn:

1. Im Online-Banking nachsehen oder die Umsätze des Kontos abrufen, sobald der Bankarbeitstag nach dem Ausführungstag vorbei ist. Den frühesten Tag nennt **Klären …**.
2. Unter **An die Bank** auf **Klären …** klicken. Steht die Abbuchung im Kontoauszug, wähle **Ausgeführt**, sonst **Nicht ausgeführt**; dann stehen die Überweisungen wieder unter **Vorbereitet**.

**Nicht ausgeführt** nimmt OpenBuch erst an, wenn du die Umsätze nach dem Bankarbeitstag abgerufen hast, der auf den Ausführungstag folgt, und sie keine passende Abbuchung zeigen, auch keine vorgemerkte und keine über die ganze Summe eines Sammelauftrags. Ein Auftrag von Freitag lässt sich so ab Dienstag klären. Gehört eine solche Abbuchung zu etwas anderem, ordne sie zuerst im Bankabgleich zu. Bei einem Dauerauftrag zählt die Liste der Bank: Hole sie frühestens 15 Minuten nach dem Senden unter **An die Bank › Daueraufträge**. Auch ein Auftrag, der bei der Freigabe in der App liegen blieb, wird unklar, weil du dort noch zustimmen könntest.

## Zweite Person

Senden dürfen Inhaber und Mitarbeiter mit dem Recht [**Überweisungen und Lastschriften: Bearbeiten**](rechte.md#bereiche). Mit **Zweite Person ab Betrag in €** muss ab dieser Summe jemand anderes senden als die Person, die den Auftrag angelegt hat. Dafür braucht es zwei Zugänge, die senden dürfen.

- **So gibt sie frei:** Unter **An die Bank** auf **Senden …** klicken. Sie sieht vor dem Senden jeden Empfänger mit IBAN, Betrag, Zweck und Warnungen, bei einem Dauerauftrag den Rhythmus, und ob auf den Namensabgleich verzichtet wurde. Am Auftrag steht danach, wer ihn vorbereitet und wer ihn freigegeben hat.
- **Was zählt:** alles, was dieselbe Person in 24 Stunden anlegt, zusammen. Mehrere kleine Aufträge kommen also nicht unter der Grenze durch.
- **Daueraufträge** gibt immer eine zweite Person frei, solange die Grenze gilt, gleich wie hoch der Betrag ist.
- **Grenze anheben oder aufheben:** Gibt es einen zweiten Inhaber, gilt das erst, wenn er unter **Einstellungen** zustimmt, und zwar genau der Grenze, die er dort sieht. Alle Inhaber bekommen dazu eine Meldung und eine E-Mail. Senken geht sofort.

Die Regel schützt nicht vor einem Inhaber, der andere Zugänge anlegt oder sperrt oder das Recht dazu vergibt. Solche Änderungen stehen im [Änderungsprotokoll](aenderungsprotokoll.md); eine E-Mail gibt es dazu nicht.

## Daueraufträge

Unter **An die Bank › Daueraufträge** holst du die Daueraufträge eines Kontos von der Bank, richtest neue ein und löschst alte, jeweils mit Freigabe. Sie liegen bei der Bank und laufen auch ohne OpenBuch weiter; OpenBuch speichert nur, was es selbst eingerichtet oder gelöscht hat, und weist darauf hin, wenn du an dieselbe IBAN denselben Betrag noch einmal überweisen willst. Ändern heißt löschen und neu einrichten. Was nach Lohn aussieht, sieht nur, wer das Recht **Lohn** hat.

## Grenzen

- Nur über FinTS mit pain.001.001.09. Senden über Enable Banking gibt es nicht.
- Über FinTS lässt sich eine gesendete Überweisung nicht zurückrufen. Das geht nur bei deiner Bank.
- chipTAN geht optisch mit der [Flickergrafik](installation-fints.md#flickergrafik-für-chiptan-optisch), mit QR-Code oder von Hand; chipTAN USB und Bluetooth nicht.
