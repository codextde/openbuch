import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  antworte,
  antwortSchema,
  bezugSchema,
  empfehlungSchema,
  frageSchema,
  kanzleiSchema,
  ladeKanzlei,
  ladeRueckfragen,
  mailsAn,
  mailsMoeglich,
  neueDateien,
  rueckfragenStand,
  rueckfragenZu,
  setzeErledigt,
  setzeMails,
  speichereEmpfehlung,
  speichereKanzlei,
  stelleRueckfrage,
  zuKlaeren,
  zuKlaerenStand,
  hatKanzleiZugang,
} from "../modules/austausch/index.ts";
import { person } from "./austausch-person.ts";

/* Austausch mit der Steuerberatung: beide Seiten rufen dieselben Funktionen, die Seite folgt aus der Rolle des Zugangs */

/** Seite „Austausch“: Fragen, geparkte Umsätze und ob E-Mails zu Neuem an gehen */
export const getRueckfragen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => ({
    seite: person(context.user).seite,
    fragen: await ladeRueckfragen(),
    geparkt: await zuKlaeren(),
    mails: { an: await mailsAn(context.user.id), moeglich: await mailsMoeglich() },
  }));

/** Fragen zu einem Beleg, Umsatz oder einer Rechnung */
export const getRueckfragenZu = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(bezugSchema)
  .handler(async ({ data, context }) => {
    const { seite } = person(context.user);
    // Ohne Zugang einer Steuerberatung liest niemand eine neue Frage
    return { seite, kannFragen: seite !== "firma" || (await hatKanzleiZugang()), fragen: await rueckfragenZu(data) };
  });

/** Für die Startseiten beider Seiten */
export const getAustauschStand = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { seite } = person(context.user);
    return { ...(await rueckfragenStand(seite)), neueDateien: await neueDateien(seite), zuKlaeren: (await zuKlaerenStand()).anzahl };
  });

export const askFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(frageSchema)
  .handler(async ({ data, context }) => ({ id: await stelleRueckfrage(person(context.user), data) }));

export const replyFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(antwortSchema)
  .handler(async ({ data, context }) => {
    await antworte(person(context.user), data);
    return { ok: true };
  });

export const setAnsweredFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), erledigt: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setzeErledigt(context.user, data.id, data.erledigt);
    return { ok: true };
  });

export const setExchangeMailsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.boolean())
  .handler(async ({ data, context }) => {
    await setzeMails(context.user.id, data);
    return { ok: true };
  });

/** Kontaktdaten und Empfehlung der Kanzlei; auch für die Exporte, die ihre Empfehlung vorwählen */
export const getKanzlei = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => ladeKanzlei());

export const saveKanzleiFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kanzleiSchema)
  .handler(async ({ data, context }) => {
    await speichereKanzlei(context.user.id, data);
    return { ok: true };
  });

export const saveEmpfehlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(empfehlungSchema)
  .handler(async ({ data, context }) => {
    await speichereEmpfehlung(context.user.id, data);
    return { ok: true };
  });
