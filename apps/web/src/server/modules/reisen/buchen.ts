import { type Cents, kalenderjahr, type Reisebuchung, reisebuchungen, reiseGegenkonto, reiseProbleme } from "@haben/core";
import { eq, like, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { posten } from "../../db/openbuch/posten.ts";
import { reiseAuslagen, reisen } from "../../db/openbuch/reisen.ts";
import { belegzahlungMoeglich } from "../bank/index.ts";
import { datumGesperrt, openBooks, post } from "../buchhaltung/index.ts";
import { loadCostCenterCodes, ohneSphaere } from "../kostenstellen/index.ts";
import { postenBewegung } from "../posten/index.ts";
import { auslageErfassenIn } from "../zahlungen/index.ts";
import { alsReise, type ReiseAngaben, type ReiseEingabe, reiseSchema } from "./eingabe.ts";
import { entwurfSpeichernIn } from "./entwurf.ts";
import { ReisenError } from "./fehler.ts";

/*
 * Eine Reise buchen (docs/reisekosten.md): je Kalenderjahr eine Buchung, bei Beschäftigten dazu ein Posten, den Bank, Kasse oder die
 * Lohnabrechnung ausgleicht. Ausgelegte Belege gelten damit als bezahlt.
 */

export type Reisezeile = typeof reisen.$inferSelect;

/** Nummern ohne Lücke: immer nur eine Buchung vergibt die nächste. Auch keine einzelne Pauschale entsteht so lange (buchhaltung/pauschalen.ts) */
export async function sperreReisen(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch.reisen'))`);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('haben.pauschalen'))`);
}

async function naechsteNummer(tx: Tx, jahr: number): Promise<string> {
  const [zeile] = await tx
    .select({ letzte: sql<string | null>`max(${reisen.nummer})` })
    .from(reisen)
    .where(like(reisen.nummer, `RK-${jahr}-%`));
  const nr = Number(zeile?.letzte?.split("-")[2] ?? 0) + 1;
  return `RK-${jahr}-${String(nr).padStart(4, "0")}`;
}

/** Buchungstext: Reisen von Beschäftigten ohne Ziel und Namen, das Journal sieht auch, wer das Recht „Lohn“ nicht hat */
const buchungstext = (r: Pick<Reisezeile, "nummer" | "reisender" | "ziel">) =>
  `Reisekosten ${r.nummer}${r.reisender !== "mitarbeiter" && r.ziel ? ` · ${r.ziel}` : ""}`;

/** Der Posten, den die Auszahlung ausgleicht; die Reise steht über `reiseId` dahinter */
async function postenAnlegen(tx: Tx, actor: string, r: Reisezeile): Promise<string> {
  const [zeile] = await tx
    .insert(posten)
    .values({ art: "reisekosten", bezeichnung: `Reisekosten ${r.nummer}`, beginn: r.ende, reiseId: r.id, createdBy: actor })
    .returning({ id: posten.id });
  return zeile!.id;
}

/** Offener Betrag eines ausgelegten Belegs; null, wenn er schon als privat bezahlt gebucht ist und so beim Inhaber steht */
async function auslageOffen(tx: Tx, r: Reisezeile, documentId: string): Promise<{ offen: Cents; datum: string | null } | null> {
  const d = schema.documents;
  const [beleg] = await tx.select({ datum: d.documentDate, zahlung: d.payment, name: d.supplierName, datei: d.filename }).from(d).where(eq(d.id, documentId));
  const moeglich = await belegzahlungMoeglich(documentId, tx);
  if (moeglich) return { offen: moeglich.offen, datum: beleg!.datum };
  if (beleg?.zahlung === "privat" && r.reisender !== "mitarbeiter") return null;
  throw new ReisenError(
    `Der Beleg „${beleg?.name || beleg?.datei}“ ist nicht offen. Ausgelegt geht nur ein gebuchter, unbezahlter Beleg in Euro (Zahlungsweg „Bank“).`,
  );
}

type Auslage = ReiseAngaben["belege"][number];

interface Vorgang {
  tx: Tx;
  actor: string;
  heute: string;
  /** Der Tag selbst oder, bei einer Korrektur, heute, wenn er gesperrt ist */
  buchungstag: (datum: string) => Promise<string>;
}

/** Lehnt einen gesperrten Tag ab; die Korrektur einer Reise zählt dann wie ihr Storno heute, etwa weil das Jahr abgeschlossen ist */
const buchungstag =
  (tx: Tx, books: Awaited<ReturnType<typeof openBooks>>, r: Reisezeile, heute: string) =>
  async (datum: string): Promise<string> => {
    const gesperrt = await datumGesperrt(tx, books, datum);
    if (gesperrt && !r.ersetztId) throw new ReisenError(gesperrt);
    return gesperrt ? heute : datum;
  };

/**
 * Tag der Zahlung: Hat der Inhaber selbst bezahlt, ist das Geld an diesem Tag abgeflossen (§ 11 Abs. 2 Satz 1 EStG), ohne Angabe am Tag der
 * Rechnung. Allen anderen steht die Auslage mit der Abrechnung zu, frühestens am Tag der Rechnung.
 */
const bezahltAm = (r: Reisezeile, belegdatum: string | null, angabe: string | null): string =>
  r.reisender === "inhaber" ? (angabe ?? belegdatum ?? r.ende) : belegdatum && belegdatum > r.ende ? belegdatum : r.ende;

/** Ausgelegte Belege sind mit der Reise bezahlt: gegen Einlage, Verrechnungskonto oder den Posten der beschäftigten Person */
async function auslagenBuchen({ tx, actor, heute, buchungstag }: Vorgang, r: Reisezeile, auslagen: readonly Auslage[], postenId: string | null): Promise<void> {
  for (const { documentId, bezahltAm: angabe } of auslagen) {
    const auslage = await auslageOffen(tx, r, documentId);
    if (!auslage) continue;
    const date = await buchungstag(bezahltAm(r, auslage.datum, angabe));
    const partnerNumber = r.gbrPartnerNumber ?? undefined;
    const zahlung = await auslageErfassenIn(
      tx,
      actor,
      { documentId, weg: "privat", date, amount: auslage.offen, partnerNumber },
      heute,
      postenId ? { postenId } : undefined,
    );
    await tx.insert(reiseAuslagen).values({ belegzahlungId: zahlung.id, reiseId: r.id });
  }
}

/** Speichert die Angaben und bucht die Reise; dieselbe id bucht nur einmal */
export async function reiseBuchen(actor: string, eingabe: ReiseEingabe, heute: string): Promise<{ id: string; nummer: string }> {
  const a = reiseSchema.parse(eingabe);
  const probleme = [...reiseProbleme(alsReise(a)), ...(a.anlass === "" || a.ziel === "" ? ["Trage Ziel und Anlass der Reise ein."] : [])];
  if (probleme.length > 0) throw new ReisenError(probleme.join(" "));
  if (a.ende > heute) throw new ReisenError("Die Reise ist noch nicht zu Ende. Speichere sie als Entwurf und buche sie danach.");
  if (a.ausgaben.some((x) => x.datum > heute)) throw new ReisenError("Eine Ausgabe liegt in der Zukunft.");
  return withActor(actor, async (tx) => {
    await sperreReisen(tx);
    const [schon] = await tx.select({ nummer: reisen.nummer, gebucht: reisen.gebuchtAt }).from(reisen).where(eq(reisen.id, a.id));
    if (schon?.gebucht) return { id: a.id, nummer: schon.nummer! };
    const books = await openBooks(tx);
    const entwurf = await entwurfSpeichernIn(tx, actor, a);
    const vorgang: Vorgang = { tx, actor, heute, buchungstag: buchungstag(tx, books, entwurf, heute) };
    const buchungen: Reisebuchung[] = [];
    for (const b of reisebuchungen(entwurf, entwurf.abrechnung, books.kontenrahmen)) buchungen.push({ ...b, datum: await vorgang.buchungstag(b.datum) });
    if (buchungen.length === 0 && !a.belege.some((b) => b.ausgelegt)) throw new ReisenError("Es kommt kein Betrag zusammen; zu buchen ist nichts.");
    const kostenstelle = await loadCostCenterCodes(tx, { kost1Id: a.kost1Id });
    const sphaere = buchungen.length > 0 ? await ohneSphaere(tx, books, [{ ort: "Reise", kost1Id: a.kost1Id }]) : null;
    if (sphaere) throw new ReisenError(`${sphaere}. Wähle eine KOST1 mit Sphäre.`);
    const nummer = await naechsteNummer(tx, kalenderjahr(a.ende));
    const [r] = await tx.update(reisen).set({ nummer, gebuchtAt: new Date(), gebuchtBy: actor }).where(eq(reisen.id, a.id)).returning();
    const postenId = r!.reisender === "mitarbeiter" ? await postenAnlegen(tx, actor, r!) : null;
    const gegenkonto = reiseGegenkonto(r!.reisender, books.kontenrahmen);
    for (const { datum, gesamt, lines } of buchungen) {
      const journalEntryId = await post(tx, books, {
        date: datum,
        description: buchungstext(r!),
        sourceType: "reise",
        sourceId: r!.id,
        gbrPartnerNumber: r!.gbrPartnerNumber,
        lines: lines.map((l) => (l.account === gegenkonto ? l : { ...l, kost1: kostenstelle.kost1 })),
      });
      if (postenId) await postenBewegung(tx, { postenId }, { journalEntryId, datum, betrag: gesamt, text: "Abrechnung der Reise" });
    }
    const ausgelegt = a.belege.filter((b) => b.ausgelegt);
    await auslagenBuchen(vorgang, r!, ausgelegt, postenId);
    return { id: a.id, nummer };
  });
}
