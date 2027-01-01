import { type Cents, type DunningLevel, erinnerungHindernis, kontaktMitEmpfaenger, MAHNUNGEN_JE_MAIL, ohneKostenhinweis, zahlDerRaten } from "@haben/core";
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
  gespeichertePlaene,
  type Mahnplaene,
  type RechnungImLauf,
  rechnungenImLauf,
  stufenHindernis,
  type Ueberfaellige,
} from "./openbuch/mahnschritt.ts";
import { mahnhinweise, type Mahnhinweis } from "./openbuch/mahn-hinweise.ts";
import { mailPruefung } from "./openbuch/mahn-mailpruefung.ts";
import { versandStand } from "./openbuch/mahnversand.ts";
import { sendeGesammelt } from "./openbuch/sammelmahnung.ts";
import { undeliveredMails } from "./undelivered-mail.ts";

/*
 * Vorbereitete Mahnungen (#4064). Haben stellt zusammen, welche überfälligen Rechnungen nach dem Plan ihres Kunden
 * (openbuch/mahnschritt.ts) eine Mahnung bekommen könnten, gespeichert wird dabei nichts. Erst die Freigabe, oder der Lauf bei einer
 * Stufe auf „automatisch“, erstellt sie und sendet sie an die Adresse des Kunden für Mahnungen, am Sammelkontakt nur an den Empfänger
 * der Rechnung, mehrere an denselben Kunden in einer E-Mail.
 *
 * Was dagegen spricht (erinnerungHindernis in @haben/core), prüft die Freigabe an frischen Daten noch einmal, vor dem Erstellen und
 * unmittelbar vor dem Senden: Seit dem Öffnen der Seite kann die Zahlung eingegangen sein. Je Rechnung und Stufe entsteht höchstens
 * eine Mahnung, die hinausging (createOnce). Scheitert ihr Versand, geht beim nächsten Mal dieselbe hinaus, solange Betrag und Frist
 * noch stimmen, sonst eine neue.
 */

/** Was der Bankabgleich dazu weiß. Kommt aus dem Modul bank, das hier nicht importiert werden darf (mahn-bankstand.ts) */
export interface MahnBankstand {
  /** Bis zu welchem Tag Haben alle Umsätze eines dieser Konten ab einem Tag kennt; null, wenn schon der Anfang fehlt */
  umsaetzeBis: (ibans: readonly string[]) => Promise<(iban: string, seit: string) => string | null>;
  /** Rechnungen, zu denen ein nicht zugeordneter Eingang passen kann */
  wartendeEingaenge: (rechnungen: readonly (ZuMahnendeRechnung & { id: string; empfaengerName: string | null })[]) => Promise<ReadonlySet<string>>;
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
  /** Was die Freigabe beachten sollte */
  hinweise: Mahnhinweis[];
  /** Nur nach einem Blick darauf: nicht vorausgewählt und nie automatisch */
  pruefen: boolean;
}

/** `empfaenger` leer: Am Kontakt steht keine E-Mail-Adresse, am Sammelkontakt keine auf der Rechnung */
type ErinnerungMitGrund = Erinnerung & { grund: string };
/** `unterbrochen`: Ob die E-Mail hinausging, weiß Haben nicht */
type GescheiterteErinnerung = ErinnerungMitGrund & { unterbrochen: boolean };

export interface Stand extends Erinnerung {
  kontaktId: string;
  /** Was gegen die Erinnerung spricht, sonst null */
  hindernis: string | null;
  /** Schon erstellt, aber noch nicht erfolgreich gesendet */
  dunning: Dunning | null;
  /** Woran der letzte Versuch in dieser Stufe scheiterte, auch wenn eine neue Mahnung ihn ersetzt */
  fehler: string | null;
  /** Ob `dunning` ankam, weiß Haben nicht: Ohne jemanden, der nachsieht, geht sie nicht noch einmal hinaus */
  ungewiss: boolean;
  /** Letzter Versuch, sie zu senden */
  versuchtAm: Date | null;
  eingabe: ReturnType<typeof mahneingabe>;
  /** Bei einer Ratenzahlung (#4065) die Zahl der fehlenden Raten, sonst undefined */
  raten?: number | undefined;
}

export const UNTERBROCHEN = "Der Versand wurde unterbrochen. Sieh im Postfach unter „Gesendet“ nach, bevor du erneut sendest.";
const UNGEWISS = "Ob die E-Mail ankam, ist ungewiss. Sieh im Postfach unter „Gesendet“ nach, bevor du erneut sendest.";

