import {
  addDays,
  aktiveBankverbindungen,
  targetTagAb,
  targetTagBis,
  compactIban,
  datumText,
  formatEuro,
  kalenderjahr,
  monatsname,
  sepaZielProblem,
} from "@haben/core";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { today } from "../../today.ts";
import { lohnZahlungen, transferCandidates, type TransferCandidate } from "../bank/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { juengsteIbanWechsel } from "./iban-wechsel.ts";
import { ZahlungError } from "./zahlung-error.ts";
import { ueberweisungenJeBeleg, type UeberwiesenerLohn, ueberwieseneLoehne, unterwegs, type UeberweisungPosten } from "./posten.ts";
import { gesperrteIbans, sperrText } from "./sperrliste.ts";
import { vorbereitete, type Vorbereitete } from "./vorbereiten.ts";
import { steuerzeilen } from "./steuerzeilen.ts";
import type { Zahlungszeile } from "./zeile.ts";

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

const SCHON_BEAUFTRAGT = "Dazu gibt es schon einen Auftrag an die Bank. Hat sie ihn nicht ausgeführt, vermerke das unter „An die Bank“ oder „Erzeugt“.";

function belegzeile(c: TransferCandidate, gesamt: number, posten: UeberweisungPosten[], eigene: Vorbereitete | undefined, heute: string): Zahlungszeile {
  const aufDemWeg = Math.min(unterwegs(posten), c.open);
  const rest = c.open - aufDemWeg;
  const faellig = eigene?.faellig ?? c.dueDate;
  const betrag = Math.min(eigene?.betrag ?? (rest || c.open), c.open);
  // Bei einer Datei weiß nur die Person, ob sie hochgeladen ist, und bestätigt eine zweite. Einen Auftrag an die Bank kennt OpenBuch
  const beimAuftrag = aufDemWeg + betrag > c.open && posten.some((p) => p.auftrag !== null && p.stand !== "nicht_ausgefuehrt" && !p.zugeordnet);
  const [letzte] = posten;
  const hinweise = [
    ...(c.warning ? [{ text: c.warning, ernst: false }] : []),
    ...(aufDemWeg > 0
      ? [{ text: rest > 0 ? `Davon ${formatEuro(aufDemWeg)} schon unterwegs` : "Der offene Betrag ist schon unterwegs", ernst: rest === 0 }]
      : []),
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
    vonKonto: null,
    nachKontoId: null,
    contactId: null,
    beleg: {
      documentId: c.documentId,
      gesamt,
      bezahlt: gesamt - c.open,
      offen: c.open,
      unterwegs: aufDemWeg,
      documentDate: c.documentDate,
      // Skonto gilt nur auf die ganze Rechnung, nicht auf eine Teilzahlung
      skontoTerms: aufDemWeg > 0 || eigene ? [] : c.skontoTerms,
      ibanDecisionNeeded: c.ibanDecisionNeeded,
      problemImKontakt: c.problemImKontakt,
      ibanSource: c.ibanSource,
      weitere: c.bankverbindungen.some((b) => !b.bevorzugt && compactIban(b.iban) === c.iban),
      letzte: letzte ? { erzeugtAm: letzte.erzeugtAm, betrag: letzte.betrag } : null,
    },
  };
}

async function belegzeilen(eigene: Vorbereitete[], heute: string): Promise<Zahlungszeile[]> {
  const candidates = await transferCandidates();
  const ids = candidates.map((c) => c.documentId);
  const brutto = ids.length
    ? await db.select({ id: schema.documents.id, gross: schema.documents.gross }).from(schema.documents).where(inArray(schema.documents.id, ids))
    : [];
  const gesamt = new Map(brutto.map((d) => [d.id, d.gross]));
  const posten = await ueberweisungenJeBeleg(ids);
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
    ? `Zur stornierten Abrechnung des Monats sind schon ${formatEuro(schon.betrag)} überwiesen. Fehlt noch etwas, bereite den Unterschied als eigene Überweisung vor. Hat die Bank nicht ausgeführt, vermerke das unter „Erzeugt“.`
    : null;

/** Eine Datei von der Seite Lohn geht nicht zusätzlich zu einem Auftrag an die Bank hinaus */
export async function lohnOhneAuftragPruefen(payslipIds: readonly string[]): Promise<void> {
  const schon = await ueberwieseneLoehne(payslipIds);
  if ([...schon.values()].some((l) => l.auftrag)) throw new ZahlungError(SCHON_BEAUFTRAGT);
}

/** Lohnabrechnungen dieses und des vorigen Monats, zu denen noch keine Überweisung erzeugt ist */
async function lohnzeilen(heute: string): Promise<Zahlungszeile[]> {
  const monate = [addDays(`${heute.slice(0, 7)}-01`, -1), heute].map((d) => ({ year: kalenderjahr(d), month: Number(d.slice(5, 7)) }));
  const stand = await Promise.all(monate.map(({ year, month }) => lohnZahlungen(year, month)));
  const schonDa = await ueberwieseneLoehne(stand.flatMap((s) => s.abrechnungen.map((a) => a.payslipId)));
  return stand
    .filter((s) => s.nurNochOffen !== 0)
    .flatMap(({ abrechnungen, nurNochOffen }) =>
      abrechnungen
        .filter((a) => !schonDa.get(a.payslipId)?.selbst)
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
          vonKonto: null,
          nachKontoId: null,
          contactId: null,
          beleg: null,
        })),
    );
}

