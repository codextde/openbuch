---
title: "Entwicklung: Freigabe durch DATEV"
description: >-
  Wie die direkte Übertragung an DATEV gebaut ist und was für eine Freigabe der Schnittstelle durch DATEV noch fehlt.
# Für Entwickler: nicht in der Suche der Website (entwicklung-befehle.md, „Navigation und Suche“)
search:
  exclude: true
---

# Freigabe durch DATEV

Die [direkte Übertragung](datev-direkt.md) liegt in `apps/web/src/server/modules/kanzleiversand/datev/`. Sie nutzt drei öffentlich beschriebene Schnittstellen: [accounting:clients](https://developer.datev.de/en/product-detail/accounting-clients/2.0/overview) 2.0, [accounting:documents](https://developer.datev.de/en/product-detail/accounting-documents/2.0/overview) 2.0 und [accounting:extf-files](https://developer.datev.de/en/product-detail/accounting-extf-files/2.0/overview) 3.0. Mit echten Daten darf sie nur laufen, wenn DATEV die App geprüft hat ([Ablauf](https://developer.datev.de/en/guides/cloud-integration-workflow), [Anforderungen](https://developer.datev.de/en/guides/interface-requirements)).

Die Nutzungsbedingungen von DATEV erlauben es nicht, ihre OpenAPI-Dateien, Beispieldateien oder Fehlertexte weiterzugeben. Typen, Testserver und Texte sind deshalb von Hand geschrieben; bitte nichts davon einchecken.

## Ablauf einer Übertragung

| Datei | Aufgabe |
| --- | --- |
| `umgebung.ts`, `konto.ts`, `anmeldung.ts` | Adressen von Produktion und Sandbox, Tokens, Anmelden und Trennen. Das Refresh-Token gilt nur einmal, darum läuft das Erneuern unter einer Sperre der Zeile |
| `api.ts`, `protokoll.ts`, `fehler.ts` | Anfragen, technisches Protokoll (30 Tage, ohne Tokens), eigene Texte zu DATEVs Fehlercodes |
| `pruefung.ts` | Mandant, Dienste, Kontenrahmen, Stellen und Wirtschaftsjahr gegen OpenBuch |
| `stapelbuchungen.ts` | Welche Buchungen in welcher Übertragung stehen, und daraus ihr Stand: bewiesen, bestätigt, offen oder frei |
| `frueheres.ts` | Was von einem Monat schon hinausging, auf welchem Weg auch immer. Die Dateien hält `auswertungen/datev-abrufe.ts` fest |
| `uebertragung.ts`, `belege.ts`, `lauf.ts` | Auftrag anlegen, Belege senden, Stapel einfrieren, nachsehen, übergeben, abfragen |
| `ausgang.ts`, `nachschau.ts` | Wie eine Übertragung endet, was als Beweis gilt, wann etwas doppelt ist, und das Nachsehen in den Tagen danach |
| `offene.ts` | Seit wann OpenBuch auf diesem Server Buch führt, und was mit offenen Übertragungen passiert, wenn sich Server, Mandant oder Verbindung ändern |
| `entscheidung.ts` | Was nur ein Mensch weiß: angekommen oder nicht, gelöscht, anders übergeben, verknüpft |
| `monate.ts`, `stoerungen.ts` | Stand je Monat und je Beleg, Benachrichtigungen |
| `test-datev.ts` | Nachgebautes DATEV für die Tests und den Durchlauf `datev-direkt` |

Die Übergabe des Stapels ist der einzige Schritt, der nicht wiederholbar ist. Der Stand wechselt deshalb vor dem Senden auf `uebergabe`, und die Kennung der Übertragung geht als `Reference-Id` mit. Fehlt danach die Antwort, sucht OpenBuch diese Kennung in den Aufträgen bei DATEV und sendet nie neu: Wie lange DATEV Aufträge in der Liste hält, steht in keiner Beschreibung. Jede Anfrage hat eine eigene Verbindung, und nach einem Abriss geht nichts Geschriebenes an die zweite Adresse desselben Namens (`ziel.ts`): Sonst sendete schon die Netzwerkschicht den Stapel ein zweites Mal.

Eine Buchung hat drei Stände. **Bewiesen** ist sie, wenn der Auftrag fertig ist, unsere `Reference-Id` trägt und so viele Buchungssätze nennt wie unser Stapel; fehlt eine der Zahlen, ist nichts bewiesen. **Bestätigt** ist sie, wenn ein Mensch es sagt, mit Name und Zeit. Alles andere ist offen. Nur aus bewiesenen Buchungen und Verweisen wird „Vollständig“.

`nachsehen_bis` steht an jeder Übertragung, zu der DATEV keinen Ausgang genannt hat, auch nach einer Entscheidung. Bis dahin liest `nachschau.ts` weiter die Liste. Die Zeilen in `openbuch_datev_stapelbuchungen` ändern sich dabei nicht: Taucht ein alter Stapel auf, stimmt der Stand der Buchungen damit wieder, und `vergleiche` in `ausgang.ts` sieht nach, wer dieselben Buchungen noch hat. Nur wenn DATEV zwei Stapel beweist, wird der ältere `doppelt`. Steht neben dem Beweis das Wort eines Menschen, bekommt die bewiesene Übertragung `auch_bestaetigt_am` und einen Text, und der Monat bleibt „bestätigt“.

Den Server erkennt `offene.ts` an einer Kennung aus System, Zeitlinie, Datenbank und Tabelle in der eigenen Zeile `openbuch_datev_instanz`, die jeder Minutenlauf prüft, auch ohne Verbindung. Ein zurückgesetztes Dateisystem ändert sie nicht; dafür liest `lauf.ts` vor jedem Stapel die Liste der Aufträge.

`DATEV_API_URL` lenkt Anmeldung und Schnittstellen auf einen Testserver um ([Tests](entwicklung-tests.md)).

## Was für die Freigabe fehlt

| Was DATEV verlangt | Stand in OpenBuch |
| --- | --- |
| **Virenprüfung** der Dateien vor dem Hochladen, mit aktuellem Scanner | Fehlt. OpenBuch prüft Typ, Größe und Inhalt, aber nicht auf Viren |
| **Prüfung des Dateiformats**: Beispielstapel per E-Mail an DATEV | Nicht begonnen. Die Stapel erzeugt `datevStapel()` in `auswertungen/datev-export.ts` |
| **Abnahme in der Sandbox** per Video | Nicht begonnen. Gegen die Sandbox lief noch keine Anfrage |
| **Abnahme in der Produktion** per Video, mit einem Testsystem von DATEV oder einer Kanzlei, binnen drei Monaten nach der Sandbox | Nicht begonnen |
| **Onboarding-Paket**, 1.500 € netto, vier Stunden enthalten | Nicht bestellt |
| **Konzept für den Clientschlüssel**: eine App für alle Nutzer, der Schlüssel bleibt geheim | Offen. Heute trägt jeder Betreiber seine eigene App ein. Ein gemeinsamer Anmeldedienst ist nicht gebaut |
| **Höchstens 10 % fehlgeschlagene Anfragen** | Bei selbst betriebenen Installationen sieht der Herausgeber die Quote nicht. Mit DATEV zu klären |
| **Support der ersten Stufe** für alle Nutzer | Nicht eingerichtet. Das technische Protokoll ist dafür gedacht |
| **Access-Token nach jeder Übertragung widerrufen** (Empfehlung) | Nicht gebaut. Es läuft nach 15 Minuten ab; beim Trennen widerruft OpenBuch beide Tokens |

Erfüllt sind: Anmeldung mit PKCE, `state` und `nonce`, Knöpfe zum Verbinden und Trennen, Ampel, Mandant, Name und Ablauf der Anmeldung, Link zu den verbundenen Anwendungen, Hilfeadresse aus jeder Fehlerantwort, Protokoll über mindestens 14 Tage, wenige lesende Anfragen und die Sperre gegen doppeltes Senden.

## In der Sandbox zuerst ansehen

Testmandanten: 455148-1 nimmt alles an, 455148-2 lehnt jeden Stapel ab, 455148-3 hat keinen Buchungsdatenservice.

- **Liste der Aufträge** (`GET …/extf-files/jobs`): An ihr hängt der Schutz vor doppelten Stapeln nach einem Abriss, einem Backup oder einem zurückgesetzten Server. Bis das hier geklärt ist, sendet OpenBuch nichts ohne einen Menschen ein zweites Mal.
    - Wie lange steht ein Auftrag darin? OpenBuch sucht eine Woche.
    - Nennt sie auch Aufträge anderer Apps desselben Mandanten? Nach einem Wechsel der Client-ID fehlten sonst die eigenen.
    - Steht `filename` immer da und so, wie OpenBuch ihn gesendet hat? Einen Auftrag ohne Namen behandelt OpenBuch, als könnte er zum Monat gehören.
    - Welche Zeitzone hat `timestamp`? OpenBuch zeigt die Zeit nur an und entscheidet nichts danach.
    - Kommt `reference_id` unverändert zurück, und zählt `number_of_accounting_records` die Zeilen unserer Datei? Sonst bleibt jeder Monat auf „Bitte nachsehen“.
- **Kennung der Belege:** Ein Fehlertext verlangt eine GUID „Version 2“, die Anleitung nur RFC 4122. OpenBuch sendet Version 4 und 5.
- **Metadaten zum Beleg:** Der Teil `metadata` geht als `application/json` im Multipart hinaus. Ob DATEV das so erwartet, sagt die Beschreibung nicht.
- **423 und 429** beschreibt DATEV nicht. OpenBuch wartet, wie es RFC 4918 und RFC 6585 vorsehen.
- **Neue Version von Belege online:** Sie gibt Belegen mit Ordner den Stand „Gebucht“. Das passt zu **Buchungen und Belege**. Bei **Nur Belege** sendet OpenBuch darum einen Belegtyp statt eines Ordners.

[Zurück zur Übersicht](entwicklung.md)
