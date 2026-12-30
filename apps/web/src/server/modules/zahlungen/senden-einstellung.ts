import { formatEuro } from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { zahlungsverkehr } from "../../db/openbuch/zahlungsauftraege.ts";
import { fintsConfigured, sicherheitMailen, sicherheitSchreiben, type Sicherheitsmeldung } from "../bank/index.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * Schalter für das Senden an die Bank. Er ist aus, bis der Inhaber ihn einschaltet und bestätigt, dass er OpenBuch für sich
 * selbst betreibt: Wer für andere Zahlungen auslöst, braucht dafür eine Erlaubnis der BaFin (§ 1 Abs. 1 Satz 2 Nr. 7, § 10 ZAG).
 */

export const sendeneinstellungSchema = z
  .object({
    aktiv: z.boolean(),
    selbstBetrieben: z.boolean().default(false),
    zweitePersonAb: z.number().int().min(1).max(99_999_999_999).nullable(),
  })
  .refine((e) => !e.aktiv || e.selbstBetrieben, { message: "Bestätige, dass du OpenBuch für dein eigenes Unternehmen betreibst.", path: ["selbstBetrieben"] });

export async function sendeneinstellung(q: Db | Tx = db): Promise<{ aktiv: boolean; zweitePersonAb: number | null }> {
  const [row] = await q.select().from(zahlungsverkehr);
  return { aktiv: (row?.aktiv ?? false) && fintsConfigured(), zweitePersonAb: row?.zweitePersonAb ?? null };
}

/** Personen, die senden dürfen: Inhaber mit offenem Zugang */
async function berechtigte(q: Db | Tx = db): Promise<number> {
  const u = schema.user;
  const [row] = await q
    .select({ n: sql<number>`count(*)::int` })
    .from(u)
    .where(and(eq(u.role, "inhaber"), isNull(u.lockedAt)));
  return row!.n;
}

/** Für die Einstellungen: der Schalter, ob FinTS da ist und ob es eine zweite Person gibt */
export async function sendeneinstellungLaden() {
  const [einstellung, personen] = await Promise.all([sendeneinstellung(), berechtigte()]);
  const [row] = await db
    .select({ von: zahlungsverkehr.antragVon, name: schema.user.name, am: zahlungsverkehr.antragAm, zweitePersonAb: zahlungsverkehr.antragZweitePersonAb })
    .from(zahlungsverkehr)
    .leftJoin(schema.user, eq(schema.user.id, zahlungsverkehr.antragVon));
  const antrag = row?.von ? { von: row.von, name: row.name ?? "", am: row.am!, zweitePersonAb: row.zweitePersonAb } : null;
  return { ...einstellung, fints: fintsConfigured(), personen, antrag };
}

const KEIN_ANTRAG = { antragVon: null, antragAm: null, antragZweitePersonAb: null };

const grenzeText = (ab: number | null) => (ab === null ? "ohne zweite Person" : `ab ${formatEuro(ab)} mit einer zweiten Person`);

const EINGESCHALTET: Sicherheitsmeldung = {
  titel: "Senden an die Bank eingeschaltet",
  text: "Überweisungen gehen ab jetzt aus OpenBuch über FinTS an die Bank, sobald ein Inhaber sie mit PIN und TAN freigibt.",
};

/** Stand vor der Änderung, für weitere Änderungen gesperrt */
async function gesperrterStand(tx: Tx) {
  const [row] = await tx.select().from(zahlungsverkehr).for("update");
  return { aktiv: false, zweitePersonAb: null, ...KEIN_ANTRAG, ...row };
}

const schreiben = (tx: Tx, werte: typeof zahlungsverkehr.$inferInsert) =>
  tx.insert(zahlungsverkehr).values(werte).onConflictDoUpdate({ target: zahlungsverkehr.id, set: werte });

/** Ob die Eingabe das Senden einschaltet oder die Grenze lockert; dann verlangt die Server Function eine frische Anmeldung */
export async function sendeneinstellungGelockert({ aktiv, zweitePersonAb }: z.output<typeof sendeneinstellungSchema>): Promise<boolean> {
  const [vorher] = await db.select().from(zahlungsverkehr);
  return (aktiv && !vorher?.aktiv) || gelockert(vorher?.zweitePersonAb ?? null, zweitePersonAb);
}

