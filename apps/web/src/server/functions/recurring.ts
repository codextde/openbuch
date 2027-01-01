import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  belegvorgaben,
  contactPersonOptions,
  contactsLastUsed,
  editorArticles,
  getContact,
  ladeOssWechsel,
  listContacts,
  listTextBlocks,
  listUnits,
  loadCompany,
  markenprofileFuerEditor,
} from "../modules/stammdaten/index.ts";
import { kontaktReferenzen } from "../../lib/referenzen.ts";
import { authMiddleware } from "../middleware.ts";
import {
  createRecurring,
  deleteRecurring,
  getRecurring,
  listRecurring,
  listRecurringAttachments,
  passendeVorlagen,
  rechnungsTemplate,
  recurringInputSchema,
  recurringKuendigungAbhaken,
  recurringKuendigungOeffnen,
  recurringPreview,
  recurringPreviewSchema,
  runDueRecurring,
  serienmailVon,
  serienmailVorlagen,
  serienmailVorschau,
  serienmailVorschauSchema,
  updateRecurring,
  quoteTemplate,
  vorlagenangaben,
} from "../modules/rechnungen/index.ts";
import { fastbillRecurringOrigin, lexofficeRecurringOrigin, mocoRecurringOrigin, sevdeskRecurringOrigin } from "../modules/archiv/index.ts";
import { kleinunternehmerStand } from "../modules/auswertungen/index.ts";
import { kostenstellenZurWahl } from "../modules/kostenstellen/index.ts";
import { db } from "../db/index.ts";
import { today } from "../today.ts";
import { kuendigungAbhakenSchema } from "../../lib/vertragslaufzeit-eingabe.ts";
import { detailId } from "./schemas.ts";

async function formContext() {
  const [company, textBlocks, units, contacts, lastUsed, kostenstellen, articles, markenprofile, contactPersons, vorgaben, mailVorlagen] = await Promise.all([
    loadCompany(),
    listTextBlocks(),
    listUnits(),
    listContacts(),
    contactsLastUsed("kunde"),
    kostenstellenZurWahl(),
    editorArticles(),
    markenprofileFuerEditor(),
    contactPersonOptions(),
    belegvorgaben(),
    serienmailVorlagen(),
  ]);
  return {
    /** Katalog wie im Rechnungseditor, mit den Rabatten je Kunde (#3826) */
    articles,
    vorgaben,
    kostenstellen,
    /** Markenprofile (#245); die Auswahl erst ab dem zweiten */
    markenprofile: markenprofile.map(({ design: _design, logo: _logo, background: _background, ...profil }) => profil),
    /** Ansprechpartner aller Kunden (#3465); das Formular filtert nach dem gewählten */
    contactPersons,
    textBlocks: textBlocks.map(({ id, name, kind, text, contactId }) => ({ id, name, kind, text, contactId })),
    /** Eigene Einheiten (#748), ohne archivierte */
    units: units.filter((unit) => !unit.archivedAt).map((unit) => unit.label),
    /** Benannte E-Mail-Vorlagen für Rechnungen */
    mailVorlagen,
    contacts: contacts.map((c) => ({
      id: c.id,
      name: c.name,
      ort: c.ort,
      /** Land und Sondergebiet für die Frage nach Privatkunden im EU-Ausland (#3656) */
      land: c.land,
      plz: c.plz,
      vatTerritory: c.vatTerritory,
      defaultFormat: c.defaultFormat,
      leitwegId: c.leitwegId,
      nummer: c.kundennummer,
      ustId: c.ustId,
      isCustomer: c.isCustomer,
      isSupplier: c.isSupplier,
      taxTreatment: c.taxTreatment,
      taxExemption: c.taxExemption,
      paymentTermDays: c.paymentTermDays,
      /** Vorgaben für Bestellung und Vertrag (#688) */
      ...kontaktReferenzen(c),
      /** Sein Markenprofil (#245) und damit die Kostenstelle, wenn die Vorlage keins wählt */
      letterheadProfileId: c.letterheadProfileId,
      /** Sprache der erzeugten Rechnungen, für die Texte der Artikel */
      language: c.language,
      lastUsed: lastUsed.get(c.id) ?? null,
    })),
    defaults: {
      paymentTermDays: company.paymentTermDays,
      format: company.defaultFormat,
      kleinunternehmer: company.kleinunternehmer,
      ossWechsel: await ladeOssWechsel(),
    },
    today: today(),
  };
}

