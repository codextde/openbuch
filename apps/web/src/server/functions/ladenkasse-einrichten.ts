import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { loadPortalSettings } from "../modules/kundenlinks/index.ts";
import {
  aendereKasse,
  aendereTseZugang,
  alleKassen,
  alleTse,
  ausserBetriebSchema,
  einrichtungsProblem,
  epsonAnlegenSchema,
  epsonGeraetSchema,
  fiskalyZugangSchema,
  geheimzahlen,
  geraetDerKasse,
  kasseAendernSchema,
  kasseAnlegenSchema,
  artikelOhneNullsteuer,
  kassenArtikel,
  legeEpsonTseAn,
  legeFiskalyTseAn,
  legeKasseAn,
  letzteSicherung,
  merkeMitteilung,
  mitgeteiltSchema,
  mitteilungsDaten,
  merkeAusfallGesehen,
  nimmAusserBetrieb,
  pruefeFiskalyZugang,
  pukNotiert,
  richteTseEin,
  setzeTasten,
  sichereTse,
  sucheEpsonTse,
  tseAnlegenSchema,
  tseWechselSchema,
  tseZugangSchema,
  verwirfTse,
  wechsleTse,
} from "../modules/ladenkasse/index.ts";
import { detailId } from "./schemas.ts";

/* Ladenkasse einrichten und beim Finanzamt melden; nur der Inhaber */

export const getKassenEinrichtung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [tsen, kassen, problem, artikel, ohneNullsteuer, portal] = await Promise.all([
      alleTse(),
      alleKassen(),
      einrichtungsProblem(),
      kassenArtikel(),
      artikelOhneNullsteuer(),
      loadPortalSettings(),
    ]);
    return {
      problem,
      artikel,
      ohneNullsteuer,
      belegLinks: portal.active,
      tsen: await Promise.all(
        tsen.map(async (tse) => {
          const gesichert = await letzteSicherung(tse.id);
          return {
            id: tse.id,
            art: tse.art,
            name: tse.name,
            umgebung: tse.umgebung,
            stand: tse.stand,
            seriennummer: tse.seriennummer,
            bsiId: tse.bsiId,
            /** Adresse im eigenen Netz; bei fiskaly null */
            drucker: "host" in tse.angaben ? tse.angaben : null,
            zertifikatBis: tse.zertifikatBis,
            gesichertAm: gesichert?.createdAt ?? null,
            /** Steht nur da, bis der Inhaber sie notiert hat */
            geheim: geheimzahlen(tse),
          };
        }),
      ),
      kassen: await Promise.all(
        kassen.map(async ({ kasse, tse }) => ({
          ...kasse,
          tse: tse.name,
          test: tse.umgebung !== "echt",
          kartengeraet: (await geraetDerKasse(kasse.id))?.name ?? null,
        })),
      ),
    };
  });

export const pruefeFiskalyFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(fiskalyZugangSchema)
  .handler(({ data }) => pruefeFiskalyZugang(data));

export const legeFiskalyTseAnFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(tseAnlegenSchema)
  .handler(({ data, context }) => legeFiskalyTseAn(context.user.id, data));

/** Sieht nach, welche TSE im Drucker steckt */
export const sucheEpsonTseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(epsonGeraetSchema)
  .handler(({ data }) => sucheEpsonTse(data));

export const legeEpsonTseAnFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(epsonAnlegenSchema)
  .handler(({ data, context }) => legeEpsonTseAn(context.user.id, data));

export const richteTseEinFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    await richteTseEin(context.user.id, data);
    return { ok: true };
  });

export const pukNotiertFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    await pukNotiert(context.user.id, data);
    return { ok: true };
  });

export const verwirfTseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    await verwirfTse(context.user.id, data);
    return { ok: true };
  });

export const sichereTseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), adminPin: z.string().trim().max(10).default("") }))
  .handler(async ({ data, context }) => ({ neu: await sichereTse(context.user.id, data.id, data.adminPin) }));

export const legeKasseAnFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kasseAnlegenSchema)
  .handler(({ data, context }) => legeKasseAn(context.user.id, data));

export const aendereKasseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kasseAendernSchema)
  .handler(async ({ data, context }) => {
    await aendereKasse(context.user.id, data);
    return { ok: true };
  });

export const wechsleTseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(tseWechselSchema)
  .handler(async ({ data, context }) => {
    await wechsleTse(context.user.id, data);
    return { ok: true };
  });

/** Neuer API-Key oder neue Adresse derselben TSE; sie muss damit erst signieren */
export const aendereTseZugangFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(tseZugangSchema)
  .handler(async ({ data, context }) => {
    await aendereTseZugang(context.user.id, data);
    return { ok: true };
  });

export const nimmKasseAusserBetriebFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ausserBetriebSchema)
  .handler(async ({ data, context }) => {
    await nimmAusserBetrieb(context.user.id, data);
    return { ok: true };
  });

export const setzeKassentastenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.array(z.uuid()).max(200, "Höchstens 200 Tasten."))
  .handler(async ({ data, context }) => {
    await setzeTasten(context.user.id, data);
    return { ok: true };
  });

export const merkeAusfallGesehenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.array(z.uuid()).max(1_000))
  .handler(async ({ data, context }) => {
    await merkeAusfallGesehen(context.user.id, data);
    return { ok: true };
  });

export const getKassenmitteilung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => mitteilungsDaten());

export const merkeKassenmitteilungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mitgeteiltSchema)
  .handler(async ({ data, context }) => {
    await merkeMitteilung(context.user.id, data);
    return { ok: true };
  });
