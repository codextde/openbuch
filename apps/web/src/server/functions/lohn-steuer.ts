import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  ausgleichSchema,
  ausgleichUebersicht,
  elstamAbholen,
  elstamAbholenSchema,
  elstamEintragen,
  elstamEricStand,
  elstamMonatSchema,
  elstamMonatVermerken,
  elstamSenden,
  elstamSendenSchema,
  elstamTestlauf,
  elstamTestlaufSchema,
  elstamUebernehmen,
  elstamUebersicht,
  elstamVorgangLoeschen,
  elstamVorgangSchema,
  saveAusgleich,
} from "../modules/lohn/index.ts";
import { elsterClient, elsterMode, loadActiveCertificate, SPERRE, starteAuftrag, unklareUebermittlungen } from "../modules/elster/index.ts";
import { env } from "../env.ts";
import { today } from "../today.ts";

/** ELStAM je Person mit Verlauf, den abgefragten Monaten und dem, was über ERiC gesendet und abgeholt ist */
export const getElstam = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const heute = today();
    const [uebersicht, eric, certificate] = await Promise.all([elstamUebersicht(heute), elstamEricStand(heute), loadActiveCertificate()]);
    const unklar = await unklareUebermittlungen(Object.fromEntries(uebersicht.personen.map((p) => [p.id, SPERRE.elstam(p.id)])));
    return {
      ...uebersicht,
      personen: uebersicht.personen.map((p) => ({ ...p, unklar: unklar[p.id] ?? null })),
      eric,
      certificate: certificate ? { filename: certificate.filename, validUntil: certificate.validUntil } : null,
      mode: elsterMode(),
      herstellerIdConfigured: Boolean(env().ELSTER_HERSTELLER_ID) && elsterMode() === "eric",
    };
  });

/** An- oder Abmeldung über ERiC prüfen oder übermitteln */
export const elstamSendenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(elstamSendenSchema)
  .handler(({ data, context }) =>
    starteAuftrag({
      schluessel: `elstam.${data.employeeId}.${data.art}`,
      vorgang: data.kind,
      actor: context.user.id,
      arbeit: async () => {
        const r = await elstamSenden(context.user.id, elsterClient(), { ...data, herstellerId: env().ELSTER_HERSTELLER_ID, heute: today() });
        return { ok: r.ok, code: r.code, message: r.message, transferTicket: r.transferTicket ?? null };
      },
    }),
  );

/** Bestätigungen und Monatslisten der ELStAM über ERiC abholen */
export const elstamAbholenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(elstamAbholenSchema)
  .handler(({ data, context }) =>
    starteAuftrag({
      schluessel: `elstam.abholen.${data.kind}`,
      vorgang: "fetch",
      actor: context.user.id,
      arbeit: () => elstamAbholen(context.user.id, elsterClient(), { ...data, herstellerId: env().ELSTER_HERSTELLER_ID, heute: today() }),
    }),
  );

export const elstamUebernehmenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ ids: z.array(z.uuid()).min(1).max(1000), merkmale: z.boolean() }))
  .handler(async ({ data, context }) => {
    await elstamUebernehmen(context.user.id, data.ids, data.merkmale);
    return { ok: true };
  });

export const elstamEintragenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(elstamVorgangSchema)
  .handler(async ({ data, context }) => {
    await elstamEintragen(context.user.id, data, today());
    return { ok: true };
  });

export const elstamMonatFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(elstamMonatSchema)
  .handler(async ({ data, context }) => {
    await elstamMonatVermerken(context.user.id, data, today());
    return { ok: true };
  });

export const elstamVorgangLoeschenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await elstamVorgangLoeschen(context.user.id, data.id);
    return { ok: true };
  });

/** Amtliche Nachricht gegen die Simulation; gesendet wird nichts */
export const elstamTestlaufFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(elstamTestlaufSchema)
  .handler(({ data }) => elstamTestlauf(data));

export const getJahresausgleich = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.number().int().min(2025).max(2100))
  .handler(({ data }) => ausgleichUebersicht(data));

export const saveAusgleichFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ausgleichSchema)
  .handler(async ({ data, context }) => {
    await saveAusgleich(context.user.id, data);
    return { ok: true };
  });
