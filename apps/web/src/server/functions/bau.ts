import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { einbehaltFaelligStellen, einbehaltWiederSpaeter } from "../modules/rechnungen/index.ts";
import {
  freistellungAm,
  freistellungSchema,
  freistellungVorauswaehlen,
  listFreistellungen,
  loescheFreistellung,
  speichereFreistellung,
} from "../modules/stammdaten/index.ts";
import { authMiddleware } from "../middleware.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

/** Sicherheitseinbehalt einer Rechnung schon heute fällig stellen; `id` ist die Rechnung */
export const einbehaltFaelligStellenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data, context }) => einbehaltFaelligStellen(context.user.id, data, today()));

export const einbehaltWiederSpaeterFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data, context }) => einbehaltWiederSpaeter(context.user.id, data));

/** Freistellungsbescheinigungen nach § 48b EStG für die Einstellungen; `gilt` ist die, die neue Rechnungen heute nennen */
export const getFreistellungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [alle, heute] = await Promise.all([listFreistellungen(), freistellungAm(today())]);
    return alle.map(({ sha256: _hash, size: _size, createdAt: _angelegt, ...f }) => ({ ...f, gilt: f.id === heute?.id, abgelaufen: f.validTo < today() }));
  });

const feld = (form: FormData, name: string) => String(form.get(name) ?? "");

export const saveFreistellung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const file = data.get("file");
    if (!(file instanceof File)) throw new UserError("Wähle die PDF-Datei der Bescheinigung.");
    const angaben = freistellungSchema.parse({
      number: feld(data, "number"),
      taxOffice: feld(data, "taxOffice"),
      validFrom: feld(data, "validFrom"),
      validTo: feld(data, "validTo"),
      preselect: feld(data, "preselect") === "ja",
    });
    return { angaben, file };
  })
  .handler(async ({ data: { angaben, file }, context }) => {
    if (file.size > MAX_DOCUMENT_SIZE) throw new UserError(`${file.name}: größer als 20 MB.`);
    await speichereFreistellung(context.user.id, angaben, { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name });
  });

export const setFreistellungVorauswahl = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), preselect: z.boolean() }))
  .handler(({ data, context }) => freistellungVorauswaehlen(context.user.id, data.id, data.preselect));

export const removeFreistellung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data, context }) => loescheFreistellung(context.user.id, data));
