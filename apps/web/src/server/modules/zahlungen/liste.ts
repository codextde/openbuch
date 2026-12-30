import {
  addDays,
  aktiveBankverbindungen,
  targetTagAb,
  targetTagBis,
  compactIban,
  formatEuro,
  kalenderjahr,
  type KontaktBankverbindung,
  kontaktBankverbindungen,
  monatsname,
  type SepaAddress,
  sepaZielProblem,
  UEBERWEISUNGSZWECK_MAX,
  zweckAusfuellen,
} from "@haben/core";
import { inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { today } from "../../today.ts";
import { IBAN_UNGEPRUEFT, lohnZahlungen, transferCandidates, type TransferCandidate } from "../bank/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { erledigteSchluessel } from "./erledigt.ts";
import { auftragLaeuft, ueberweisungenJeBeleg, type UeberwiesenerLohn, ueberwieseneLoehne, unterwegs, type UeberweisungPosten } from "./posten.ts";
import { schonBezahlt } from "./schon-bezahlt.ts";
import { gesperrteIbans, sperrText } from "./sperrliste.ts";
import { vorbereitete, type Vorbereitete } from "./vorbereiten.ts";
import { steuerzeilen } from "./steuerzeilen.ts";
import type { Auftragsinhalt, Zahlungszeile } from "./zeile.ts";
import { zielhinweise } from "./zielhinweise.ts";

export type { Zahlungszeile } from "./zeile.ts";

/*
 * Was zu überweisen ist, aus allen Quellen: offene Belege, Lohnabrechnungen und Steuern (steuerzeilen.ts) von selbst, dazu
 * freie Überweisungen und Umbuchungen, die jemand vorbereitet hat. Belege und Löhne verschwinden, sobald der Bankabgleich sie bezahlt sieht.
 */

/** Ausführungsdatum zum Fälligkeitstag: der letzte Bankarbeitstag bis dahin, aber nie in der Vergangenheit */
export function terminFuer(faellig: string | null, heute: string): string | null {
  if (faellig === null) return null;
  const termin = targetTagBis(faellig);
  return termin < heute ? targetTagAb(heute) : termin;
}

export const SCHON_BEAUFTRAGT = "Dazu gibt es schon einen Auftrag an die Bank. Hat sie ihn nicht ausgeführt, vermerke das unter „An die Bank“ oder „Erzeugt“.";

const aufstellungText = ({ gesamt, gezahlt, rest }: NonNullable<TransferCandidate["aufstellung"]>): string =>
  `Die E-Rechnung fordert von ${formatEuro(gesamt)} noch ${formatEuro(rest)}${gezahlt === null ? "" : `, ${formatEuro(gezahlt)} sind bereits gezahlt`}`;

function belegzeile(c: TransferCandidate, gesamt: number, posten: UeberweisungPosten[], eigene: Belegwunsch | undefined, heute: string): Zahlungszeile {
  // Laut E-Rechnung schon Gezahltes ist nicht noch einmal zu überweisen; fordert sie nichts mehr, steht der offene Betrag da
  const offen = c.zahlbetrag || c.open;
  const aufDemWeg = Math.min(unterwegs(posten), offen);
  const rest = offen - aufDemWeg;
  const faellig = eigene?.faellig ?? c.dueDate;
  const betrag = Math.min(eigene?.betrag ?? (rest || offen), offen);
  // Bei einer Datei weiß nur die Person, ob sie hochgeladen ist, und bestätigt eine zweite. Einen Auftrag an die Bank kennt OpenBuch
  const beimAuftrag = aufDemWeg + betrag > offen && auftragLaeuft(posten);
  const [letzte] = posten;
  const schon = rest > 0 ? `Davon ${formatEuro(aufDemWeg)} schon unterwegs` : "Der offene Betrag ist schon unterwegs";
  const hinweise = [
    ...(c.aufstellung ? [{ text: aufstellungText(c.aufstellung), ernst: false }] : []),
    ...(c.warning ? [{ text: c.warning, ernst: false }] : []),
    ...(aufDemWeg > 0 ? [{ text: schon, ernst: rest === 0 }] : []),
  ];
  return {
    key: `beleg:${c.documentId}`,
    art: "beleg",
    id: eigene?.id ?? null,
    titel: c.supplierName || "Beleg",
    untertitel: c.invoiceNumber || "ohne Rechnungsnummer",
    empfaenger: c.empfaenger,
    iban: c.iban,
    bic: c.bic ?? "",
    zweck: eigene?.zweck ?? "",
    notiz: eigene?.notiz ?? "",
    faellig,
    ausfuehrung: terminFuer(faellig, heute),
    betrag,
    problem: c.problem ?? (beimAuftrag ? SCHON_BEAUFTRAGT : null),
    hinweise,
    rueckfragen: aufDemWeg + betrag > offen ? [schon] : [],
    lohn: false,
    seit: c.documentDate ?? addDays(heute, -90),
    vonKonto: null,
    nachKontoId: null,
    contactId: null,
    beleg: {
      documentId: c.documentId,
      gesamt,
      bezahlt: gesamt - offen,
      offen,
      unterwegs: aufDemWeg,
      documentDate: c.documentDate,
      // Skonto gilt nur auf die ganze Rechnung, nicht auf eine Teilzahlung; ein eigener Zweck oder Termin ändert daran nichts
      skontoTerms: aufDemWeg > 0 || betrag !== offen ? [] : c.skontoTerms,
      ibanDecisionNeeded: c.ibanDecisionNeeded,
      problemImKontakt: c.problemImKontakt,
      problemImBankabgleich: c.problemImBankabgleich,
      ibanSource: c.ibanSource,
      weitere: c.bankverbindungen.some((b) => !b.bevorzugt && compactIban(b.iban) === c.iban),
      letzte: letzte ? { erzeugtAm: letzte.erzeugtAm, betrag: letzte.betrag } : null,
    },
  };
}

type Belegwunsch = Pick<Vorbereitete, "documentId" | "betrag" | "zweck" | "notiz" | "faellig"> & { id: string | null };

/** Ein Beleg im Auftrag steht mit dem Betrag da, auf den der Auftrag lautet */
const ausAuftrag = ({ posten }: Auftragsinhalt): Belegwunsch[] =>
  posten.filter((p) => p.art === "beleg").map(({ documentId, betrag, zweck }) => ({ id: null, documentId, betrag, zweck, notiz: "", faellig: null }));

async function belegzeilen(eigene: readonly Belegwunsch[], heute: string, ohne: string | undefined): Promise<Zahlungszeile[]> {
  const candidates = await transferCandidates();
  const ids = candidates.map((c) => c.documentId);
  const brutto = ids.length
    ? await db.select({ id: schema.documents.id, gross: schema.documents.gross }).from(schema.documents).where(inArray(schema.documents.id, ids))
    : [];
  const gesamt = new Map(brutto.map((d) => [d.id, d.gross]));
  const posten = await ueberweisungenJeBeleg(
    candidates.map((c) => ({ id: c.documentId, iban: c.iban })),
    db,
    ohne,
  );
  return candidates.map((c) =>
    belegzeile(
      c,
      gesamt.get(c.documentId) ?? c.open,
      posten.get(c.documentId) ?? [],
      eigene.find((e) => e.documentId === c.documentId),
      heute,
    ),
  );
}

const lohnProblem = (schon: UeberwiesenerLohn | undefined): string | null =>
  schon
    ? `Zur stornierten Abrechnung des Monats sind schon ${formatEuro(schon.betrag)} ${schon.vermerkt ? "als überwiesen vermerkt" : "überwiesen"}. Fehlt noch etwas, bereite den Unterschied als eigene Überweisung vor und wähle dort „Gehört zum Lohn“. ${schon.vermerkt ? "Stimmt der Vermerk nicht, nimm ihn unten zurück." : "Hat die Bank nicht ausgeführt, vermerke das unter „Erzeugt“."}`
    : null;

/** Dieser und der vorige Monat, dazu die Monate der Löhne in `payslipIds` */
async function lohnmonate(heute: string, payslipIds: readonly string[]): Promise<{ year: number; month: number }[]> {
  const p = schema.payslips;
  const weitere = payslipIds.length
    ? await db
        .select({ year: p.year, month: p.month })
        .from(p)
        .where(inArray(p.id, [...payslipIds]))
    : [];
  const monate = [addDays(`${heute.slice(0, 7)}-01`, -1), heute].map((d) => ({ year: kalenderjahr(d), month: Number(d.slice(5, 7)) }));
  return [...new Map([...monate, ...weitere].map((m) => [`${m.year}-${m.month}`, m])).values()];
}

/** Lohnabrechnungen dieses und des vorigen Monats, zu denen noch keine Überweisung erzeugt und die nicht bar ausgezahlt sind */
async function lohnzeilen(heute: string, auftrag: Auftragsinhalt | undefined): Promise<Zahlungszeile[]> {
  const monate = await lohnmonate(heute, auftrag?.posten.flatMap((p) => p.payslipId ?? []) ?? []);
  const stand = await Promise.all(monate.map(({ year, month }) => lohnZahlungen(year, month)));
  const schonDa = await ueberwieseneLoehne(
    stand.flatMap((s) => s.abrechnungen.map((a) => a.payslipId)),
    db,
    auftrag?.transferId,
  );
  return stand
    .filter((s) => s.nurNochOffen !== 0)
    .flatMap(({ abrechnungen, nurNochOffen }) =>
      abrechnungen
        .filter((a) => !schonDa.get(a.payslipId)?.selbst && !a.bar)
        .map((a) => ({
          key: `lohn:${a.payslipId}`,
          art: "lohn" as const,
          id: null,
          titel: a.name,
          untertitel: `Lohn ${monatsname(a.year, a.month)}`,
          empfaenger: a.name,
          iban: a.iban || null,
          bic: "",
          zweck: `Lohn ${monatsname(a.year, a.month)}`,
          notiz: "",
          faellig: a.zahltag,
          ausfuehrung: terminFuer(a.zahltag, heute),
          betrag: a.amount,
          problem: a.problem ?? lohnProblem(schonDa.get(a.payslipId)),
          hinweise: [
            ...(a.warning ? [{ text: a.warning, ernst: true }] : []),
            ...(nurNochOffen === null ? [] : [{ text: `Laut Buchhaltung sind für den Monat nur noch ${formatEuro(nurNochOffen)} offen`, ernst: true }]),
          ],
          rueckfragen: [],
          lohn: true,
          seit: `${a.year}-${String(a.month).padStart(2, "0")}-01`,
          vonKonto: null,
          nachKontoId: null,
          contactId: null,
          beleg: null,
        })),
    );
}

/** Warum eine freie Überweisung oder Umbuchung so nicht hinausgeht */
function freiesProblem(
  ziel: { iban: string | null; bic: string },
  nach: Bankkonto | undefined,
  inaktiv: boolean,
  anschrift: SepaAddress | undefined,
): string | null {
  if (nach && (nach.closedOn || nach.excludedAt)) return "Das Zielkonto wird nicht mehr geführt";
  if (ziel.iban === null) return "Das Zielkonto hat keine IBAN";
  // Eine IBAN, die der Kontakt nie kannte, hat die Person so eingegeben; eine deaktivierte gilt nicht mehr
  if (inaktiv) return "Die Bankverbindung ist im Kontakt deaktiviert";
  return sepaZielProblem({ iban: ziel.iban, bic: ziel.bic }, anschrift);
}

type Bankkonto = Pick<typeof schema.bankAccounts.$inferSelect, "id" | "name" | "iban" | "closedOn" | "excludedAt">;

async function freieZeilen(rows: Vorbereitete[], heute: string): Promise<Zahlungszeile[]> {
  const contactIds = rows.flatMap((r) => r.contactId ?? []);
  const c = schema.contacts;
  const b = schema.bankAccounts;
  const [konten, kontakte, company] = await Promise.all([
    db.select({ id: b.id, name: b.name, iban: b.iban, closedOn: b.closedOn, excludedAt: b.excludedAt }).from(b),
    contactIds.length
      ? db.select({ id: c.id, name: c.name, iban: c.iban, bankverbindungen: c.bankverbindungen }).from(c).where(inArray(c.id, contactIds))
      : Promise.resolve([]),
    loadCompany(),
  ]);
  const anschrift = company.ort.trim() ? { strasse: company.strasse, plz: company.plz, ort: company.ort, land: "DE" } : undefined;
  return rows.map((r) => {
    const von = konten.find((k) => k.id === r.vonKontoId);
    const nach = konten.find((k) => k.id === r.nachKontoId);
    const kontakt = kontakte.find((k) => k.id === r.contactId);
    const iban = r.art === "eigen" ? (nach?.iban ?? null) : r.iban;
    // Platzhalter füllt sonst das Formular aus der Vorlage; von Hand getippte gingen ungefüllt an die Bank
    const zweck = zweckAusfuellen(r.zweck, r.faellig ?? heute, heute).slice(0, UEBERWEISUNGSZWECK_MAX);
    const mitDieser = (liste: readonly KontaktBankverbindung[]) => liste.find((x) => compactIban(x.iban) === iban);
    const verbindung = kontakt && mitDieser(aktiveBankverbindungen(kontakt));
    const bekannt = !kontakt || verbindung !== undefined;
    const inaktiv = !bekannt && mitDieser(kontaktBankverbindungen(kontakt!)) !== undefined;
    return {
      key: `${r.art}:${r.id}`,
      art: r.art,
      id: r.id,
      titel: r.art === "eigen" ? `Umbuchung auf ${nach?.name ?? "eigenes Konto"}` : r.empfaenger,
      untertitel: zweck || (r.art === "eigen" ? "ohne Verwendungszweck" : "Überweisung ohne Beleg"),
      empfaenger: r.art === "eigen" ? (company.kontoinhaber || company.name).trim() : r.empfaenger,
      iban,
      bic: r.bic,
      zweck,
      notiz: r.notiz,
      faellig: r.faellig,
      ausfuehrung: terminFuer(r.faellig, heute),
      betrag: r.betrag,
      problem: freiesProblem({ iban, bic: r.bic }, nach, inaktiv, anschrift) ?? (verbindung?.ausZahlung ? IBAN_UNGEPRUEFT : null),
      hinweise: bekannt ? [] : [{ text: `Im Kontakt ${kontakt?.name} steht diese IBAN nicht`, ernst: true }],
      rueckfragen: [],
      lohn: r.lohn,
      seit: today(r.createdAt),
      vonKonto: von ? { id: von.id, name: von.name } : null,
      nachKontoId: r.nachKontoId,
      contactId: r.contactId,
      beleg: null,
    };
  });
}

/** Sperrliste, Warnungen zur IBAN und Spuren einer früheren Zahlung gelten für jede Quelle */
export async function mitWarnungen(zeilen: Zahlungszeile[], now: Date, ohne?: string): Promise<Zahlungszeile[]> {
  const belegIds = zeilen.flatMap((z) => (z.beleg?.ibanSource === "kontakt" ? [z.beleg.documentId] : []));
  const d = schema.documents;
  const lieferanten = belegIds.length
    ? await db
        .select({ id: d.id, contactId: heutigerKontakt(d.id, d.supplierContactId) })
        .from(d)
        .where(inArray(d.id, belegIds))
    : [];
  const kontaktZu = new Map(lieferanten.map((l) => [l.id, l.contactId]));
  const [gesperrt, spuren, hinweise] = await Promise.all([
    gesperrteIbans(zeilen.flatMap((z) => z.iban ?? [])),
    schonBezahlt(
      zeilen.map((z) => ({ ...z, ...(z.beleg && { nummer: z.untertitel }) })),
      now,
      ohne,
    ),
    zielhinweise(
      zeilen.map((z) => ({ ...z, contactId: z.contactId ?? (z.beleg ? (kontaktZu.get(z.beleg.documentId) ?? null) : null) })),
      now,
    ),
  ]);
  return zeilen.map((z) => {
    const grund = z.iban ? gesperrt.get(z.iban) : undefined;
    const spur = spuren.get(z.key) ?? [];
    return {
      ...z,
      problem: grund === undefined ? z.problem : sperrText(grund),
      hinweise: [...[...(hinweise.get(z.key) ?? []), ...spur.map((x) => x.text)].map((text) => ({ text, ernst: true })), ...z.hinweise],
      rueckfragen: [...z.rueckfragen, ...spur.filter((x) => x.fragen).map((x) => x.text)],
    };
  });
}

/**
 * Alles, was zu überweisen ist, nach Fälligkeit; Löhne sieht und überweist nur, wer das Recht „Lohn“ hat. Mit `auftrag` so, wie
 * die Liste ohne ihn aussähe: Danach richtet sich, ob er noch hinausgehen darf.
 */
export async function vorbereiteteZahlungen(now = new Date(), auftrag?: Auftragsinhalt): Promise<Zahlungszeile[]> {
  const heute = today(now);
  const lohn = sichtDerAnfrage()("lohn");
  const ohne = auftrag?.transferId;
  const eigene = (await vorbereitete(ohne)).filter((e) => lohn || !e.lohn);
  const [belege, loehne, freie, steuern] = await Promise.all([
    belegzeilen([...(auftrag ? ausAuftrag(auftrag) : []), ...eigene.filter((e) => e.art === "beleg")], heute, ohne),
    lohn ? lohnzeilen(heute, auftrag) : [],
    freieZeilen(
      eigene.filter((e) => e.art !== "beleg"),
      heute,
    ),
    steuerzeilen(heute, auftrag),
  ]);
  const erledigt = await erledigteSchluessel([...loehne, ...freie, ...steuern].map((z) => z.key));
  const zeilen = await mitWarnungen(
    [...belege, ...loehne, ...freie, ...steuern].filter((z) => !erledigt.has(z.key)),
    now,
    ohne,
  );
  // Ohne Fälligkeit nach dem Rechnungsdatum, sonst ans Ende
  const reihe = (z: Zahlungszeile) => z.faellig ?? z.beleg?.documentDate ?? "9999";
  return zeilen.sort((a, b) => reihe(a).localeCompare(reihe(b)) || a.titel.localeCompare(b.titel, "de"));
}
