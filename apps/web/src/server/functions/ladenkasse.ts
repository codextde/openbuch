import { kassenbonZeilen, kleinbetragHinweis } from "@haben/core";
import { qrSvg } from "@haben/dokumente";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import { cashInvoiceCandidates } from "../modules/bank/index.ts";
import {
  abschliessenSchema,
  aendereMenge,
  alleKassen,
  bereiteExportVor,
  bewege,
  bewegungSchema,
  bezahle,
  bezahlenSchema,
  brichAb,
  bucheOffene,
  erfasse,
  erfassenSchema,
  kassenArtikel,
  kassenbonLink,
  kassenHinweise,
  kassenStand,
  kassenWahl,
  kassiereRechnung,
  ladeBelegangaben,
  ladeKassenbon,
  laufenderVerkauf,
  letzteAbschluesse,
  listeAusfaelle,
  listeBelege,
  mengeSchema,
  rechnungSchema,
  schliesseAb,
  setzeFort,
  storniere,
  stornierenSchema,
  streiche,
  streichenSchema,
  zaehlstand,
  zeitraumSchema,
} from "../modules/ladenkasse/index.ts";
import { detailId } from "./schemas.ts";

/* Ladenkasse: verkaufen, Geld bewegen, abschließen, Belege. Einrichten steht in ladenkasse-einrichten.ts */

const bediener = (user: { id: string; name: string }) => ({ id: user.id, name: user.name });

/** Alles für den Bildschirm an der Kasse. Ohne Wahl die erste Kasse; null, solange es keine gibt */
export const getLadenkasse = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ kasseId: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const wahl = await kassenWahl();
    const gewaehlt = wahl.find((k) => k.id === data.kasseId) ?? wahl[0];
    const row = gewaehlt && (await alleKassen()).find((k) => k.kasse.id === gewaehlt.id);
    return {
      kassen: wahl.map(({ id, name, umgebung }) => ({ id, name, test: umgebung !== "echt" })),
      stand: row ? await kassenStand(row.kasse, row.tse.umgebung) : null,
      artikel: row ? await kassenArtikel() : [],
    };
  });

/** Kassen in Betrieb mit ihrem Stand und was der Inhaber erledigen muss */
export const getKassenuebersicht = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [alle, hinweise] = await Promise.all([alleKassen(), kassenHinweise()]);
    const inBetrieb = alle.filter(({ kasse }) => kasse.ausserBetriebAm === null);
    const staende = await Promise.all(inBetrieb.map(({ kasse, tse }) => kassenStand(kasse, tse.umgebung)));
    return { hinweise, kassen: staende.map(({ id, name, test, problem, tag, bargeld }) => ({ id, name, test, problem, tag, bargeld })) };
  });

export const erfasseWareFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(erfassenSchema)
  .handler(async ({ data, context }) => {
    await erfasse(bediener(context.user), data);
    return laufenderVerkauf(data.vorgangId);
  });

export const aendereMengeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mengeSchema)
  .handler(async ({ data, context }) => {
    await aendereMenge(context.user.id, data);
    return laufenderVerkauf(data.vorgangId);
  });

export const streicheWareFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(streichenSchema)
  .handler(async ({ data, context }) => {
    await streiche(context.user.id, data);
    return laufenderVerkauf(data.vorgangId);
  });

/** Was nach dem Bezahlen auf dem Bildschirm steht; der Beleg selbst kommt mit getKassenbon */
async function belegKurz(vorgangId: string) {
  const bon = await ladeKassenbon(vorgangId);
  return { id: vorgangId, nummer: bon.nummer, summe: bon.summe, gegeben: bon.gegeben, zahlart: bon.zahlungen[0]?.name ?? "", tseAusgefallen: bon.tse === null };
}

export const bezahleFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(bezahlenSchema)
  .handler(async ({ data, context }) => belegKurz((await bezahle(context.user.id, data)).vorgangId));

export const brichVerkaufAbFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    await brichAb(context.user.id, data);
    return { ok: true };
  });

/** Ein Verkauf war bezahlt, als der Server ausfiel: Der Beleg entsteht jetzt */
export const setzeVerkaufFortFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    await setzeFort(bediener(context.user), data);
    return { ok: true };
  });

export const bewegeKassengeldFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(bewegungSchema)
  .handler(async ({ data, context }) => belegKurz((await bewege(bediener(context.user), data)).vorgangId));

/** Rechnungen, die ein Kunde bar bezahlen kann */
export const getRechnungenFuerKasse = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => (await cashInvoiceCandidates()).map(({ id, number, customer, open }) => ({ id, nummer: number, kunde: customer, offen: open })));

export const kassiereRechnungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(rechnungSchema)
  .handler(async ({ data, context }) => belegKurz((await kassiereRechnung(bediener(context.user), data)).vorgangId));

/** Offener Kassentag zum Zählen und die letzten Abschlüsse */
export const getKassenabschluss = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const kasse = (await kassenWahl()).find((k) => k.id === data);
    if (!kasse) throw new UserError("Diese Kasse gibt es nicht.");
    const [stand, letzte] = await Promise.all([zaehlstand(data), letzteAbschluesse(data)]);
    return { id: kasse.id, name: kasse.name, test: kasse.umgebung !== "echt", stand, letzte };
  });

export const schliesseKassentagFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(abschliessenSchema)
  .handler(({ data, context }) => schliesseAb(bediener(context.user), data));

const belegFilter = z.object({
  kasseId: z.uuid().optional(),
  von: z.iso.date().optional(),
  bis: z.iso.date().optional(),
  suche: z.string().trim().max(100).optional(),
  seite: z.number().int().min(0).max(10_000).default(0),
});

export const getKassenbelege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(belegFilter)
  .handler(async ({ data }) => {
    const kassen = (await alleKassen()).map(({ kasse, tse }) => ({ id: kasse.id, name: kasse.name, test: tse.umgebung !== "echt", ausserBetrieb: kasse.ausserBetriebAm !== null }));
    return { kassen, ...(await listeBelege(data)) };
  });

export const getKassenbon = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const [bon, angaben] = await Promise.all([ladeKassenbon(data), ladeBelegangaben(data)]);
    return {
      id: data,
      ...angaben,
      nummer: bon.nummer,
      art: bon.art,
      test: bon.test,
      hinweis: kleinbetragHinweis(bon),
      zeilen: kassenbonZeilen(bon).map((z) => (z.art === "qr" ? { art: z.art, svg: qrSvg(z.daten) } : z)),
      link: await kassenbonLink(data),
      stornierbar: !bon.abgebrochen && bon.art !== "storno" && bon.art !== "differenz" && angaben.storniertMit === null,
    };
  });

export const storniereBelegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(stornierenSchema)
  .handler(async ({ data, context }) => belegKurz((await storniere(bediener(context.user), data)).vorgangId));

export const bucheOffeneKassentageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(({ context }) => bucheOffene(context.user.id));

/** Was die Seite für das Finanzamt zeigt: Kassen mit ihren Kassentagen und jeder Ausfall einer TSE */
export const getKassenpruefung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [kassen, ausfaelle] = await Promise.all([alleKassen(), listeAusfaelle()]);
    return { kassen: kassen.map(({ kasse, tse }) => ({ id: kasse.id, name: kasse.name, test: tse.umgebung !== "echt" })), ausfaelle };
  });

export const bereiteKassenexportVorFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zeitraumSchema)
  .handler(({ data, context }) => bereiteExportVor(context.user.id, data));
