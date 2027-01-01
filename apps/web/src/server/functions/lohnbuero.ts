import { LOHNBUERO_ART_KEYS } from "@haben/core";
import { MAX_IMPORT_BYTES } from "@haben/import";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { authMiddleware } from "../middleware.ts";
import { kostenstellenZurWahl } from "../modules/kostenstellen/index.ts";
import {
  dateienErgaenzen,
  gemerkteZuordnung,
  lohnbuchungBuchen,
  lohnbuchungDetail,
  lohnbuchungenListe,
  lohnbuchungFaellig,
  lohnbuchungSchema,
  lohnbuchungsvorlage,
  lohnbuchungStornieren,
  lohnbueroDateiLesen,
  lohnbueroFirma,
  monatSchema,
  stornoSchema,
  zahltagFuer,
  zuordnungMerken,
} from "../modules/lohnbuero/index.ts";
import { mitVoranmeldungFrage } from "../modules/umsatzsteuer/index.ts";
import { type FormDatei, formDateien } from "../teil-upload.ts";
import { today } from "../today.ts";
import { voranmeldungenAus } from "./voranmeldung-formular.ts";

/** Lohnbuchungen aus der Abrechnung eines Lohnbüros (docs/lohnbuero.md) */

const gelesen = async (file: FormDatei) => ({ bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name });

function formular(data: unknown): FormData {
  if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
  return data;
}

function dateienAus(form: FormData): FormDatei[] {
  const dateien = formDateien(form, "file").filter((f) => f.size > 0 || f.name);
  const zuGross = dateien.find((f) => f.size > MAX_DOCUMENT_SIZE);
  if (zuGross) throw new UserError(`${zuGross.name}: größer als 20 MB.`);
  return dateien;
}

export const getLohnbuchungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ ...(await lohnbuchungenListe()), today: today() }));

export const getLohnbuchung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const buchung = z.uuid().safeParse(data.id).success ? await lohnbuchungDetail(data.id) : null;
    return buchung && { ...buchung, faellig: await lohnbuchungFaellig(buchung.monat, buchung.zahltag), today: today() };
  });

/** Was das Formular braucht; mit `korrektur` die Buchung, die es ersetzt */
export const getLohnbuchungFormular = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ korrektur: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const [firma, vorlage, kostenstellen, zuordnung, ersetzt] = await Promise.all([
      lohnbueroFirma(),
      lohnbuchungsvorlage(today()),
      kostenstellenZurWahl(),
      gemerkteZuordnung(),
      data.korrektur ? lohnbuchungDetail(data.korrektur) : null,
    ]);
    return { firma, vorlage, kostenstellen, zuordnung, ersetzt: ersetzt?.storno ? null : ersetzt };
  });

export const zahltagFuerFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ monat: monatSchema }))
  .handler(({ data }) => zahltagFuer(data.monat));

/** Bucht; `file` sind die Unterlagen, `angaben` die Eingabe als JSON, `voranmeldungen` wie in voranmeldungenSchema */
export const lohnbuchungBuchenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    const form = formular(data);
    return { dateien: dateienAus(form), angaben: lohnbuchungSchema.parse(JSON.parse(String(form.get("angaben")))), voranmeldungen: voranmeldungenAus(form) };
  })
  .handler(async ({ data, context }) => {
    const dateien = await Promise.all(data.dateien.map(gelesen));
    return mitVoranmeldungFrage(data.voranmeldungen, () => lohnbuchungBuchen(context.user.id, data.angaben, dateien));
  });

export const lohnbuchungStornierenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(stornoSchema)
  .handler(({ data, context }) => lohnbuchungStornieren(context.user.id, data));

export const lohnbuchungDateienFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    const form = formular(data);
    return { id: z.uuid().parse(form.get("id")), dateien: dateienAus(form) };
  })
  .handler(async ({ data, context }) => {
    await dateienErgaenzen(context.user.id, data.id, await Promise.all(data.dateien.map(gelesen)));
    return { ok: true };
  });

const spaltenSchema = z.record(z.string(), z.number().int().min(0).nullable());

/** Liest die Datei des Lohnbüros, ohne zu buchen; `spalten` ist die Wahl aus der Vorschau einer CSV */
export const lohnbueroDateiFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    const form = formular(data);
    const [file] = formDateien(form, "file");
    if (!file) throw new UserError("Keine Datei ausgewählt.");
    if (file.size > MAX_IMPORT_BYTES) throw new UserError("Die Datei ist größer als 5 MB.");
    const spalten = form.get("spalten");
    return { file, spalten: spalten === null ? undefined : spaltenSchema.parse(JSON.parse(String(spalten))) };
  })
  .handler(async ({ data }) => lohnbueroDateiLesen((await gelesen(data.file)).bytes, data.spalten));

export const lohnbueroZuordnungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      konten: z.record(z.string().max(200), z.enum([...LOHNBUERO_ART_KEYS, "weglassen"])),
      header: z.array(z.string()).max(200).optional(),
      spalten: spaltenSchema.optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    await zuordnungMerken(context.user.id, data);
    return { ok: true };
  });
