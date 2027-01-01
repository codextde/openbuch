import { EXPENSE_CATEGORIES, EINBEHALT_KATEGORIEN, zahltBelege } from "@haben/core";
import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { openPositions } from "../modules/auswertungen/index.ts";
import { belegUeberSchema, kautionenAusRechnungen, kautionUebernehmen, postenBarSchema } from "../modules/bank/index.ts";
import { anzahlungenOffen } from "../modules/belege/index.ts";
import {
  postenAendern,
  postenAnlegen,
  postenArten,
  postenDateiAblegen,
  postenDateiAendern,
  postenDateiLoeschen,
  postenDetail,
  postenListe,
  postenLoeschen,
  postenSchema,
  uebernahmeSchema,
  vorgangBuchen,
  vorgangSchema,
  vorgangStornieren,
  zinsvorschlag,
} from "../modules/posten/index.ts";
import { postenBarBuchen } from "../modules/reisen/index.ts";
import { mitVoranmeldungFrage } from "../modules/umsatzsteuer/index.ts";
import { unterlageSchema } from "../modules/unterlagen/index.ts";
import { belegUeberErfassen } from "../modules/zahlungen/index.ts";
import { today } from "../today.ts";
import { voranmeldungenSchema } from "./schemas.ts";
import { unterlageAusFormular } from "./unterlage-formular.ts";

/** Sonstige Posten (docs/sonstige-posten.md): Kautionen, durchlaufende Posten, Darlehen außerhalb der Bank und Anzahlungen ohne Rechnung */

export const getPostenListe = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const heute = today();
    const [posten, arten, kautionen, anzahlungen] = await Promise.all([postenListe(heute), postenArten(heute), kautionenAusRechnungen(), anzahlungenOffen()]);
    return { posten, arten, kautionen, anzahlungen, today: heute };
  });

const offeneBelege = async (heute: string) =>
  (await openPositions(heute)).payables.map(({ id, party, number, open }) => ({ id, name: [party, number].filter(Boolean).join(" · "), offen: open }));

/** Offene Belege, die ein Posten oder Darlehen gleich beim Lieferanten bezahlt haben kann */
export const getOffeneBelege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => offeneBelege(today()));

export const getPosten = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const heute = today();
    const detail = z.uuid().safeParse(data.id).success ? await postenDetail(data.id, heute) : null;
    if (!detail) throw notFound();
    return {
      ...detail,
      arten: await postenArten(heute),
      kategorien: EINBEHALT_KATEGORIEN.map((value) => ({ value, label: EXPENSE_CATEGORIES[value].label })),
      belege: zahltBelege(detail.posten.art) ? await offeneBelege(heute) : null,
      today: heute,
    };
  });

export const postenAnlegenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ posten: postenSchema, uebernahme: uebernahmeSchema.nullable().default(null) }))
  .handler(({ data, context }) => postenAnlegen(context.user.id, data.posten, data.uebernahme));

export const postenAendernFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(postenSchema)
  .handler(async ({ data, context }) => {
    await postenAendern(context.user.id, data);
    return { ok: true };
  });

export const postenLoeschenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await postenLoeschen(context.user.id, data);
    return { ok: true };
  });

/** Kaution aus einer bezahlten Ausgangsrechnung als Posten */
export const kautionUebernehmenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => kautionUebernehmen(context.user.id, data));

export const postenVorgangFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(vorgangSchema)
  .handler(({ data, context }) => vorgangBuchen(context.user.id, data, today()));

export const postenVorgangStornierenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await vorgangStornieren(context.user.id, data);
    return { ok: true };
  });

export const getZinsvorschlag = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), von: z.iso.date(), bis: z.iso.date() }))
  .handler(({ data }) => zinsvorschlag(data.id, data.von, data.bis));

export const postenBarFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(postenBarSchema)
  .handler(async ({ data, context }) => ({ nummer: (await postenBarBuchen(context.user.id, data, today())).number }));

/** Beleg, den Posten oder Darlehen bezahlt haben; aufgehoben wird die Zahlung am Beleg */
export const belegUeberFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(belegUeberSchema.and(voranmeldungenSchema))
  .handler(({ data, context }) => mitVoranmeldungFrage(data.voranmeldungen, () => belegUeberErfassen(context.user.id, data, today())));

/** Unterlagen am Posten; die Datei kommt von /api/posten-unterlage/$id */
export const uploadPostenDatei = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => unterlageAusFormular(data, "postenId", "Posten fehlt."))
  .handler(async ({ data: { id, file, input }, context }) => {
    await postenDateiAblegen(context.user.id, id, input, { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name });
    return { ok: true };
  });

export const savePostenDatei = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), input: unterlageSchema }))
  .handler(async ({ data, context }) => ({ found: await postenDateiAendern(context.user.id, data.id, data.input) }));

export const deletePostenDatei = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => ({ found: await postenDateiLoeschen(context.user.id, data.id) }));
