import { dueDate, filingPeriodOfMonth, frequencyAt, parsePeriodKey } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ENTWICKLUNG_ANSICHTEN } from "../../lib/geschaeftsentwicklung.ts";
import { authMiddleware } from "../middleware.ts";
import { geschaeftsentwicklung } from "../modules/auswertungen/index.ts";
import { alleKontenAbrufen } from "../modules/mcp/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { computedValues, dauerfristFor, loadFrequencies } from "../modules/umsatzsteuer/index.ts";
import { loadOverviewCards, overviewCardsSchema, saveEntwicklungAnsicht, saveOverviewCards } from "../modules/zugang/index.ts";
import { today } from "../today.ts";

/** Karten der Übersicht (#4067), immer nur die des angemeldeten Benutzers */
export const getOverviewCards = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => loadOverviewCards(context.user.id));

export const saveOverviewCardsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(overviewCardsSchema)
  .handler(async ({ data, context }) => {
    await saveOverviewCards(context.user.id, data);
    return { ok: true };
  });

const ansichtSchema = z.enum(ENTWICKLUNG_ANSICHTEN);

/** Einnahmen und Ausgaben je Monat für die Karte „Geschäftsentwicklung“; `versatz` 1 ist das vergangene Jahr */
export const getGeschaeftsentwicklung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ ansicht: ansichtSchema, versatz: z.union([z.literal(0), z.literal(1)]) }))
  .handler(({ data }) => geschaeftsentwicklung(data.ansicht, data.versatz, today()));

export const saveEntwicklungAnsichtFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ansichtSchema)
  .handler(async ({ data, context }) => {
    await saveEntwicklungAnsicht(context.user.id, data);
    return { ok: true };
  });

/** Der laufende Voranmeldungszeitraum mit dem Betrag bis heute; null ohne Pflicht zur Voranmeldung */
export const getLaufendeVoranmeldung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const monat = parsePeriodKey(today().slice(0, 7))!;
    const [company, frequenzen] = await Promise.all([loadCompany(), loadFrequencies()]);
    const period = filingPeriodOfMonth(monat, frequencyAt(frequenzen, monat));
    if (!period || company.kleinunternehmer) return null;
    const [{ kz83 }, dauerfrist] = await Promise.all([computedValues(period), dauerfristFor(period.year)]);
    return { period, kz83, faellig: dueDate(period, company.bundesland, dauerfrist) };
  });

/** Alle verbundenen Konten nacheinander abrufen; was eine Freigabe der Bank braucht, nennt sein Ergebnis */
export const aktualisiereKonten = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(({ context }) => alleKontenAbrufen(context.user.id));
