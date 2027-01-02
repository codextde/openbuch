import { type Cents, inCents, isEinzelunternehmen, KASSEN_BEWEGUNG_KEYS, KASSEN_BEWEGUNGEN, kassenBewegungen } from "@haben/core";
import { z } from "zod";
import type { Tx } from "../../../db/index.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { today } from "../../../today.ts";
import { ladenbuch } from "../../bank/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { LadenkasseError } from "../fehler.ts";
import { schliesseVortag } from "./abschluss.ts";
import { bucheRechnungsbon, freiesKassenbuch } from "./buchen.ts";
import { type Einzelvorgang, fuehreAus } from "./einzelvorgang.ts";
import { type Bediener, ladeVorgang } from "./lesen.ts";

/* Geld ohne Verkauf und die Barzahlung einer Rechnung. Beides ist ein Beleg der Kasse und wird signiert */

const betrag = inCents(z.number().int().min(1, "Betrag fehlt").max(100_000_000, "Höchstens 1.000.000 €."));

export const bewegungSchema = z.object({
  id: z.uuid(),
  kasseId: z.uuid(),
  art: z.enum(KASSEN_BEWEGUNG_KEYS),
  betrag,
  notiz: z.string().trim().max(200).default(""),
  /** Der Kassierer weiß, dass das Wechselgeld noch nicht im Kassenbuch steht */
  trotzdem: z.boolean().default(false),
});

/** Kommt mehr Wechselgeld „aus dem Kassenbuch“, als dort steht, ist später der Abschluss nicht buchbar */
async function pruefeKassenbuch(tx: Tx, betragAus: Cents, heute: string): Promise<void> {
  if (betragAus <= (await freiesKassenbuch(tx, heute))) return;
  throw new LadenkasseError(
    "So viel Bargeld steht nicht im Kassenbuch. Trag es dort zuerst ein, etwa als Privateinlage oder Abhebung, sonst lässt sich der Abschluss später nicht buchen.",
    { felder: ["trotzdem"] },
  );
}

export async function bewege(bediener: Bediener, input: z.input<typeof bewegungSchema>, jetzt = new Date()): Promise<{ vorgangId: string }> {
  const { id, kasseId, art, betrag: cents, notiz, trotzdem } = bewegungSchema.parse(input);
  await schliesseVortag(kasseId, jetzt);
  const { label, gvTyp, vorzeichen } = KASSEN_BEWEGUNGEN[art];
  const vorbereite = async (tx: Tx): Promise<Omit<Einzelvorgang, "id">> => {
    const { rechtsform } = await loadCompany(tx);
    if (!kassenBewegungen(isEinzelunternehmen(rechtsform)).includes(art))
      throw new LadenkasseError(
        "Privates Geld gehört bei einer Gesellschaft zu einem Gesellschafter. Trag es im Kassenbuch ein und hol es von dort in die Kasse.",
      );
    if (art === "aus_kassenbuch" && !trotzdem) await pruefeKassenbuch(tx, cents, today(jetzt));
    const bar = vorzeichen * cents;
    return {
      art: "bewegung",
      notiz,
      positionen: [{ text: label, gvName: label, gvTyp, menge: 1000, einzelpreis: bar, betrag: bar, steuer: "nicht_steuerbar" }],
      zahlung: { art: "Bar", name: "Bar", betrag: bar },
    };
  };
  return fuehreAus(bediener, kasseId, id, { art: "bewegung", text: label, summe: vorzeichen * cents, notiz }, vorbereite, jetzt);
}

export const rechnungSchema = z.object({
  id: z.uuid(),
  kasseId: z.uuid(),
  invoiceId: z.uuid(),
  betrag,
  /** Stornorechnung oder Korrektur: Der Betrag geht an den Kunden zurück */
  auszahlen: z.boolean().default(false),
});

/**
 * Kassiert eine Rechnung oder einen Teil davon bar und bucht die Zahlung; zu einer Stornorechnung zahlt sie das Geld zurück.
 * Verkauft wird dabei nichts, die Rechnung gibt es schon
 */
export async function kassiereRechnung(bediener: Bediener, input: z.input<typeof rechnungSchema>, jetzt = new Date()): Promise<{ vorgangId: string }> {
  const { id, kasseId, invoiceId, betrag: cents, auszahlen } = rechnungSchema.parse(input);
  await schliesseVortag(kasseId, jetzt);
  const vorbereite = async (tx: Tx): Promise<Omit<Einzelvorgang, "id">> => {
    const teileAuf = auszahlen ? ladenbuch.erstattungAnDerKasse : ladenbuch.rechnungAnDerKasse;
    const { nummer, kunde, anteile } = await teileAuf(tx, invoiceId, cents, today(jetzt));
    const text = `Rechnung ${nummer}`;
    return {
      art: "rechnung",
      rechnungId: invoiceId,
      notiz: [nummer, kunde].filter(Boolean).join(" · "),
      positionen: anteile.map((a) => ({
        text,
        gvName: "",
        gvTyp: auszahlen ? "Auszahlung" : "Forderungsaufloesung",
        menge: 1000,
        einzelpreis: a.betrag,
        ...a,
      })),
      zahlung: { art: "Bar", name: "Bar", betrag: auszahlen ? -cents : cents },
    };
  };
  const inhalt = { art: "rechnung", rechnungId: invoiceId, summe: auszahlen ? -cents : cents } as const;
  const ergebnis = await fuehreAus(bediener, kasseId, id, inhalt, vorbereite, jetzt);
  await bucheRechnungsbon(bediener.id, id, jetzt).catch(async (error: unknown) => {
    const vorgang = await ladeVorgang(id);
    throw new LadenkasseError(
      `Beleg ${vorgang!.nummer} ist fertig, steht aber noch nicht im Kassenbuch: ${fehlertext(error)} Stimmt der Beleg nicht, storniere ihn.`,
    );
  });
  return ergebnis;
}
