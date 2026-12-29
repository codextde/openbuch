import { type Cents, type DunningLevel, erinnerungHindernis, MAHNUNGEN_JE_MAIL, ohneKostenhinweis } from "@haben/core";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { loadMailSettings } from "../mail/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type Dunning, DunningError, dunningsFor, overdueInvoices, profilDerRechnung } from "./dunning.ts";
import { einzeln } from "./einzeln.ts";
import type { Freigabe } from "./entwuerfe-freigeben.ts";
import { createOnce, ratenbetraege, sendOnce, type ZuMahnendeRechnung } from "./external-dunning.ts";
import { mahnTexte } from "./mahnung-texte.ts";
import {
  type Anstehend,
  anstehend,
  mahnbetraege,
  type Mahneingabe,
  mahneingabe,
  rechnungenImLauf,
  stufenHindernis,
  type Ueberfaellige,
  versandStand,
} from "./openbuch/mahnschritt.ts";
import { sendeGesammelt } from "./openbuch/sammelmahnung.ts";

/*
 * Vorbereitete Mahnungen (#4064). Haben stellt zusammen, welche überfälligen Rechnungen nach dem Plan ihres Kunden
 * (openbuch/mahnschritt.ts) eine Mahnung bekommen könnten, gespeichert wird dabei nichts. Erst die Freigabe, oder der Lauf bei einer
 * Stufe auf „automatisch“, erstellt sie und sendet sie an die Adresse, an die Haben die Rechnung geschickt hat, mehrere an denselben
 * Kunden in einer E-Mail.
 *
 * Was dagegen spricht (erinnerungHindernis in @haben/core), prüft die Freigabe an frischen Daten noch einmal, vor dem Erstellen und
 * unmittelbar vor dem Senden: Seit dem Öffnen der Seite kann die Zahlung eingegangen sein. Je Rechnung und Stufe entsteht höchstens
 * eine Mahnung (createOnce). Scheitert ihr Versand, geht beim nächsten Mal dieselbe hinaus.
 */

/** Was der Bankabgleich dazu weiß. Kommt aus dem Modul bank, das hier nicht importiert werden darf (mahn-bankstand.ts) */
export interface MahnBankstand {
  /** Bis zu welchem Tag Haben alle Umsätze eines dieser Konten ab einem Tag kennt; null, wenn schon der Anfang fehlt */
  umsaetzeBis: (ibans: readonly string[]) => Promise<(iban: string, seit: string) => string | null>;
  /** Rechnungen, zu denen ein nicht zugeordneter Eingang passen kann */
  wartendeEingaenge: (rechnungen: readonly (ZuMahnendeRechnung & { id: string })[]) => Promise<ReadonlySet<string>>;
}

export interface Erinnerung {
  id: string;
  number: string;
  customer: string;
  dueDate: string;
  open: Cents;
  empfaenger: string;
  level: DunningLevel;
  /** Was dazukommt, und die Summe, wie sie auf der Mahnung steht */
  fee: Cents;
  flatFee: Cents;
  interest: Cents;
  total: Cents;
  /** Neue Zahlungsfrist in Tagen; an einer schon erstellten das Datum */
  frist: number;
  fristBis: string | null;
  /** Gleiche Kennung: geht in einer E-Mail hinaus */
  gruppe: string;
  /** Geht beim nächsten Lauf von selbst hinaus */
  automatisch: boolean;
}

/** `empfaenger` leer: Haben hat die Rechnung nie erfolgreich gesendet */
type ErinnerungMitGrund = Erinnerung & { grund: string };
/** `unterbrochen`: Ob die E-Mail hinausging, weiß Haben nicht */
type GescheiterteErinnerung = ErinnerungMitGrund & { unterbrochen: boolean };

export interface Stand extends Erinnerung {
  /** Was gegen die Erinnerung spricht, sonst null */
  hindernis: string | null;
  /** Schon freigegeben, aber noch nicht erfolgreich gesendet; `fehler` ist der letzte Grund */
  dunning: Dunning | null;
  fehler: string | null;
  /** Letzter Versuch, sie zu senden */
  versuchtAm: Date | null;
  eingabe: Mahneingabe;
  /** Bei einer Ratenzahlung (#4065) die Zahl der fehlenden Raten, sonst undefined */
  raten?: number;
}

