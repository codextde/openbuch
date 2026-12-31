import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import {
  aenderungenSchema,
  belassen,
  belassenSchema,
  bezuegeDesMonats,
  korrekturen,
  korrekturSchema,
  korrekturVorschau,
  korrigieren,
  ladeLohnarten,
  mehrereKorrigieren,
  mehrereSchema,
  mitPfaendung,
  neuZuRechnen,
  wegAendern,
  wegSchema,
} from "../modules/lohn/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

/** Eine festgeschriebene Abrechnung mit dem, was heute herauskäme, und den Bezügen ihres Monats */
export const getKorrektur = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    const vorschau = await korrekturVorschau(context.user.id, { id: data }, today());
    const [bezuege, arten, gepfaendet] = await Promise.all([bezuegeDesMonats(vorschau.alt), ladeLohnarten(), mitPfaendung()]);
    return { vorschau, bezuege, arten, gepfaendet: gepfaendet.has(vorschau.alt.employeeId) };
  });

/** POST, weil die Rechnung in einer Transaktion läuft, die danach zurückgenommen wird */
export const korrekturVorschauFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(aenderungenSchema)
  .handler(({ data, context }) => korrekturVorschau(context.user.id, data, today()));

export const korrigierenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(korrekturSchema)
  .handler(({ data, context }) => korrigieren(context.user.id, data, today()));

export const getKorrekturen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [offen, erledigt] = await Promise.all([neuZuRechnen(today()), korrekturen()]);
    return { offen, erledigt };
  });

export const mehrereKorrigierenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mehrereSchema)
  .handler(({ data, context }) => mehrereKorrigieren(context.user.id, data, today()));

export const belassenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(belassenSchema)
  .handler(async ({ data, context }) => {
    await belassen(context.user.id, data, today());
    return { ok: true };
  });

export const korrekturWegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(wegSchema)
  .handler(async ({ data, context }) => {
    await wegAendern(context.user.id, data);
    return { ok: true };
  });
