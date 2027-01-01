import type { Cents, JournalKennzahl, VatPeriod } from "@haben/core";
import { inArray } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { buchungstext } from "../../rechte/sicht.ts";
import { kennzahlenJeBuchung } from "./journal-je-buchung.ts";

/** Buchung ohne Rechnung, Beleg, Bankumsatz oder Kasse dahinter, die eine Kennzahl trägt */
export interface FreieQuelle {
  type: "frei";
  entryId: string;
  date: string;
  text: string;
  base: Cents;
  tax: Cents;
}

/** Bemessungsgrundlage und Steuer je Kennzahl; ohne Steuer im Formular steht dort 0 */
const KENNZAHLEN: Record<string, { base?: JournalKennzahl; tax?: JournalKennzahl }> = {
  "81": { base: "kz81", tax: "tax81" },
  "86": { base: "kz86", tax: "tax86" },
  "87": { base: "kz87" },
  "21": { base: "kz21" },
  "60": { base: "kz60" },
  "45": { base: "kz45" },
  "48": { base: "kz48" },
  "41": { base: "kz41" },
  "43": { base: "kz43" },
  "46": { base: "kz46", tax: "kz47" },
  "84": { base: "kz84", tax: "kz85" },
  "89": { base: "kz89", tax: "tax89" },
  "93": { base: "kz93", tax: "tax93" },
  "35": { base: "kz35", tax: "kz36" },
  "95": { base: "kz95", tax: "kz98" },
  "66": { tax: "kz66" },
};

/**
 * Freie Buchungen („Buchung erfassen“) und übernommene ohne Beleg, die in den Kennzahlen eines Zeitraums stecken: Die übrigen
 * Quellen kommen aus Rechnungen, Belegen, Bank und Kasse und nennen sie nicht.
 */
export async function freieQuellen(period: VatPeriod, q: Db | Tx = db): Promise<Record<string, FreieQuelle[]>> {
  const buchungen = (await kennzahlenJeBuchung(period, q)).filter((b) => b.sourceType === "manuell" || b.sourceType === "import");
  if (buchungen.length === 0) return {};
  const e = schema.journalEntries;
  const texte = await q
    .select({ id: e.id, text: e.description })
    .from(e)
    .where(
      inArray(
        e.id,
        buchungen.map((b) => b.id),
      ),
    );
  const text = new Map(texte.map((t) => [t.id, t.text]));
  return Object.fromEntries(
    Object.entries(KENNZAHLEN).flatMap(([kz, { base, tax }]) => {
      const quellen = buchungen.flatMap((b): FreieQuelle[] => {
        const betrag = { base: base ? b.kennzahlen[base] : 0, tax: tax ? b.kennzahlen[tax] : 0 };
        return betrag.base === 0 && betrag.tax === 0 ? [] : [{ type: "frei", entryId: b.id, date: b.tag, text: buchungstext(text.get(b.id) ?? ""), ...betrag }];
      });
      return quellen.length > 0 ? [[kz, quellen]] : [];
    }),
  );
}
