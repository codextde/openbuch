import { BELEGKATEGORIEN, istErtragEltern, PRIVATENTNAHME } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import { kleinunternehmerStand } from "../modules/auswertungen/index.ts";
import { privatOffen, privatZahlen, privatZahlungSchema } from "../modules/bank/index.ts";
import { belegdateiAlsPdf, DocumentError, eigenbelegErfassen, getDauereinnahme, MAX_DOCUMENT_SIZE, ohneRechnungSchema } from "../modules/belege/index.ts";
import { ownAccountsOverview } from "../modules/eigene-konten/index.ts";
import { einnahmeErfassen, einnahmeSchema, minderbareEinnahmen, UmsatzgrenzeError } from "../modules/rechnungen/index.ts";
import { listCustomerChoicesWithCountry, listGbrPartners, loadCompany } from "../modules/stammdaten/index.ts";
import { verlangeRecht } from "../rechte/konto.ts";
import { categoryOptions } from "./category-options.ts";

/* Ausgaben und Einnahmen ohne Datei und Zahlungen über das private Konto */

/** Brauchen eine Rechnung oder gehören woandershin */
const OHNE_EIGENBELEG = new Set<string>([PRIVATENTNAHME, "anlage", "einfuhrumsatzsteuer"]);

export const getEigenbelegVorgaben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const { kontenrahmen, rechtsform } = await loadCompany();
    return {
      rechtsform,
      categories: categoryOptions(
        kontenrahmen,
        BELEGKATEGORIEN.filter((k) => !OHNE_EIGENBELEG.has(k)),
      ),
    };
  });

export const eigenbelegErfassenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ohneRechnungSchema)
  .handler(({ data, context }) => {
    if (data.buchen) verlangeRecht(context.user, "buchen");
    return eigenbelegErfassen(context.user.id, context.user.name, data);
  });

export const getEinnahmeVorgaben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ dauer: z.uuid().nullable() }))
  .handler(async ({ data }) => {
    const [company, kunden, konten, minderbar, dauer] = await Promise.all([
      loadCompany(),
      listCustomerChoicesWithCountry(),
      ownAccountsOverview(),
      minderbareEinnahmen(),
      data.dauer ? getDauereinnahme(data.dauer) : null,
    ]);
    return {
      kleinunternehmer: company.kleinunternehmer,
      kunden,
      erloeskonten: konten.accounts.filter((konto) => istErtragEltern(konto.parentCategory)),
      minderbar,
      /** Die wiederkehrende Einnahme, die geändert wird */
      dauer,
    };
  });

/** Angaben als JSON im Feld `angaben`, dazu wahlweise eine Datei; ohne Datei entsteht ein Eigenbeleg */
export const einnahmeErfassenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const file = data.get("file");
    return {
      angaben: einnahmeSchema.parse(JSON.parse(z.string().max(20_000).parse(data.get("angaben")))),
      file: file instanceof File && file.size > 0 ? file : null,
    };
  })
  .handler(async ({ data: { angaben, file }, context }) => {
    if (file && file.size > MAX_DOCUMENT_SIZE) throw new DocumentError(`${file.name}: größer als 20 MB.`);
    const pdf = file ? await belegdateiAlsPdf({ bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name }) : null;
    try {
      return { status: "final" as const, ...(await einnahmeErfassen(context.user.id, context.user.name, angaben, pdf, kleinunternehmerStand)) };
    } catch (error) {
      if (!(error instanceof UmsatzgrenzeError)) throw error;
      const { umsatz, rechnung, grenze, vorjahresumsatz } = error;
      return { status: "umsatzgrenze" as const, umsatz, rechnung, grenze, vorjahresumsatz };
    }
  });

/** Was zu einer Rechnung offen ist, für den Dialog „Privat bezahlt“; null, wenn nichts offen ist */
export const getPrivatOffen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data }) => {
    const [offen, { rechtsform }] = await Promise.all([privatOffen(data), loadCompany()]);
    return offen && { ...offen, rechtsform, partners: rechtsform === "gbr" ? await listGbrPartners() : null };
  });

export const privatZahlenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(privatZahlungSchema)
  .handler(({ data, context }) => privatZahlen(context.user.id, data));
