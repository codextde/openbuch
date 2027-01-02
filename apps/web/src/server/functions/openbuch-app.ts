import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { qrSvg } from "@haben/dokumente";
import { geraetAus, VERBINDEN_PFAD } from "../../openbuch/app/vertrag.ts";
import { appErlaubt, appRechte, erlaubeApp, geraeteDerFirma, geraeteDerPerson, trenneGeraet } from "../app-geraete.ts";
import { UserError } from "../errors.ts";
import { aktuelleFirma, alleFirmen, inFirma } from "../firmen/kontext.ts";
import { meineGeraete } from "../modules/app/index.ts";
import { baseUrl, darfVerbinden, entscheideAppAnfrage, pruefeAppAnfrage } from "../modules/mcp/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { authMiddleware } from "../middleware.ts";
import { sitzungsId } from "../sitzungs-id.ts";

/* OpenBuch-App: Zustimmung beim Verbinden, Schalter des Inhabers, Geräte ansehen und trennen (docs/app.md) */

const anfrageSchema = z.object({
  response_type: z.string().max(50).optional(),
  client_id: z.string().max(200).optional(),
  redirect_uri: z.string().max(500).optional(),
  state: z.string().max(2000).optional(),
  scope: z.string().max(500).optional(),
  code_challenge: z.string().max(200).optional(),
  code_challenge_method: z.string().max(20).optional(),
  geraet: z.string().max(500).optional(),
});

/** Zustimmungsseite: welches Gerät fragt, wohin es verbunden wird und was mit diesem Zugang darin geht */
export const getAppAnfrage = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(anfrageSchema)
  .handler(async ({ data: { geraet, ...params }, context: { user } }) => {
    const check = await pruefeAppAnfrage(params);
    if (check.kind !== "ok") return { kind: check.kind, text: check.kind === "fehler" ? check.message : check.url };
    return {
      kind: "ok" as const,
      geraet: geraetAus(geraet),
      firma: (await loadCompany()).name,
      person: user.name,
      rechte: appRechte(user),
      bereit: darfVerbinden(user),
      inApp: user.inApp === true,
    };
  });

export const entscheideAppFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(anfrageSchema.extend({ zulassen: z.boolean() }))
  .handler(async ({ data: { geraet, zulassen, ...params }, context: { user } }) => ({
    url: await entscheideAppAnfrage(params, geraetAus(geraet), { ...user, sitzung: await sitzungsId() }, zulassen),
  }));

/** Öffentlich: die Seite hinter dem QR-Code. Sie nennt nur die Adresse, unter der sie ohnehin aufgerufen wurde */
export const getAppSeite = createServerFn({ method: "GET" }).handler(async () => ({ adresse: baseUrl(), erlaubt: await appErlaubt() }));

/** „Am Handy“: Adresse zum Verbinden und die eigenen Geräte */
export const getAppKarte = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context: { user } }) => {
    const erlaubt = await appErlaubt();
    const adresse = baseUrl();
    return {
      erlaubt,
      darfErlauben: user.konto === "inhaber",
      adresse,
      qr: erlaubt ? qrSvg(adresse + VERBINDEN_PFAD) : null,
      rechte: appRechte(user),
      geraete: await meineGeraete(user.id),
    };
  });

export const erlaubeAppFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ erlaubt: z.boolean() }))
  .handler(async ({ data, context }) => {
    await erlaubeApp(context.user.id, data.erlaubt);
    return { ok: true };
  });

/** Trennt ein eigenes Gerät, auch das in einer anderen Firma; ein Inhaber jedes seiner Firma */
export const trenneGeraetFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data: { id }, context: { user } }) => {
    const eigenes = (await geraeteDerPerson(user.id)).find((geraet) => geraet.id === id);
    const inDerFirma = !eigenes && user.konto === "inhaber" && (await geraeteDerFirma()).some((geraet) => geraet.id === id);
    if (!eigenes && !inDerFirma) throw new UserError("Dieses Gerät ist schon getrennt.");
    const firma = eigenes ? alleFirmen().find(({ nr }) => nr === eigenes.firma) : aktuelleFirma();
    await inFirma(firma ?? aktuelleFirma(), () => trenneGeraet(user.id, id));
    return { ok: true };
  });
