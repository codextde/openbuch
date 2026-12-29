---
title: "Zahlungsbedingungen mit Namen"
description: >-
  Zahlungsziel, Skonto und eigenen Zahlungssatz unter einem Namen speichern, je Kunde und Beleg wählen und QR-Codes je Rechnung abschalten.
---

# Zahlungsbedingungen mit Namen

Unter **Einstellungen › Rechnungen › Zahlungsbedingungen** legst du Zahlungsziel, Skonto und auf Wunsch einen eigenen Satz unter einem Namen an, etwa „30 Tage netto, 8 Tage 2 %“.

Du wählst sie am [Kontakt](kontakte-felder.md#zahlungsbedingung), im Angebot, in der Auftragsbestätigung, in der Rechnung und in der Vorlage einer wiederkehrenden Rechnung; [Zahlungsziel und Skonto](rechnungen-zahlung.md) füllen sich dann von selbst.

- **Eigener Satz:** ersetzt auf dem Beleg den üblichen Zahlungssatz, je Sprache. Platzhalter wie das Datum der Fälligkeit fügst du unter dem Feld ein, darunter siehst du ein Beispiel. In der E-Rechnung bleiben Fälligkeit und Skonto maschinenlesbar, wie sie sind.
- **Standard:** Eine Bedingung gilt für alle Kunden ohne eigene Angaben. Sie schreibt Zahlungsziel und Skonto in die Firmendaten; änderst du sie dort, gibt es keinen Standard mehr.
- **Ändern:** Kontakte und Firmendaten mit dieser Bedingung ziehen mit. Belege und Vorlagen behalten, was sie übernommen haben. Trägst du im Beleg ein anderes Zahlungsziel oder Skonto ein, löst sich die Bedingung und mit ihr der eigene Satz.
- **Archivieren:** Die Bedingung verschwindet aus der Auswahl. Kunden behalten Zahlungsziel und Skonto.
- **Im Angebot** steht die Bedingung unter den Positionen, damit der Kunde sie vor dem Auftrag kennt. Rechnungen aus dem Angebot, der Auftragsbestätigung und ihren Lieferscheinen nehmen sie mit.

## Ohne QR-Code

Unter **Zahlung** im Editor schaltest du **GiroCode für die Banking-App** und **Zahlungslink aus den Firmendaten** für eine Rechnung ab. OpenBuch merkt sich die Wahl für den nächsten Beleg an diesen Kunden; sie steht auch am [Kontakt](kontakte-felder.md#bezahlen-per-qr-code) unter **Weitere Angaben**.
