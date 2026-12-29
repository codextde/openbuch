import { and, eq, isNotNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { UEBERWEISUNG_ARTEN, ueberweisungVermerke, zahlungskonten } from "../../db/openbuch/zahlungen.ts";
import { PRIVATES_KONTO } from "../bank/index.ts";
import { ueberweisungPosten, type UeberweisungPosten } from "./posten.ts";
import { ZahlungError } from "./zahlung-error.ts";

export const erzeugtFilterSchema = z.object({
  suche: z.string().trim().max(100).optional(),
  konto: z.uuid().optional(),
  art: z.enum(UEBERWEISUNG_ARTEN).optional(),
  von: z.iso.date().optional(),
  bis: z.iso.date().optional(),
});

/** So viele zeigt die Liste auf einmal; Suche und Filter finden auch die übrigen */
export const ERZEUGT_LIMIT = 300;

const muster = (text: string) => `%${text.replace(/[\\%_]/g, (zeichen) => `\\${zeichen}`)}%`;

/** Erzeugte Überweisungen, jede für sich, neueste zuerst */
export async function erzeugteUeberweisungen(filter: z.output<typeof erzeugtFilterSchema>): Promise<UeberweisungPosten[]> {
  const { suche, konto, art, von, bis } = filter;
  const bedingungen: SQL[] = [
    ...(konto ? [sql`t.bank_account_id = ${konto}`] : []),
    ...(art ? [sql`u.art = ${art}`] : []),
    ...(von ? [sql`u.ausfuehrung >= ${von}::date`] : []),
    ...(bis ? [sql`u.ausfuehrung <= ${bis}::date`] : []),
    ...(suche
      ? [
          sql`(u.empfaenger ilike ${muster(suche)} or u.zweck ilike ${muster(suche)} or u.iban ilike ${muster(suche.replace(/\s+/g, ""))} or u.end_to_end_id ilike ${muster(suche)})`,
        ]
      : []),
  ];
  return ueberweisungPosten(and(...bedingungen) ?? sql`true`, { limit: ERZEUGT_LIMIT });
}

/** Vermerkt, dass die Bank eine Überweisung nie ausgeführt hat, oder nimmt das zurück; was im Kontoauszug steht, ist ausgeführt */
export async function ausfuehrungVermerken(actor: string, { endToEndId, nichtAusgefuehrt }: { endToEndId: string; nichtAusgefuehrt: boolean }): Promise<void> {
  const [posten] = await ueberweisungPosten(sql`u.end_to_end_id = ${endToEndId}`);
  if (!posten) throw new ZahlungError("Diese Überweisung gibt es nicht.");
  if (posten.stand === "gefunden") throw new ZahlungError("Die Überweisung steht im Kontoauszug und ist damit ausgeführt.");
  // Solange ein Auftrag läuft oder unklar ist, entscheidet nur sein eigener Ablauf (auftrag-abschliessen.ts)
  if (posten.auftrag && !["angenommen", "ausgefuehrt"].includes(posten.auftrag))
    throw new ZahlungError("Diese Überweisung gehört zu einem Auftrag an die Bank. Schließe ihn unter Überweisungen › An die Bank ab.");
  await withActor(actor, (tx) => tx.insert(ueberweisungVermerke).values({ endToEndId, nichtAusgefuehrt, createdBy: actor }));
}

/** Bankkonten, von denen Überweisungen abgehen können, mit ihrer Einstellung zur Sammelbuchung */
export async function zahlungskontenListe() {
  const a = schema.bankAccounts;
  const rows = await db
    .select({
      id: a.id,
      name: a.name,
      iban: a.iban,
      purpose: a.purpose,
      excludedAt: a.excludedAt,
      closedOn: a.closedOn,
      sammelbuchung: zahlungskonten.sammelbuchung,
    })
    .from(a)
    .leftJoin(zahlungskonten, eq(zahlungskonten.id, a.id))
    .where(isNotNull(a.iban))
    .orderBy(a.name);
  return rows
    .filter((k) => k.id !== PRIVATES_KONTO && k.purpose !== "zahlungsdienstleister" && k.purpose !== "kreditkarte" && !k.closedOn && !k.excludedAt)
    .map(({ id, name, iban, purpose, sammelbuchung }) => ({ id, name, iban: iban!, purpose, sammelbuchung: sammelbuchung ?? false }));
}

export async function sammelbuchungSetzen(actor: string, { id, sammelbuchung }: { id: string; sammelbuchung: boolean }): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .insert(zahlungskonten)
      .values({ id, sammelbuchung })
      .onConflictDoUpdate({ target: zahlungskonten.id, set: { sammelbuchung, updatedAt: new Date() } }),
  );
}
