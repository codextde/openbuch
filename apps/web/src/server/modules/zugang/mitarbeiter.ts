import { and, asc, eq, gt, inArray, isNull, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { mitarbeiterEinladungen as einladungen, mitarbeiterZugang as zugang } from "../../db/openbuch/mitarbeiter-zugang.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { kontoRolle, mitSsoRolle, pruefeBefugnis, rollenSpalte, SIEHT_LOHN } from "./befugnis.ts";
import { zieheZurueck } from "./rechte.ts";
import { ZugangError } from "./verwaltung.ts";

/*
 * Welcher Zugang welchem Mitarbeiter gehört („Meine Unterlagen“). Wer das festlegt, öffnet Lohndaten: Er braucht dafür dieselben Rechte
 * wie für einen Zugang, der den Lohn sieht (befugnis.ts).
 */

const { user, ssoRoles, invitations, employees } = schema;

export const verbindungSchema = z.object({ employeeId: z.uuid(), userId: z.string().min(1).max(100), bis: z.iso.date().nullable() });
export const endeSchema = verbindungSchema.omit({ userId: true });

/** Wer in der Firma arbeitet; die Steuerberatung kommt von außen */
const ROLLEN = ["inhaber", "mitarbeiter", "vertrieb"] as const;

/** Zugänge und Einladungen zu eigenen Unterlagen mit dem Namen des Mitarbeiters, für die Karte Zugänge. Nur für jemanden zeigen, der den Lohn sieht */
export async function unterlagenJeZugang(): Promise<Record<string, string>> {
  const name = sql<string>`${employees.vorname} || ' ' || ${employees.nachname}`;
  const zeilen = await Promise.all(
    [zugang, einladungen].map((tabelle) =>
      db
        .select({ id: sql<string>`${tabelle.id}::text`, name })
        .from(tabelle)
        .innerJoin(employees, eq(employees.id, tabelle.employeeId)),
    ),
  );
  return Object.fromEntries(zeilen.flat().map((zeile) => [zeile.id, zeile.name]));
}

/** Für die Karte am Mitarbeiter: wer verbunden ist, was noch offen ist und wer sich verbinden ließe */
export async function mitarbeiterZugangStand(employeeId: string) {
  const verbunden = db.select({ id: zugang.id }).from(zugang).where(eq(zugang.id, user.id));
  const [[konto], offen, frei] = await Promise.all([
    db
      .select({ userId: user.id, name: user.name, email: user.email, gesperrt: sql<boolean>`${user.lockedAt} is not null`, bis: zugang.bis })
      .from(zugang)
      .innerJoin(user, eq(user.id, zugang.id))
      .where(eq(zugang.employeeId, employeeId)),
    offeneEinladungen(db, employeeId),
    db
      .select({ id: user.id, name: user.name, email: user.email })
      .from(user)
      .leftJoin(ssoRoles, mitSsoRolle())
      .where(and(inArray(rollenSpalte(), [...ROLLEN]), ssoOnly() ? undefined : isNull(user.lockedAt), notExists(verbunden)))
      .orderBy(asc(user.name), asc(user.id)),
  ]);
  return { konto: konto ?? null, einladung: offen[0] ?? null, frei };
}

const offeneEinladungen = (q: typeof db | Tx, employeeId: string) =>
  q
    .select({ id: invitations.id, expiresAt: invitations.expiresAt, bis: einladungen.bis })
    .from(einladungen)
    .innerJoin(invitations, eq(invitations.id, einladungen.id))
    .where(and(eq(einladungen.employeeId, employeeId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, sql`now()`)));

/** Vor einer neuen Einladung: Der Mitarbeiter hat noch keinen Zugang; eine offene Einladung ersetzt die neue */
export async function einladungErsetzt(employeeId: string): Promise<string | undefined> {
  const { konto, einladung } = await mitarbeiterZugangStand(employeeId);
  if (konto) throw new ZugangError(`Der Mitarbeiter hat schon einen Zugang (${konto.email}).`);
  return einladung?.id;
}

/** Ein vorhandener Zugang sieht ab jetzt auch die eigenen Unterlagen */
export async function verbindeMitarbeiter(actor: string, eingabe: z.input<typeof verbindungSchema>): Promise<void> {
  const { employeeId, userId, bis } = verbindungSchema.parse(eingabe);
  await withActor(actor, async (tx) => {
    await pruefeBefugnis(tx, actor, { konto: userId, vergibt: SIEHT_LOHN });
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
    const { role } = await kontoRolle(tx, userId);
    if (!ROLLEN.some((rolle) => rolle === role)) throw new ZugangError("Den Zugang einer Steuerberatung kannst du nicht verbinden.");
    const [neu] = await tx.insert(zugang).values({ id: userId, employeeId, bis }).onConflictDoNothing().returning({ id: zugang.id });
    if (!neu) throw new ZugangError("Der Zugang oder der Mitarbeiter ist schon verbunden. Lade die Seite neu.");
    // Wer einen alten Link für das Passwort kennt, käme sonst an die Abrechnungen
    await zieheZurueck(tx, { zugang: userId });
  });
}

/** Wie lange der Mitarbeiter seine Unterlagen sieht; null ohne Ende */
export async function setzeEnde(actor: string, eingabe: z.input<typeof endeSchema>): Promise<void> {
  const { employeeId, bis } = endeSchema.parse(eingabe);
  await aendern(actor, employeeId, (tx) => tx.update(zugang).set({ bis }).where(eq(zugang.employeeId, employeeId)));
}

/** Der Zugang bleibt, sieht aber keine Unterlagen mehr */
export const trenneMitarbeiter = (actor: string, employeeId: string): Promise<void> =>
  aendern(actor, employeeId, (tx) => tx.delete(zugang).where(eq(zugang.employeeId, employeeId)));

async function aendern(actor: string, employeeId: string, work: (tx: Tx) => Promise<unknown>): Promise<void> {
  await withActor(actor, async (tx) => {
    const [zeile] = await tx.select({ id: zugang.id }).from(zugang).where(eq(zugang.employeeId, employeeId)).for("update");
    if (!zeile) throw new ZugangError("Der Mitarbeiter hat keinen Zugang mehr. Lade die Seite neu.");
    await pruefeBefugnis(tx, actor, { konto: zeile.id, vergibt: SIEHT_LOHN });
    await work(tx);
  });
}
