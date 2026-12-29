import {
  beitragstermine,
  type Bundesland,
  type Cents,
  formatEuro,
  kalenderjahr,
  kuenftigerZahltag,
  type LohnAnteil,
  type LohnbueroZeile,
  lstaFrist,
  lstaKey,
  lstaLabel,
  type LstaTurnus,
  lstaTurnusVorschlag,
  lstaZeitraumAm,
  monatsname,
} from "@haben/core";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { lohnbuchungen, lohnbuchungStornos, lohnbuchungZeilen } from "../../db/openbuch/lohnbuero.ts";
import { turnusDesJahres } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { offeneLohnposten, type ZuZahlen } from "./offen.ts";

/*
 * Termine der Lohnbuchungen für Fristen und Liquiditätsvorschau: Auszahlung am Zahltag, Lohnsteuer am zehnten Tag nach dem
 * Anmeldungszeitraum (§ 41a Abs. 1 Satz 1 EStG), Beiträge am drittletzten Bankarbeitstag des Monats (§ 23 Abs. 1 Satz 2 SGB IV).
 * Anmelden und Beitragsnachweise abgeben macht das Büro; Haben erinnert an die Zahlung.
 */

const nummer = (jahr: number, monat: number) => jahr * 12 + monat - 1;

interface Lauf {
  id: string;
  jahr: number;
  monat: number;
  zahltag: string;
  bezeichnung: string;
  zeilen: Pick<LohnbueroZeile, "art" | "betrag" | "text">[];
}

/** Alle nicht stornierten Lohnbuchungen mit ihren Beträgen, die neueste zuerst */
async function laeufe(): Promise<Lauf[]> {
  const b = lohnbuchungen;
  const z = lohnbuchungZeilen;
  const s = lohnbuchungStornos;
  const buchungen = await db
    .select({ id: b.id, monat: b.monat, zahltag: b.zahltag, bezeichnung: b.bezeichnung })
    .from(b)
    .leftJoin(s, eq(s.lohnbuchungId, b.id))
    .where(isNull(s.id))
    .orderBy(desc(b.monat), desc(b.angelegtAt));
  if (buchungen.length === 0) return [];
  const zeilen = await db
    .select({ id: z.lohnbuchungId, art: z.art, betrag: z.betrag, text: z.text })
    .from(z)
    .where(
      and(
        inArray(z.art, ["netto", "lohnsteuer", "sozialversicherung"]),
        inArray(
          z.lohnbuchungId,
          buchungen.map((l) => l.id),
        ),
      ),
    )
    .orderBy(asc(z.position));
  return buchungen.map(({ monat, ...l }) => ({
    ...l,
    jahr: kalenderjahr(monat),
    monat: Number(monat.slice(5, 7)),
    zeilen: zeilen.filter((zeile) => zeile.id === l.id),
  }));
}

const summe = (lauf: Lauf, art: LohnbueroZeile["art"]): Cents => lauf.zeilen.filter((z) => z.art === art).reduce((s, z) => s + z.betrag, 0);

/** Beiträge je Krankenkasse; ohne Namen zusammen */
function beitraege(lauf: Lauf): Map<string, Cents> {
  const jeKasse = new Map<string, Cents>();
  for (const z of lauf.zeilen) if (z.art === "sozialversicherung") jeKasse.set(z.text ?? "", (jeKasse.get(z.text ?? "") ?? 0) + z.betrag);
  return jeKasse;
}

/**
 * Anmeldungszeitraum der Lohnsteuer: die Einstellung, sonst nach § 41a Abs. 2 EStG aus der Lohnsteuer des Vorjahres, die das Büro
 * gemeldet hat, im ersten Jahr aus den gebuchten Monaten hochgerechnet. Ohne Buchungen monatlich.
 */
