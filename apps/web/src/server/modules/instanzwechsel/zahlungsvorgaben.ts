import { mahnplanSchema, PRICE_MODES, zahlungsbedingungSchema } from "@haben/core";
import { asc, eq, getTableColumns } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../../db/index.ts";
import { companyDefaults, paymentTerms } from "../../db/openbuch/zahlungsbedingungen.ts";
import { geprueft } from "../../errors.ts";
import { setzeKorrekturFormat } from "../rechnungen/index.ts";
import {
  alleKontaktVorgaben,
  firmenMahnplan,
  firmenPreisart,
  kontaktVorgabenSchema,
  korrekturFormat,
  kundenMahnplaene,
  setzeFirmenMahnplan,
  setzeKontaktVorgaben,
  setzeKundenMahnplan,
} from "../stammdaten/index.ts";

/* Zahlungsbedingungen, Preisart, Mahnpläne, der eigene Nummernkreis der Stornos (ohne Zähler, wie die der Rechnungen) und die Vorgaben am Kunden beim Umzug; die ids bleiben, auch die der Kontakte */

const bedingungSchema = z.object({ id: z.uuid(), isDefault: z.boolean(), archivedAt: z.coerce.date().nullable() }).and(zahlungsbedingungSchema);
const kontaktSchema = kontaktVorgabenSchema.extend({ id: z.uuid() });
const kundenplanSchema = z.object({ id: z.uuid(), mahnplan: mahnplanSchema });

export async function zahlungsvorgabenLesen(tx: Tx) {
  const { createdAt: _angelegt, updatedAt: _geaendert, ...spalten } = getTableColumns(paymentTerms);
  return {
    preisart: await firmenPreisart(tx),
    zahlungsbedingungen: await tx.select(spalten).from(paymentTerms).orderBy(asc(paymentTerms.name), asc(paymentTerms.id)),
    kontaktvorgaben: [...(await alleKontaktVorgaben(tx))].map(([id, vorgaben]) => ({ id, ...vorgaben })).sort((a, b) => a.id.localeCompare(b.id)),
    mahnplan: await firmenMahnplan(tx),
    korrekturformat: await korrekturFormat(tx),
    kundenmahnplaene: [...(await kundenMahnplaene(tx))].map(([id, mahnplan]) => ({ id, mahnplan })).sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/** Nach Firmendaten und Kontakten: Deren Zahlungsziel und Skonto müssen die der Bedingung sein, sonst löst die Datenbank sie */
export async function zahlungsvorgabenUebernehmen(
  tx: Tx,
  datei: {
    preisart?: unknown;
    zahlungsbedingungen: unknown[];
    kontaktvorgaben: unknown[];
    mahnplan?: unknown;
    korrekturformat?: unknown;
    kundenmahnplaene: unknown[];
  },
  datum: string,
): Promise<void> {
  if (datei.preisart !== undefined) {
    const priceMode = geprueft(z.enum(PRICE_MODES), datei.preisart, "Preisart");
    await tx.update(companyDefaults).set({ priceMode }).where(eq(companyDefaults.id, 1));
  }
  const bedingungen = datei.zahlungsbedingungen.map((zeile) => geprueft(bedingungSchema, zeile, "Zahlungsbedingung"));
  if (bedingungen.length > 0) await tx.insert(paymentTerms).values(bedingungen);
  for (const zeile of datei.kontaktvorgaben) {
    const { id, ...vorgaben } = geprueft(kontaktSchema, zeile, "Vorgaben am Kontakt");
    await setzeKontaktVorgaben(tx, id, vorgaben);
  }
  if (datei.mahnplan) await setzeFirmenMahnplan(tx, geprueft(mahnplanSchema, datei.mahnplan, "Mahnplan"));
  if (datei.korrekturformat) await setzeKorrekturFormat(tx, geprueft(z.string().max(100), datei.korrekturformat, "Nummern der Stornos"), datum);
  for (const zeile of datei.kundenmahnplaene) {
    const { id, mahnplan } = geprueft(kundenplanSchema, zeile, "Mahnplan am Kontakt");
    await setzeKundenMahnplan(tx, id, mahnplan);
  }
}
