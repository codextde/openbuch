import {
  addMonthsAnchored,
  type Cents,
  kalenderjahr,
  kuenftigerZahltag,
  LOHNBUERO_ARTEN,
  lohnbueroSummen,
  lohnbueroUst,
  type LohnbueroZahlung,
  type LohnbueroZeile,
  monatsgrenzen,
  monatsname,
  vorigerWerktag,
} from "@haben/core";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { lohnbuchungen, lohnbuchungStornos, lohnbuchungZeilen, type LohnbuchungQuelle } from "../../db/openbuch/lohnbuero.ts";
import { kleinunternehmerStand, loadCompany } from "../stammdaten/index.ts";
import { dateienDer } from "./dateien.ts";
import { type Forderung, offeneLohnposten, ZU_ZAHLEN, type ZuZahlen } from "./offen.ts";

const b = lohnbuchungen;
const s = lohnbuchungStornos;
const z = lohnbuchungZeilen;

export interface LohnbuchungKurz {
  id: string;
  /** JJJJ-MM */
  monat: string;
  zahltag: string;
  bezeichnung: string;
  quelle: LohnbuchungQuelle;
  /** Alles im Soll: Löhne, Abgaben und Leistungen */
  aufwand: Cents;
  zuZahlen: Record<ZuZahlen, Cents>;
  offen: Record<ZuZahlen, Cents>;
  storniert: boolean;
  dateien: number;
}

export interface Lohnbuchungsliste {
  buchungen: LohnbuchungKurz[];
  gesamt: Record<ZuZahlen, Cents>;
  forderungen: Record<Forderung, Cents>;
}

const jeArt = (wert: (art: ZuZahlen) => Cents) => Object.fromEntries(ZU_ZAHLEN.map((art) => [art, wert(art)])) as Record<ZuZahlen, Cents>;