async function turnus(jahr: number, alle: readonly Lauf[]): Promise<LstaTurnus> {
  const stand = await turnusDesJahres(jahr);
  if (stand.eigen) return stand.turnus;
  const eigene = (j: number) => alle.filter((l) => kalenderjahr(l.zahltag) === j);
  const basis = [eigene(jahr - 1), eigene(jahr)].find((liste) => liste.length > 0);
  if (!basis) return stand.turnus;
  const monate = Math.min(12, new Set(basis.map((l) => nummer(l.jahr, l.monat))).size);
  const lohnsteuer = basis.reduce((s, l) => s + summe(l, "lohnsteuer"), 0);
  return lstaTurnusVorschlag({ year: jahr, vorjahr: { lohnsteuer: Math.max(0, lohnsteuer), monate }, ersterVollerMonat: null })!.turnus;
}

function anteileVon(lauf: Lauf, jahr: number, monat: number, zahltag: string, herkunft: LohnAnteil["herkunft"]): LohnAnteil[] {
  const ohneBeitrag = {
    jahr,
    monat,
    zahltag,
    herkunft,
    betrag: summe(lauf, "netto"),
    lohnsteuer: summe(lauf, "lohnsteuer"),
    sozialversicherung: 0,
    einzugsstelle: null,
  };
  return [
    ohneBeitrag,
    ...[...beitraege(lauf)].map(([name, betrag]) => ({
      ...ohneBeitrag,
      betrag: 0,
      lohnsteuer: 0,
      sozialversicherung: betrag,
      einzugsstelle: { art: "krankenkasse" as const, name, betriebsnummer: "" },
    })),
  ];
}

/** So lange nach dem letzten Lauf schreibt die Vorschau ihn fort; danach hat das Büro wohl aufgehört */
const FORTSCHREIBEN_MONATE = 3;

export interface LohnbueroVorschau {
  anteile: LohnAnteil[];
  /** Monate (Jahr mal zwölf plus Monat), die eine Lohnbuchung oder ihre Fortschreibung abdeckt */
  monate: ReadonlySet<string>;
  lstTurnus: Record<number, LstaTurnus>;
}

/** Gebuchte Läufe und bis `bis` der letzte regelmäßige Lauf fortgeschrieben; null ohne Lohnbuchungen */
export async function lohnbueroVorschau(heute: string, bis: string): Promise<LohnbueroVorschau | null> {
  const alle = await laeufe();
  if (alle.length === 0) return null;
  const { bundesland } = await loadCompany();
  const anteile = alle.flatMap((l) => anteileVon(l, l.jahr, l.monat, l.zahltag, "gebucht"));
  const abgedeckt = new Set(alle.map((l) => nummer(l.jahr, l.monat)));
  const regelmaessig = alle.filter((l) => l.bezeichnung === "");
  const letzter = regelmaessig[0];
  const jetzt = nummer(kalenderjahr(heute), Number(heute.slice(5, 7)));
  const ende = nummer(kalenderjahr(bis), Number(bis.slice(5, 7)));
  if (letzter && jetzt - nummer(letzter.jahr, letzter.monat) <= FORTSCHREIBEN_MONATE) {
    const erster = nummer(letzter.jahr, letzter.monat) + 1;
    const offen = Array.from({ length: Math.max(0, ende - erster + 1) }, (_, i) => erster + i).filter((n) => !abgedeckt.has(n));
    for (const n of offen) {
      const [jahr, monat] = [Math.floor(n / 12), (n % 12) + 1];
      anteile.push(...anteileVon(letzter, jahr, monat, kuenftigerZahltag(regelmaessig, jahr, monat, bundesland), "fortgeschrieben"));
      abgedeckt.add(n);
    }
  }
  const ab = kalenderjahr(heute) - 1;
  const jahre = Array.from({ length: kalenderjahr(bis) - ab + 1 }, (_, i) => ab + i);
  const lstTurnus = Object.fromEntries(await Promise.all(jahre.map(async (jahr) => [jahr, await turnus(jahr, alle)] as const)));
  return { anteile, monate: new Set([...abgedeckt].map((n) => `${Math.floor(n / 12)}-${(n % 12) + 1}`)), lstTurnus };
}

