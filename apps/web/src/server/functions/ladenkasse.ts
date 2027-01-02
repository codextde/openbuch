import { kassenbonZeilen, kleinbetragHinweis, tagesabschlussZeilen } from "@haben/core";
import { qrSvg } from "@haben/dokumente";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import { ladenbuch } from "../modules/bank/index.ts";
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
  bucheDifferenz,
  bucheOffene,
  differenzSchema,
  erfasse,
  erfassenSchema,
  kassenArtikel,
  kassenbonLink,
  kassenHinweise,
  kassenStand,
  kassenWahl,
  kassiereRechnung,
  kurzbeleg,
  ladeBelegangaben,
  ladeKassenbon,
  ladeTagesabschluss,
  laufenderVerkauf,
  letzteAbschluesse,
  letzteKartenOhneGeraet,
  listeAusfaelle,
  listeBelege,
  mengeSchema,
  rechnungSchema,
  rechnungSucheSchema,
  schliesseAb,
  setzeFort,
  storniere,
  stornierenSchema,
  streiche,
  streichenSchema,
  sucheRechnung,
  umsatzgrenze,
  zaehlstand,
  zeitraumSchema,
} from "../modules/ladenkasse/index.ts";
import { hatRecht } from "../rechte/konto.ts";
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
      grenze: row?.tse.umgebung === "echt" ? await umsatzgrenze() : null,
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

export const bezahleFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(bezahlenSchema)
  .handler(async ({ data, context }) => kurzbeleg((await bezahle(context.user.id, data)).vorgangId));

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
  .handler(async ({ data, context }) => kurzbeleg((await bewege(bediener(context.user), data)).vorgangId));

export const sucheRechnungFuerKasse = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(rechnungSucheSchema)
  .handler(({ data }) => sucheRechnung(data));

export const kassiereRechnungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(rechnungSchema)
  .handler(async ({ data, context }) => kurzbeleg((await kassiereRechnung(bediener(context.user), data)).vorgangId));

/** Die Summen früherer Tage sieht, wer auch das Kassenbuch sieht. Der Kassierer kennt nur den laufenden Kassentag */
const siehtSummen = (user: Parameters<typeof hatRecht>[0]) => hatRecht(user, "kasse", "lesen");

/** Offener Kassentag zum Zählen und die letzten Abschlüsse */
export const getKassenabschluss = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    const kasse = (await kassenWahl()).find((k) => k.id === data);
    if (!kasse) throw new UserError("Diese Kasse gibt es nicht.");
    const alles = siehtSummen(context.user);
    const [stand, letzte, karten] = await Promise.all([zaehlstand(data), alles ? letzteAbschluesse(data) : [], alles ? letzteKartenOhneGeraet(data) : []]);
    return { id: kasse.id, name: kasse.name, test: kasse.umgebung !== "echt", stand, letzte, karten };
  });

export const schliesseKassentagFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(abschliessenSchema)
  .handler(({ data, context }) => schliesseAb(bediener(context.user), data));

/** Ein Abschluss als Blatt zum Drucken. Wer nur verkauft, bekommt die, die er selbst gemacht hat */
export const getTagesabschluss = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    const abschluss = await ladeTagesabschluss(data, siehtSummen(context.user) ? undefined : context.user.id);
    if (!abschluss) throw new UserError("Diesen Abschluss gibt es nicht.");
    return { titel: `Tagesabschluss ${abschluss.zNummer}`, zeilen: tagesabschlussZeilen(abschluss).filter((z) => z.art !== "qr") };
  });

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
  .handler(async ({ data, context }) => {
    const alles = siehtSummen(context.user);
    const kassen = (await alleKassen()).map(({ kasse, tse }) => ({
      id: kasse.id,
      name: kasse.name,
      test: tse.umgebung !== "echt",
      ausserBetrieb: kasse.ausserBetriebAm !== null,
    }));
    return { kassen, alles, ...(await listeBelege({ ...data, nurOffenerTag: !alles })) };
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
  .handler(async ({ data, context }) => kurzbeleg((await storniere(bediener(context.user), data)).vorgangId));

export const bucheOffeneKassentageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(({ context }) => bucheOffene(context.user.id));

/** Bucht eine gezählte Differenz, sobald jemand Ursache und Steuer dazu nennt */
export const bucheKassendifferenzFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(differenzSchema)
  .handler(async ({ data, context }) => {
    await bucheDifferenz(bediener(context.user), data);
    return { ok: true };
  });

/** Was die Seite für das Finanzamt zeigt: Kassen, jeder Ausfall einer TSE und Geld von Kunden, das nicht über sie lief */
export const getKassenpruefung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [kassen, ausfaelle, daneben] = await Promise.all([alleKassen(), listeAusfaelle(), ladenbuch.nebenDerLadenkasse()]);
    return {
      kassen: kassen.map(({ kasse, tse }) => ({ id: kasse.id, name: kasse.name, test: tse.umgebung !== "echt" })),
      ausfaelle,
      daneben: daneben.map((d) => ({ datum: d.datum, betrag: d.betrag, text: ladenbuch.nebenDerKasseText(d) })),
    };
  });

export const bereiteKassenexportVorFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zeitraumSchema)
  .handler(({ data, context }) => bereiteExportVor(context.user.id, data));
