import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { LINK_KINDS } from "../db/openbuch/kundenportal.ts";
import { inZentrale } from "../firmen/kontext.ts";
import { env } from "../env.ts";
import { auth } from "../auth.ts";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import {
  createLink,
  loadPortalSettings,
  portalBasis,
  portalSettingsSchema,
  savePortalSettings,
  unlockLink,
  withdrawLink,
} from "../modules/kundenlinks/index.ts";
import {
  annehmen,
  auftragNachAuswahl,
  kundenlinkKarte,
  musterWiderruf,
  portalAngebot,
  portalSeite,
  rechtstextSchema,
  rechtstextStand,
  saveLegalFile,
  saveLegalText,
  vorOrtSchema,
} from "../modules/kundenportal/index.ts";
import { loadMailSettings } from "../modules/mail/index.ts";
import { getQuote } from "../modules/rechnungen/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { verlangeRecht } from "../rechte/konto.ts";
import { formDateien } from "../teil-upload.ts";

/** Öffentlich für /k/<token>: ohne das Cookie des Links für jedes Token dieselbe Antwort, ohne in der Datenbank nach ihm zu suchen */
export const getPortalSeite = createServerFn({ method: "GET" })
  .validator(z.string().max(200))
  .handler(({ data }) => portalSeite(getRequestHeaders(), data));

export const getPortalEinstellungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [settings, agb, widerruf, mail] = await Promise.all([loadPortalSettings(), rechtstextStand("agb"), rechtstextStand("widerruf"), loadMailSettings()]);
    return { settings, instanz: new URL(env().BETTER_AUTH_URL).origin, adresse: `${portalBasis(settings)}/k/`, agb, widerruf, mail: mail !== null };
  });

export const savePortalEinstellungen = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(portalSettingsSchema)
  .handler(({ data, context }) => savePortalSettings(context.user.id, data));

export const saveRechtstext = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(rechtstextSchema)
  .handler(async ({ data, context }) => {
    await saveLegalText(context.user.id, data);
    return { ok: true };
  });

export const uploadRechtstext = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const [file] = formDateien(data, "datei");
    if (!file) throw new UserError("Keine Datei ausgewählt.");
    return { kind: rechtstextSchema.shape.kind.parse(data.get("kind")), file };
  })
  .handler(async ({ data, context }) => {
    await saveLegalFile(context.user.id, data.kind, { bytes: new Uint8Array(await data.file.arrayBuffer()), filename: data.file.name });
    return { ok: true };
  });

/** Widerrufsbelehrung nach dem amtlichen Muster mit den Firmendaten, zum Prüfen und Speichern */
export const getMusterWiderruf = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.enum(["dienstleistung", "waren"]))
  .handler(async ({ data }) => musterWiderruf(data, await loadCompany()));

const linkZiel = z.object({ kind: z.enum(LINK_KINDS), id: z.uuid() });

/** Karte „Kundenlink“ am Beleg; an Rechnungen mit den Links ihrer Mahnungen */
export const getKundenlinks = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(linkZiel)
  .handler(({ data }) => kundenlinkKarte(data.kind, data.id));

export const createKundenlink = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(linkZiel)
  .handler(({ data, context }) => {
    // Wie der Versand per E-Mail: Rechnungen und Mahnungen gehen nur mit diesem Recht an den Kunden
    if (data.kind === "rechnung" || data.kind === "mahnung") verlangeRecht(context.user, "festschreiben");
    return createLink(context.user.id, data);
  });

export const withdrawKundenlink = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await withdrawLink(context.user.id, data);
    return { ok: true };
  });

export const unlockKundenlink = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await unlockLink(context.user.id, data);
    return { ok: true };
  });

/** Angebot zum Unterschreiben vor Ort */
export const getAngebotVorOrt = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data: id }) => {
    const data = await getQuote(id);
    if (!data?.quote.number) return null;
    const { quote, contact } = data;
    return {
      id,
      number: quote.number!,
      issueDate: quote.issueDate,
      language: quote.language,
      currency: quote.currency,
      decision: quote.decision,
      replacedBy: quote.replacedBy,
      kunde: quote.buyer?.name ?? "",
      ansprechpartner: quote.buyer?.ansprechpartner?.name ?? "",
      email: quote.buyer?.email || contact?.email || "",
      ort: quote.buyer?.ort ?? "",
      angebot: await portalAngebot(data),
      mail: (await loadMailSettings()) !== null,
    };
  });

export const getAuftragNachAuswahl = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), auswahl: vorOrtSchema.shape.auswahl }))
  .handler(({ data }) => auftragNachAuswahl(data.id, data.auswahl));

/** Das Gerät hält gerade der Kunde: Mit der Unterschrift endet die Sitzung des Inhabers, er meldet sich danach neu an */
export const unterschreibenVorOrt = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), annahme: vorOrtSchema }))
  .handler(async ({ data, context }) => {
    const { mail } = await annehmen(context.user.id, data.id, data.annahme, { weg: "vor_ort", link: null, ip: "", userAgent: "" });
    await inZentrale(() => auth().api.signOut({ headers: getRequestHeaders() }));
    return { mail };
  });
