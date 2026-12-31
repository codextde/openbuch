import { isPersonengesellschaft, sphaerenAktiv } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { authMiddleware } from "../middleware.ts";
import {
  aendereKassenzeile,
  belegzahlungZurKassenzeile,
  bucheKassenimport,
  bucheTageseinnahme,
  cashBalance,
  eroeffneKasse,
  eroeffnungSchema,
  erstatteBar,
  kartenauszahlungSchema,
  kassenAenderungSchema,
  kassenErstattungSchema,
  kassenStornoSchema,
  ordneKartenauszahlungZu,
  storniereBelegzahlung,
  storniereKassenzeile,
  storniereTageseinnahme,
  kassenimportSchema,
  tageseinnahmeSchema,
  tagesStornoSchema,
  trinkgeldSchema,
  zahleTrinkgeldAus,
  zeigeKassenimport,
} from "../modules/bank/index.ts";
import { bucheKassenausgabe, kassenausgabeSchema } from "../modules/belege/index.ts";
import { kostenstellenZurWahl } from "../modules/kostenstellen/index.ts";
import { kleinunternehmerStand, listGbrPartners, loadCompany } from "../modules/stammdaten/index.ts";
import { formDateien } from "../teil-upload.ts";
import { today } from "../today.ts";
import { tagesformularDaten } from "./kasse-daten.ts";
import { detailId } from "./schemas.ts";

/** Ein Jahr mit allen Einzelbelegen; OpenBuch liest daraus nur die Abschlüsse */
const KASSENEXPORT_MAX = 100 * 1024 * 1024;

/* Kassenbuch für Läden und Gastronomie: Anfangsbestand, Ausgabe ohne Beleg, Ändern, Erstattung, Tageseinnahme */

export const eroeffneKasseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(eroeffnungSchema)
  .handler(async ({ data, context }) => ({ number: (await eroeffneKasse(context.user.id, data, today())).number }));

export const bucheKassenausgabeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kassenausgabeSchema)
  .handler(({ data, context }) => bucheKassenausgabe({ id: context.user.id, name: context.user.name }, data, today()));

export const storniereKassenzeileFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kassenStornoSchema)
  .handler(async ({ data, context }) => ({ number: (await storniereKassenzeile(context.user.id, data, today())).number }));

export const aendereKassenzeileFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kassenAenderungSchema)
  .handler(({ data, context }) => aendereKassenzeile(context.user.id, data, today()));

/** Später bar bezahlter Beleg: Die Zeile geht über den Storno der Zahlung zurück, der Beleg ist danach wieder offen */
export const storniereBarzahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    const zahlung = await belegzahlungZurKassenzeile(data);
    if (!zahlung) throw new UserError("Zu dieser Zeile gibt es keine spätere Zahlung.");
    await storniereBelegzahlung(context.user.id, zahlung, today());
    return { ok: true };
  });

export const erstatteBarFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kassenErstattungSchema)
  .handler(async ({ data, context }) => ({ number: (await erstatteBar(context.user.id, data, today())).number }));

export const zahleTrinkgeldAusFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(trinkgeldSchema)
  .handler(async ({ data, context }) => ({ number: (await zahleTrinkgeldAus(context.user.id, data, today())).number }));

/** Bestand laut Kassenbuch am Ende eines Tages, für eine nachgetragene Tageseinnahme */
export const getBestandAm = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.iso.date())
  .handler(({ data }) => cashBalance(undefined, data));

export const getTagesformular = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const company = await loadCompany();
    return {
      ...(await tagesformularDaten()),
      today: today(),
      rechtsform: company.rechtsform,
      gbrPartners: isPersonengesellschaft(company.rechtsform) ? await listGbrPartners() : null,
      kleinunternehmer: await kleinunternehmerStand(),
      mitSphaeren: sphaerenAktiv(company),
      kostenstellen: await kostenstellenZurWahl(),
    };
  });

export const bucheTageseinnahmeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const [file] = formDateien(data, "file");
    if (file && file.size > MAX_DOCUMENT_SIZE) throw new UserError("Die Datei ist größer als 20 MB.");
    return { file: file && file.size > 0 ? file : undefined, angaben: tageseinnahmeSchema.parse(JSON.parse(String(data.get("angaben")))) };
  })
  .handler(async ({ data, context }) => {
    const datei = data.file && { bytes: new Uint8Array(await data.file.arrayBuffer()), filename: data.file.name };
    return bucheTageseinnahme(context.user.id, data.angaben, today(), datei);
  });

const kassendatei = (data: unknown) => {
  if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
  const [file] = formDateien(data, "file");
  if (!file || file.size === 0) throw new UserError("Wähle den Export deiner Kasse.");
  if (file.size > KASSENEXPORT_MAX) throw new UserError("Die Datei ist größer als 100 MB. Exportiere einen kürzeren Zeitraum.");
  return file;
};

/** Was ein Export der Registrierkasse (DSFinV-K oder CSV) enthält; gebucht wird nichts */
export const zeigeKassenimportFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => ({ file: kassendatei(data) }))
  .handler(async ({ data }) => {
    const [bytes, klein, { anbieter }] = await Promise.all([data.file.arrayBuffer(), kleinunternehmerStand(), tagesformularDaten()]);
    return zeigeKassenimport(new Uint8Array(bytes), klein, today(), anbieter);
  });

export const bucheKassenimportFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => ({ file: kassendatei(data), wahl: kassenimportSchema.parse(JSON.parse(String((data as FormData).get("wahl")))) }))
  .handler(async ({ data, context }) =>
    bucheKassenimport(context.user.id, new Uint8Array(await data.file.arrayBuffer()), data.wahl, await kleinunternehmerStand(), today()),
  );

export const storniereTageseinnahmeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(tagesStornoSchema)
  .handler(({ data, context }) => storniereTageseinnahme(context.user.id, data, today()));

export const ordneKartenauszahlungZuFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kartenauszahlungSchema)
  .handler(async ({ data, context }) => {
    await ordneKartenauszahlungZu(context.user.id, data);
    return { ok: true };
  });
