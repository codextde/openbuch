import { addDays, type Cents, compactIban } from "@haben/core";
import {
  type Abgleich,
  abgleichZeile,
  type FintsZahlung,
  type FintsZahlungsschritt,
  type FintsZahlungssitzung,
  zahlungBeenden,
  zahlungBestaetigen,
  zahlungEinreichen,
  zahlungFreigeben,
  zahlungsparameter,
} from "@haben/import";
import { eq } from "drizzle-orm";
import { db, schema, type Tx } from "../../db/index.ts";
import { ueberweisungPosten } from "../../db/openbuch/zahlungen.ts";
import { today } from "../../today.ts";
import { assertVerbunden, BankError, fintsVorgangMerken, zahlungszugang } from "../bank/index.ts";
import { sendenErlaubt, zweitePersonNoetig } from "./auftrag-anlegen.ts";
import { auftragPruefen } from "./auftrag-pruefen.ts";
import { auftragLaden, ausfuehrungstag, liegengebliebeneAuftraege, ohneBankBeenden, schrittFesthalten, type Zahlungsauftrag } from "./auftrag-stand.ts";
import { namenUebernehmbar } from "./bankname.ts";
import { type Dialoglauf, dialogBeginnen, nichtGesendet, solangeVerbunden, tanSchritt } from "./bankdialog.ts";
import { sendeneinstellung } from "./senden-einstellung.ts";
import { ZahlungError } from "./zahlung-error.ts";
import type { Abgleichsergebnis, Zahlungsschritt } from "./zahlungsschritt.ts";

export type { Abgleichsergebnis, AbgleichPosten, Zahlungsschritt } from "./zahlungsschritt.ts";

/*
 * Sendet einen angelegten Auftrag über FinTS: anmelden, Auftrag mit Namensabgleich einreichen, abweichende Namen bestätigen
 * lassen, freigeben. Vor jeder Nachricht, mit der Geld fließen kann, steht der Schritt „gesendet“ in der Datenbank. Der
 * offene Dialog lebt wie beim Abruf nur im Speicher (bank/fints-vorgang.ts).
 */

interface Posten {
  endToEndId: string;
  empfaenger: string;
  iban: string;
  betrag: Cents;
}

/** Ein Lauf vom Anmelden bis zur Antwort der Bank */
interface Lauf extends Dialoglauf {
  auftrag: Zahlungsauftrag;
  zahlung: FintsZahlung;
  posten: Posten[];
  now: Date;
  heute: string;
}

/** Ergebnis je Überweisung; ohne Abgleich, etwa nach einem Verzicht, nur der Hinweis der Bank */
function abgleichsergebnis(abgleich: Abgleich | null, posten: readonly Posten[], uebernehmbar: ReadonlySet<string> = new Set()): Abgleichsergebnis | null {
  if (!abgleich) return null;
  const { geprueft, hinweis } = abgleich;
  const zeilen = posten.map((p) => ({ ...p, ...abgleichZeile(abgleich, p.endToEndId), uebernehmbar: uebernehmbar.has(p.endToEndId) }));
  return { hinweis, posten: geprueft ? zeilen : [] };
}

/** Was hinausgeht: genau die gespeicherte Datei, nie eine neu erzeugte */
async function inhalt(auftrag: Zahlungsauftrag, bic: string | null): Promise<{ zahlung: FintsZahlung; posten: Posten[] }> {
  const gemeinsam = { art: auftrag.art, summe: auftrag.summe, anzahl: auftrag.anzahl, ohneAbgleich: auftrag.ohneAbgleich };
  const [konto] = await db.select({ iban: schema.bankAccounts.iban }).from(schema.bankAccounts).where(eq(schema.bankAccounts.id, auftrag.bankAccountId));
  const auftraggeber = { iban: compactIban(konto?.iban ?? ""), bic };
  if (auftrag.dauerauftrag) {
    const { empfaenger, iban, plan, pain, descriptor, auftragsnummer } = auftrag.dauerauftrag;
    const zahlung = {
      ...gemeinsam,
      konto: auftraggeber,
      pain,
      plan,
      einzelbuchung: false,
      ...(descriptor ? { descriptor } : {}),
      ...(auftragsnummer ? { auftragsnummer } : {}),
    };
    return { zahlung, posten: [{ endToEndId: "", empfaenger, iban, betrag: auftrag.summe }] };
  }
  const [datei] = await db.select({ xml: schema.sepaTransfers.xml }).from(schema.sepaTransfers).where(eq(schema.sepaTransfers.id, auftrag.transferId!));
  const p = ueberweisungPosten;
  const posten = await db
    .select({ endToEndId: p.endToEndId, empfaenger: p.empfaenger, iban: p.iban, betrag: p.betrag })
    .from(p)
    .where(eq(p.transferId, auftrag.transferId!));
  return { zahlung: { ...gemeinsam, konto: auftraggeber, pain: datei!.xml, einzelbuchung: !datei!.xml.includes("<BtchBookg>true</BtchBookg>") }, posten };
}

