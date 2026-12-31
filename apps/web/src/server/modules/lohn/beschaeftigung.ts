import { addDays, zeitmonatsende } from "@haben/core";
import { angabenVon, grundlohnsatzVon, ladeLohnarten, offenerVorschuss, stundensatzVon } from "./bezuege.ts";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { elstamErgebnisse, elstamSendungen } from "../../db/openbuch/lohn-steuer.ts";
import { personalakte } from "../../db/openbuch/personalakte.ts";
import { anlaesseNachStammdaten } from "./abwesenheit-anlaesse.ts";
import { getEmployee, letzteFestgeschriebene, LohnError, pruefeAustritt, saveEmployee } from "./employees.ts";
import { fruehereKurzfristige, nachElstam } from "./sonderfaelle.ts";
import { imLaufendenMonat, ladeLohndaten, loescheFassung, personAngabenSchema, speichereAngaben, werteVon } from "./lohndaten.ts";
import { verrechnenAb } from "./korrektur.ts";
import { offeneKorrekturen } from "./korrektur-offen.ts";
import { pfaendungenDerPerson } from "./pfaendungen.ts";
import { ladeVortraege } from "./vortraege.ts";

/*
 * Ablauf einer Beschäftigung neben dem Formular: beenden, dieselbe Person wieder einstellen, einen irrtümlich angelegten
 * Mitarbeiter löschen und die Fassungen der Lohndaten (lohndaten.ts) zeigen.
 */

/** Hat nie eine Abrechnung oder Meldung gegeben? Nur dann lässt sich der Mitarbeiter löschen (§ 41 Abs. 1 Satz 9 EStG) */
async function loeschbar(q: typeof db | Tx, id: string): Promise<boolean> {
  const [r] = await q.execute<{ belegt: boolean }>(sql`select
    exists (select from ${schema.payslips} where employee_id = ${id})
    or exists (select from ${schema.svPortalFilings} where employee_id = ${id})
    or exists (select from ${schema.lstbSubmissions} where employee_id = ${id})
    or exists (select from ${personalakte} where employee_id = ${id})
    or exists (select from ${elstamSendungen} where employee_id = ${id})
    or exists (select from ${elstamErgebnisse} where employee_id = ${id})
    or exists (select from openbuch_fahrzeugfahrer where fahrer_id = ${id}) as belegt`);
  return r?.belegt === false;
}

/** Mitarbeiter für seine Seite: Stand des laufenden Monats, Angaben zur Person, Fassungen und was der Kopf anbietet */
export async function mitarbeiterSeite(id: string) {
  const e = await getEmployee(id);
  if (!e) return null;
  const daten = await ladeLohndaten(db, [id]);
  const letzte = await letzteFestgeschriebene(db, id);
  const pfaendungen = await pfaendungenDerPerson(db, id);
  return {
    ...e,
    lohnwerte: werteVon(e),
    nachElstam: nachElstam(e),
    kurzfristigVorher: e.gruppe === "kurzfristig" ? await fruehereKurzfristige(db, e) : [],
    angaben: daten.angaben(id),
    fassungen: daten.fassungen(id).map(({ id: fassung, gueltigAb, werte }) => ({ id: fassung, gueltigAb, werte })),
    letzteAbrechnung: letzte && `${letzte.year}-${String(letzte.month).padStart(2, "0")}`,
    loeschbar: await loeschbar(db, id),
    bezuege: await angabenVon(db, [id]),
    arten: await ladeLohnarten(db),
    stundensatz: stundensatzVon(e),
    grundlohnsatz: grundlohnsatzVon(e),
    vorschuss: await offenerVorschuss(db, id, 9999, 12),
    /** Unterschiede aus Korrekturen, die noch kein Lohn verrechnet hat */
    korrekturen: (await offeneKorrekturen(db, id, 9999, 12)).reduce((summe, k) => summe + k.offen, 0),
    /** Nach dem Austritt ist auch der letzte Monat abgerechnet: Es kommt kein Lohn mehr, der etwas verrechnen könnte */
    ohneLohn: (await verrechnenAb(db, id)) === null,
    vortraege: await ladeVortraege(db, [id]),
    pfaendungen,
    gepfaendet: pfaendungen.length > 0,
  };
}

export const beendenSchema = z.object({
  id: z.uuid(),
  austritt: z.iso.date("Wähle den letzten Tag der Beschäftigung"),
  grund: z.string().trim().max(200).default(""),
});

