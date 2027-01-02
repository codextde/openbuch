import { type Kontenrahmen, datumDeutsch } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { type DatevDienst, type DatevUmgebung, datevVerbindungen, type Mandantenpruefung } from "../../../db/openbuch/datev-verbindung.ts";
import { liesMandant, zugangVon } from "./api.ts";
import { ABGELAUFEN, NichtVerbunden, SYSTEM, verbindung } from "./konto.ts";

/* Passt der Mandant in DATEV zu OpenBuch? Gefragt wird höchstens einmal am Tag, denn DATEV will wenige Anfragen. */

const EIN_TAG_MS = 24 * 60 * 60_000;
const STAPELRECHT = "datev:accounting:extf-files-import";

/** Ohne diese Dienste geht gar nichts, egal welcher Monat */
export function verbindungssperren({ dienste, belegeOnline }: Mandantenpruefung): string[] {
  return [
    ...(dienste && !dienste.some((d) => d.scopes.includes(STAPELRECHT) || d.name === "Buchungsdatenservice")
      ? ["Die Kanzlei hat den Buchungsdatenservice für dich noch nicht bestellt oder freigeschaltet. Bitte sie darum, oder wähl „Nur Belege“."]
      : []),
    ...(belegeOnline ? [] : ["Für dich ist DATEV Belege online noch nicht angelegt. Das macht die Kanzlei, danach verbindest du OpenBuch noch einmal."]),
  ];
}

export async function pruefeVerbindung(umgebung: DatevUmgebung, { hoechstensAlt = 0, now = new Date() } = {}): Promise<Mandantenpruefung> {
  const row = await verbindung(umgebung);
  if (!row?.mandant || row.entzogenAm) throw new NichtVerbunden(ABGELAUFEN);
  if (row.pruefung && row.geprueftAm && now.getTime() - row.geprueftAm.getTime() < hoechstensAlt) return row.pruefung;
  const pruefung = await liesMandant(await zugangVon(umgebung), row.mandant, row.dienst);
  const dieser = and(eq(datevVerbindungen.id, umgebung), eq(datevVerbindungen.mandant, row.mandant));
  await withActor(SYSTEM, (tx) => tx.update(datevVerbindungen).set({ pruefung, mandantName: pruefung.name, geprueftAm: now }).where(dieser));
  return pruefung;
}

export const einmalAmTag = { hoechstensAlt: EIN_TAG_MS };

export interface Befund {
  /** `sperre`: DATEV würde ablehnen oder falsch verbuchen, `hinweis`: geht trotzdem */
  schwere: "sperre" | "hinweis";
  text: string;
}

export interface MonatInOpenBuch {
  dienst: DatevDienst;
  /** Erster Tag des Monats */
  monatVon: string;
  jahrVon: string;
  kontenlaenge: number;
  kontenrahmen: Kontenrahmen;
  /** Nummern aus den Firmendaten; null in der Testumgebung, dort gelten die des Testmandanten */
  firma: string | null;
  mandant: string;
}

const RAHMEN: Record<Kontenrahmen, number> = { SKR03: 3, SKR04: 4 };
const sperre = (text: string): Befund => ({ schwere: "sperre", text });
const hinweis = (text: string): Befund => ({ schwere: "hinweis", text });

/** Alles, woran DATEV den Stapel ablehnen oder falsch buchen würde, bevor er hinausgeht */
export function befunde(pruefung: Mandantenpruefung, { dienst, monatVon, jahrVon, kontenlaenge, kontenrahmen, firma, mandant }: MonatInOpenBuch): Befund[] {
  const nummern =
    firma !== null && firma !== mandant
      ? [sperre(`In den Firmendaten steht ${firma.replace("-", " / ")}, verbunden ist ${mandant.replace("-", " / ")}. Ändere die Nummern oder verbinde neu.`)]
      : [];
  const allgemein = [...verbindungssperren(pruefung).map(sperre), ...nummern];
  if (dienst === "belege") return allgemein;
  const jahr = pruefung.jahre.find((j) => j.von <= monatVon && monatVon <= j.bis);
  if (!jahr)
    return [...allgemein, hinweis("DATEV nennt für diesen Monat kein Wirtschaftsjahr. Lehnt es den Stapel ab, muss die Kanzlei das Jahr erst anlegen.")];
  const { rahmen } = jahr;
  const andererRahmen = Object.values(RAHMEN).includes(rahmen ?? 0) && rahmen !== RAHMEN[kontenrahmen];
  return [
    ...allgemein,
    ...(jahr.von === jahrVon
      ? []
      : [
          sperre(
            `Dein Wirtschaftsjahr beginnt in OpenBuch am ${datumDeutsch(jahrVon)}, in DATEV am ${datumDeutsch(jahr.von)}. Klär mit der Kanzlei, was stimmt.`,
          ),
        ]),
    ...(jahr.kontenlaenge === null || jahr.kontenlaenge === kontenlaenge
      ? []
      : [
          sperre(
            `Sachkonten haben in DATEV ${jahr.kontenlaenge} Stellen, im Stapel ${kontenlaenge}. Stell die Länge unter Einstellungen › Export auf ${jahr.kontenlaenge}.`,
          ),
        ]),
    ...(andererRahmen
      ? [sperre(`OpenBuch bucht nach ${kontenrahmen}, in DATEV gilt SKR0${rahmen}. So kämen die Buchungen auf falsche Konten. Klär das mit der Kanzlei.`)]
      : []),
    ...(rahmen !== null && !Object.values(RAHMEN).includes(rahmen)
      ? [hinweis(`In DATEV gilt der Kontenrahmen ${rahmen}, OpenBuch bucht nach ${kontenrahmen}. Frag die Kanzlei, ob die Konten passen.`)]
      : []),
  ];
}
