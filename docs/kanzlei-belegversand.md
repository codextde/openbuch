---
title: "Belege von selbst an die Kanzlei geben"
description: >-
  Jeden Beleg und jede Rechnung automatisch per E-Mail an die Upload-Adresse der Kanzlei senden, etwa für DATEV
  Unternehmen online, und welche Wege es in andere Kanzleiprogramme gibt.
---

# Belege von selbst an die Kanzlei geben

Belege kommen ohne Vertrag mit dem Hersteller des Kanzleiprogramms hinüber: jeden Tag von selbst per E-Mail oder einmal im Monat als Paket.

DATEV hat auch eine öffentlich beschriebene Schnittstelle. Über sie gehen Buchungen und Belege [direkt hinaus](datev-direkt.md), mit Stand je Monat; dafür brauchst du die Client-ID einer App, die DATEV freigegeben hat. ADDISON und Agenda beschreiben ihre Schnittstellen nicht öffentlich, dort bleiben die Wege auf dieser Seite.

## Per E-Mail, von selbst

Viele Kanzleiprogramme haben eine **Upload-Adresse**: Was dort als PDF ankommt, liegt danach in der Belegablage. Bei DATEV heißt das Upload Mail. Die Kanzlei schaltet sie frei, meist je eine Adresse für Eingangs- und Ausgangsrechnungen.

1. Bitte die Kanzlei um die Adressen und lass die Absenderadresse deines Postfachs freigeben. OpenBuch nennt sie dir. Ohne Freigabe weist das Programm die E-Mails ab.
2. Trag die Adressen unter **Einstellungen › Meine Steuerberatung › Belege von selbst weitergeben** ein.
3. Wähle den Tag, ab dem die Belege noch fehlen, und speichere.

OpenBuch sendet dann jede Stunde bis zu 50 Belege, jeden in einer eigenen E-Mail und jeden nur einmal:

- **Eingangsbelege** erst, wenn sie gebucht sind. Bucht die Kanzlei selbst, schalte das aus; dann gehen sie gleich nach dem Hochladen.
- **Belege zur Kasse und zu Bankbuchungen**, wenn eine Datei daran hängt.
- **Deine Rechnungen**, Storno- und Korrekturrechnungen, wenn du eine Adresse für Ausgangsrechnungen einträgst.
- **Fotos** (JPG, PNG, WebP, HEIC) wandelt OpenBuch für den Versand in ein PDF um. Das Original in OpenBuch bleibt, wie es ist.

Entwürfe, Verträge, Abgelegtes und stornierte Eingangsbelege gehen nicht mit. Stornierst du einen Beleg erst nach dem Versand, sag der Kanzlei Bescheid. Erfasst du ihn danach mit derselben Datei neu, geht er nicht noch einmal hinaus: Die Kanzlei hat sie schon.

Trägst du einen Beleg nach, dessen Datum vor dem Starttag liegt, bleibt er hier. Die Seite nennt unter **Zu alt**, wie viele es sind. Leg den Starttag früher, damit sie mitgehen; was schon gesendet ist, geht dadurch nicht noch einmal hinaus.

### Was nicht ankommt

Unter **Warum nicht übergeben** steht jeder Beleg, der nicht hinausging. **Erneut senden** stellt ihn wieder an, **Übergeben** hakt ihn ab.

