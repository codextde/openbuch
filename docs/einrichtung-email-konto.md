---
title: "Gmail oder Outlook mit OpenBuch verbinden"
description: >-
  Rechnungen aus dem eigenen Google- oder Microsoft-Konto senden, ohne App-Passwort: eigene App anlegen, Weiterleitungsadresse eintragen,
  verbinden und wieder trennen.
---

# Google- oder Microsoft-Konto verbinden

Statt ein Passwort einzutragen, meldest du dich bei Google oder Microsoft an und erlaubst OpenBuch, von deinem Postfach zu senden. Lesen, löschen oder ändern kann OpenBuch dort nichts. Gesendete E-Mails liegen danach auch im Postfach unter **Gesendet**.

Weil OpenBuch auf deinem eigenen Server läuft, legst du bei Google oder Microsoft einmal eine eigene App an. Das dauert etwa zehn Minuten. Ist dir das zu viel, nimm [SMTP](einrichtung-email.md#e-mail-versand), bei Gmail mit App-Passwort.

> [!NOTE]
> Die Adresse deiner Instanz muss mit `https://` beginnen oder `http://localhost` sein. Google verlangt dazu eine öffentliche Domain. Mit einer IP-Adresse oder einem Namen wie `openbuch.fritz.box` geht nur Microsoft.

Unter **Einstellungen › E-Mail › E-Mail-Versand** wählst du als **Versandweg** das Konto. Die Karte zeigt die Schritte und die **Weiterleitungsadresse** zum Kopieren, sie endet auf `/api/mail/callback`.

## Google

1. In der [Google Cloud Console](https://console.cloud.google.com/apis/library/gmail.googleapis.com) ein Projekt anlegen und die **Gmail API** einschalten.
2. Unter **Google Auth Platform › Zielgruppe** festlegen, wer sich anmelden darf:
    - **Intern** mit Google Workspace: nur deine Organisation, ohne Warnung und ohne Ablauf.
    - **Extern** mit einem Konto auf gmail.com. Klicke danach auf **App veröffentlichen**. Solange der Status **Test** ist, beendet Google den Zugriff nach sieben Tagen.
3. Unter **Google Auth Platform › Clients** einen Client vom Typ **Webanwendung** anlegen und die Weiterleitungsadresse als **autorisierten Weiterleitungs-URI** eintragen.
4. **Client-ID** und **Clientschlüssel** in OpenBuch eintragen, **Mit Google verbinden** wählen und das Häkchen beim Senden gesetzt lassen.

Bei einer externen App warnt Google, dass es sie nicht überprüft hat. Das stimmt: Es ist deine eigene. Öffne **Erweitert** und fahre fort. Eine Prüfung durch Google brauchst du dafür nicht.

## Microsoft

Das geht mit Microsoft 365 und mit einem Konto bei Outlook.com. Zum Registrieren der App brauchst du ein Verzeichnis (Mandant); mit Microsoft 365 hast du eines.

1. Im [Microsoft Entra Admin Center](https://entra.microsoft.com) unter **App-Registrierungen › Neue Registrierung** eine App anlegen. Als Plattform **Web** wählen und die Weiterleitungsadresse eintragen.
2. Unter **Zertifikate und Geheimnisse** einen **geheimen Clientschlüssel** anlegen und den **Wert** sofort kopieren, nicht die ID. Er läuft nach höchstens 24 Monaten ab. Trag dir den Termin ein.
3. Unter **API-Berechtigungen › Microsoft Graph › Delegierte Berechtigungen** `Mail.Send` hinzufügen.
4. **Anwendungs-ID (Client)** und den Wert in OpenBuch eintragen. Hast du die App auf Konten in deinem Verzeichnis beschränkt, trag auch die **Verzeichnis-ID (Mandant)** ein. Dann **Mit Microsoft verbinden**.

Viele Firmen erlauben Apps nur nach **Zustimmung eines Administrators**. OpenBuch sagt es, wenn Microsoft deshalb ablehnt. Der Administrator erteilt sie in der App unter **API-Berechtigungen**, danach verbindest du noch einmal.

Anhänge dürfen zusammen [höchstens 2,5 MB](einrichtung-email-microsoft.md#e-mail-über-microsoft-365) groß sein. Aus einer Shared Mailbox oder ohne persönliches Konto sendest du mit der [App für Microsoft 365](einrichtung-email-microsoft.md).

## Absender, Vorlagen und Erinnerungen

Verbinden löst einen früheren Zugang ab. Absendername, Antwortadresse, Erinnerungen, Vorlagen und Signatur bleiben. Die Suche nach [unzustellbaren E-Mails](einrichtung-email.md#unzustellbare-e-mails) schaltet sich ab, denn dafür müsste OpenBuch das Postfach lesen; Berichte liegen weiter in deinem Posteingang. Der **Absender** ist zuerst die Adresse des Kontos. Eine andere geht nur, wenn das Konto unter ihr senden darf: bei Gmail unter **Senden als**, bei Microsoft mit dem Recht **Senden als**.

Verbinden, trennen und eine andere Antwortadresse eintragen geht nur in den ersten fünf Minuten nach der Anmeldung in OpenBuch. Alle Inhaber bekommen vorher über den bisherigen Zugang eine Nachricht ([Sicherheitshinweise](zugang.md#zweite-adresse-und-sicherheitshinweise)). Clientschlüssel und Zugriff liegen verschlüsselt in der Datenbank und stehen nicht im Änderungsprotokoll.

## Wenn der Zugriff endet

Der Anbieter kann den Zugriff beenden, etwa wenn

- du ihn im Konto entziehst,
- du das Passwort deines Google-Kontos änderst,
- die App bei Google noch im Testmodus ist (nach sieben Tagen) oder ein halbes Jahr nichts gesendet hat,
- ein Administrator die App sperrt.

Dann geht keine E-Mail mehr hinaus. Jeder Versand meldet, dass der Zugriff beendet ist, und die Karte zeigt es rot. Wähle dort noch einmal **Mit Google verbinden** oder **Mit Microsoft verbinden**. Ist nur der Clientschlüssel bei Microsoft abgelaufen, trägst du dabei den neuen ein.

**Verbindung trennen** löscht den Zugriff in OpenBuch. Bei Google endet er damit auch dort, außer ein [Belegordner in Google Drive](belegordner.md#cloud) nutzt dieselbe App mit demselben Konto. Gelingt es bei Google nicht, sagt OpenBuch es dir. Bei Microsoft entfernst du die App zusätzlich in deinem Konto, geschäftlich unter [Meine Apps](https://myapplications.microsoft.com), privat unter [Datenschutz](https://account.live.com/consent/Manage).

Beim [Wechsel in eine andere Instanz](einrichtung-echtbetrieb.md) zieht die Verbindung nicht mit um. Trag dort die neue Weiterleitungsadresse in deiner App ein und verbinde neu.
