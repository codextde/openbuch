import { BELEG_POSITIONEN_MAX } from "../../lib/belegpositionsgrenze.ts";
import { belegbedingungSchema } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { notFound } from "@tanstack/react-router";
import {
  abschlagWahlSchema,
  archivangabe,
  archivierteBelege,
  bestaetigungAbrechnung,
  confirmationDeliveryState,
  confirmationQuotePreview,
  confirmationToAdvance,
  confirmationToFinal,
  confirmationToInvoice,
  confirmationsSentByMail,
  quoteBilledProblem,
  createOrderConfirmation,
  deliveryStatusByConfirmation,
  getOrderConfirmation,
  listDeliveryNotes,
  listOrderConfirmations,
  mailsForConfirmation,
  orderConfirmationCount,
  orderConfirmationInputSchema,
  undeliveredMailsOf,
} from "../modules/rechnungen/index.ts";
import {
  belegvorgaben,
  editorArticles,
  listCustomerChoicesWithTerms,
  listTextBlocks,
  listUnits,
  loadCompany,
  markenprofilwahl,
  standardTexte,
} from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

const PAGE_SIZE = 50;

export const getOrderConfirmations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ search: z.string().trim().max(100).optional(), page: z.int().min(1).max(10_000_000).optional(), archiv: z.boolean().default(false) }))
  .handler(async ({ data }) => {
    const [list, alle, archiviert] = await Promise.all([
      listOrderConfirmations({ search: data.search, limit: PAGE_SIZE, offset: ((data.page ?? 1) - 1) * PAGE_SIZE, archiv: data.archiv }),
      orderConfirmationCount(),
      archivierteBelege("auftragsbestaetigung"),
    ]);
    const ids = list.data.map((row) => row.id);
    const [states, mailed] = await Promise.all([deliveryStatusByConfirmation(ids), confirmationsSentByMail(ids)]);
    return {
      ...list,
      data: list.data.map((row) => ({ ...row, delivery: states.get(row.id)!, mailed: mailed.has(row.id), archiviert: archiviert.has(row.id) })),
      alle,
      archiviert: archiviert.size,
    };
  });

export const getNewOrderConfirmation = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid().nullable())
  .handler(async ({ data }) => {
    const base = { issueDate: today() };
    if (data) return { ...base, quote: await confirmationQuotePreview(data), direct: null };
    const [contacts, units, { kleinunternehmer }, texts, textBlocks, articles, vorgaben, markenprofile] = await Promise.all([
      listCustomerChoicesWithTerms(),
      listUnits(),
      loadCompany(),
      // Die Texte des Standardprofils (#245); mit dem Kunden wechselt das Formular zu denen seines Profils
      standardTexte("auftragsbestaetigung", null),
      listTextBlocks(),
      editorArticles(),
      belegvorgaben(),
      markenprofilwahl(),
    ]);
    return {
      ...base,
      quote: null,
      direct: {
        contacts,
        articles,
        units: units.filter((u) => !u.archivedAt).map((u) => u.label),
        kleinunternehmer,
        texts,
        textBlocks,
        vorgaben,
        markenprofile,
      },
    };
  });

export const finalizeOrderConfirmation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      requestId: z.uuid(),
      input: orderConfirmationInputSchema,
      selection: z.array(z.int().min(1).max(BELEG_POSITIONEN_MAX)).max(BELEG_POSITIONEN_MAX).optional(),
      /** Nur ohne Angebot; fehlt = Vorgabe des Kunden */
      paymentTerm: z.nullable(belegbedingungSchema).optional(),
    }),
  )
  .handler(async ({ data: { requestId: id, input, ...wahl }, context }) => {
    const { confirmation } = await createOrderConfirmation(context.user.id, input, today(), { id, ...wahl });
    return { id: confirmation.id, number: confirmation.number };
  });

/** Eine Bestätigung mit ihren Lieferscheinen (#2479), Rechnungen (#2828) und E-Mails (#4386) */
export const getOrderConfirmationDetail = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const [confirmation, deliveryNotes, state, abrechnung, archiv, mails, undelivered] = await Promise.all([
      getOrderConfirmation(data),
      listDeliveryNotes({ confirmationId: data }),
      confirmationDeliveryState(data),
      bestaetigungAbrechnung(data, today()),
      archivangabe("auftragsbestaetigung", data),
      mailsForConfirmation(data),
      undeliveredMailsOf({ kind: "auftragsbestaetigung", id: data }),
    ]);
    if (!confirmation || !state || !abrechnung) throw notFound();
    // Wird das Angebot schon am Angebot oder über eine andere Bestätigung abgerechnet, steht der Grund statt des Knopfs (#2828)
    const blocked = await quoteBilledProblem(confirmation.quoteId, undefined, confirmation.id);
    return { confirmation, deliveryNotes, lines: state.lines, invoices: state.invoices, abrechnung, blocked, archiv, mails, undelivered };
  });

/** Abschlagsrechnung zur Bestätigung: eine Zeile des Zahlungsplans oder ein eigener Anteil am Auftrag */
export const abschlagZurBestaetigung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), wahl: abschlagWahlSchema }))
  .handler(async ({ data, context }) => ({ id: (await confirmationToAdvance(context.user.id, data.id, today(), data.wahl)).id }));

export const schlussrechnungZurBestaetigung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => ({ id: (await confirmationToFinal(context.user.id, data, today())).id }));

/** Rechnungsentwurf zur Bestätigung (#2828): alles noch nicht Berechnete oder nur das Gelieferte */
export const invoiceFromConfirmation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), scope: z.enum(["offen", "geliefert"]) }))
  .handler(async ({ data, context }) => {
    const invoice = await confirmationToInvoice(context.user.id, data.id, today(), { scope: data.scope, dateOnFinalize: true });
    return { id: invoice.id };
  });