async function beende(tx: Tx, input: z.input<typeof beendenSchema>): Promise<void> {
  const { id, austritt, grund } = beendenSchema.parse(input);
  const [e] = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("update");
  if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
  if (austritt < e.eintritt) throw new LohnError("Der Austritt liegt vor dem Eintritt.");
  await pruefeAustritt(tx, id, austritt);
  await tx.update(schema.employees).set({ austritt, updatedAt: new Date() }).where(eq(schema.employees.id, id));
  const angaben = (await ladeLohndaten(tx, [id])).angaben(id) ?? personAngabenSchema.parse({});
  await speichereAngaben(tx, id, { ...angaben, austrittsgrund: grund });
  await anlaesseNachStammdaten(tx, e);
}

/** Trägt das Ende einer oder mehrerer Beschäftigungen ein, alle oder keine */
export async function beendeBeschaeftigung(actor: string, ...enden: z.input<typeof beendenSchema>[]): Promise<void> {
  await withActor(actor, async (tx) => {
    for (const ende of enden) await beende(tx, ende);
  });
}

export const wiedereinstellenSchema = z.object({ id: z.uuid(), eintritt: z.iso.date("Wähle den Tag des Eintritts") });

/**
 * Neue Beschäftigung derselben Person: eigene Personalnummer, eigenes Lohnkonto, die Stammdaten vom Ende der früheren. Die
 * frühere bleibt, wie sie ist. Gibt die id der neuen zurück.
 */
export async function wiedereinstellen(actor: string, input: z.input<typeof wiedereinstellenSchema>): Promise<string> {
  const { id, eintritt } = wiedereinstellenSchema.parse(input);
  const e = await getEmployee(id);
  if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
  if (!e.austritt) throw new LohnError("Die Beschäftigung läuft noch.");
  if (eintritt <= e.austritt) throw new LohnError("Der neue Eintritt liegt nicht nach dem Austritt.");
  const angaben = (await ladeLohndaten(db, [id])).angaben(id);
  // Nach zwei Monaten ist es eine neue Beschäftigung: Die Befreiung von der Rentenversicherung braucht einen neuen Antrag
  // (§ 6 Abs. 5 SGB VI, Geringfügigkeits-Richtlinien 2026, B 2.2.4.1)
  const neuerAntrag = eintritt > zeitmonatsende(addDays(e.austritt, 1), 2);
  return saveEmployee(
    actor,
    null,
    { ...e, eintritt, austritt: null, ...(neuerAntrag ? { rvBefreit: false } : {}) },
    { angaben: { ...angaben, austrittsgrund: "", vorherigeBeschaeftigungId: id, ...(neuerAntrag ? { rvAntragAm: null, rvAufhebungAm: null } : {}) } },
  );
}

export async function loescheMitarbeiter(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [e] = await tx.select({ id: schema.employees.id }).from(schema.employees).where(eq(schema.employees.id, id)).for("update");
    if (!e) return;
    if (!(await loeschbar(tx, id)))
      throw new LohnError(
        "Zu dem Mitarbeiter gibt es Abrechnungen, Meldungen, einen Firmenwagen oder Dokumente in der Personalakte; er bleibt erhalten. Trag stattdessen das Ende der Beschäftigung ein.",
      );
    await tx.delete(schema.employees).where(eq(schema.employees.id, id));
  });
}

export const fassungLoeschenSchema = z.object({ id: z.uuid(), fassungId: z.uuid() });

/** Nimmt eine eingetragene Änderung zurück; ab ihrem Beginn gilt wieder die Fassung davor */
export async function loescheLohndaten(actor: string, input: z.input<typeof fassungLoeschenSchema>): Promise<void> {
  const { id, fassungId } = fassungLoeschenSchema.parse(input);
  await withActor(actor, async (tx) => {
    const rows = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("update");
    if (rows.length === 0) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    if (!(await loescheFassung(tx, id, fassungId))) throw new LohnError("Die Daten seit dem Eintritt lassen sich nur ändern, nicht löschen.");
    const [heute] = await imLaufendenMonat(tx, rows);
    await tx.update(schema.employees).set({ art: heute!.art, monatsgehalt: heute!.monatsgehalt, updatedAt: new Date() }).where(eq(schema.employees.id, id));
  });
}
