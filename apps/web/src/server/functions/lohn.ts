import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  abrechnen,
  abrechnenSchema,
  beendeBeschaeftigung,
  beendenSchema,
  employeeSchema,
  entwurfLoeschen,
  entwurfNeuBerechnen,
  entwurfSchema,
  erstattungHinweis,
  fassungLoeschenSchema,
  festschreiben,
  festschreibenSchema,
  jahreswechsel,
  ausfallDesMonats,
  ladeLohnarten,
  listEmployees,
  loadLohnbetrieb,
  loescheLohndaten,
  loescheMitarbeiter,
  lohnbetriebSchema,
  lohnVermerkeSchema,
  mitarbeiterSeite,
  monatFestschreiben,
  monatFestschreibenSchema,
  monatspruefung,
  monatsuebersicht,
  nachbuchen,
  notizenDesMonats,
  notizSchema,
  saveEmployee,
  saveLohnbetrieb,
  saveLohnVermerke,
  saveNotiz,
  saveOptionenSchema,
  SOFORTMELDUNG_BRANCHEN,
  stornieren,
  stornoSchema,
  wiedereinstellen,
  wiedereinstellenSchema,
  zuschlaegeDesMonats,
  zuschuesseDesMonats,
} from "../modules/lohn/index.ts";
import { monatsfolgen } from "../modules/sv-meldungen/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

const monatSchema = z.object({ year: z.number().int().min(2000).max(2100), month: z.number().int().min(1).max(12) });

/** Monat mit Abrechnungen je Mitarbeiter und die Liste der Mitarbeiter */
export const getLohn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(monatSchema)
  .handler(async ({ data }) => {
    const { year, month } = data;
    const [monat, employees, pruefung, folgen, wechsel, arten, ausfall, zuschuesse, zuschlaege, erstattung, notizen] = await Promise.all([
      monatsuebersicht(year, month),
      listEmployees(),
      monatspruefung(year, month),
      monatsfolgen(year, month, today()),
      // Im Dezember für das nächste, im Januar für das begonnene Jahr
      month === 12 || month === 1 ? jahreswechsel(month === 12 ? year + 1 : year) : [],
      ladeLohnarten(),
      ausfallDesMonats(year, month),
      zuschuesseDesMonats(year, month),
      zuschlaegeDesMonats(year, month),
      erstattungHinweis(today()),
      notizenDesMonats(year, month),
    ]);
    return {
      monat,
      notizen,
      ausfall,
      zuschuesse,
      zuschlaege,
      erstattung,
      pruefung,
      folgen,
      wechsel,
      arten,
      employees: employees.map((e) => ({
        id: e.id,
        personalnummer: e.personalnummer,
        name: `${e.vorname} ${e.nachname}`,
        art: e.art,
        gruppe: e.gruppe,
        monatsgehalt: e.monatsgehalt,
        stundenlohn: e.stundenlohn,
        eintritt: e.eintritt,
        austritt: e.austritt,
      })),
      today: today(),
    };
  });

export const getMitarbeiter = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const e = await mitarbeiterSeite(data);
    return e ? { ...e, createdAt: undefined, updatedAt: undefined } : null;
  });

export const saveMitarbeiterFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable(), data: employeeSchema, ...saveOptionenSchema.shape }))
  .handler(async ({ data, context }) => ({ id: await saveEmployee(context.user.id, data.id, data.data, data) }));

export const beendeBeschaeftigungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(beendenSchema)
  .handler(async ({ data, context }) => {
    await beendeBeschaeftigung(context.user.id, data);
    return { ok: true };
  });

export const wiedereinstellenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(wiedereinstellenSchema)
  .handler(async ({ data, context }) => ({ id: await wiedereinstellen(context.user.id, data) }));

export const loescheMitarbeiterFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await loescheMitarbeiter(context.user.id, data);
    return { ok: true };
  });

/** Nimmt eine Änderung der Lohndaten ab einem Monat zurück */
export const loescheLohndatenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(fassungLoeschenSchema)
  .handler(async ({ data, context }) => {
    await loescheLohndaten(context.user.id, data);
    return { ok: true };
  });

/** Zeiträume „kein Lohn in Haben“ eines Mitarbeiters (#2100) */
export const saveLohnVermerkeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), vermerke: lohnVermerkeSchema }))
  .handler(async ({ data, context }) => {
    await saveLohnVermerke(context.user.id, data.id, data.vermerke);
    return { ok: true };
  });

export const abrechnenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(abrechnenSchema)
  .handler(({ data, context }) => abrechnen(context.user.id, data));

export const saveNotizFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(notizSchema)
  .handler(({ data, context }) => saveNotiz(context.user.id, data));

export const entwurfNeuBerechnenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(entwurfSchema)
  .handler(async ({ data, context }) => {
    await entwurfNeuBerechnen(context.user.id, data);
    return { ok: true };
  });

export const entwurfLoeschenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await entwurfLoeschen(context.user.id, data);
    return { ok: true };
  });

export const festschreibenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(festschreibenSchema)
  .handler(async ({ data, context }) => {
    await festschreiben(context.user.id, data, today());
    return { ok: true };
  });

/** Schreibt alle Entwürfe eines Monats fest; was scheitert, steht mit dem Grund in `fehler` */
export const monatFestschreibenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(monatFestschreibenSchema)
  .handler(({ data, context }) => monatFestschreiben(context.user.id, data, today()));

export const getLohnbetrieb = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ werte: await loadLohnbetrieb(), branchen: SOFORTMELDUNG_BRANCHEN }));

export const saveLohnbetriebFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lohnbetriebSchema)
  .handler(async ({ data, context }) => {
    await saveLohnbetrieb(context.user.id, data);
    return { ok: true };
  });

export const stornierenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(stornoSchema)
  .handler(({ data, context }) => stornieren(context.user.id, data, today()));

/** Bucht eine Abrechnung, die vor der Lohnbuchung festgeschrieben wurde */
export const nachbuchenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await nachbuchen(context.user.id, data);
    return { ok: true };
  });
