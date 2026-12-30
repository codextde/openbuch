import { formatEuro } from "@haben/core";
import { and, eq, exists, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { openbuchRechte as r } from "../../db/openbuch/rechte.ts";
import { zahlungsverkehr } from "../../db/openbuch/zahlungsauftraege.ts";
import { fintsConfigured, sicherheitSchreiben, type Sicherheitsmeldung } from "../bank/index.ts";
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

/** Offene Zugänge: wer senden darf (Inhaber und wer das Recht „Überweisungen: Bearbeiten“ hat), davon Inhaber */
async function berechtigte(q: Db | Tx = db): Promise<{ senden: number; inhaber: number }> {
  const u = schema.user;
  const inhaber = sql`${u.role} = 'inhaber'`;
  const [row] = await q
    .select({ senden: sql<number>`count(*)::int`, inhaber: sql<number>`(count(*) filter (where ${inhaber}))::int` })
    .from(u)
    .where(
      and(
        isNull(u.lockedAt),
        or(
          inhaber,
          exists(
            q
              .select({ id: r.userId })
              .from(r)
              .where(and(eq(r.userId, u.id), eq(u.role, "mitarbeiter"), eq(r.bereich, "zahlungen"), eq(r.stufe, "bearbeiten"))),
          ),
        ),
      ),
    );
  return row!;
}

/** Für die Einstellungen: der Schalter, ob FinTS da ist und ob es eine zweite Person gibt */
export async function sendeneinstellungLaden() {
  const [einstellung, personen] = await Promise.all([sendeneinstellung(), berechtigte()]);
  const [row] = await db
    .select({ von: zahlungsverkehr.antragVon, name: schema.user.name, am: zahlungsverkehr.antragAm, zweitePersonAb: zahlungsverkehr.antragZweitePersonAb })
    .from(zahlungsverkehr)
    .leftJoin(schema.user, eq(schema.user.id, zahlungsverkehr.antragVon));
  const antrag = row?.von ? { von: row.von, name: row.name ?? "", am: row.am!, zweitePersonAb: row.zweitePersonAb } : null;
  return { ...einstellung, fints: fintsConfigured(), personen: personen.senden, antrag };
}

const KEIN_ANTRAG = { antragVon: null, antragAm: null, antragZweitePersonAb: null };

const grenzeText = (ab: number | null) => (ab === null ? "ohne zweite Person" : `ab ${formatEuro(ab)} mit einer zweiten Person`);

const EINGESCHALTET: Sicherheitsmeldung = {
  titel: "Senden an die Bank eingeschaltet",
  text: "Überweisungen gehen ab jetzt aus OpenBuch über FinTS an die Bank, sobald sie jemand mit dem Recht dazu mit PIN und TAN freigibt.",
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
  return withActor(actor, async (tx) => {
    const personen = await berechtigte(tx);
    if (aktiv && zweitePersonAb !== null && personen.senden < 2)
      throw new ZahlungError("Für die Freigabe durch eine zweite Person brauchst du einen zweiten Zugang, der senden darf.");
    const vorher = await gesperrterStand(tx);
    const lockern = gelockert(vorher.zweitePersonAb, zweitePersonAb);
    const beantragt = lockern && personen.inhaber > 1;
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
    return { beantragt };
  });
}

/** Die Grenze, wie sie auf dem Bildschirm steht, geht mit: Wer zustimmt, stimmt genau ihr zu */
export const grenzeSchema = z.object({ zustimmen: z.boolean(), zweitePersonAb: z.number().int().nullable() });

/** Ein anderer Inhaber stimmt der beantragten Grenze zu; ablehnen oder zurückziehen darf sie jeder */
export async function grenzeEntscheiden(actor: string, { zustimmen, zweitePersonAb: gesehen }: z.output<typeof grenzeSchema>): Promise<void> {
  await withActor(actor, async (tx) => {
    const { antragVon, antragZweitePersonAb, aktiv, zweitePersonAb } = await gesperrterStand(tx);
    if (antragVon === null) throw new ZahlungError("Dazu gibt es keinen Antrag mehr. Lade die Seite neu.");
    if (zustimmen && antragVon === actor) throw new ZahlungError("Zustimmen muss ein anderer Inhaber als der, der die Änderung beantragt hat.");
    if (zustimmen && antragZweitePersonAb !== gesehen) throw new ZahlungError("Der Antrag hat sich gerade geändert. Lade die Seite neu und prüfe ihn.");
    const neu = zustimmen ? antragZweitePersonAb : zweitePersonAb;
    await schreiben(tx, { id: 1, aktiv, zweitePersonAb: neu, ...KEIN_ANTRAG, updatedBy: actor, updatedAt: new Date() });
    if (!zustimmen) return;
    const text = `Aufträge an die Bank gehen ab jetzt ${grenzeText(neu)} hinaus, bisher ${grenzeText(zweitePersonAb)}. Zwei Inhaber haben zugestimmt.`;
    await sicherheitSchreiben(tx, actor, { titel: "Grenze für die zweite Person geändert", text });
  });
}
