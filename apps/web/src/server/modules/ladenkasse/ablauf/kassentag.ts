import { kalenderjahr, kassenbelegV1Problem } from "@haben/core";
import type { Tx } from "../../../db/index.ts";
import { readAppVersion } from "../../../db/app-version.ts";
import { type KassenStammdaten, ladenkasseTage } from "../../../db/openbuch/ladenkasse.ts";
import { today } from "../../../today.ts";
import { kleinunternehmerForMonth, loadCompany } from "../../stammdaten/index.ts";
import { LadenkasseError } from "../fehler.ts";
import { type KasseRow, letzterAbschluss, offenerTag, type TagRow } from "./lesen.ts";

/*
 * Ein Kassentag reicht vom ersten Vorgang bis zum Abschluss und höchstens über einen Kalendertag. Was über Firma und
 * Kasse auf den Belegen steht, friert der erste Vorgang ein: Eine Änderung gilt erst nach dem nächsten Abschluss
 * (DSFinV-K 2.4, Tz. 3.2).
 */

export const SOFTWARE = "OpenBuch";
/** Bei Software auf austauschbaren Geräten ist sie das Aufzeichnungssystem, nicht das Tablet (FAQ des BMF zur Mitteilung, Frage 12) */
export const MODELL = "OpenBuch Ladenkasse";

const PFLICHT = [
  ["name", "der Name"],
  ["strasse", "die Straße"],
  ["plz", "die Postleitzahl"],
  ["ort", "der Ort"],
] as const;

/** Was für einen Beleg nach § 6 KassenSichV noch fehlt; null, wenn nichts */
export function firmaProblem(firma: KassenStammdaten["firma"]): string | null {
  const steuernummer = firma.steuernummer || firma.ustId ? [] : ["die Steuernummer"];
  const fehlt: string[] = [...PFLICHT.filter(([feld]) => !firma[feld].trim()).map(([, name]) => name), ...steuernummer];
  return fehlt.length > 0 ? `In den Firmendaten fehlt ${fehlt.join(", ")}. Trag das unter Einstellungen ein, sonst gibt es keinen gültigen Beleg.` : null;
}

export const kleinunternehmerAm = (tag: string, tx?: Tx) => kleinunternehmerForMonth(kalenderjahr(tag), Number(tag.slice(5, 7)), tx);

/** Der Tag friert die Besteuerung ein; hat sie sich seitdem geändert, stünde auf dem nächsten Beleg die falsche Steuer */
export async function steuerProblem(tag: TagRow, heute: string, tx?: Tx): Promise<string | null> {
  if (tag.stammdaten.kleinunternehmer === (await kleinunternehmerAm(heute, tx))) return null;
  return "Seit dem Beginn dieses Kassentags hat sich geändert, ob du Kleinunternehmer bist. Schließe den Kassentag ab, dann verkaufst du mit der neuen Steuer weiter.";
}

async function stammdaten(tx: Tx, kasse: KasseRow, tag: string): Promise<KassenStammdaten> {
  const c = await loadCompany(tx);
  const firma = {
    name: c.name.trim(),
    strasse: c.strasse.trim(),
    plz: c.plz.trim(),
    ort: c.ort.trim(),
    land: "DEU",
    steuernummer: c.steuernummer.trim(),
    ustId: c.ustId.trim(),
  };
  const problem = firmaProblem(firma);
  if (problem) throw new LadenkasseError(problem);
  return {
    firma,
    kasse: { name: kasse.name, seriennummer: kasse.seriennummer, fusszeile: kasse.fusszeile, geraet: kasse.geraet },
    software: { name: SOFTWARE, version: readAppVersion() ?? "unbekannt" },
    kleinunternehmer: await kleinunternehmerAm(tag, tx),
  };
}

const UHR_GEHT_NACH = "Die Uhr des Servers geht nach: Der letzte Kassentag liegt in der Zukunft.";

/** Der offene Kassentag von heute; ohne einen beginnt er hier. Ein Tag von gestern muss vorher abgeschlossen sein */
export async function heutigerTag(tx: Tx, kasse: KasseRow, jetzt: Date): Promise<TagRow> {
  const heute = today(jetzt);
  const offen = await offenerTag(kasse.id, tx);
  if (offen) {
    if (offen.tag > heute) throw new LadenkasseError(UHR_GEHT_NACH);
    if (offen.tag !== heute) throw new LadenkasseError("Der vorige Kassentag ist noch offen. Lade die Seite neu, dann schließt ihn die Kasse ab.");
    return offen;
  }
  const veraltet = kassenbelegV1Problem(heute);
  if (veraltet) throw new LadenkasseError(veraltet);
  const davor = await letzterAbschluss(kasse.id, tx);
  if (davor && davor.tag.tag > heute) throw new LadenkasseError(UHR_GEHT_NACH);
  const [tag] = await tx
    .insert(ladenkasseTage)
    .values({
      kasseId: kasse.id,
      zNummer: (davor?.tag.zNummer ?? 0) + 1,
      tag: heute,
      begonnenAm: jetzt,
      anfangsbestand: davor?.abschluss.bestand ?? 0,
      stammdaten: await stammdaten(tx, kasse, heute),
    })
    .returning();
  return tag!;
}