const gelockert = (alt: number | null, neu: number | null) => alt !== null && (neu === null || neu > alt);

/**
 * Speichert Schalter und Grenze. Wer die Grenze anhebt oder aufhebt, umginge damit die zweite Person; gibt es einen zweiten
 * Inhaber, bleibt es deshalb bei der alten, bis er zustimmt.
 */
export async function sendeneinstellungSpeichern(
  actor: string,
  { aktiv, zweitePersonAb }: z.output<typeof sendeneinstellungSchema>,
): Promise<{ beantragt: boolean }> {
  if (aktiv && !fintsConfigured()) throw new ZahlungError("FinTS ist auf diesem Server nicht eingerichtet, OpenBuch kann nichts an die Bank senden.");
  const { beantragt, meldungen } = await withActor(actor, async (tx) => {
    const personen = await berechtigte(tx);
    if (aktiv && zweitePersonAb !== null && personen < 2)
      throw new ZahlungError("Für die Freigabe durch eine zweite Person brauchst du einen zweiten Zugang mit der Rolle Inhaber.");
    const vorher = await gesperrterStand(tx);
    const lockern = gelockert(vorher.zweitePersonAb, zweitePersonAb);
    const beantragt = lockern && personen > 1;
    const grenze = beantragt
      ? { zweitePersonAb: vorher.zweitePersonAb, antragVon: actor, antragAm: new Date(), antragZweitePersonAb: zweitePersonAb }
      : { zweitePersonAb, ...KEIN_ANTRAG };
    await schreiben(tx, { id: 1, aktiv, ...grenze, updatedBy: actor, updatedAt: new Date() });
    const meldungen: Sicherheitsmeldung[] = [
      ...(aktiv && !vorher.aktiv ? [EINGESCHALTET] : []),
      ...(lockern
        ? [
            {
              titel: beantragt ? "Grenze für die zweite Person: Zustimmung nötig" : "Grenze für die zweite Person geändert",
              text: `Aufträge an die Bank sollen künftig ${grenzeText(zweitePersonAb)} hinausgehen, bisher ${grenzeText(vorher.zweitePersonAb)}.${beantragt ? " Das gilt erst, wenn ein zweiter Inhaber unter Überweisungen › Einstellungen zustimmt." : ""}`,
            },
          ]
        : []),
    ];
    for (const m of meldungen) await sicherheitSchreiben(tx, actor, m);
    return { beantragt, meldungen };
  });
  for (const m of meldungen) sicherheitMailen(actor, m);
  return { beantragt };
}

/** Ein anderer Inhaber stimmt der beantragten Grenze zu; ablehnen oder zurückziehen darf sie jeder */
export async function grenzeEntscheiden(actor: string, { zustimmen }: { zustimmen: boolean }): Promise<void> {
  const meldung = await withActor(actor, async (tx) => {
    const { antragVon, antragZweitePersonAb, aktiv, zweitePersonAb } = await gesperrterStand(tx);
    if (antragVon === null) throw new ZahlungError("Dazu gibt es keinen Antrag mehr. Lade die Seite neu.");
    if (zustimmen && antragVon === actor) throw new ZahlungError("Zustimmen muss ein anderer Inhaber als der, der die Änderung beantragt hat.");
    const neu = zustimmen ? antragZweitePersonAb : zweitePersonAb;
    await schreiben(tx, { id: 1, aktiv, zweitePersonAb: neu, ...KEIN_ANTRAG, updatedBy: actor, updatedAt: new Date() });
    if (!zustimmen) return null;
    const text = `Aufträge an die Bank gehen ab jetzt ${grenzeText(neu)} hinaus, bisher ${grenzeText(zweitePersonAb)}. Zwei Inhaber haben zugestimmt.`;
    const geaendert = { titel: "Grenze für die zweite Person geändert", text };
    await sicherheitSchreiben(tx, actor, geaendert);
    return geaendert;
  });
  if (meldung) sicherheitMailen(actor, meldung);
}
