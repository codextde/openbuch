---
title: "Töpfe: Geld für Steuern und Vorhaben beiseitelegen"
description: >-
  Von jeder Einnahme automatisch einen Teil zurücklegen, ohne Unterkonto und ohne das Geld zu bewegen. Die
  Umsatzsteuer kommt genau aus der Rechnung.
---

# Töpfe

Auf dem Geschäftskonto liegt Geld, das dir nicht gehört, etwa die Umsatzsteuer. Mit Töpfen legst du von jeder Einnahme etwas beiseite. Das Geld bleibt auf dem Konto; OpenBuch rechnet mit, wie viel davon noch frei ist. Gebucht wird nichts.

Du findest sie unter **Bank › ⋯ › Töpfe für Steuern und Rücklagen**. Sobald es einen Topf gibt, steht **Frei verfügbar** auch auf der Übersicht unter den Konten.

## Topf anlegen

| Füllt sich mit | Wofür |
| --- | --- |
| Enthaltene Umsatzsteuer | genau die Steuer aus der bezahlten Rechnung, auch bei 7 %, 0 % und Teilzahlungen |
| Prozent vom Netto | Einkommensteuer, Gewerbesteuer, bei GmbH und UG Körperschaftsteuer |
| Prozent vom ganzen Eingang | wenn du keine Umsatzsteuer hast oder grob rechnen willst |
| Fester Betrag je Eingang | kleine Vorhaben; ein Eingang zählt einmal, auch wenn er mehrere Rechnungen bezahlt |

Mit **Eingänge ab** verteilst du auch, was seit einem früheren Tag hereinkam. Unter **Nur bestimmte Eingänge, Ziel und Konto** schränkst du ein, welche Einnahmen zählen: nach Art, Konto oder Kunde. Mit einem **Ziel** hört der Topf auf, wenn er voll ist.

Es gehen bis zu 20 Töpfe. Sie füllen sich in ihrer Reihenfolge und zusammen nie mit mehr, als hereinkam; die Umsatzsteuer gehört deshalb nach vorn (**⋯ › Nach vorn**).

## Was zählt

- Zahlungen auf Geschäftskonten und Konten von Zahlungsdienstleistern, die einer Rechnung oder einer Einnahme zugeordnet sind.
- Noch nicht zugeordnete Eingänge zählen vorläufig ganz. Ordnest du sie zu, rechnet OpenBuch die Töpfe neu.
- Rücklastschriften und Erstattungen an Kunden nehmen ihren Anteil zurück.
- Verkäufe über PayPal, Stripe oder andere Zahlungsdienstleister zählen auf deren Konto in OpenBuch, die Auszahlung auf die Bank dann nicht noch einmal. Führst du für den Dienstleister kein Konto, zählt die Auszahlung.
- **Nicht** gezählt werden Steuererstattungen, Umbuchungen zwischen deinen Konten, Privateinlagen, Darlehen, Gutschriften von Lieferanten und ausgeblendete Umsätze.

Änderst du die Regel oder das Ziel, gilt das für Eingänge ab diesem Tag. Was schon im Topf ist, bleibt.

## Entnehmen und überweisen

Hast du die Steuer bezahlt oder das Gerät gekauft, wähle **⋯ › Geld herausnehmen**. Mit **Rückgängig** nimmst du die Bewegung zurück.

Willst du das Geld wirklich trennen, trag beim Topf ein Rücklagekonto ein. **Aufs Rücklagekonto überweisen** zeigt dann einen GiroCode für deine Banking-App mit dem Betrag des Topfs. Bestätige danach mit **Überwiesen, Topf leeren**. OpenBuch überweist nichts selbst.

## Frei verfügbar

Stand der Geschäftskonten, Zahlungsdienstleister und Kreditkarten abzüglich aller Töpfe. Steuer- und Rücklagekonten zählen nicht mit, denn dort liegt das Geld schon getrennt.

Kennt OpenBuch den Stand eines dieser Konten nicht, nennt es das Konto statt eines Betrags. Trag den Stand dann unter **Bank › ⋯ › Name und Zweck** ein.

Wie viel du ungefähr brauchst, sagt im Einzelunternehmen die [Steuer-Rücklage](liquiditaet-ruecklage.md) unter Liquidität. Ein Topf nimmt deinen Satz und berechnet keine Steuer.