async function zeilenJe(ids: readonly string[], q: Db | Tx = db): Promise<Map<string, LohnbueroZeile[]>> {
  const map = new Map<string, LohnbueroZeile[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return map;
  const zeilen = await q
    .select()
    .from(z)
    .where(inArray(z.lohnbuchungId, [...ids]))
    .orderBy(asc(z.position));
  for (const { lohnbuchungId, art, betrag, text, ustBrutto, kost1, kost2 } of zeilen)
    map.get(lohnbuchungId)!.push({ art, betrag, text, ustBrutto, kost1, kost2 });
  return map;
}

/** Alle Lohnbuchungen, die neueste zuerst, mit dem offenen Teil je Verbindlichkeit */
export async function lohnbuchungenListe(): Promise<Lohnbuchungsliste> {
  const { kontenrahmen } = await loadCompany();
  const [rows, offen] = await Promise.all([
    db.select({ buchung: b, storno: s.id }).from(b).leftJoin(s, eq(s.lohnbuchungId, b.id)).orderBy(desc(b.monat), desc(b.angelegtAt)),
    offeneLohnposten(kontenrahmen),
  ]);
  const ids = rows.map((r) => r.buchung.id);
  const [zeilen, dateien] = await Promise.all([zeilenJe(ids), dateienDer(ids)]);
  return {
    buchungen: rows.map(({ buchung, storno }) => {
      const eigene = zeilen.get(buchung.id)!;
      return {
        id: buchung.id,
        monat: buchung.monat.slice(0, 7),
        zahltag: buchung.zahltag,
        bezeichnung: buchung.bezeichnung,
        quelle: buchung.quelle,
        aufwand: lohnbueroSummen(eigene).soll,
        zuZahlen: jeArt((art) => eigene.filter((zeile) => zeile.art === art).reduce((summe, zeile) => summe + zeile.betrag, 0)),
        offen: jeArt((art) => (storno ? 0 : offen.von(buchung.id, art))),
        storniert: storno !== null,
        dateien: dateien.filter((d) => d.lohnbuchungId === buchung.id).length,
      };
    }),
    gesamt: offen.gesamt,
    forderungen: offen.forderungen,
  };
}

export interface LohnbuchungDetail {
  id: string;
  monat: string;
  zahltag: string;
  bezeichnung: string;
  quelle: LohnbuchungQuelle;
  angelegtAt: string;
  zeilen: (LohnbueroZeile & { konto: string; ust: Cents })[];
  summe: Cents;
  offen: Record<ZuZahlen, Cents>;
  dateien: { id: string; filename: string; mimeType: string; size: number }[];
  storno: { grund: string; am: string } | null;
  ersetztId: string | null;
  /** Die Buchung, die diese stornierte berichtigt */
  ersetztDurch: string | null;
  buchungsdatum: string;
  /** Buchung im Journal */
  entryId: string;
}

export async function lohnbuchungDetail(id: string): Promise<LohnbuchungDetail | null> {
  const [row] = await db.select({ buchung: b, storno: s }).from(b).leftJoin(s, eq(s.lohnbuchungId, b.id)).where(eq(b.id, id));
  if (!row) return null;
  const e = schema.journalEntries;
  const [entry] = await db
    .select({ id: e.id, datum: e.date, kontenrahmen: e.kontenrahmen })
    .from(e)
    .where(and(eq(e.sourceType, "lohnbuero"), eq(e.sourceId, id), isNull(e.reversesId)));
  const { buchung, storno } = row;
  const kontenrahmen = entry!.kontenrahmen;
  const [zeilen, dateien, [nachfolger], offen] = await Promise.all([
    zeilenJe([id]),
    dateienDer([id]),
    db.select({ id: b.id }).from(b).where(eq(b.ersetztId, id)),
    offeneLohnposten(kontenrahmen),
  ]);
  const eigene = zeilen.get(id)!;
  return {
    id,
    monat: buchung.monat.slice(0, 7),
    zahltag: buchung.zahltag,
    bezeichnung: buchung.bezeichnung,
    quelle: buchung.quelle,
    angelegtAt: new Date(buchung.angelegtAt).toISOString(),
    zeilen: eigene.map((zeile) => ({ ...zeile, konto: LOHNBUERO_ARTEN[zeile.art][kontenrahmen], ust: lohnbueroUst(zeile) })),
    summe: lohnbueroSummen(eigene).soll,
    offen: jeArt((art) => (storno ? 0 : offen.von(id, art))),
    dateien: dateien.map(({ lohnbuchungId: _, ...datei }) => datei),
    storno: storno ? { grund: storno.grund, am: new Date(storno.storniertAt).toISOString() } : null,
    ersetztId: buchung.ersetztId,
    ersetztDurch: nachfolger?.id ?? null,
    buchungsdatum: entry!.datum,
    entryId: entry!.id,
  };
}

export interface Lohnbuchungsvorlage {
  /** Monat und Zahltag, die als Nächstes dran sind */
  monat: string;
  zahltag: string;
  /** Die letzte Lohnbuchung als Vorlage */
  letzte: { monat: string; zeilen: LohnbueroZeile[] } | null;
}

const naechsterMonat = (erster: string) => addMonthsAnchored(erster, 1, 1);

/** Zahltag eines Monats nach dem Muster der letzten Läufe, ohne Läufe der letzte Werktag des Monats */
function zahltagVorschlag(monat: string, laeufe: { monat: string; zahltag: string }[], bundesland: Parameters<typeof vorigerWerktag>[1]): string {
  const [jahr, monatNr] = monat.split("-").map(Number) as [number, number];
  if (laeufe.length === 0) return vorigerWerktag(monatsgrenzen(jahr, monatNr).letzter, bundesland);
  return kuenftigerZahltag(
    laeufe.map((l) => ({ jahr: kalenderjahr(l.monat), monat: Number(l.monat.slice(5, 7)), zahltag: l.zahltag })),
    jahr,
    monatNr,
    bundesland,
  );
}

/** Regelmäßige Läufe, die nicht storniert sind, der jüngste zuerst; eine Nachberechnung trägt eine Bezeichnung und zählt nicht */
export async function regelmaessigeLaeufe(q: Db | Tx = db) {
  return q
    .select({ id: b.id, monat: b.monat, zahltag: b.zahltag })
    .from(b)
    .leftJoin(s, eq(s.lohnbuchungId, b.id))
    .where(isNull(s.id))
    .orderBy(sql`${b.bezeichnung} <> ''`, desc(b.monat), desc(b.angelegtAt));
}

/** Was das Formular vorschlägt: der Monat nach der letzten Buchung mit deren Zeilen, sonst der Vormonat und ein leeres Formular */
export async function lohnbuchungsvorlage(heute: string): Promise<Lohnbuchungsvorlage> {
  const { bundesland } = await loadCompany();
  const laeufe = await regelmaessigeLaeufe();
  const letzte = laeufe[0];
  const monat = letzte ? naechsterMonat(letzte.monat) : addMonthsAnchored(`${heute.slice(0, 7)}-01`, -1, 1);
  return {
    monat: monat.slice(0, 7),
    zahltag: zahltagVorschlag(monat, laeufe, bundesland),
    letzte: letzte ? { monat: letzte.monat.slice(0, 7), zeilen: (await zeilenJe([letzte.id])).get(letzte.id)! } : null,
  };
}

export async function zahltagFuer(monat: string): Promise<string> {
  const { bundesland } = await loadCompany();
  return zahltagVorschlag(`${monat}-01`, await regelmaessigeLaeufe(), bundesland);
}

/** Was das Formular über die Firma wissen muss; ob sie Kleinunternehmer ist, hängt am Monat der Abrechnung */
export async function lohnbueroFirma() {
  const { kontenrahmen, rechtsform } = await loadCompany();
  return { kontenrahmen, rechtsform, kleinunternehmerStand: await kleinunternehmerStand() };
}

export async function gibtEsLohnbuchungen(q: Db | Tx = db): Promise<boolean> {
  const [eine] = await q.select({ id: b.id }).from(b).leftJoin(s, eq(s.lohnbuchungId, b.id)).where(isNull(s.id)).limit(1);
  return eine !== undefined;
}

/** Was von den Lohnbuchungen noch zu zahlen ist, die neueste zuerst, für die Vorschläge im Bankabgleich */
export async function offeneLohnzahlungen(): Promise<LohnbueroZahlung[]> {
  if (!(await gibtEsLohnbuchungen())) return [];
  const { kontenrahmen } = await loadCompany();
  const [laeufe, offen] = await Promise.all([regelmaessigeLaeufe(), offeneLohnposten(kontenrahmen)]);
  const zeilen = await zeilenJe(laeufe.map((l) => l.id));
  return [...laeufe]
    .sort((a, b) => b.monat.localeCompare(a.monat))
    .flatMap((lauf) => {
      const monat = monatsname(kalenderjahr(lauf.monat), Number(lauf.monat.slice(5, 7)));
      const kassen = new Map<string, Cents>();
      for (const z of zeilen.get(lauf.id)!) if (z.art === "sozialversicherung") kassen.set(z.text ?? "", (kassen.get(z.text ?? "") ?? 0) + z.betrag);
      // Welche Kasse eine Nachberechnung mindert, sagt das Konto nur, wenn es eine ist
      const beitrag = (betrag: Cents) => (kassen.size === 1 ? offen.betrag(lauf.id, "sozialversicherung") : betrag);
      return [
        { art: "netto" as const, betrag: offen.von(lauf.id, "netto"), name: null, monat },
        { art: "lohnsteuer" as const, betrag: offen.betrag(lauf.id, "lohnsteuer"), name: null, monat },
        ...[...kassen].map(([name, betrag]) => ({ art: "sozialversicherung" as const, betrag: beitrag(betrag), name: name || null, monat })),
      ].filter((z) => z.betrag > 0 && offen.von(lauf.id, z.art) >= z.betrag);
    });
}