/** Beginnt das Senden; der erste Schritt fragt die PIN ab, wenn sie nicht gespeichert ist */
export async function auftragSenden(actor: string, id: string, now = new Date()): Promise<Zahlungsschritt> {
  await sendenErlaubt();
  await liegengebliebeneAuftraege(now);
  const { auftrag, schritt } = await auftragLaden(id);
  if (schritt.stand !== "vorbereitet") throw new ZahlungError("Dieser Auftrag ist schon gesendet oder erledigt.");
  // Auch wenn die Grenze erst nach dem Anlegen kam oder sank
  const zuzweit = auftrag.zweitePerson || (await zweitePersonNoetig({ actor, art: auftrag.art, summe: auftrag.summe, vor: auftrag }, db));
  if (zuzweit && auftrag.createdBy === actor) throw new ZahlungError("Diesen Auftrag gibt eine zweite Person frei, nicht wer ihn angelegt hat.");
  const heute = today(now);
  if (ausfuehrungstag(auftrag, heute) < heute && auftrag.art !== "dauerauftrag_loeschen")
    throw new ZahlungError("Der Ausführungstag ist vorbei. Verwirf den Auftrag und lege ihn mit einem neuen Tag an.");
  if ((auftrag.art === "termin" || auftrag.art === "sammler_termin") && auftrag.ausfuehrung === heute)
    throw new ZahlungError("Der Termin ist heute, die Bank nimmt nur Termine ab morgen an. Verwirf den Auftrag und sende ihn ohne Termin.");
  const zugang = await zahlungszugang(actor, auftrag.bankAccountId);
  const getrennt = (wer: string) => ohneBankBeenden(wer, auftrag, GETRENNT).then(() => undefined);
  const lauf: Lauf = { actor, auftrag, zugang, getrennt, now, heute, ...(await inhalt(auftrag, zugang.bic)) };
  return dialogBeginnen(lauf, (sitzung) => einreichen(lauf, sitzung));
}

/** Vorlauf, den die Bank für einen Termin verlangt (HICSES und HICMES: mindestens und höchstens so viele Tage) */
function vorlaufProblem(l: Lauf, felder: readonly string[]): string | null {
  if (l.auftrag.art !== "termin" && l.auftrag.art !== "sammler_termin") return null;
  const [min, max] = felder.map(Number);
  if (min && l.auftrag.ausfuehrung < addDays(l.heute, min)) return `Die Bank braucht für einen Termin mindestens ${min} ${min === 1 ? "Tag" : "Tage"} Vorlauf.`;
  if (max && l.auftrag.ausfuehrung > addDays(l.heute, max)) return `Die Bank nimmt Termine höchstens ${max} Tage im Voraus an.`;
  return null;
}

const GETRENNT = "Die Verbindung zur Bank wurde getrennt.";

/** In der Transaktion, die „gesendet“ festhält: Zwischen zwei Schritten kann jemand die Bank trennen oder das Senden ausschalten */
async function darfHinaus({ zugang }: Lauf, tx: Tx): Promise<void> {
  await assertVerbunden({ id: zugang.verbindungId }, tx);
  if (!(await sendeneinstellung(tx)).aktiv) throw new BankError("Das Senden an die Bank wurde inzwischen ausgeschaltet.");
}

/** Führt niemand mehr weiter; was daraus wird, hängt daran, ob die Bank noch auf eine Freigabe in ihrer App wartet */
async function beenden({ actor, auftrag }: Lauf, grund: string): Promise<Zahlungsschritt> {
  const { stand, meldung = "" } = await ohneBankBeenden(actor, auftrag, grund);
  return { art: "fertig", stand: stand === "unklar" ? "unklar" : "abgelehnt", meldung, abgleich: null };
}

