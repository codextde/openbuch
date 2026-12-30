import {
  type Cents,
  EIGENKAPITAL_STELLEN,
  gewinnermittlungImJahr,
  isKommanditgesellschaft,
  isPersonengesellschaft,
  type KapitalStelle,
  type Kontenentwicklung,
  type KommanditistenErgebnis,
  type KommanditistenJahr,
  kommanditistenverluste,
} from "@haben/core";
import { min } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { bilanzBeginn } from "../../buchhaltung/index.ts";
import { jahrDesTages, loadCompany } from "../../stammdaten/index.ts";
import { verteilungMitKonten } from "./gewinnverteilung.ts";
import type { KapitalJeGesellschafter } from "./kapital.ts";
import { steuerangabenAb, type Steuerangaben } from "./steuerangaben.ts";

/*
 * Kommanditisten über alle Jahre mit Bilanz: Kapitalkonto, Verlust und Haftung aus dem Journal, dazu Ergänzungsbilanz und
 * Bescheide aus den Angaben. Gerechnet wird in @haben/core (openbuch/kommanditist.ts).
 */

export interface Kommanditist {
  number: number;
  name: string;
  /** Eine Verteilung ist noch nicht gebucht: Kapital und Ergebnis sind vorläufig */
  vorlaeufig: boolean;
  /** Das Verrechnungskonto steht am Stichtag im Minus */
  ueberzogen: Cents;
  aufstellung: KommanditistenErgebnis;
}

const LEER: Kontenentwicklung = { anfang: 0, einlagen: 0, entnahmen: 0, ergebnis: 0, umbuchungen: 0, ende: 0 };
/** Eingeforderte, aber nicht gezahlte Einlagen stehen als Forderung in der Bilanz; geleistet sind sie nicht (§ 171 Abs. 1 HGB) */
const GELEISTET: readonly KapitalStelle[] = [...EIGENKAPITAL_STELLEN, "ausstehend"];
/** Vereinbarte Einlage und was auf sie noch fehlt: Gezahlt ist die Summe */
const EINLAGE: readonly KapitalStelle[] = ["fest", "nichtEingefordert", "ausstehend"];

/** Ein Jahr eines Kommanditisten für die Aufstellung; `anteil` ist sein Ergebnis, solange die Verteilung nicht gebucht ist */
function kommanditistenjahr(
  year: number,
  { konten, haftsumme }: KapitalJeGesellschafter,
  offen: { anteil: Cents; amKapital: Cents } | null,
  angaben: Steuerangaben | undefined,
  vorjahr: Steuerangaben | undefined,
): KommanditistenJahr {
  const stand = (stelle: KapitalStelle) => konten[stelle] ?? LEER;
  const summe = (feld: keyof Kontenentwicklung, stellen = GELEISTET) => stellen.reduce((s, stelle) => s + stand(stelle)[feld], 0);
  // Was vom Darlehens- oder Verrechnungskonto ins Kapital umgebucht ist, ist erst damit geleistet, und umgekehrt
  const umgebucht = summe("umbuchungen");
  const gebucht = Object.values(konten).reduce((s, k) => s + k.ergebnis, 0);
  const kapitalanteil = summe("ende") + (offen?.amKapital ?? 0);
  return {
    year,
    kapital: {
      anfang: summe("anfang") + (vorjahr?.ergaenzungskapital ?? 0),
      ende: kapitalanteil + (angaben?.ergaenzungskapital ?? 0),
    },
    kapitalanteil,
    ergebnis: (offen?.anteil ?? gebucht) + (angaben?.ergaenzungsergebnis ?? 0),
    einlagen: summe("einlagen") + Math.max(0, umgebucht),
    entnahmen: -summe("entnahmen") + Math.max(0, -umgebucht),
    haftsumme: haftsumme ?? 0,
    geleistet: { anfang: summe("anfang", EINLAGE), zugang: summe("einlagen", EINLAGE) + Math.max(0, summe("umbuchungen", EINLAGE)) },
    vorgabe: {
      verrechenbar: angaben?.verrechenbar ?? undefined,
      haftungGenutzt: angaben?.haftungGenutzt ?? undefined,
      ausgeglichen: angaben?.ausgeglichen ?? undefined,
    },
  };
}

/** Erstes Jahr mit Bilanz: Bilanzbeginn nach einer EÜR oder die erste Buchung */
async function erstesBilanzjahr(year: number, q: Db | Tx): Promise<number> {
  const beginn = bilanzBeginn(await loadCompany(q));
  if (beginn) return Math.min(year, await jahrDesTages(beginn, q));
  const e = schema.journalEntries;
  const [erste] = await q.select({ tag: min(e.date) }).from(e);
  return erste?.tag ? Math.min(year, await jahrDesTages(erste.tag, q)) : year;
}

/** Je Kommanditist die Aufstellung des Jahres nach § 15a EStG und § 172 HGB; leer ohne Kommanditisten oder ohne Bilanz */
export async function kommanditisten(year: number, q: Db | Tx = db): Promise<Kommanditist[]> {
  const company = await loadCompany(q);
  if (!isPersonengesellschaft(company.rechtsform) || !isKommanditgesellschaft(company.rechtsform)) return [];
  if (gewinnermittlungImJahr(company, year) !== "bilanz") return [];
  const von = await erstesBilanzjahr(year, q);
  const angaben = await steuerangabenAb(von - 1, year, q);
  const angabe = (jahr: number, partner: number) => angaben.find((a) => a.year === jahr && a.partnerNumber === partner);
  const jahre = Array.from({ length: year - von + 1 }, (_, i) => von + i);
  const gelesen: ({ jahr: number } & Awaited<ReturnType<typeof verteilungMitKonten>>)[] = [];
  for (const jahr of jahre) gelesen.push({ jahr, ...(await verteilungMitKonten(jahr, q)) });
  const letztes = gelesen.at(-1);
  const vorlaeufig = gelesen.some(({ verteilt }) => verteilt.gebucht === null && verteilt.ergebnis !== 0);
  return (letztes?.konten.rows ?? [])
    .filter((r) => r.gesellschafter.role === "teilhafter")
    .flatMap((r) => {
      const number = r.gesellschafter.number;
      const reihe = gelesen.flatMap(({ jahr, verteilt, konten }) => {
        const kapital = konten.rows.find((k) => k.gesellschafter.number === number);
        const zeile = verteilt.rows.find((z) => z.number === number);
        const { fest = 0, variabel = 0, verlust = 0 } = zeile?.ziele ?? {};
        const offen = verteilt.gebucht ? null : { anteil: zeile?.anteil.gesamt ?? 0, amKapital: fest + variabel + verlust };
        return kapital ? [kommanditistenjahr(jahr, kapital, offen, angabe(jahr, number), angabe(jahr - 1, number))] : [];
      });
      const aufstellung = kommanditistenverluste(reihe).at(-1);
      return aufstellung ? [{ number, name: r.gesellschafter.name, vorlaeufig, ueberzogen: Math.max(0, -(r.konten.darlehen?.ende ?? 0)), aufstellung }] : [];
    });
}