/** Beträge einer schon erstellten Mahnung bleiben, wie sie auf dem Schreiben stehen */
const betraegeVon = (r: Ueberfaellige, a: Anstehend, eingabe: Mahneingabe, today: string) => {
  const { fee, flatFee, interest, total } = a.dunning ?? mahnbetraege(r, eingabe, today);
  return { fee, flatFee, interest, total };
};

type Geprueft = { r: Ueberfaellige; a: Anstehend; eingabe: ReturnType<typeof mahneingabe>; hindernis: string | null };

/** Was an der E-Mail selbst fehlt, für alle, gegen die sonst nichts spricht; je Mahnung und für die, die zusammen hinausgingen */
async function mailHindernisse(offen: readonly Geprueft[], imLauf: ReadonlyMap<string, RechnungImLauf>, today: string): Promise<Map<string, string>> {
  const pruefung = mailPruefung();
  const hindernisse = new Map<string, string>();
  const gruppen = new Map<string, Parameters<typeof pruefung.gemeinsam>[0][number][]>();
  for (const { r, a, eingabe } of offen) {
    const lauf = imLauf.get(r.id)!;
    const { total } = betraegeVon(r, a, eingabe, today);
    const pruefling = { rechnung: r, lauf, level: a.level, total, frist: a.dunning?.dueDate ?? eingabe.dueDate };
    const fehlt = await pruefung.einzeln(pruefling);
    if (fehlt) hindernisse.set(r.id, fehlt);
    else gruppen.set(lauf.gruppe, [...(gruppen.get(lauf.gruppe) ?? []), pruefling]);
  }
  for (const gruppe of gruppen.values()) {
    const fehlt = gruppe.length > 1 ? await pruefung.gemeinsam(gruppe) : null;
    if (fehlt) for (const { rechnung } of gruppe) hindernisse.set(rechnung.id, fehlt);
  }
  return hindernisse;
}

/** Alle Rechnungen, für die eine Mahnung ansteht, mit dem, was dagegen spricht; `ids` schränkt auf einzelne ein, `plaene` ist eine Vorschau */
export async function staende(today: string, bank: MahnBankstand, { ids, plaene }: { ids?: readonly string[]; plaene?: Mahnplaene } = {}): Promise<Stand[]> {
  const firma = await loadCompany();
  const imLauf = await rechnungenImLauf(firma.dunning, today, plaene ?? (await gespeichertePlaene()), ids);
  if (imLauf.size === 0) return [];
  const ueberfaellig = (await overdueInvoices(today)).filter((r) => imLauf.has(r.id));
  const mahnungen = await dunningsFor(ueberfaellig.map((r) => r.id));
  const mahnstand = { mahnungen, versand: await versandStand(mahnungen.map((m) => m.id)), today };
  const offen = ueberfaellig.flatMap((r) => {
    const a = anstehend(r, imLauf.get(r.id)!, mahnstand);
    return a ? [{ r, a, eingabe: mahneingabe(r, imLauf.get(r.id)!, a, { ...mahnstand, firma }) }] : [];
  });
  const umsaetzeBis = await bank.umsaetzeBis(offen.map(({ r }) => imLauf.get(r.id)!.iban).filter(Boolean));
  const fakten = (r: Ueberfaellige) => {
    const { iban, issueDate, currency, paymentMethod, gesendetAn } = imLauf.get(r.id)!;
    return {
      ...{ currency, paymentMethod, empfaenger: gesendetAn, documentType: r.documentType, abgetreten: r.abgetreten },
      gesperrtBis: r.hold?.until ?? null,
      umsaetzeBis: iban ? umsaetzeBis(iban, issueDate) : null,
    };
  };
  const zuerst = offen.map(({ r, a, eingabe }) => ({
    ...{ r, a, eingabe },
    hindernis:
      imLauf.get(r.id)!.problem ??
      erinnerungHindernis({ ...fakten(r), eingangWartet: false }, today) ??
      stufenHindernis(r, imLauf.get(r.id)!, a, eingabe, mahnstand),
  }));
  const ohneMail = await mailHindernisse(
    zuerst.filter((g) => !g.hindernis),
    imLauf,
    today,
  );
  const geprueft: Geprueft[] = zuerst.map((g) => ({ ...g, hindernis: g.hindernis ?? ohneMail.get(g.r.id) ?? null }));
  // Der Bankabgleich ist die teuerste Prüfung: nur noch für das, was sonst hinausginge
  const wartend = await bank.wartendeEingaenge(
    geprueft
      .filter((g) => !g.hindernis)
      .map(({ r }) => ({
        ...{ id: r.id, number: r.number!, paymentReference: r.paymentReference, open: r.open },
        empfaengerName: imLauf.get(r.id)!.empfaengerName,
        raten: ratenbetraege(r, today),
      })),
  );
  const unzustellbar = await undeliveredMails();
  return geprueft.map(({ r, a, eingabe, hindernis }) => {
    const lauf = imLauf.get(r.id)!;
    const beachten = mahnhinweise(r, lauf, a, mahnungen, unzustellbar);
    return {
      id: r.id,
      kontaktId: lauf.kontaktId,
      number: r.number!,
      customer: lauf.empfaengerName ? kontaktMitEmpfaenger(r.customer, lauf.empfaengerName) : r.customerLabel,
      dueDate: r.dueDate,
      open: r.faellig.betrag,
      empfaenger: lauf.empfaenger.to,
      level: a.level,
      ...betraegeVon(r, a, eingabe, today),
      frist: a.schritt.frist,
      fristBis: a.dunning?.dueDate ?? null,
      gruppe: lauf.gruppe,
      automatisch: a.schritt.modus === "automatisch" && !beachten.pruefen && !a.ungewiss,
      ...beachten,
      hindernis: hindernis ?? erinnerungHindernis({ ...fakten(r), eingangWartet: wartend.has(r.id) }, today),
      dunning: a.dunning,
      ungewiss: a.ungewiss,
      fehler: a.ungewiss ? (a.versuch ? UNGEWISS : UNTERBROCHEN) : (a.versuch?.fehler ?? null),
      versuchtAm: a.versuch?.am ?? null,
      eingabe,
      raten: zahlDerRaten(r.faellig.raten),
    };
  });
}