/** Wann die Verbindlichkeiten einer Lohnbuchung zu zahlen sind; für Vermögensbildung und Einbehalte gibt es keinen gesetzlichen Tag */
export async function lohnbuchungFaellig(monat: string, zahltag: string): Promise<Partial<Record<ZuZahlen, string>>> {
  const { bundesland } = await loadCompany();
  const jahr = kalenderjahr(zahltag);
  return {
    netto: zahltag,
    lohnsteuer: lstaFrist(lstaZeitraumAm(zahltag, await turnus(jahr, await laeufe())), bundesland),
    sozialversicherung: beitragstermine(kalenderjahr(monat), Number(monat.slice(5, 7))).faelligkeit,
  };
}

export interface LohnbueroFrist {
  id: string;
  art: "lsta" | "sv";
  datum: string;
  titel: string;
  detail: string;
  offen: boolean;
  /** Lohnbuchung, zu der die Zahlung gehört */
  lohnbuchungId: string;
}

/** Zahlungen an Finanzamt und Krankenkassen aus den Lohnbuchungen, offen, solange der Saldo des Kontos sie nicht deckt */
export async function lohnbueroFristen(bundesland: Bundesland | null): Promise<LohnbueroFrist[]> {
  const alle = await laeufe();
  if (alle.length === 0) return [];
  const offen = await offeneLohnposten((await loadCompany()).kontenrahmen);
  const turnusJe = new Map<number, LstaTurnus>();
  for (const jahr of new Set(alle.map((l) => kalenderjahr(l.zahltag)))) turnusJe.set(jahr, await turnus(jahr, alle));

  const lohnsteuer = new Map<string, LohnbueroFrist & { betrag: Cents }>();
  const sv = new Map<string, LohnbueroFrist & { betrag: Cents }>();
  const sammeln = (map: typeof sv, frist: LohnbueroFrist & { betrag: Cents }) => {
    const vorher = map.get(frist.id);
    map.set(frist.id, vorher ? { ...vorher, betrag: vorher.betrag + frist.betrag, offen: vorher.offen || frist.offen } : frist);
  };
  for (const lauf of alle) {
    const steuer = summe(lauf, "lohnsteuer");
    if (steuer !== 0) {
      const zeitraum = lstaZeitraumAm(lauf.zahltag, turnusJe.get(kalenderjahr(lauf.zahltag))!);
      sammeln(lohnsteuer, {
        id: `lohnbuero-lst-${lstaKey(zeitraum)}`,
        art: "lsta",
        datum: lstaFrist(zeitraum, bundesland),
        titel: `Lohnsteuer ${lstaLabel(zeitraum)} zahlen`,
        detail: "die Anmeldung gibt dein Lohnbüro ab",
        offen: offen.von(lauf.id, "lohnsteuer") > 0,
        lohnbuchungId: lauf.id,
        betrag: steuer,
      });
    }
    const beitrag = summe(lauf, "sozialversicherung");
    if (beitrag !== 0) {
      sammeln(sv, {
        id: `lohnbuero-sv-${lauf.jahr}-${String(lauf.monat).padStart(2, "0")}`,
        art: "sv",
        datum: beitragstermine(lauf.jahr, lauf.monat).faelligkeit,
        titel: `SV-Beiträge ${monatsname(lauf.jahr, lauf.monat)} zahlen`,
        detail: "die Beitragsnachweise gibt dein Lohnbüro ab",
        offen: offen.von(lauf.id, "sozialversicherung") > 0,
        lohnbuchungId: lauf.id,
        betrag: beitrag,
      });
    }
  }
  return [...lohnsteuer.values(), ...sv.values()].map(({ betrag, ...f }) => ({ ...f, detail: `${formatEuro(betrag)} laut Lohnbuchung, ${f.detail}` }));
}
