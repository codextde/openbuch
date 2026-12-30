import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  aufwandskonten,
  einlageBuchen,
  einlageBuchenSchema,
  gesellschafterSeite,
  kapitalkonten,
  kapitalUmbuchen,
  kapitalUmbuchenSchema,
  kapitalVerteilen,
  kapitalVerteilenSchema,
  offenesAnfangskapital,
  verguetungBuchen,
  verguetungBuchenSchema,
  verteilung,
  verteilungBuchen,
  verteilungSchema,
  verteilungSpeichern,
  verteilungZuruecknehmen,
} from "../modules/jahreserklaerung/index.ts";
import { gesellschafterListe } from "../modules/stammdaten/index.ts";
import { accountName } from "../modules/buchhaltung/index.ts";
import { today } from "../today.ts";
import { yearSchema } from "./schemas.ts";

const jahrWahl = z.object({ jahr: yearSchema.optional() });

export const getKapitalkonten = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(jahrWahl)
  .handler(async ({ data }) => {
    const basis = await gesellschafterSeite(data.jahr, false);
    const kapital = basis.bilanz ? await kapitalkonten(basis.year) : null;
    const offen = basis.bilanz ? await offenesAnfangskapital(basis.year) : [];
    return { ...basis, kapital, offen: offen.map((o) => ({ ...o, name: accountName(basis.kontenrahmen, o.account) })) };
  });

export const bucheEinlageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(einlageBuchenSchema)
  .handler(async ({ context, data }) => {
    await einlageBuchen(context.user.id, data, today());
  });

export const bucheKapitalUmFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kapitalUmbuchenSchema)
  .handler(async ({ context, data }) => {
    await kapitalUmbuchen(context.user.id, data, today());
  });

export const verteileKapitalFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kapitalVerteilenSchema)
  .handler(({ context, data }) => kapitalVerteilen(context.user.id, data));

export const getVerteilung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(jahrWahl)
  .handler(async ({ data }) => {
    const basis = await gesellschafterSeite(data.jahr, true);
    return { ...basis, verteilung: basis.bilanz ? await verteilung(basis.year) : null, gesellschafter: basis.gesellschaft ? await gesellschafterListe() : [] };
  });

export const saveVerteilungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verteilungSchema)
  .handler(({ context, data }) => verteilungSpeichern(context.user.id, data));

export const bucheVerteilungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(yearSchema)
  .handler(({ context, data }) => verteilungBuchen(context.user.id, data, today()));

export const nimmVerteilungZurueckFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(yearSchema)
  .handler(({ context, data }) => verteilungZuruecknehmen(context.user.id, data));

export const getAufwandskonten = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(yearSchema)
  .handler(({ data }) => aufwandskonten(data));

export const bucheVerguetungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verguetungBuchenSchema)
  .handler(async ({ context, data }) => {
    await verguetungBuchen(context.user.id, data, today());
  });
