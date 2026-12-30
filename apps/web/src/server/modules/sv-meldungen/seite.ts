import { addDays, datumText, monatsname, kalenderjahr } from "@haben/core";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import {
  alleMeldungen,
  beitragsnachweiseImMonat,
  beitragsnachweisTitel,
  betriebsdatenListe,
  type ListenDaten,
  listenDaten,
  nachweiseMitSchaetzung,
  ohneSozialversicherung,
  startMonat,
  werteVon,
} from "./liste.ts";
import { imAnlassMonat } from "./anlaesse.ts";
import { listVermerke, type Vermerk, type VermerkStand, vermerkStand } from "./vermerke.ts";

/*
 * Seite Personal › SV-Meldeportal und die Fristen dazu. Ein Beitragsnachweis oder eine Meldung ist erledigt, sobald ein
 * gültiger Vermerk „im Portal abgegeben“ vorliegt; ob die Werte seitdem anders sind, steht daneben.
 */

/** Abgegeben oder bewusst nicht nötig */
export const erledigt = (s: Pick<VermerkStand, "abgegeben" | "verzicht">) => s.abgegeben || s.verzicht !== null;

const schluessel = (jahr: number, monat: number) => `${jahr}-${String(monat).padStart(2, "0")}`;

/** Ausfüllliste eines Monats mit dem Stand der Vermerke */
export async function ausfuellliste(jahr: number, monat: number, heute: string) {
  const [d, vermerke] = await Promise.all([listenDaten(), listVermerke()]);
  const monatKey = schluessel(jahr, monat);
  const beitragsnachweise = (await nachweiseMitSchaetzung(d, jahr, monat)).map((b) => ({
    ...b,
    titel: beitragsnachweisTitel(b),
    stand: vermerkStand(vermerke, b.gegenstand, werteVon(b), d.verzichte),
  }));
  const alle = alleMeldungen(d, Math.max(jahr, kalenderjahr(heute))).map((m) => ({
    ...m,
    stand: vermerkStand(vermerke, m.gegenstand, werteVon(m), d.verzichte),
  }));
  const meldungen = alle.filter((m) => m.anlass.slice(0, 7) === monatKey);
  // Die Datei muss auch ohne heutige Ausfüllliste über den Abgabemonat erreichbar bleiben.
  const angezeigt = new Set([...beitragsnachweise, ...meldungen].flatMap((m) => m.stand.vermerke.map((v) => v.id)));
  const ruecknahmen = new Map(vermerke.filter((v) => v.revokesId).map((v) => [v.revokesId, v.datum]));
  const fruehereVermerke = vermerke
    .filter((v) => !v.revokesId && v.datum.startsWith(monatKey) && !angezeigt.has(v.id))
    .map(({ id, titel, datum, notiz, protokollDateiname }) => ({
      id,
      titel,
      datum,
      notiz,
      protokollDateiname,
      zurueckgenommenAm: ruecknahmen.get(id) ?? null,
    }));
  const start = startMonat(d, heute);
  const offenAnderswo = alle
    .filter((m) => m.frist && !erledigt(m.stand) && m.anlass.slice(0, 7) !== monatKey && m.anlass.slice(0, 7) >= start && m.anlass <= heute)
    .map((m) => ({ gegenstand: m.gegenstand, titel: m.titel, frist: m.frist!, jahr: kalenderjahr(m.anlass), monat: Number(m.anlass.slice(5, 7)) }));
  const betriebsdaten = betriebsdatenListe(d);
  return {
    jahr,
    monat,
    name: monatsname(jahr, monat),
    beitragsnachweise,
    meldungen,
    fruehereVermerke,
    offenAnderswo,
    ohneSv: ohneSozialversicherung(d),
    betrieb: { betriebsnummer: d.betrieb.betriebsnummer, ansprechpartner: d.betrieb.ansprechpartner, telefon: d.betrieb.telefon },
    start,
    aufgaben: [...beitragsnachweise.map((b) => ({ ...b, frist: b.termine.nachweisBis })), ...meldungen]
      .map(({ gegenstand, titel, frist, stand }) => ({
        gegenstand,
        titel,
        frist,
        abgegeben: stand.abgegeben,
        geaendert: stand.geaendert,
        verzicht: stand.verzicht !== null,
      }))
      .sort((a, b) => (a.frist ?? "9999").localeCompare(b.frist ?? "9999")),
    anlaesse: d.anlaesse.filter((a) => imAnlassMonat(a, jahr, monat)),
    mitarbeiter: d.mitarbeiter.map((m) => ({
      id: m.id,
      name: `${m.person.vorname} ${m.person.nachname}`,
      eintritt: m.person.lohn.eintritt,
      austritt: m.person.lohn.austritt,
    })),
    betriebsdaten: { ...betriebsdaten, stand: vermerkStand(vermerke, betriebsdaten.gegenstand, werteVon(betriebsdaten), d.verzichte) },
  };
}

