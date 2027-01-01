import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isEinzelunternehmen } from "@haben/core";
import { authMiddleware } from "../middleware.ts";
import {
  ablehnenSchema,
  antwortSchema,
  beantworteZahlung,
  haengeZahlungUm,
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
  alsRueckforderung,
  rueckforderungSchema,
  umhaengenSchema,
  zahlungGehoertNichtDazu,
} from "../modules/bank/index.ts";
import { belegMitUmsatzSchema, bookDocumentMitUmhaengen } from "../modules/belege/index.ts";
import { listCostCenters } from "../modules/kostenstellen/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { mitVoranmeldungFrage, mitVoranmeldungPruefung } from "../modules/umsatzsteuer/index.ts";
import { zuordnungAuswahl } from "./bank-zuordnung.ts";
import { voranmeldungenSchema } from "./schemas.ts";

/* Erweiterungen von OpenBuch am Bankabgleich */

/** Offene Rechnungen, Belege und Voranmeldungen für die Auswahl am Umsatz */
export const suchePostenFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ transactionId: z.uuid(), suche: z.string().max(100) }))
  .handler(({ data }) => suchePosten(data.transactionId, data.suche));

/** Einen Umsatz mehreren Posten zuordnen, je Posten mit Teilbetrag und auf Wunsch mit Skonto */
export const ordneMehrereZuFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mehrfachSchema.and(voranmeldungenSchema))
  .handler(({ data, context }) =>
    mitVoranmeldungFrage(data.voranmeldungen, async () => {
      await ordneMehrereZu(context.user.id, data);
      return { ok: true };
    }),
  );

/** „Gehört das zur Rechnung …?“ an einer Abbuchung, die vor dem Buchen des Belegs da ist */
export const beantworteZahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(antwortSchema.and(voranmeldungenSchema))
  .handler(({ data, context }) =>
    mitVoranmeldungFrage(data.voranmeldungen, async () => {
      await beantworteZahlung(context.user.id, data);
      return { ok: true };
    }),
  );

/** Eine Abbuchung, die schon als Kategorie gebucht ist, zu ihrem Beleg umhängen */
export const haengeZahlungUmFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(umhaengenSchema.and(voranmeldungenSchema))
  .handler(({ data, context }) =>
    mitVoranmeldungFrage(data.voranmeldungen, async () => {
      await haengeZahlungUm(context.user.id, data);
      return { ok: true };
    }),
  );

/** Den Beleg buchen und die Zahlung in derselben Transaktion zu ihm umhängen */
export const bucheMitUmhaengenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(belegMitUmsatzSchema.and(voranmeldungenSchema))
  .handler(({ data, context }) =>
    mitVoranmeldungFrage(data.voranmeldungen, async () => {
      await bookDocumentMitUmhaengen(context.user.id, data);
      return { ok: true };
    }),
  );

export const zahlungGehoertNichtDazuFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(umhaengenSchema)
  .handler(async ({ data, context }) => {
    await zahlungGehoertNichtDazu(context.user.id, data);
    return { ok: true };
  });

/** Doppelt bezahlt: Die Abbuchung bleibt als Forderung an den Lieferanten offen, bis das Geld zurückkommt */
export const alsRueckforderungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(rueckforderungSchema)
  .handler(({ data, context }) => alsRueckforderung(context.user.id, data));

/** Markierte Umsätze auf eine Kategorie buchen; das Ergebnis nennt, was nicht ging und wozu vorher zu fragen ist (#4413) */
export const kategorisiereUmsaetzeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sammelKategorieSchema.and(voranmeldungenSchema))
  .handler(({ data, context }) => mitVoranmeldungPruefung(data.voranmeldungen, () => kategorisiereUmsaetze(context.user.id, data)));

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