// Die nächste Stufe von Hand beruft sich im Text der Vorlage auf die Zahlungserinnerung (dunningTexts)
const VON_HAND = "Mahne die Rechnung von Hand und nimm aus dem Text den Verweis auf die Zahlungserinnerung heraus.";
const BETRAG_GEAENDERT = `Die Erinnerung ging nie hinaus, und der offene Betrag ist ein anderer. ${VON_HAND}`;
const FRIST_UM = `Die Erinnerung ging nie hinaus, und ihre Frist ist um. ${VON_HAND}`;
export const UNTERBROCHEN = "Der Versand wurde unterbrochen. Sieh im Postfach unter „Gesendet“ nach, bevor du erneut sendest.";

/** Warum eine schon freigegebene Erinnerung nicht mehr hinausgeht; am letzten Tag ihrer Frist käme sie zu spät */
const ueberholt = (dunning: Dunning | null, open: Cents, today: string): string | null => {
  if (!dunning) return null;
  if (dunning.open !== open) return BETRAG_GEAENDERT;
  return dunning.dueDate <= today ? FRIST_UM : null;
};

/** Beträge einer schon erstellten Mahnung bleiben, wie sie auf dem Schreiben stehen */
const betraegeVon = (r: Ueberfaellige, a: Anstehend, eingabe: Mahneingabe, baseRate: number | null, today: string) => {
  const { fee, flatFee, interest, total } = a.dunning ?? mahnbetraege(r, eingabe, baseRate, today);
  return { fee, flatFee, interest, total };
};

/** Alle Rechnungen, für die eine Mahnung ansteht, mit dem, was dagegen spricht; `ids` schränkt auf einzelne ein */
export async function staende(today: string, bank: MahnBankstand, ids?: readonly string[]): Promise<Stand[]> {
  const { dunning: einstellung, bundesland } = await loadCompany();
  const imLauf = await rechnungenImLauf(einstellung, today, ids);
  if (imLauf.size === 0) return [];
  const ueberfaellig = (await overdueInvoices(today)).filter((r) => imLauf.has(r.id));
  const mahnungen = await dunningsFor(ueberfaellig.map((r) => r.id));
  const versand = await versandStand(mahnungen.map((m) => m.id));
  const offen = ueberfaellig.flatMap((r) => {
    const a = anstehend(r, imLauf.get(r.id)!, versand, today);
    return a ? [{ r, a, eingabe: mahneingabe(r, imLauf.get(r.id)!, a, { mahnungen, versand, bundesland, today }) }] : [];
  });
  const umsaetzeBis = await bank.umsaetzeBis(offen.map(({ r }) => imLauf.get(r.id)!.iban).filter(Boolean));
  const geprueft = offen.map(({ r, a, eingabe }) => {
    const { iban, issueDate, currency, paymentMethod, empfaenger } = imLauf.get(r.id)!;
    const fakten = {
      currency,
      paymentMethod,
      empfaenger,
      documentType: r.documentType,
      abgetreten: r.abgetreten,
      gesperrtBis: r.hold?.until ?? null,
      umsaetzeBis: iban ? umsaetzeBis(iban, issueDate) : null,
    };
    const hindernis =
      ueberholt(a.dunning, r.faellig.betrag, today) ??
      erinnerungHindernis({ ...fakten, eingangWartet: false }, today) ??
      stufenHindernis(r, a, eingabe, versand, einstellung.baseRate);
    return { rechnung: r, a, eingabe, fakten, hindernis };
  });
  // Der Bankabgleich ist die teuerste Prüfung: nur noch für das, was sonst hinausginge
  const wartend = await bank.wartendeEingaenge(
    geprueft
      .filter((g) => !g.hindernis)
      .map(({ rechnung: r }) => ({ id: r.id, number: r.number!, paymentReference: r.paymentReference, open: r.open, raten: ratenbetraege(r, today) })),
  );
  return geprueft.map(({ rechnung: r, a, eingabe, fakten, hindernis }) => {
    const versuch = a.dunning && versand.get(a.dunning.id);
    return {
      id: r.id,
      number: r.number!,
      customer: r.customer,
      dueDate: r.dueDate,
      open: r.faellig.betrag,
      empfaenger: fakten.empfaenger ?? "",
      level: a.level,
      ...betraegeVon(r, a, eingabe, einstellung.baseRate, today),
      frist: a.schritt.frist,
      fristBis: a.dunning?.dueDate ?? null,
      gruppe: imLauf.get(r.id)!.gruppe,
      automatisch: a.schritt.modus === "automatisch",
      hindernis: hindernis ?? erinnerungHindernis({ ...fakten, eingangWartet: wartend.has(r.id) }, today),
      dunning: a.dunning,
      fehler: a.dunning ? versuch?.fehler || UNTERBROCHEN : null,
      versuchtAm: versuch?.am ?? null,
      eingabe,
      ...(r.faellig.raten ? { raten: r.faellig.raten.length } : {}),
    };
  });
}

