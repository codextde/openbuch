import { sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { krankenkassen } from "../../db/openbuch/krankenkassen.ts";
import { elstamVorgaenge } from "../../db/openbuch/lohn-steuer.ts";
import { loadActiveCertificate } from "../elster/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { loadLohnbetrieb } from "./lohnbetrieb.ts";

/* Stand der Einrichtung für die erste Lohnabrechnung (Seite Lohn › Lohn einrichten) */

export async function lohnEinrichtung() {
  const [company, betrieb, zertifikat, [zahlen]] = await Promise.all([
    loadCompany(),
    loadLohnbetrieb(),
    loadActiveCertificate(),
    db.execute<{ personen: number; kassen: number; portal: number; merkmale: number }>(sql`select
      (select count(*)::int from ${schema.employees}) as personen,
      (select count(*)::int from ${krankenkassen}) as kassen,
      (select count(*)::int from ${schema.svPortalFilings}) as portal,
      (select count(*)::int from ${elstamVorgaenge} where art = 'abruf') as merkmale`),
  ]);
  return {
    steuernummer: (betrieb.lohnsteuernummer || company.steuernummer).trim() !== "" && company.bundesland !== null,
    zertifikat: zertifikat !== null,
    betriebsnummer: betrieb.betriebsnummer !== "",
    unfallversicherung: betrieb.uvBetriebsnummer !== "" && betrieb.uvUnternehmensnummer !== "",
    branche: betrieb.branche !== "",
    kassen: zahlen!.kassen > 0,
    personen: zahlen!.personen,
    portal: zahlen!.portal > 0,
    /** Kamen Merkmale, führt das Finanzamt die Firma als Arbeitgeber */
    merkmale: zahlen!.merkmale > 0,
  };
}
