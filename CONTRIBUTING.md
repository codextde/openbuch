# Mitwirken an OpenBuch

Issues und Pull Requests sind willkommen. OpenBuch ist eine selbst gehostete Buchhaltung für Freiberufler und kleine
Firmen und baut auf [Haben by Tristan Teufel](https://github.com/Speicherstadt/haben) auf. Wie die Teile zusammenhängen,
steht in der [Architektur](docs/architektur.md), wie du es lokal startest, in der [Entwicklung](docs/entwicklung.md). Für
alle, die mitmachen, gilt unser [Verhaltenskodex](CODE_OF_CONDUCT.md).

## Hier oder beim Original?

Änderungen aus Haben übernehmen wir laufend. Ein Fehler, den es dort genauso gibt, ist
[bei Haben](https://github.com/Speicherstadt/haben/issues) am besten aufgehoben und kommt mit der nächsten Übernahme auch zu
uns. Alles, was nur OpenBuch betrifft, gehört [hierher](https://github.com/codextde/openbuch/issues/new/choose). Im Zweifel
hierher.

**Keine echten Belegdaten, Steuernummern, IBANs oder Zugangsdaten** in Issues, Screenshots oder Logs. Sicherheitslücken
bitte nie als Issue, der Weg steht in [SECURITY.md](SECURITY.md).

## Pull Requests

- Ein Thema je Pull Request, auf einem eigenen Branch, in `main`.
- Eigener Code kommt möglichst in eigene Dateien (`openbuch` im Pfad), mit kleinen Haken in den Dateien von Haben: Sonst
  gibt jede Übernahme Konflikte. Dort nichts umformatieren oder umbenennen.
- Eigene Migrationen liegen in `apps/web/drizzle-openbuch/`, nie in `apps/web/drizzle/`.
- Im selben Pull Request: Tests (Vitest, Postgres-Tests neben dem Modul, Playwright in `apps/web/e2e/`), bei Buchungen und
  Steuer Fälle für SKR03 und SKR04 sowie Ist und Soll, und die Doku in `docs/`.
- Regeln aus Gesetz oder Verwaltung mit ihrer Quelle.
- Änderungen am Aussehen mit Screenshots, hell und dunkel, wo es darauf ankommt auch am Handy.
- Vorher grün: `bun run lint`, `bun run typecheck`, `bun run build` und die Tests zu deiner Änderung.
- Deutsch für Kommentare, Doku, Commits und alles, was Nutzer sehen.

Die Regeln im Einzelnen (Codestil, Geld in Cent, GoBD-Sperren, Modulgrenzen) stehen unter
[Konventionen](docs/entwicklung.md#konventionen). Was in [Mitwirken](docs/mitwirken.md) zu Board, Labels und Reviews steht,
beschreibt den Ablauf bei Haben.
