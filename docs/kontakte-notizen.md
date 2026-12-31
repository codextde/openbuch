---
title: "Notizen und Unterlagen am Kontakt"
description: >-
  Absprachen als Notiz festhalten und Verträge als Unterlage am Kontakt ablegen: wer sie sieht, was protokolliert wird und was beim Umzug passiert.
---

# Notizen und Unterlagen

Am [Kontakt](kontakte.md) legst du ab, was zu keinem Beleg gehört.

> [!WARNING]
> Notizen sowie Bezeichnung und Dateiname von Unterlagen bleiben im Änderungsprotokoll. Schreib nichts hinein, was du später ganz entfernen können musst.

## Notizen

Oben im [Verlauf](kontakte-verlauf.md) eines Kontakts hältst du fest, was in kein Feld passt, etwa eine Absprache am Telefon.

- **Schreiben:** Text eintragen und **Notieren**. Haben merkt sich Zeit und Autor; die Notiz steht im Verlauf zwischen Belegen, Zahlungen und E-Mails dieses Tages. **Notizen** über der Liste zeigt nur sie. Höchstens 10.000 Zeichen je Notiz.
- **Ändern und Löschen:** im Menü ⋯ der Notiz. Eine geänderte Notiz nennt, wann und von wem. Löschen fragt nach.

    Frühere Fassungen und gelöschte Notizen bleiben im [Änderungsprotokoll](buchhaltung-unveraenderbar.md#änderungsprotokoll) in der Datenbank, Haben zeigt sie nicht an.
- **Suchen:** Die [Schnellsuche](suche.md) und die Kontaktliste finden einen Kontakt ab drei Zeichen auch über den Text seiner Notizen. Der Treffer der Schnellsuche nennt die Stelle und zeigt im Verlauf nur die Notizen.
- **Wer sie sieht:** in Haben nur Inhaber und wem du das [Recht an Kontakten](rechte.md) gibst, die [Steuerberatung](steuerberatung.md) ab Werk nicht.

    Im Änderungsprotokoll des [Jahresarchivs](exporte-jahresarchiv.md#jahresexport) steht, dass sich eine Notiz geändert hat, nicht ihr Text. Notizen stehen auf keinem Beleg.
- **Ausnahme sevDesk:** Der Verlauf aus sevDesk liegt im Wortlaut im Jahresarchiv (`sevdesk/verlauf.csv`, `sevdesk/kontaktnotizen.txt`, `protokoll/audit.csv`), also auch die Notizen von dort. Das Archiv kann die Steuerberatung herunterladen.
- **Umzug:** Aus [sevDesk](sevdesk-weiteres.md#tags-kontaktfelder-und-verlauf) und [Lexware Office](lexoffice.md#kontakte) kommen die Notizen der Kontakte mit. Beim [Umzug in eine neue Instanz](einrichtung-echtbetrieb.md) gehen sie mit ihrer Zeit mit, als Autor steht dort, wer sie übernommen hat.
- **Mit Datum:** Woran du erinnert werden willst, legst du als [Aufgabe](aufgaben.md) an.
- **Nicht dabei:** die REST-API und der KI-Assistent.

## Unterlagen

In der Karte **Unterlagen** neben dem Verlauf legst du ab, was zu keinem Beleg gehört, etwa Vertrag, Vollmacht oder Vertrag zur Auftragsverarbeitung (AVV).

- **Hinzufügen:** **Unterlage hinzufügen**, Datei wählen, Bezeichnung und Datum eintragen. Es gehen PDF, Bilder (JPEG, PNG, WebP, HEIC), Word, Excel und PowerPoint bis 20 MB.

    Als Bezeichnung schlägt Haben den Dateinamen vor, als Datum heute; die Liste zeigt das jüngste Datum zuerst. Dieselbe Datei nimmt ein Kontakt nur einmal.
- **Mehrere auf einmal:** Zieh Dateien auf den Verlauf oder die Karte, oder wähle sie mit **Mehrere ablegen** oder **Datei ablegen** unter der Notiz; am Handy geht dort auch die Kamera. Bezeichnung ist der Dateiname, Datum heute, beides änderst du danach.
- **Aus einer anderen App:** Unter Android [teilst du](einrichtung-oberflaeche.md#als-app-installieren) Dateien direkt an einen Kontakt, auf dem iPhone mit einem [Kurzbefehl](handy.md#vom-iphone-teilen). Programme legen sie über die [REST-API](api-stammdaten.md#unterlagen-am-kontakt) ab.
- **Ansehen und Herunterladen:** Die Bezeichnung öffnet die Datei in einem neuen Tab, **Herunterladen** speichert sie. Word, Excel und PowerPoint gibt es nur zum Herunterladen: Haben prüft den Typ, öffnet sie aber nicht und nimmt keine mit Makros an.
- **Per E-Mail mitsenden:** Beim [Versand](versand-dateien.md#dateien-nur-für-diese-e-mail) von Rechnung, Angebot oder Mahnung wählst du PDF, JPG und PNG unter **Aus den Unterlagen** aus.
- **Ändern:** Bezeichnung und Datum. Die Datei selbst tauschst du nicht aus, eine neue Fassung legst du daneben ab.
- **Löschen** fragt nach, eine Sperre gibt es nicht. Haben entfernt die Datei, außer sie liegt noch an anderer Stelle, etwa als Beleg oder an einem zweiten Kontakt.

    In älteren [Backups](installation-backup.md) bleibt sie, bis diese ablaufen.
- **Aufbewahrung:** Für Verträge und Geschäftsbriefe gelten mindestens sechs Jahre ab Jahresende, für Buchungsbelege acht, und länger, solange sie für eine offene Steuer zählen ([§ 147 AO](https://www.gesetze-im-internet.de/ao_1977/__147.html), [Fristen](exporte-aufbewahrung.md#aufbewahrung)). Haben prüft das hier nicht.
- **Wer sie sieht:** in Haben nur Inhaber und wem du das [Recht an Kontakten](rechte.md) gibst, ab Werk weder die [Steuerberatung](steuerberatung.md) noch Zugänge für Angebote und Rechnungen. Mit einer E-Mail gehen sie nur hinaus, wenn du sie im [Versandformular](versand-dateien.md#dateien-nur-für-diese-e-mail) anhakst.
- **Änderungsprotokoll:** Hochladen, Ändern und Löschen stehen im [Änderungsprotokoll](buchhaltung-unveraenderbar.md#änderungsprotokoll), auch Bezeichnung und Dateiname einer gelöschten Unterlage.

    Im [Jahresarchiv](exporte-jahresarchiv.md#jahresexport) stehen dazu Zeitpunkt, Benutzer, Kontakt, Datum und Dateityp, aber weder Bezeichnung noch Dateiname; die Dateien liegen nicht darin.
- **Nicht dabei:** Suche, REST-API, KI-Assistent und der [Umzug in eine neue Instanz](einrichtung-echtbetrieb.md). Lade Unterlagen vor dem Umzug herunter und in der neuen Instanz wieder hoch. Im [Backup](installation-backup.md) sind sie enthalten.
