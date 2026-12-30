import type { FintsAuftragsart } from "@haben/import";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { freshLogin, requireFreshLogin, SENDEN_MINUTEN } from "../frische-anmeldung.ts";
import { authMiddleware } from "../middleware.ts";
import { auftragsartenJeKonto, fintsFortsetzen } from "../modules/bank/index.ts";
import {
  auftraegeAnlegen,
  auftragAbbrechen,
  auftragKlaeren,
  auftragSchema,
  auftragSenden,
  auftragszeilen,
  bankNamenUebernehmen,
  dauerauftraegeAbrufen,
  dauerauftragEinrichten,
  type Dauerauftragsliste,
  dauerauftragLoeschen,
  dauerauftragLoeschenSchema,
  dauerauftragSchema,
  grenzeEntscheiden,
  grenzeSchema,
  liegengebliebeneAuftraege,
  offeneAuftraege,
  sendeneinstellung,
  sendeneinstellungGelockert,
  sendeneinstellungLaden,
  sendeneinstellungSchema,
  sendeneinstellungSpeichern,
  zahlungskontenListe,
  type Zahlungsschritt,
} from "../modules/zahlungen/index.ts";
import { oidcPublicConfig } from "../oidc.ts";
import { ssoOnly } from "../sso-policy.ts";
import { today } from "../today.ts";

/** Aufträge über FinTS an die Bank senden: Schalter, Aufträge, Schritte mit der Bank, Daueraufträge */

/** Welche Aufträge die Bank je Konto annimmt, leer bei ausgeschaltetem Senden, und wie viele Aufträge noch offen sind */
export const getSenden = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { aktiv, zweitePersonAb } = await sendeneinstellung();
    const [arten, offen] = await Promise.all([aktiv ? auftragsartenJeKonto() : new Map<string, FintsAuftragsart[]>(), offeneAuftraege()]);
    return { arten: Object.fromEntries(arten), offen, zweitePersonAb, ich: context.user.id };
  });

export const getAuftraege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { aktiv } = await sendeneinstellung();
    return { aktiv, auftraege: await auftragszeilen(), ich: context.user.id };
  });

export const getSendeneinstellung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => ({ ...(await sendeneinstellungLaden()), ich: context.user.id }));

export const speichereSendeneinstellungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sendeneinstellungSchema)
  .handler(async ({ data, context }) => {
    if (await sendeneinstellungGelockert(data))
      requireFreshLogin(context.user.signedInAt, "Das Senden an die Bank schaltest du ein oder lockerst seine Grenze");
    return sendeneinstellungSpeichern(context.user.id, data);
  });

/** Der zweite Inhaber zur beantragten Grenze: zustimmen oder ablehnen; wer sie beantragt hat, zieht sie zurück */
export const entscheideGrenzeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(grenzeSchema)
  .handler(async ({ data, context }) => {
    if (data.zustimmen) requireFreshLogin(context.user.signedInAt, "Einer neuen Grenze stimmst du");
    await grenzeEntscheiden(context.user.id, data);
    return { ok: true };
  });

/** So viel Zeit bleibt für PIN und TAN mindestens, bevor die Anmeldung zu alt wird */
const RESERVE_MINUTEN = 3;

/** Ob die Person jetzt senden darf oder sich vorher noch einmal anmeldet, und womit; so fragt der Dialog, bevor ein Auftrag entsteht */
export const getSendeanmeldung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context: { user } }) => ({
    frisch: freshLogin(user.signedInAt, undefined, SENDEN_MINUTEN - RESERVE_MINUTEN),
    ich: user.id,
    email: user.email,
    nurPasskey: user.nurPasskey,
    sso: ssoOnly() ? oidcPublicConfig().name : null,
  }));

/** Die angelegten Aufträge in der Reihenfolge ihrer Termine, wie sie nacheinander hinausgehen */
const angelegt = async (ids: string[]) => (await auftragszeilen({ ids })).sort((a, b) => a.ausfuehrung.localeCompare(b.ausfuehrung));

export const legeAuftraegeAnFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(auftragSchema)
  .handler(async ({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "An die Bank sendest du", SENDEN_MINUTEN);
    return angelegt(await auftraegeAnlegen(context.user.id, data));
  });

export const sendeAuftragFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "An die Bank sendest du", SENDEN_MINUTEN);
    return auftragSenden(context.user.id, data.id);
  });

/** PIN, TAN oder „trotz Abweichung senden“; dieselbe Fortsetzung für Aufträge und die Liste der Daueraufträge */
export const setzeAuftragFortFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      vorgang: z.string().min(1).max(100),
      pin: z.string().max(100).optional(),
      tan: z.string().max(100).optional(),
      bestaetigt: z.boolean().optional(),
    }),
  )
  .handler(({ data: { vorgang, ...eingabe }, context }) => fintsFortsetzen<Zahlungsschritt | Dauerauftragsliste>(context.user.id, vorgang, eingabe));

export const brecheAuftragAbFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), vorgang: z.string().max(100).optional() }))
  .handler(({ data, context }) => auftragAbbrechen(context.user.id, data));

export const klaereAuftragFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), ausgefuehrt: z.boolean() }))
  .handler(async ({ data, context }) => {
    await auftragKlaeren(context.user.id, data);
    return { ok: true };
  });

export const uebernehmeBankNamenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), endToEndId: z.string().max(35), vorgang: z.string().min(1).max(100) }))
  .handler(async ({ data, context }) => {
    await bankNamenUebernehmen(context.user.id, data);
    return { ok: true };
  });

/** Schließt Aufträge ab, deren Ablauf niemand zu Ende führte; die Seite ruft es beim Öffnen auf */
export const raeumeAuftraegeAufFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async () => ({ geschlossen: await liegengebliebeneAuftraege() }));

export const getDauerauftraege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [{ aktiv }, arten, konten] = await Promise.all([sendeneinstellung(), auftragsartenJeKonto(), zahlungskontenListe()]);
    return { aktiv, konten: konten.map(({ id, name }) => ({ id, name, arten: arten.get(id) ?? [] })), today: today() };
  });

export const rufeDauerauftraegeAbFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ bankAccountId: z.uuid() }))
  .handler(({ data, context }) => dauerauftraegeAbrufen(context.user.id, data.bankAccountId));

export const richteDauerauftragEinFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(dauerauftragSchema)
  .handler(async ({ data, context }) => angelegt([await dauerauftragEinrichten(context.user.id, data)]));

export const loescheDauerauftragFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(dauerauftragLoeschenSchema)
  .handler(async ({ data, context }) => angelegt([await dauerauftragLoeschen(context.user.id, data)]));
