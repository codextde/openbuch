---
title: "Briefpapier hinter Rechnungen legen"
description: >-
  Briefpapier als PNG, JPEG oder PDF hinterlegen, was Haben dabei prüft, wann die Fußzeile vom Briefbogen
  kommt und wie du Ränder einstellst.
---

# Briefpapier

Änderungen gelten für das, was ab dann erzeugt wird, auch für Mahnung, Auftragsbestätigung und Lieferschein zu älteren Belegen; schon festgeschriebene PDFs bleiben unverändert.

Unter **Einstellungen › Beleggestaltung › Briefpapier und Ränder** legst du Briefpapier hinter den Beleg, etwa deinen gedruckten Briefbogen.

- Es geht PNG, JPEG oder PDF bis 2 MB, am besten im Format A4 hochkant. Bei PNG und JPEG wird ein abweichendes Seitenverhältnis beschnitten; die erste PDF-Seite wird proportional eingepasst.
- PNG und JPEG bleiben Bilder. Ein geeignetes PDF legt Haben ohne Rasterung unter den Beleg; kopierbarer Text, Vektoren, Schriften sowie druckbare Web- und E-Mail-Links bleiben erhalten.

    Geprüft werden eingebettete Schriften, RGB-Ausgabefarbraum, das Fehlen von Formularen und JavaScript und ausschließlich druckbare Link-Annotationen.
- Besteht ein PDF diese Prüfung nicht, nennt Haben den Grund und fragt, ob die erste Seite stattdessen mit 200 dpi als PNG (höchstens 16 Millionen Pixel und 2 MB) eingebunden werden soll.

    Dabei gehen auswählbarer Text und Links verloren. Gespeichert wird es als Bild erst nach Bestätigung. Vorhandenes Briefpapier bleibt als Bild erhalten; es wird nicht umgewandelt.
- Beschädigte Dateien und Bilder im Farbraum CMYK lehnt Haben ab, weil sich aus ihnen kein PDF/A erzeugen lässt; speichere sie als RGB.
- **Erste Seite** (ab Werk) oder **Alle Seiten** legt fest, wo es erscheint. Die Vorschau zeigt es genauso, auf jeder Seite des Belegs.
- Hat dein PDF zwei Seiten, gibt es dazu **Eigene Folgeseite**: Seite 1 der Datei liegt unter dem ersten Blatt, Seite 2 unter allen weiteren. Das geht nicht, wenn das PDF als Bild gespeichert wurde; davon bleibt nur die erste Seite.
- Logo und Falzmarken liegen über dem Briefpapier. Hat dein Briefbogen schon ein Logo, entferne das hochgeladene.
- Trägt dein Briefbogen auch den Fuß, schalte **Fußzeile steht auf dem Briefpapier** ein.

    Haben fragt nach, denn dann druckt es nur noch die Seitenzahl: Steuernummer oder USt-IdNr. muss auf dem Briefpapier stehen (§ 14 Abs. 4 Nr. 2 UStG), bei Reverse Charge und innergemeinschaftlicher Lieferung die USt-IdNr. (§ 14a UStG), bei GmbH und UG auch die Angaben nach § 35a GmbHG.

    Ob diese Pflichtangaben auf dem Briefpapier stehen, kann Haben nicht prüfen. Entfernst du das Briefpapier (nach einer Rückfrage), druckt Haben die Fußzeile wieder und löscht deine [Ränder](#ränder).
- Einen [Namenszusatz](einrichtung-firmendaten.md#firmendaten) druckt Haben dann nur noch in Layouts, die den Namen im Briefkopf zeigen. Steht er nicht auf deinem Briefpapier, ergänze ihn dort.

### Ränder

Die Ränder gelten mit und ohne Briefpapier. Hat dein Briefbogen rechts oder links einen bedruckten Streifen, etwa mit den Firmendaten, oder willst du mehr Weiß am Rand, trägst du **Rand links (mm)** oder **Rand rechts (mm)** ein, unter **Briefpapier und Ränder** oder über das Zahnrad in der [Vorschau](rechnungen-entwurf.md#vorschau), die das Ergebnis sofort zeigt.

Logo, Positionen, Summen, Texte und Fußzeile stehen dann schmaler daneben. Leer bleiben es 25 mm links und 20 mm rechts.

- Gemessen wird von der Blattkante, in ganzen Millimetern. Ist dein Streifen rechts 50 mm breit, bleibt mit 55 mm Rand etwas Abstand.
- Je Rand links und rechts sind es mindestens 10 mm, für den Inhalt müssen 125 mm bleiben. Unter dem Feld steht, was geht; anderes speichert OpenBuch nicht, und die Vorschau zeigt so lange die üblichen Ränder.
- Das Anschriftfeld bleibt an seiner Stelle, damit es ins Fenster des Umschlags passt: 20 bis 105 mm von links, 45 bis 90 mm von oben.

    Hat die Anschrift mehr als sechs Zeilen, etwa weil ein langer Name umbricht, rückt sie im Feld nach oben. Ein Streifen links, der breiter als 20 mm ist, muss dort unterbrochen sein.
- Ab 36 mm Rand rechts stehen Rechnungsnummer, Datum und die übrigen Angaben zum Beleg unter der Anschrift statt daneben. Bleiben für den Inhalt weniger als 145 mm, steht die Artikelnummer über der Bezeichnung statt in einer eigenen Spalte.
- Die Ränder gelten auf allen Seiten, auch wenn das Briefpapier nur auf der ersten liegt, für alle Belegarten und die Steuerbescheinigung (dort nicht neben einem Bild als Briefpapier, das druckt Haben auf ihr nicht).
- Elegant und Atelier mit Fuß in der Randspalte füllen das Blatt bis zum rechten Rand, dort wirken die Ränder nicht; wähle beim Fuß **Unten**. Ein [eigenes Layout](belegvorlagen-felder.md#einstellungen-der-gestaltung) richtet sich nur danach, wenn es `look.marginLeft` und `look.marginRight` liest.

### Ränder oben und unten

Trägt dein Briefbogen oben oder unten mehr Aufdruck oder soll das Blatt mehr Luft haben, hältst du dafür Platz frei, für die erste Seite und die Folgeseiten getrennt. Gemessen wird in ganzen Millimetern von der Blattkante.

| Feld | Bedeutung |
| --- | --- |
| Erste Seite: Text ab | Wo unter der Anschrift der Betreff beginnt, 98 bis 160 mm; leer 98 mm |
| Erste Seite: Rand unten | Was unten frei bleibt, 15 bis 100 mm; leer 34 mm |
| Folgeseiten: Rand oben | 10 bis 90 mm; leer 20 mm |
| Folgeseiten: Rand unten | Höchstens so viel wie auf der ersten Seite; leer genauso viel |

- Braucht die Fußzeile mehr Platz als dein Rand unten, wird er größer. Steht der Fuß schon auf dem Briefpapier, schalte **Fußzeile steht auf dem Briefpapier** ein.
- Links und rechts gilt auf allen Seiten derselbe Rand: Der Text läuft über den Seitenwechsel, seine Breite kann sich dabei nicht ändern.
- In Elegant und Atelier mit Fuß in der Randspalte wirken auch diese Ränder nicht.
- Mit dem Briefpapier entfernst du auch die Ränder; danach kannst du eigene für das weiße Blatt setzen.
