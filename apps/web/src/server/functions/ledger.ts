import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  geldkontoBezeichnung,
  inHeutigenNummern,
  kontenblattMitVortrag,
  ledgerPeriodSchema,
  ledgerRange,
  ledgerRangeVonBis,
  ledgerVonBisSchema,
  mitGeldkontoNamen,
  mitLeerenKonten,
  type SaldenZeileHeute,
  saldenlisteMitVortrag,
  umgebuchteUst,
} from "../modules/buchhaltung/index.ts";
import { readMiddleware } from "../middleware.ts";
import { openPositions, personensalden, reportYears } from "../modules/auswertungen/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../modules/stammdaten/index.ts";
import { gewinnermittlungImJahr, kalenderjahr, wirtschaftsjahrZu } from "@haben/core";
import { PERSONEN_ARTEN } from "../../lib/konten-auswahl.ts";
import { today } from "../today.ts";
import { yearSchema } from "./schemas.ts";

export const getSaldenliste = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ year: yearSchema, period: ledgerPeriodSchema, leer: z.boolean().optional(), heutigeNummern: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const company = await loadCompany();
    const range = ledgerRange(wirtschaftsjahrEinstellung(company), data.year, data.period);
    const [rows, years, umgebucht] = await Promise.all([saldenlisteMitVortrag(range), reportYears(), umgebuchteUst(range)]);
    const andererRahmen = rows.find((r) => r.kontenrahmen !== company.kontenrahmen)?.kontenrahmen ?? null;
    const benannt = await mitGeldkontoNamen(data.heutigeNummern ? await inHeutigenNummern(rows, company.kontenrahmen) : rows);
    const vortrag = gewinnermittlungImJahr(company, data.year) === "bilanz";
    // Bei der EÜR kann das Konto von den offenen Posten abweichen (Altbestände ohne Buchung); die Kacheln nennen dann beide (#2106)
    const open = vortrag ? null : await openPositions(today());
    const offen = open && { forderungen: open.receivablesTotal, verbindlichkeiten: open.payablesTotal };
    const zeilen: SaldenZeileHeute[] = data.leer ? await mitLeerenKonten(benannt, company.kontenrahmen) : benannt;
    return {
      ...range,
      year: data.year,
      rows: zeilen,
      years,
      vortrag,
      kontenrahmen: company.kontenrahmen,
      andererRahmen,
      offen,
      umgebuchteUst: umgebucht,
    };
  });

/** Salden je Kunde bzw. Lieferant hinter den Sammelkonten Forderungen und Verbindlichkeiten */
export const getPersonensalden = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ year: yearSchema, period: ledgerPeriodSchema, art: z.enum(PERSONEN_ARTEN), leer: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const range = ledgerRange(wirtschaftsjahrEinstellung(await loadCompany()), data.year, data.period);
    const [salden, years] = await Promise.all([personensalden(data.art, range, today(), data.leer), reportYears()]);
    return { ...range, year: data.year, years, ...salden };
  });

const vonBisSchema = ledgerVonBisSchema.refine((r) => yearSchema.safeParse(kalenderjahr(r.von)).success, "Jahr außerhalb des Bereichs");

export const getKontenblatt = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ account: z.string().regex(/^\d{4,8}$/), year: yearSchema, period: ledgerPeriodSchema, vonBis: vonBisSchema.optional() }))
  .handler(async ({ data }) => {
    // Von–bis (aus der BWA) statt Monat, Quartal oder Jahr; das Jahr ist dann das Wirtschaftsjahr des Zeitraums
    const company = await loadCompany();
    const einstellung = wirtschaftsjahrEinstellung(company);
    const range = data.vonBis ? ledgerRangeVonBis(einstellung, data.vonBis) : ledgerRange(einstellung, data.year, data.period);
    const year = data.vonBis ? wirtschaftsjahrZu(data.vonBis.von, einstellung).jahr : data.year;
    const blatt = await kontenblattMitVortrag(data.account, range);
    const bezeichnung = await geldkontoBezeichnung(blatt.kontenrahmen ?? company.kontenrahmen, data.account);
    return { ...range, year, ...blatt, name: bezeichnung ?? blatt.name };
  });
