import { beitragsabrechnungBericht, type Pruefdaten, pruefdaten } from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { db } from "../../db/index.ts";
import { type ArchiveFile, HABEN_VERSION, zipArchive } from "../archiv/index.ts";
import { ladeFehlzeiten, loadLohnbetrieb, lohnkontoDatei } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { uvPersonen } from "../sv-meldungen/index.ts";
import { lohnpruefdaten } from "./daten.ts";
import { LohnpruefungError } from "./fehler.ts";

/* Unterlagen für die Betriebsprüfung der Rentenversicherung: Beitragsabrechnung, Prüfdaten und Lohnkonten (docs/lohn-pruefung.md) */

async function daten(jahr: number): Promise<{ d: Pruefdaten; hinweise: string[] }> {
  const [firma, betrieb, lohn, unfallversicherung] = await Promise.all([loadCompany(), loadLohnbetrieb(), lohnpruefdaten(jahr), uvPersonen(jahr)]);
  const abrechnungen = lohn.abrechnungen.filter((a) => a.jahr === jahr);
  if (abrechnungen.length === 0) throw new LohnpruefungError(`Für ${jahr} ist noch keine Abrechnung festgeschrieben.`);
  const { name, strasse, plz, ort } = firma;
  const { betriebsnummer, uvBetriebsnummer, uvUnternehmensnummer } = betrieb;
  return {
    d: {
      jahr,
      arbeitgeber: { name, strasse, plz, ort, betriebsnummer, uvBetriebsnummer, uvUnternehmensnummer },
      abrechnungen,
      fehlzeiten: await ladeFehlzeiten(db, [...new Set(abrechnungen.map((a) => a.employeeId))]),
      unfallversicherung,
      eigene: lohn.eigene,
    },
    hinweise: [
      ...(betriebsnummer ? [] : ["Deine Betriebsnummer fehlt. Trag sie unter Einstellungen › Lohn ein."]),
      ...lohn.hinweise.filter((h) => !h.startsWith("Bei der Lohnart")),
    ],
  };
}

export async function beitragsabrechnungDatei(jahr: number, heute: string) {
  const { d } = await daten(jahr);
  return {
    pdf: await buildBerichtPdf(beitragsabrechnungBericht(d, heute), heute),
    filename: companyFilename(`Beitragsabrechnung-${jahr}`, d.arbeitgeber.name, "pdf"),
  };
}

const liesmich = (d: Pruefdaten) => `Unterlagen für die Betriebsprüfung der Rentenversicherung, Jahr ${d.jahr}
${d.arbeitgeber.name}, Betriebsnummer ${d.arbeitgeber.betriebsnummer || "fehlt"}
Erstellt mit OpenBuch ${HABEN_VERSION}

Das ist keine Übermittlung im Verfahren euBP. Senden darf die Daten nur ein systemgeprüftes Programm (§ 28p Abs. 6a SGB IV).
Ein Lohnbüro oder ein geprüftes Programm kann die Tabellen übernehmen; der Prüfdienst bekommt sie auf Nachfrage als Beleg.

Beitragsabrechnung.pdf und .csv  je Monat und Einzugsstelle alle Beschäftigten mit Entgelt, Tagen und Beiträgen (§ 9 BVV)
DSAG-Arbeitgeber.csv             Stammdaten des Betriebs
DSAN-Personen.csv                Stammdaten der Beschäftigten, je Änderung eine Zeile
DSLA-Abrechnungen.csv            jede Abrechnung; K ist eine Korrektur mit den vollen neuen Beträgen
DSLA-Lohnarten.csv               Zusammensetzung jeder Abrechnung
DBKG-Kurzarbeit.csv              Kurzarbeit: Stunden, fiktives Entgelt und die Beiträge daraus
DBFZ-Fehlzeiten.csv              Zeiten ohne Lohn
DSUV-Unfallversicherung.csv      Entgelt und Stunden je Gefahrtarifstelle
Lohnkonten/                      Lohnkonto je Person

Die Spalten heißen wie die Felder der euBP (Datensätze der Entgeltbuchhaltung, Version 3.6.0). Ein Plus zwischen zwei Namen
heißt: Der Betrag enthält laufendes und einmaliges Entgelt zusammen. Beträge in Euro, Text in UTF-8, Trennzeichen Semikolon.

Verträge, Anträge und Nachweise der Beschäftigten (§ 8 Abs. 2 BVV) liegen in der Personalakte unter Lohn › Personalakte.
`;

export async function rentenversicherungZip(jahr: number, heute: string, now: Date) {
  const { d, hinweise } = await daten(jahr);
  const text = new TextEncoder();
  const personen = new Map(d.abrechnungen.map((a) => [a.employeeId, a.person.personalnummer]));
  async function* dateien(): AsyncGenerator<ArchiveFile> {
    yield { path: "LIESMICH.txt", content: text.encode(liesmich(d)), compress: true };
    yield { path: "Beitragsabrechnung.pdf", content: await buildBerichtPdf(beitragsabrechnungBericht(d, heute), heute), compress: false };
    for (const { datei, csv } of pruefdaten(d)) yield { path: datei, content: text.encode(csv), compress: true };
    for (const [id, nummer] of personen) {
      const konto = await lohnkontoDatei(id, jahr, "csv", heute);
      if (konto?.format === "csv") yield { path: `Lohnkonten/${nummer}-${konto.filename}`, content: text.encode(konto.csv), compress: true };
    }
  }
  return { strom: zipArchive(dateien(), now), filename: companyFilename(`Betriebspruefung-${jahr}`, d.arbeitgeber.name, "zip"), hinweise };
}