/** Für die Seite und „Zu erledigen“: was hinausgehen könnte, was angehalten ist und was nach der Freigabe nicht hinausging */
export async function zahlungserinnerungen(
  today: string,
  bank: MahnBankstand,
): Promise<{ bereit: Erinnerung[]; angehalten: ErinnerungMitGrund[]; nichtGesendet: GescheiterteErinnerung[] }> {
  const alle = (await staende(today, bank)).sort((a, b) => a.customer.localeCompare(b.customer, "de") || a.gruppe.localeCompare(b.gruppe));
  const zeile = ({ hindernis: _, dunning: __, fehler: ___, raten: ____, versuchtAm: _____, eingabe: ______, ...erinnerung }: Stand): Erinnerung => erinnerung;
  return {
    bereit: alle.filter((s) => !s.hindernis && !s.dunning).map(zeile),
    angehalten: alle.flatMap((s) => (s.hindernis ? [{ ...zeile(s), grund: s.hindernis }] : [])),
    nichtGesendet: alle.flatMap((s) => (!s.hindernis && s.dunning ? [{ ...zeile(s), grund: s.fehler!, unterbrochen: s.fehler === UNTERBROCHEN }] : [])),
  };
}

const NICHT_MEHR_DRAN = "Die Mahnung steht nicht mehr an: Die Rechnung ist bezahlt, schon gemahnt oder beim Kunden aus dem Mahnlauf genommen.";
const GEAENDERT = "Betrag oder Empfänger haben sich geändert. Prüf die Mahnung noch einmal.";
const OHNE_ZUGANG = "Es ist kein E-Mail-Zugang eingerichtet (Einstellungen › E-Mail-Versand).";

/** Was die Seite gezeigt hat; weicht der Stand davon ab, geht nichts hinaus */
export type FreizugebendeErinnerung = Pick<Erinnerung, "id" | "open" | "empfaenger"> & Partial<Pick<Erinnerung, "level" | "total">>;

/** Mahnung der anstehenden Stufe zum gezeigten Betrag, unter der Sperre der Rechnung; null, wenn gerade jemand anders gemahnt hat */
async function erstelle(actor: string, { id: invoiceId, open, total, eingabe, raten }: Stand, today: string): Promise<Dunning | null> {
  const [invoice] = await db.select({ documentType: schema.invoices.documentType }).from(schema.invoices).where(eq(schema.invoices.id, invoiceId));
  const { intro, closing } = (await mahnTexte(await profilDerRechnung(invoiceId), invoice?.documentType ?? null, raten))[eingabe.level];
  const input = { invoiceId, ...eingabe, intro: total === open ? ohneKostenhinweis(intro) : intro, closing };
  const { dunning: erstellt } = await createOnce(actor, input, today, { confirmed: { total }, prepared: true });
  return erstellt.prepared ? erstellt : null;
}

