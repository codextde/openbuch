import { arbeitswegFehler, inCents } from "@haben/core";
import { z } from "zod";

/** Anlage, Leasingfahrzeug oder ein betriebliches Fahrzeug des Fahrtenbuchs, das zu keinem von beiden gehört */
const fahrzeugSchema = z.object({ art: z.enum(["anlage", "leasing", "fahrtenbuch"]), id: z.uuid() });
export type FahrzeugWahl = z.infer<typeof fahrzeugSchema>;

const jahr = z.number().int().min(2000).max(2100);
const ganz = z.number().int("Nur ganze Zahlen.").min(0).max(1000);
const betrag = inCents(z.number().int().min(0).max(100_000_000_00));

export const wegeSchema = z
  .object({
    fahrzeug: fahrzeugSchema,
    jahr,
    monate: z.array(z.object({ monat: z.number().int().min(1).max(12), km: ganz, tage: ganz })).max(12),
  })
  .superRefine((e, ctx) => {
    for (const [i, m] of e.monate.entries())
      for (const [feld, message] of Object.entries(arbeitswegFehler(e.jahr, m))) ctx.addIssue({ code: "custom", message, path: ["monate", i, feld] });
    if (new Set(e.monate.map((m) => m.monat)).size !== e.monate.length) ctx.addIssue({ code: "custom", message: "Jeder Monat nur einmal.", path: ["monate"] });
  });
export type WegeEingabe = z.input<typeof wegeSchema>;

export const wegeBuchungSchema = z.object({
  fahrzeug: fahrzeugSchema,
  jahr,
  /** Gesamtkosten des Fahrzeugs im Jahr: ohne 1-%-Regel Pflicht, mit ihr nur für die Kostendeckelung */
  gesamtkosten: betrag.nullable(),
  /** Nur ohne 1-%-Regel: Kilometer der Wege und alle gefahrenen */
  km: z.object({ wege: z.number().int().min(1).max(500_000), gesamt: z.number().int().min(1).max(500_000) }).nullable(),
  /** Was der Dialog gezeigt hat; weicht es ab, bucht OpenBuch nichts */
  gezeigt: z.object({ kosten: betrag, abziehbar: betrag, entnahmeMinderung: betrag }),
});
export type WegeBuchung = z.input<typeof wegeBuchungSchema>;
