import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { buchePostenBar } from "../modules/bank/index.ts";
import {
  entwurfLoeschen,
  entwurfSpeichern,
  reiseAlsEingabe,
  reiseAuszahlung,
  reiseBuchen,
  reiseDetail,
  reiseKorrigieren,
  reiseSchema,
  reisenListe,
  reiseStornieren,
  reiseStornoSchema,
  reiseUeberweisen,
  reiseUmfeld,
  reiseVorgaben,
  umfeldSchema,
} from "../modules/reisen/index.ts";
import { hatRecht } from "../rechte/konto.ts";
import { mitSicht } from "../rechte/sicht.ts";
import { today } from "../today.ts";

/** Reisekosten (docs/reisekosten.md). Reisen von Beschäftigten sieht das Recht „Lohn“, die übrigen das Recht „Buchhaltung“ */

/** Beim Schreiben zählt, was die Person bearbeiten darf, nicht was sie sieht */
const schreibend = <T>(user: Parameters<typeof hatRecht>[0], work: () => T): T =>
  mitSicht((was) => (was === "inhaber" ? (user.konto ?? user.role) === "inhaber" : hatRecht(user, was, "bearbeiten")), work);

export const getReisen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ reisen: await reisenListe(), today: today() }));

export const getReise = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data, context }) => {
    const detail = z.uuid().safeParse(data.id).success ? await reiseDetail(data.id) : null;
    const { user } = context;
    const lohn = hatRecht(user, "lohn", "bearbeiten");
    return (
      detail && {
        ...detail,
        darf: {
          bearbeiten: detail.reise.reisender === "mitarbeiter" ? lohn : hatRecht(user, "buchhaltung", "bearbeiten"),
          ueberweisen: lohn && hatRecht(user, "zahlungen", "bearbeiten"),
          bar: lohn && hatRecht(user, "kasse", "bearbeiten"),
        },
        today: today(),
      }
    );
  });

/** Was das Formular braucht; mit `id` der Entwurf, mit `kopie` die Reise, deren Angaben eine neue übernimmt */
export const getReiseFormular = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().optional(), kopie: z.uuid().optional() }))
  .handler(async ({ data, context }) => {
    const vorlage = data.id ?? data.kopie;
    const [vorgaben, vorhanden] = await Promise.all([reiseVorgaben(), vorlage ? reiseAlsEingabe(vorlage) : null]);
    const { user } = context;
    const darf = { buchhaltung: hatRecht(user, "buchhaltung", "bearbeiten"), lohn: hatRecht(user, "lohn", "bearbeiten") };
    return { ...vorgaben, vorhanden, darf, today: today() };
  });

/** Belege und Fahrten im Zeitraum, schon abgerechnete Tage und seit wann die Person am selben Ziel ist */
export const getReiseUmfeld = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(umfeldSchema)
  .handler(({ data }) => reiseUmfeld(data));

export const reiseSpeichernFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reiseSchema)
  .handler(({ data, context }) => schreibend(context.user, () => entwurfSpeichern(context.user.id, data)));

export const reiseBuchenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reiseSchema)
  .handler(({ data, context }) => schreibend(context.user, () => reiseBuchen(context.user.id, data, today())));

export const reiseLoeschenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await schreibend(context.user, () => entwurfLoeschen(context.user.id, data));
    return { ok: true };
  });

/** Storniert; mit `korrektur` entsteht dazu ein neuer Entwurf mit denselben Angaben */
export const reiseStornierenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reiseStornoSchema.extend({ korrektur: z.boolean().default(false) }))
  .handler(({ data: { korrektur, ...storno }, context }) =>
    schreibend(context.user, async () => {
      if (korrektur) return reiseKorrigieren(context.user.id, storno, today());
      await reiseStornieren(context.user.id, storno, today());
      return { id: null };
    }),
  );

export const reiseUeberweisenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => reiseUeberweisen(context.user.id, data));

/** Zahlt den offenen Betrag bar aus der Kasse */
export const reiseBarFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), date: z.iso.date() }))
  .handler(async ({ data, context }) => {
    const { postenId, offen } = await reiseAuszahlung(data.id);
    const zeile = await buchePostenBar(context.user.id, { postenId, date: data.date, amount: -offen }, today());
    return { nummer: zeile.number };
  });