/** Warum die gezeigte Erinnerung nach dem heutigen Stand nicht hinausgeht, sonst null */
function sprichtDagegen(stand: Stand | undefined, gezeigt: FreizugebendeErinnerung): string | null {
  if (!stand) return NICHT_MEHR_DRAN;
  if (stand.hindernis) return stand.hindernis;
  const { open, empfaenger, level = stand.level, total = stand.total } = gezeigt;
  return stand.open !== open || stand.empfaenger !== empfaenger || stand.level !== level || stand.total !== total ? GEAENDERT : null;
}

type Bereit = { gezeigt: FreizugebendeErinnerung; stand: Stand; dunning: Dunning };

/** Prüft eine Rechnung und erstellt ihre Mahnung, wenn es sie noch nicht gibt; sonst die Ablehnung mit Grund */
async function bereite(actor: string, gezeigt: FreizugebendeErinnerung, today: string, bank: MahnBankstand): Promise<Bereit | Freigabe> {
  const [stand] = await staende(today, bank, [gezeigt.id]);
  const abgelehnt = (fehler: string): Freigabe => ({ id: gezeigt.id, nummer: stand?.number ?? null, fehler, versand: null });
  const grund = sprichtDagegen(stand, gezeigt);
  if (!stand || grund) return abgelehnt(grund ?? NICHT_MEHR_DRAN);
  const dunning = stand.dunning ?? (await erstelle(actor, stand, today));
  return dunning ? { gezeigt, stand, dunning } : abgelehnt(NICHT_MEHR_DRAN);
}

/** Eine E-Mail mit allen Mahnungen einer Gruppe */
async function sende(actor: string, gruppe: readonly Bereit[], today: string, bank: MahnBankstand): Promise<Freigabe[]> {
  const to = gruppe[0]!.stand.empfaenger;
  const posten = gruppe.map(({ gezeigt, dunning }) => ({
    dunningId: dunning.id,
    hindernis: async () => sprichtDagegen((await staende(today, bank, [gezeigt.id]))[0], gezeigt),
  }));
  const [einzige] = posten;
  const versand =
    posten.length === 1
      ? new Map([[einzige!.dunningId, await sendOnce(actor, einzige!.dunningId, today, { to, hindernis: einzige!.hindernis })]])
      : await sendeGesammelt(actor, posten, to, today);
  return gruppe.map(({ stand, dunning }) => ({ id: stand.id, nummer: stand.number, fehler: null, versand: versand.get(dunning.id)! }));
}

/** Erstellt und sendet die gewählten Mahnungen; eine schon erstellte, deren Versand scheiterte, geht erneut hinaus */
export async function gibErinnerungenFrei(actor: string, auswahl: readonly FreizugebendeErinnerung[], today: string, bank: MahnBankstand): Promise<Freigabe[]> {
  // Ohne Zugang entstünde eine Mahnung, die niemand bekommt
  const mitZugang = (await loadMailSettings()) !== null;
  const ergebnis = new Map<string, Freigabe>();
  const gruppen = new Map<string, Bereit[]>();
  for (const gezeigt of auswahl) {
    const kaputt = (fehler: string): Freigabe => ({ id: gezeigt.id, nummer: null, fehler, versand: null });
    const arbeit = async () => {
      if (!mitZugang) throw new DunningError(OHNE_ZUGANG);
      return bereite(actor, gezeigt, today, bank);
    };
    const stand = await einzeln<Bereit | Freigabe>("Freigeben einer Mahnung", arbeit, kaputt);
    if ("dunning" in stand) gruppen.set(stand.stand.gruppe, [...(gruppen.get(stand.stand.gruppe) ?? []), stand]);
    else ergebnis.set(stand.id, stand);
  }
  for (const gruppe of [...gruppen.values()].flatMap(inTeilen)) for (const f of await sende(actor, gruppe, today, bank)) ergebnis.set(f.id, f);
  return auswahl.flatMap(({ id }) => ergebnis.get(id) ?? []);
}

const inTeilen = <T>(liste: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(liste.length / MAHNUNGEN_JE_MAIL) }, (_, i) => liste.slice(i * MAHNUNGEN_JE_MAIL, (i + 1) * MAHNUNGEN_JE_MAIL));
