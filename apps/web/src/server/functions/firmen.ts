import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { firmenAngabenSchema, kennungAus, naechsteFarbe } from "../../openbuch/firmen/angaben.ts";
import { UserError } from "../errors.ts";
import { neuesPasswortVorher } from "../firmen/eigener-zugang.ts";
import { HAUPTFIRMA, inFirma, mehrereFirmen, pfadZu } from "../firmen/kontext.ts";
import { alleEintraege } from "../firmen/verzeichnis.ts";
import { darfFirmenVerwalten, einladungEinloesen, offeneFirmen } from "../firmen/zugang.ts";
import { firmenMiddleware } from "../middleware.ts";
import { firmaArchivieren, firmaBestellen, firmaWiederholen, firmenUeberblick, firmenVerwaltung, neuStarten } from "../modules/firmen/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { ssoOnly } from "../sso-policy.ts";
import { today } from "../today.ts";

/*
 * Seiten ohne Firma: „Alle Firmen“, neue Firma, Einladung mit bestehendem Zugang. Die Middleware prüft nur die Anmeldung; jede
 * Funktion fragt in den Datenbanken der Firmen, was die Person dort darf.
 */

async function verlangeVerwaltung(userId: string): Promise<void> {
  if (!(await darfFirmenVerwalten(userId))) throw new UserError("Firmen verwaltet nur ein Inhaber der ersten Firma.");
}

export const getFirmen = createServerFn({ method: "GET" })
  .middleware([firmenMiddleware])
  .handler(async ({ context }) => {
    const { id, name } = context.person;
    const [firmen, darfVerwalten] = await Promise.all([firmenUeberblick(id), darfFirmenVerwalten(id)]);
    return { name, mehrere: mehrereFirmen(), firmen, verwaltung: darfVerwalten ? await firmenVerwaltung() : null, sso: ssoOnly(), heute: today() };
  });

/** Nur der Stand der Aufträge, für das Nachfragen, solange eine Firma entsteht */
export const getFirmenStand = createServerFn({ method: "GET" })
  .middleware([firmenMiddleware])
  .handler(async ({ context }) => {
    await verlangeVerwaltung(context.person.id);
    return firmenVerwaltung();
  });

/** Vorgaben für „Neue Firma“: die Firmen, aus denen man etwas übernehmen kann, und eine freie Farbe */
export const getNeueFirma = createServerFn({ method: "GET" })
  .middleware([firmenMiddleware])
  .handler(async ({ context }) => {
    await verlangeVerwaltung(context.person.id);
    const erste = await inFirma(HAUPTFIRMA, loadCompany);
    const vorlagen = mehrereFirmen()
      ? (await offeneFirmen(context.person.id)).filter(({ role }) => role === "inhaber").map(({ nr, name }) => ({ nr, name }))
      : [{ nr: HAUPTFIRMA.nr, name: erste.name || "Diese Firma" }];
    const eintraege = await alleEintraege();
    return {
      mehrere: mehrereFirmen(),
      sso: ssoOnly(),
      vorlagen,
      farbe: naechsteFarbe([erste.navColor, ...eintraege.map(({ farbe }) => farbe)]),
      vergeben: mehrereFirmen() ? eintraege.map(({ kennung }) => kennung) : [kennungAus(erste.name)],
    };
  });

export const createFirma = createServerFn({ method: "POST" })
  .middleware([firmenMiddleware])
  .validator(firmenAngabenSchema)
  .handler(async ({ data, context }) => {
    await verlangeVerwaltung(context.person.id);
    await firmaBestellen(context.person.id, data);
    return { ok: true };
  });

const nr = z.number().int().min(1);

export const retryFirma = createServerFn({ method: "POST" })
  .middleware([firmenMiddleware])
  .validator(nr)
  .handler(async ({ data, context }) => {
    await verlangeVerwaltung(context.person.id);
    await firmaWiederholen(context.person.id, data);
    return { ok: true };
  });

export const archiveFirma = createServerFn({ method: "POST" })
  .middleware([firmenMiddleware])
  .validator(z.object({ nr, archivieren: z.boolean() }))
  .handler(async ({ data, context }) => {
    await verlangeVerwaltung(context.person.id);
    await firmaArchivieren(context.person.id, data.nr, data.archivieren);
    return { ok: true };
  });

export const restartForFirma = createServerFn({ method: "POST" })
  .middleware([firmenMiddleware])
  .handler(async ({ context }) => {
    await verlangeVerwaltung(context.person.id);
    neuStarten();
    return { ok: true };
  });

/** Einladung mit dem Zugang annehmen, mit dem man schon angemeldet ist; die Antwort nennt die Adresse der Firma oder den Schritt davor */
export const joinFirma = createServerFn({ method: "POST" })
  .middleware([firmenMiddleware])
  .validator(z.string().min(1).max(200))
  .handler(async ({ data, context }) => {
    if (!mehrereFirmen()) throw new UserError("Diese Einladung legt einen neuen Zugang an. Melde dich dafür ab.");
    const passwortLink = await neuesPasswortVorher(context.person.id);
    if (passwortLink) return { url: null, passwortNeu: `/passwort-neu/${passwortLink}` };
    const firma = await einladungEinloesen(data, context.person);
    if (!firma) throw new UserError("Diese Einladung gilt nicht mehr. Bitte einen Inhaber um eine neue.");
    return { url: `${pfadZu(firma)}/` };
  });