async function freieZeilen(rows: Vorbereitete[], heute: string): Promise<Zahlungszeile[]> {
  const contactIds = rows.flatMap((r) => r.contactId ?? []);
  const c = schema.contacts;
  const [konten, kontakte, company] = await Promise.all([
    db.select({ id: schema.bankAccounts.id, name: schema.bankAccounts.name, iban: schema.bankAccounts.iban }).from(schema.bankAccounts),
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
    const bekannt = kontakt ? aktiveBankverbindungen(kontakt).some((b) => compactIban(b.iban) === iban) : true;
    return {
      key: `${r.art}:${r.id}`,
      art: r.art,
      id: r.id,
      titel: r.art === "eigen" ? `Umbuchung auf ${nach?.name ?? "eigenes Konto"}` : r.empfaenger,
      untertitel: r.zweck || (r.art === "eigen" ? "ohne Verwendungszweck" : "Überweisung ohne Beleg"),
      empfaenger: r.art === "eigen" ? (company.kontoinhaber || company.name).trim() : r.empfaenger,
      iban,
      bic: r.bic,
      zweck: r.zweck,
      notiz: r.notiz,
      faellig: r.faellig,
      ausfuehrung: terminFuer(r.faellig, heute),
      betrag: r.betrag,
      problem: iban === null ? "Das Zielkonto hat keine IBAN" : sepaZielProblem({ iban, bic: r.bic }, anschrift),
      hinweise: bekannt ? [] : [{ text: `Im Kontakt ${kontakt?.name} steht diese IBAN nicht`, ernst: true }],
      vonKonto: von ? { id: von.id, name: von.name } : null,
      nachKontoId: r.nachKontoId,
      contactId: r.contactId,
      beleg: null,
    };
  });
}

/** Sperrliste und frisch geänderte IBANs gelten für jede Quelle */
async function mitWarnungen(zeilen: Zahlungszeile[], now: Date): Promise<Zahlungszeile[]> {
  const belegIds = zeilen.flatMap((z) => (z.beleg?.ibanSource === "kontakt" ? [z.beleg.documentId] : []));
  const lieferanten = belegIds.length
    ? await db
        .select({ id: schema.documents.id, contactId: schema.documents.supplierContactId })
        .from(schema.documents)
        .innerJoin(schema.contacts, eq(schema.contacts.id, schema.documents.supplierContactId))
        .where(inArray(schema.documents.id, belegIds))
    : [];
  const kontaktZu = new Map(lieferanten.map((l) => [l.id, l.contactId]));
  const kontaktVon = (z: Zahlungszeile) => z.contactId ?? (z.beleg ? (kontaktZu.get(z.beleg.documentId) ?? null) : null);
  const [gesperrt, gewechselt] = await Promise.all([
    gesperrteIbans(zeilen.flatMap((z) => z.iban ?? [])),
    juengsteIbanWechsel(
      zeilen.flatMap((z) => {
        const contactId = kontaktVon(z);
        return contactId && z.iban ? [{ contactId, iban: z.iban }] : [];
      }),
      now,
    ),
  ]);
  return zeilen.map((z) => {
    const grund = z.iban ? gesperrt.get(z.iban) : undefined;
    const seit = gewechselt.get(`${kontaktVon(z)} ${z.iban}`);
    const wechsel = `IBAN erst seit dem ${seit ? datumText(seit) : ""} im Kontakt, davor eine andere: vor dem Überweisen über einen bekannten Weg nachfragen`;
    return {
      ...z,
      problem: grund === undefined ? z.problem : sperrText(grund),
      hinweise: seit ? [{ text: wechsel, ernst: true }, ...z.hinweise] : z.hinweise,
    };
  });
}

/** Alles, was zu überweisen ist, nach Fälligkeit */
export async function vorbereiteteZahlungen(now = new Date()): Promise<Zahlungszeile[]> {
  const heute = today(now);
  const eigene = await vorbereitete();
  const [belege, loehne, freie, steuern] = await Promise.all([
    belegzeilen(
      eigene.filter((e) => e.art === "beleg"),
      heute,
    ),
    lohnzeilen(heute),
    freieZeilen(
      eigene.filter((e) => e.art !== "beleg"),
      heute,
    ),
    steuerzeilen(heute),
  ]);
  const zeilen = await mitWarnungen([...belege, ...loehne, ...freie, ...steuern], now);
  // Ohne Fälligkeit nach dem Rechnungsdatum, sonst ans Ende
  const reihe = (z: Zahlungszeile) => z.faellig ?? z.beleg?.documentDate ?? "9999";
  return zeilen.sort((a, b) => reihe(a).localeCompare(reihe(b)) || a.titel.localeCompare(b.titel, "de"));
}