export interface SvFrist {
  id: string;
  datum: string;
  titel: string;
  detail: string;
  erledigt: boolean;
  link: string;
}

const link = (jahr: number, monat: number) => `/sv-meldeportal?jahr=${jahr}&monat=${monat}`;

function beitragsnachweisFristen(d: ListenDaten, vermerke: Vermerk[], start: string, bis: string): SvFrist[] {
  const fristen: SvFrist[] = [];
  for (let [j, m] = [kalenderjahr(start), Number(start.slice(5, 7))]; schluessel(j, m) <= bis.slice(0, 7); [j, m] = m === 12 ? [j + 1, 1] : [j, m + 1]) {
    for (const b of beitragsnachweiseImMonat(d, j, m)) {
      fristen.push({
        id: `svbn-${schluessel(j, m)}-${b.einzugsstelle.betriebsnummer}`,
        datum: b.termine.nachweisBis,
        titel: beitragsnachweisTitel(b),
        detail: `Im SV-Meldeportal abgeben; muss am ${datumText(b.termine.nachweisVorliegen)} um 0 Uhr vorliegen, Beiträge fällig am ${datumText(b.termine.faelligkeit)}`,
        erledigt: erledigt(vermerkStand(vermerke, b.gegenstand, werteVon(b), d.verzichte)),
        link: link(j, m),
      });
    }
  }
  return fristen;
}

/**
 * Fristen für Beitragsnachweise und DEÜV-Meldungen ab dem ersten Lohnlauf in Haben (sonst ab dem laufenden Monat) bis
 * `bis`. Die Sofortmeldung steht nur dabei, wenn der Wirtschaftszweig unter Einstellungen › Lohn sie verlangt.
 */
export async function svFristen(heute: string, bis = addDays(heute, 365)): Promise<SvFrist[]> {
  const [d, vermerke] = await Promise.all([listenDaten(), listVermerke()]);
  if (d.mitarbeiter.length === 0 && d.abrechnungen.length === 0) return [];
  const start = startMonat(d, heute);
  // Wer Fristen sieht, aber keinen Lohn, liest weder den Namen noch den Anlass, etwa Krankengeld
  const mitNamen = sichtDerAnfrage()("lohn");
  const meldungen = alleMeldungen(d, kalenderjahr(bis))
    .filter((m) => m.frist && m.anlass.slice(0, 7) >= start)
    .map((m) => ({
      id: `sv-${m.gegenstand}`,
      datum: m.frist!,
      titel: mitNamen ? m.titel : "Meldung zur Sozialversicherung",
      detail: mitNamen ? `${m.formular.replace("SV-Meldungen › ", "")}; im SV-Meldeportal abgeben` : "Im SV-Meldeportal abgeben",
      erledigt: erledigt(vermerkStand(vermerke, m.gegenstand, werteVon(m), d.verzichte)),
      link: link(kalenderjahr(m.anlass), Number(m.anlass.slice(5, 7))),
    }));
  return [...beitragsnachweisFristen(d, vermerke, start, bis), ...meldungen];
}
