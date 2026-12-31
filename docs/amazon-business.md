---
title: "Rechnungen aus Amazon Business holen"
description: >-
  OpenBuch holt täglich die Rechnungen und Gutschriften zu deinen Einkäufen bei Amazon Business und legt sie als Belege unter
  „Zu prüfen“ ab, ohne Doppel zur E-Rechnung.
---

# Amazon Business

OpenBuch holt einmal am Tag die Rechnungen und Gutschriften zu deinen Einkäufen bei Amazon Business und legt sie unter **Belege › Zu prüfen** ab. Bestellnummer und Verkäufer stehen in der Notiz, Rechnungsnummer und Datum am Beleg.

Dafür braucht es eine eigene Registrierung als Entwickler bei Amazon. Schickt Amazon dir die Rechnungen schon per E-Mail, ist das [Postfach für Belege](belege-email.md) der einfachere Weg.

> [!NOTE]
> Hier geht es um Einkäufe. Verkaufst du selbst bei Amazon, richtest du die [Abrechnungen deines Verkäuferkontos](bank-amazon.md) ein.

## Bei Amazon einrichten

1. Für die Amazon Business API als Entwickler registrieren und eine App mit der Rolle **Business Purchase Reconciliation** anlegen. Die Bedingungen legt Amazon fest.
2. Die App für dein Konto freigeben und das Refresh-Token erzeugen, wie Amazon es unter [Authorize your Amazon Business API apps](https://docs.business.amazon.com/docs/step-1-authorize-your-amazon-business-api-apps) beschreibt. Das kann nur ein Administrator des Kontos.

## In OpenBuch verbinden

1. **Einstellungen › Erweiterungen › Amazon Business** öffnen und **Verbinden** wählen.
2. **Client-ID**, **Client-Secret** und **Refresh-Token** eintragen. OpenBuch prüft den Zugang vor dem Speichern und legt ihn verschlüsselt ab.
3. Bei **Einkäufe ab** den ersten Tag wählen, dessen Rechnungen dir noch fehlen.
4. Bei **Lieferant** gilt der Verkäufer laut Amazon. Sollen alle Belege unter einem Kontakt stehen, wählst du ihn hier.

## Was OpenBuch holt

- Je Lieferung eine Rechnung, je Rückgabe eine Gutschrift. Nach dem Anfordern stellt Amazon die Dateien meist in wenigen Minuten bereit.
- Gibt es die Rechnungsnummer schon an einem Beleg desselben Lieferanten, etwa aus einer E-Rechnung im Postfach, holt OpenBuch das PDF nicht noch einmal.
- Hat Amazon noch keine Rechnung, fragt OpenBuch eine Woche lang täglich nach. Danach steht die Lieferung unter **Ohne Rechnung**. Frag dann beim Verkäufer nach: Ohne Rechnung gibt es keine Vorsteuer ([§ 15 Abs. 1 Nr. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__15.html)).
- **Trennen** löscht nur den Zugang. Belege und die Liste der Einkäufe bleiben, damit nach dem Wiederverbinden nichts doppelt kommt.

Gebucht wird nichts von selbst. Du prüfst die Belege wie jeden anderen.
