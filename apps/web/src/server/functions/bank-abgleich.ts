import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isEinzelunternehmen } from "@haben/core";
import { authMiddleware } from "../middleware.ts";
import {
  ablehnenSchema,
  andersZuordnen,
  andersZuordnenSchema,
  kategorisiereUmsaetze,
  lehneVorschlagAb,
  listAccounts,
  listRegeln,
  loescheRegel,
  mehrfachSchema,
  ordneMehrereZu,
  privatSammel,
  regelMerkmaleSchema,
  regelSchema,
  regelTreffer,
  regelVorgabe,
  sammelKategorieSchema,
  sammelPrivatSchema,
  speichereRegel,
  suchePosten,
  transactionDetail,
} from "../modules/bank/index.ts";
import { listCostCenters } from "../modules/kostenstellen/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { zuordnungAuswahl } from "./bank-zuordnung.ts";

/* Erweiterungen von OpenBuch am Bankabgleich */

/** Offene Rechnungen, Belege und Voranmeldungen für die Auswahl am Umsatz */
export const suchePostenFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ transactionId: z.uuid(), suche: z.string().max(100) }))
  .handler(({ data }) => suchePosten(data.transactionId, data.suche));

/** Einen Umsatz mehreren Posten zuordnen, je Posten mit Teilbetrag und auf Wunsch mit Skonto */
export const ordneMehrereZuFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mehrfachSchema)
  .handler(async ({ data, context }) => {
    await ordneMehrereZu(context.user.id, data);
    return { ok: true };
  });

/** Die Abbuchung eines noch nicht gebuchten Belegs für eine andere Zuordnung freigeben */
export const andersZuordnenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(andersZuordnenSchema)
  .handler(async ({ data, context }) => {
    await andersZuordnen(context.user.id, data);
    return { ok: true };
  });

/** Markierte Umsätze auf eine Kategorie buchen; das Ergebnis nennt, was nicht ging */
export const kategorisiereUmsaetzeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sammelKategorieSchema)
  .handler(({ data, context }) => kategorisiereUmsaetze(context.user.id, data));

/** Markierte Umsätze als privat buchen bzw. auf einem privaten Konto kennzeichnen */
export const privatSammelFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sammelPrivatSchema)
  .handler(({ data, context }) => privatSammel(context.user.id, data));

/** Vorschlag ablehnen: Der Posten oder die Buchungsart kommt für diesen Umsatz nicht wieder */
export const lehneVorschlagAbFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ablehnenSchema)
  .handler(async ({ data, context }) => {
    await lehneVorschlagAb(context.user.id, data);
    return { ok: true };
  });

/** Eigene Regeln mit den Angaben für das Formular; `umsatz` füllt eine neue Regel vor */
export const getBankRegeln = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ umsatz: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const [regeln, konten, kostenstellen, company] = await Promise.all([listRegeln(), listAccounts(), listCostCenters(), loadCompany()]);
    const detail = data.umsatz ? await transactionDetail(data.umsatz) : null;
    return {
      regeln,
      konten: konten.filter((k) => !k.excludedAt).map(({ id, name, purpose }) => ({ id, name, purpose })),
      kostenstellen,
      ...(await zuordnungAuswahl(null)),
      kleinunternehmer: company.kleinunternehmer,
      /** Privates bucht eine Regel nur im Einzelunternehmen: In der GbR gehört es einem Gesellschafter */
      mitPrivat: isEinzelunternehmen(company.rechtsform),
      vorgabe: detail && regelVorgabe(detail),
    };
  });

export const speichereRegelFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(regelSchema)
  .handler(async ({ data, context }) => ({ id: await speichereRegel(context.user.id, data) }));

export const loescheRegelFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await loescheRegel(context.user.id, data);
    return { ok: true };
  });

/** Welche offenen Umsätze eine Regel träfe, während jemand sie schreibt */
export const regelTrefferFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(regelMerkmaleSchema)
  .handler(({ data }) => regelTreffer(data));