/** Eine weitere Nachricht zum eingereichten Auftrag; danach kann die Bank ausführen */
async function weiterMit(
  l: Lauf,
  sitzung: FintsZahlungssitzung,
  nachricht: "freigabe" | "bestaetigung",
  senden: () => Promise<FintsZahlungsschritt>,
  hinweis?: string,
): Promise<Zahlungsschritt> {
  try {
    await schrittFesthalten(l.actor, l.auftrag, { stand: "gesendet", nachricht }, (tx) => darfHinaus(l, tx));
  } catch (error) {
    if (error instanceof BankError) return beenden(l, error.message);
    throw error;
  }
  return nachAntwort(l, sitzung, await senden(), hinweis);
}

async function einreichen(l: Lauf, sitzung: FintsZahlungssitzung): Promise<Zahlungsschritt> {
  const parameter = zahlungsparameter(sitzung, l.auftrag.art);
  const problem = parameter
    ? vorlaufProblem(l, parameter.felder)
    : "Die Bank nimmt diese Art von Auftrag oder das Format pain.001.001.09 für das Konto nicht an.";
  if (problem) {
    await zahlungBeenden(sitzung);
    return nichtGesendet(problem);
  }
  const ausfuehrung = ausfuehrungstag(l.auftrag, l.heute);
  const gesendet = { stand: "gesendet", nachricht: "auftrag", ...(ausfuehrung !== l.auftrag.ausfuehrung && { ausfuehrung }) } as const;
  const hindernis = await schrittFesthalten(l.actor, l.auftrag, gesendet, async (tx) => {
    await darfHinaus(l, tx);
    await auftragPruefen(tx, l.auftrag, ausfuehrung, l.now);
  })
    .then(() => null)
    .catch(async (error: unknown) => {
      await zahlungBeenden(sitzung);
      if (error instanceof ZahlungError || error instanceof BankError) return error.message;
      throw error;
    });
  if (hindernis) return nichtGesendet(`${hindernis} Verwirf den Auftrag und lege ihn neu an.`);
  return nachAntwort(l, sitzung, await zahlungEinreichen(sitzung, l.zahlung));
}

/** Hält die Antwort der Bank fest und sagt, wie es weitergeht */
async function nachAntwort(l: Lauf, sitzung: FintsZahlungssitzung, e: FintsZahlungsschritt, hinweis: string | null = null): Promise<Zahlungsschritt> {
  const { actor, auftrag } = l;
  if (e.art === "tan") {
    const abgleich = abgleichsergebnis(e.abgleich, l.posten);
    await schrittFesthalten(actor, auftrag, { stand: "tan", abgleich: e.abgleich, entkoppelt: e.anfrage.entkoppelt });
    const nochNicht = "Noch nicht freigegeben. Bitte in der App der Bank bestätigen und dann weiter.";
    const schritt = tanSchritt(l, e.anfrage, abgleich, e.anfrage.entkoppelt ? hinweis : null, (tan) =>
      weiterMit(l, sitzung, "freigabe", () => zahlungFreigeben(sitzung, tan), nochNicht),
    );
    return solangeVerbunden(l, schritt, (grund) => beenden(l, grund));
  }
  if (e.art === "abgleich") {
    await schrittFesthalten(actor, auftrag, { stand: "abgleich", abgleich: e.abgleich });
    const abgleich = abgleichsergebnis(e.abgleich, l.posten, await namenUebernehmbar(auftrag))!;
    const bestaetigen = () => weiterMit(l, sitzung, "bestaetigung", () => zahlungBestaetigen(sitzung));
    const vorgang = fintsVorgangMerken(actor, "abgleich", bestaetigen, undefined, l.zugang.verbindungId, l.getrennt);
    return solangeVerbunden(l, { art: "abgleich" as const, vorgang, abgleich }, (grund) => beenden(l, grund));
  }
  const antworten = e.antworten.map(({ code, text }) => ({ code, text }));
  const abgleich = e.art === "angenommen" ? e.abgleich : null;
  await schrittFesthalten(actor, auftrag, {
    stand: e.art,
    meldung: e.meldung,
    antworten,
    abgleich,
    auftragsnummer: e.art === "angenommen" ? e.auftragsnummer : null,
  });
  await zahlungBeenden(sitzung);
  return { art: "fertig", stand: e.art, meldung: e.meldung, abgleich: abgleichsergebnis(abgleich, l.posten) };
}