| Meldung | Was du tust |
| --- | --- |
| Reine XML-Datei | Eine E-Rechnung ohne PDF nimmt die Upload-Adresse von DATEV nicht an. Gib sie mit dem [Belegpaket](#als-paket-einmal-im-monat) weiter oder lass sie dir gleich ins [E-Rechnungspostfach](#e-rechnungen-ohne-pdf-bei-datev) schicken. |
| Größer als 20 MB, mehr als 10 Dateien | Ebenso mit dem Belegpaket oder über den [Austausch](austausch.md#dateien) |
| Zu groß für Microsoft 365 | Sendest du über Microsoft 365, gehen Anhänge nur bis 2,5 MB. Verkleinere den Scan, nimm einen Zugang über SMTP oder das Belegpaket. |
| Empfang nicht bestätigt, Versand abgebrochen | Frag die Kanzlei, ob der Beleg da ist. OpenBuch sendet ihn nicht von selbst noch einmal. |
| Der Mailserver weist den Beleg ab | Nach drei Versuchen wartet OpenBuch auf dich. Prüf die Adresse und ob die Kanzlei deinen Absender freigegeben hat. |

Sendet dein Postfach gar nicht, weil die Verbindung fehlt oder die Anmeldung abgelehnt wird, zählt das nicht als Versuch: Die Belege warten, OpenBuch versucht es jede Stunde wieder. Ab dem zweiten Mal bekommst du eine [Benachrichtigung](benachrichtigungen.md). Prüf dann das [Postfach](einrichtung-email.md).

„Gesendet“ heißt: Der Mailserver hat die E-Mail angenommen. Ob das Kanzleiprogramm sie verarbeitet hat, erfährt OpenBuch nicht. Weist es eine E-Mail zurück, kommt die Antwort in dein Postfach.

> [!NOTE]
> Grenzen und Formate legt der Anbieter der Kanzlei fest und ändert sie auch. OpenBuch hält sich an 20 MB je E-Mail (über Microsoft 365 an 2,5 MB), zehn Anhänge und PDF. Verlangt die Kanzlei zusätzlich die XML-Dateien der E-Rechnungen, schaltest du sie ein.
>
> Die Belege gehen wie jede andere E-Mail über dein Postfach: auf dem Weg zwischen den Servern verschlüsselt, nicht Ende zu Ende. Willst du das nicht, nimm das Paket oder den Austausch in OpenBuch.

### E-Rechnungen ohne PDF bei DATEV

Für Rechnungen an dich gibt es bei DATEV das **E-Rechnungspostfach**: eine eigene Adresse, die XRechnung und ZUGFeRD per E-Mail annimmt und an DATEV Unternehmen online weitergibt. Das Empfangen [kostet laut DATEV nichts](https://www.datev.de/web/de/berufsgruppenuebergreifend/themen-im-fokus/e-rechnung-mit-datev/datev-e-rechnungsplattform). Frag die Kanzlei danach; die Adresse gibst du deinen Lieferanten.

Solche Rechnungen kommen dann nur bei der Kanzlei an. Lade sie zusätzlich in OpenBuch hoch, wenn du hier buchst. OpenBuch sendet selbst nichts an dieses Postfach.

### ADDISON

In ADDISON Direkt kann jeder Ordner eine eigene E-Mail-Adresse haben; was dort ankommt, geht [an die Kanzlei weiter](https://assets.contenthub.wolterskluwer.com/api/public/content/3456183-pdf---addison-direkt-onboarding-beleghub-25811e56d3). Trag sie wie eine Upload-Adresse ein. Mit einem echten Konto haben wir das nicht erprobt.

## Als Paket, einmal im Monat

- **DATEV:** Der [Buchungsstapel mit Belegbildern](exporte-datev-belegbilder.md) enthält Buchungen und Originale, auch E-Rechnungen als XML. Die Kanzlei lädt das ZIP mit DATEV Belegtransfer hoch. **Nur Belege für DATEV** ist für Kanzleien, die selbst buchen; mit der [neuen Version von Belege online](#neue-version-von-datev-belege-online) geht es dort vorerst nicht.
- **ADDISON:** In ADDISON Direkt liest du einen DATEV-Export selbst ein: im Belegmanagement unter **Datenquellen prüfen | Daten importieren** die Herkunft wählen, das ZIP hinzufügen, importieren und danach **Vorerfassung übertragen** ([Anleitung von Wolters Kluwer](https://taasupportportal.wolterskluwer.com/de/de-de/artikel/belegmanagement-2669990)). Mit dem ZIP aus OpenBuch ist das noch nicht erprobt. Probier es mit einem Monat und lass die Kanzlei nachsehen.
- **Andere Programme:** Der Buchungsstapel ist eine CSV-Datei im DATEV-Format, das viele Kanzleiprogramme einlesen. Frag die Kanzlei vor dem ersten Export, ob ihr Programm es liest und wie viele Stellen ihre Konten haben.
- **Jedes Programm:** Belege, Rechnungen und Listen als ZIP oder CSV unter [Exporte](exporte.md).

## Neue Version von DATEV Belege online

DATEV stellt die Kanzleien nach und nach auf eine neue Version von Belege online um, zurück geht es danach nicht. Frag deine Kanzlei, welche sie nutzt:

| Weg | Neue Version |
| --- | --- |
| [Direkt an DATEV](datev-direkt.md) | Geht. Belegbilderservice und Buchungsdatenservice laufen mit beiden |
| Upload-Adresse und E-Rechnungspostfach | Nicht geklärt. Frag die Kanzlei vor der Umstellung |
| **Nur Belege für DATEV** (ZIP mit Buchungsvorschlag) | Geht vorerst nicht. DATEV plant Buchungsvorschläge über diese Schnittstelle [ab dem vierten Quartal 2027](https://www.datev.de/web/de/berufsgruppenuebergreifend/service-und-support/umstellungen/auf-neue-version-datev-belege-online/informationen-zu-den-zielgruppen-je-freigabeversion) |
| Belegbilder zum Buchungsstapel (ZIP) | Nicht geklärt, DATEV sagt dazu nichts. Lass die Kanzlei erst einen Monat probieren |

Mehr dazu in den [Fragen und Antworten von DATEV](https://www.datev.de/web/de/berufsgruppenuebergreifend/service-und-support/umstellungen/auf-neue-version-datev-belege-online/fragen-und-antworten).

## Ohne Weitergabe

Die Kanzlei kann auch direkt in OpenBuch arbeiten: mit einem [eigenen Zugang](steuerberatung.md), [Fragen und Dateien](austausch.md) und dem Recht zum Buchen. Dann muss nichts hinüber.

[Zurück zur Übersicht](ueberblick.md)