export const getRecurringList = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ suche: z.string().max(100).optional() }).optional())
  .handler(async ({ data }) => {
    const alle = await listRecurring();
    const passend = data?.suche ? new Set(await passendeVorlagen(data.suche)) : null;
    const heute = today();
    return {
      items: passend ? alle.filter(({ recurring }) => passend.has(recurring.id)) : alle,
      alle: alle.length,
      faellig: alle.filter(({ recurring }) => recurring.active && recurring.nextDate <= heute).length,
    };
  });

export const getRecurringForm = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => formContext());

export const getRecurringDetail = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const result = await getRecurring(data);
    if (!result) throw notFound();
    const { contactId } = result.recurring;
    return {
      ...result,
      extras: await vorlagenangaben(db, data),
      mail: await serienmailVon(data),
      /** Auch archiviert, dann fehlt er in contacts */
      gespeicherterKunde: { id: contactId, ...kontaktReferenzen((await getContact(contactId))?.contact) },
      attachments: (await listRecurringAttachments(data)).map(({ id, filename, size, nextOnly }) => ({ id, filename, size, nextOnly })),
      sevdesk: await sevdeskRecurringOrigin(result.recurring.id),
      fastbill: await fastbillRecurringOrigin(result.recurring.id),
      moco: await mocoRecurringOrigin(result.recurring.id),
      lexoffice: await lexofficeRecurringOrigin(result.recurring.id),
      ...(await formContext()),
    };
  });

/** Vorbelegung der neuen Vorlage aus den laufenden Positionen eines Angebots (#4218) */
export const getQuoteTemplate = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data }) => quoteTemplate(data));

/** Vorbelegung der neuen Vorlage aus einer Rechnung („Als wiederkehrende Rechnung“) */
export const getInvoiceTemplate = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data }) => rechnungsTemplate(data, today()));

/** E-Mail zur nächsten Rechnung aus dem Stand des Formulars */
export const renderSerienmail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(serienmailVorschauSchema)
  .handler(({ data }) => serienmailVorschau(data, today()));

export const saveRecurring = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable(), recurring: recurringInputSchema, ausRechnung: z.uuid().nullish() }))
  .handler(async ({ data, context }) => {
    const saved = data.id
      ? await updateRecurring(context.user.id, data.id, data.recurring)
      : await createRecurring(context.user.id, data.recurring, data.ausRechnung);
    return { id: saved.id };
  });

export const removeRecurring = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await deleteRecurring(context.user.id, data);
    return { ok: true };
  });

/** Kündigung zum angezeigten Vertragsende abhaken, auf Wunsch mit „Letzte Rechnung bis“ (#4050) */
export const checkOffRecurringKuendigung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kuendigungAbhakenSchema)
  .handler(async ({ data, context }) => {
    await recurringKuendigungAbhaken(context.user.id, data, today());
    return { ok: true };
  });

export const reopenRecurringKuendigung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await recurringKuendigungOeffnen(context.user.id, data);
    return { ok: true };
  });

/** Blatt der nächsten Rechnung aus dem Stand des Formulars (#3829); gespeichert wird nichts */
export const renderRecurringPreview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(recurringPreviewSchema)
  .handler(({ data }) => recurringPreview(data, today()));

/** Fällige Termine sofort ausführen, statt auf den stündlichen Lauf zu warten */
export const runRecurringNow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(() => runDueRecurring(today(), kleinunternehmerStand));
