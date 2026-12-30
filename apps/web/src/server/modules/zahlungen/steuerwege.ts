import { compactIban, erkenneSteuernummer, isEwrIban, isValidIban, type SteuerwegArt, STEUERWEG_ARTEN, steuerwegArten } from "@haben/core";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { steuerwege } from "../../db/openbuch/zahlungen.ts";
import { today } from "../../today.ts";
import { letzteVorauszahlungen } from "../bank/index.ts";
import { type Company, loadCompany } from "../stammdaten/index.ts";
import { ibanSeitBeiWechsel } from "./iban-wechsel.ts";

/* Zahlungsweg je Steuer: ohne Eintrag zieht das Finanzamt bzw. die Gemeinde per Lastschrift ein */

const cents = z.int().min(0).max(99_999_999_999).default(0);

export const steuerwegSchema = z
  .object({
    steuer: z.enum(STEUERWEG_ARTEN),
    ueberweisung: z.boolean(),
    ab: z.iso.date("Datum fehlt"),
    empfaenger: z.string().trim().max(70, "Empfänger: höchstens 70 Zeichen").default(""),
    iban: z.string().trim().max(60).default("").transform(compactIban),
    kennung: z.string().trim().max(40, "Höchstens 40 Zeichen").default(""),
    betrag: cents,
    soli: cents,
    kist: cents,
  })
  .refine((w) => !w.ueberweisung || w.empfaenger !== "", { message: "Empfänger fehlt", path: ["empfaenger"] })
  .refine((w) => !w.ueberweisung || (isValidIban(w.iban) && isEwrIban(w.iban)), { message: "Die IBAN stimmt nicht (Prüfziffer oder Länge).", path: ["iban"] })
  .refine((w) => !w.ueberweisung || w.kennung !== "", { message: "Ohne Steuernummer ordnet niemand die Zahlung zu", path: ["kennung"] });

/** Zahlungsweg zu einem Schlüssel wie „ust:<Voranmeldung>“ oder „svz:2027“; die Sondervorauszahlung gehört zur Umsatzsteuer */
export function steuerwegArt(schluessel: string): SteuerwegArt {
  const art = schluessel.split(":")[0]!;
  return art === "svz" ? "ust" : (art as SteuerwegArt);
}

export type Steuerweg = typeof steuerwege.$inferSelect;

/** Steuern, die überwiesen werden */
export async function ueberwieseneSteuern(rechtsform: Company["rechtsform"]): Promise<Map<SteuerwegArt, Steuerweg>> {
  const rows = await db
    .select()
    .from(steuerwege)
    .where(and(eq(steuerwege.ueberweisung, true), inArray(steuerwege.steuer, steuerwegArten(rechtsform))));
  return new Map(rows.map((r) => [r.steuer, r]));
}

/** Alle Steuern der Firma mit ihrem Zahlungsweg und einer Vorgabe für das Formular, solange nichts gespeichert ist */
export async function steuerwegeListe(now = new Date()) {
  const company = await loadCompany();
  const [rows, zahlungen] = await Promise.all([db.select().from(steuerwege), letzteVorauszahlungen(today(now))]);
  const zuletzt = (art: string) => zahlungen.find((z) => z.art === art)?.betrag ?? 0;
  const nummer = erkenneSteuernummer(company.steuernummer, company.bundesland);
  const finanzamt = nummer.fehler === undefined ? nummer.finanzamt : "";
  const amt = rows.find((r) => r.steuer !== "gewst" && r.iban !== "");
  return steuerwegArten(company.rechtsform).map((steuer) => {
    const gespeichert = rows.find((r) => r.steuer === steuer);
    const gemeinde = steuer === "gewst";
    return {
      steuer,
      ueberweisung: gespeichert?.ueberweisung ?? false,
      ab: gespeichert?.ab ?? today(now),
      empfaenger: gespeichert?.empfaenger || (gemeinde ? "" : (amt?.empfaenger ?? finanzamt)),
      iban: gespeichert?.iban || (gemeinde ? "" : (amt?.iban ?? "")),
      kennung: gespeichert?.kennung || (gemeinde ? "" : company.steuernummer),
      betrag: gespeichert?.betrag ?? zuletzt(steuer),
      soli: gespeichert?.soli ?? (gemeinde ? 0 : zuletzt("soli")),
      kist: gespeichert?.kist ?? (steuer === "est" ? zuletzt("kist") : 0),
    };
  });
}

export type SteuerwegZeile = Awaited<ReturnType<typeof steuerwegeListe>>[number];

export async function steuerwegSpeichern(actor: string, eingabe: z.output<typeof steuerwegSchema>): Promise<void> {
  const { steuer, ...weg } = eingabe;
  await withActor(actor, (tx) =>
    tx
      .insert(steuerwege)
      .values({ steuer, ...weg, updatedBy: actor })
      .onConflictDoUpdate({
        target: steuerwege.steuer,
        set: { ...weg, ibanSeit: ibanSeitBeiWechsel(steuerwege.iban, steuerwege.ibanSeit, weg.iban), updatedBy: actor, updatedAt: new Date() },
      }),
  );
}
