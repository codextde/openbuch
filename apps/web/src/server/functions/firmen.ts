import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { firmenAngabenSchema, kennungAus, naechsteFarbe } from "../../openbuch/firmen/angaben.ts";
import { UserError } from "../errors.ts";
import { neuesPasswortVorher, passwortVorherNoetig } from "../firmen/eigener-zugang.ts";
import { HAUPTFIRMA, inFirma, mehrereFirmen, pfadZu } from "../firmen/kontext.ts";
import { alleEintraege } from "../firmen/verzeichnis.ts";
import { darfFirmenVerwalten, einladungEinloesen, firmaDerEinladung, firmenVon, offeneFirmen } from "../firmen/zugang.ts";
import { firmenMiddleware } from "../middleware.ts";
import { firmaArchivieren, firmaBestellen, firmaWiederholen, firmenSeite, firmenVerwaltung, neuStarten } from "../modules/firmen/index.ts";
import { systemversand } from "../modules/konto/index.ts";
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
    const seite = await firmenSeite(id);
    return { name, mehrere: mehrereFirmen(), ...seite, sso: ssoOnly(), systemversand: systemversand(), heute: today() };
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
      passwortVorher: await passwortVorherNoetig(context.person.id),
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

/** Link für das neue, eigene Passwort, das vor einer weiteren Firma nötig ist */
export const startOwnPassword = createServerFn({ method: "POST" })
  .middleware([firmenMiddleware])
  .handler(async ({ context }) => {
    await verlangeVerwaltung(context.person.id);
    const link = await neuesPasswortVorher(context.person.id);
    return { url: link ? `/passwort-neu/${link}` : "/firmen/neu" };
  });

/** Einladung mit dem Zugang annehmen, mit dem man schon angemeldet ist; die Antwort nennt die Adresse der Firma oder den Schritt davor */
export const joinFirma = createServerFn({ method: "POST" })
  .middleware([firmenMiddleware])
  .validator(z.string().min(1).max(200))
  .handler(async ({ data, context }) => {
    if (!mehrereFirmen()) throw new UserError("Diese Einladung legt einen neuen Zugang an. Melde dich dafür ab.");
    const ungueltig = "Diese Einladung gilt nicht mehr. Bitte einen Inhaber um eine neue.";
    // Erst die Einladung, dann der Link für ein neues Passwort: Ihn gibt es nur für den, der wirklich in eine weitere Firma darf
    const neue = await firmaDerEinladung(data);
    if (!neue) throw new UserError(ungueltig);
    const schonDort = (await firmenVon(context.person.id)).some(({ nr }) => nr === neue.nr);
    const passwortLink = schonDort ? null : await neuesPasswortVorher(context.person.id);
    if (passwortLink) return { url: null, passwortNeu: `/passwort-neu/${passwortLink}` };
    const firma = await einladungEinloesen(data, context.person);
    if (!firma) throw new UserError(ungueltig);
    return { url: `${pfadZu(firma)}/` };
  });