/** Für die Seite und „Zu erledigen“: was hinausgehen könnte, was angehalten ist und was nach der Freigabe nicht hinausging */
export async function zahlungserinnerungen(
  today: string,
  bank: MahnBankstand,
): Promise<{ bereit: Erinnerung[]; angehalten: ErinnerungMitGrund[]; nichtGesendet: GescheiterteErinnerung[] }> {
  const alle = (await staende(today, bank)).sort(
    (a, b) => a.customer.localeCompare(b.customer, "de") || a.gruppe.localeCompare(b.gruppe) || a.number.localeCompare(b.number, "de", { numeric: true }),
  );
  const zeile = ({ kontaktId, hindernis, dunning, fehler, raten, versuchtAm, eingabe, ungewiss, ...erinnerung }: Stand): Erinnerung => erinnerung;
  return {
    bereit: alle.filter((s) => !s.hindernis && s.fehler === null).map(zeile),
    angehalten: alle.flatMap((s) => (s.hindernis ? [{ ...zeile(s), grund: s.hindernis }] : [])),
    nichtGesendet: alle.flatMap((s) => (!s.hindernis && s.fehler !== null ? [{ ...zeile(s), grund: s.fehler, unterbrochen: s.ungewiss }] : [])),
  };
}

const NICHT_MEHR_DRAN = "Die Mahnung steht nicht mehr an: Die Rechnung ist bezahlt, schon gemahnt oder beim Kunden aus dem Mahnlauf genommen.";
const GEAENDERT = "Betrag oder Empfänger haben sich geändert. Prüf die Mahnung noch einmal.";
const OHNE_ZUGANG = "Es ist kein E-Mail-Zugang eingerichtet (Einstellungen › E-Mail-Versand).";

/** Was die Seite gezeigt hat; weicht der Stand davon ab, geht nichts hinaus */
export type FreizugebendeErinnerung = Pick<Erinnerung, "id" | "open" | "empfaenger"> & Partial<Pick<Erinnerung, "level" | "total">>;

/** Mahnung der anstehenden Stufe zum gezeigten Betrag, unter der Sperre der Rechnung; null, wenn gerade jemand anders gemahnt hat */
async function erstelle(
  actor: string,
  { id: invoiceId, open, total, eingabe: { zinsenFehlen: _, ...eingabe }, raten }: Stand,
  today: string,
): Promise<Dunning | null> {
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
  const [stand] = await staende(today, bank, { ids: [gezeigt.id] });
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
    hindernis: async () => {
      const [stand] = await staende(today, bank, { ids: [gezeigt.id] });
      // Nach einer Rücknahme stünde dieselbe Stufe wieder an, aber nicht mehr mit dieser Mahnung
      return sprichtDagegen(stand, gezeigt) ?? (stand?.dunning?.id === dunning.id ? null : NICHT_MEHR_DRAN);
    },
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
