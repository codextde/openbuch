import { addDays } from "@haben/core";
import {
  ANDERE_STEUERNUMMER,
  type EigeneListe,
  type ElstamHinweis,
  type ElstamListe,
  type ElstamListenperson,
  listenmonat,
  STEUERNUMMERHINWEIS,
} from "@haben/elster";
import { and, asc, countDistinct, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { elstamErgebnisse, elstamListen, elstamSendungen, elstamVorgaenge } from "../../db/openbuch/lohn-steuer.ts";
import { elstamWerteSchema, elstamWerteVon, merkmaleEintragen, vorgaengeVon } from "./elstam.ts";
import { elstamStaende } from "./elstam-werte.ts";
import { LohnError } from "./employees.ts";
import { type EmployeeRow, ladeLohndaten, type Lohndaten } from "./lohndaten.ts";

/*
 * Abgeholte Listen der ELStAM speichern, auswerten und übernehmen (elstam-eric.ts holt sie). Eine Bestätigung ohne Ablehnung
 * vermerkt die An- oder Abmeldung, eine vollständige Monatsliste die Abfrage des Monats. Gelieferte Merkmale trägt der Nutzer
 * ein, weil sie Abrechnungen ändern.
 */

type Sendung = Pick<typeof elstamSendungen.$inferSelect, "id" | "employeeId" | "art" | "datum" | "gueltigAb" | "angaben" | "transferTicket">;

/** Echt angenommene Sendungen, zu denen noch keine Liste mit ihrem Transferticket da ist */
export async function wartende(q: Db | Tx): Promise<Sendung[]> {
  const s = elstamSendungen;
  return q
    .select({ id: s.id, employeeId: s.employeeId, art: s.art, datum: s.datum, gueltigAb: s.gueltigAb, angaben: s.angaben, transferTicket: s.transferTicket })
    .from(s)
    .leftJoin(elstamListen, and(eq(elstamListen.transferTicket, s.transferTicket), eq(elstamListen.test, false)))
    .where(and(eq(s.kind, "send"), eq(s.ok, true), isNull(elstamListen.id)))
    .orderBy(asc(s.createdAt));
}

/** Nach dieser Zeit gilt eine Sendung ohne Antwort als verloren; die ELStAM antworten nach höchstens fünf Werktagen */
const ANTWORT_TAGE = 14;
export const ueberfaellig = (datum: string, heute: string) => heute > addDays(datum, ANTWORT_TAGE);

const abgelehnt = (hinweise: readonly ElstamHinweis[]) => hinweise.some((h) => h.typ !== "INFORMATION");
/** Hinweise, nach denen niemand etwas tun muss: „Keine besonderen Hinweise“ und „Abmeldung erfolgreich“ */
const UNAUFFAELLIG = new Set(["552020000", "552020001"]);
/** Die Firma ist jetzt Nebenarbeitgeber */
const WECHSEL_HAUPTARBEITGEBER = "552020103";
/** Mit diesen Hinweisen nennt das Datum das neue Referenzdatum: Wechsel, Bundeslandwechsel, Anmeldung nach sechs Wochen */
const NEUES_REFDATUM = new Set([WECHSEL_HAUPTARBEITGEBER, "552020104", "552020214"]);
const refDatumVon = (p: ElstamListenperson): string | undefined => p.hinweise.find((h) => NEUES_REFDATUM.has(h.code) && h.datum)?.datum ?? p.refDatum;

/** Vermerkt, was eine echte Liste zum Stand der Person sagt */
async function vermerken(tx: Tx, listeId: string, liste: ElstamListe, employeeId: string, p: ElstamListenperson, sendung: Sendung | undefined): Promise<void> {
  if (abgelehnt(p.hinweise) || abgelehnt(liste.hinweise)) return;
  const [bisher] = await tx
    .select()
    .from(elstamVorgaenge)
    .where(and(eq(elstamVorgaenge.employeeId, employeeId), inArray(elstamVorgaenge.art, ["anmeldung", "abmeldung"])))
    .orderBy(desc(elstamVorgaenge.datum), desc(elstamVorgaenge.createdAt))
    .limit(1);
  const ref = refDatumVon(p);
  if (sendung) {
    const gueltigAb = sendung.art === "anmeldung" ? (ref ?? sendung.gueltigAb) : sendung.gueltigAb;
    // Inzwischen von Hand vermerkt, weil die Antwort auf sich warten ließ
    if (bisher?.art === sendung.art && bisher.gueltigAb === gueltigAb) return;
    await tx.insert(elstamVorgaenge).values({ employeeId, art: sendung.art, datum: sendung.datum, gueltigAb, angaben: { ...sendung.angaben, liste: listeId } });
    return;
  }
  // Monats- und Bruttoliste führen die Beschäftigung unter Umständen mit neuem Referenzdatum; die Abmeldung muss es nennen
  if (liste.art !== "MONATSLISTE" && liste.art !== "BRUTTOLISTE") return;
  if (bisher?.art !== "anmeldung" || !ref || ref === bisher.gueltigAb) return;
  const hauptarbeitgeber = p.hinweise.some((h) => h.code === WECHSEL_HAUPTARBEITGEBER) ? false : (bisher.angaben.hauptarbeitgeber ?? true);
  await tx.insert(elstamVorgaenge).values({ employeeId, art: "anmeldung", datum: bisher.datum, gueltigAb: ref, angaben: { hauptarbeitgeber, liste: listeId } });
}

/**
 * Steuernummern, unter denen die Firma bei den ELStAM steht, die heutige zuletzt: Nach einem Wechsel des Finanzamts kommen die
 * Listen noch mit der Nummer, unter der sie ihre Leute angemeldet hat
 */
export async function eigeneSteuernummern(q: Db | Tx, heutige: string): Promise<string[]> {
  const s = elstamSendungen;
  const nummer = sql<string | null>`substring(${s.requestXml} from 'stnrAG="([0-9]{13})"')`;
  const zeilen = await q
    .select({ nummer })
    .from(s)
    .where(and(eq(s.kind, "send"), eq(s.ok, true)))
    .orderBy(asc(s.createdAt));
  return [...new Set(zeilen.flatMap((z) => (z.nummer && z.nummer !== heutige ? [z.nummer] : []))), heutige];
}

/** Der Listenmonat ist abgefragt, sobald alle Teillisten da sind und eine davon die eigene Firma nennt */
async function monatVermerken(tx: Tx, liste: ElstamListe, datum: string): Promise<void> {
  const nummer = listenmonat(liste);
  if (liste.art !== "MONATSLISTE" || !nummer || abgelehnt(liste.hinweise)) return;
  const l = elstamListen;
  const teile = Array.from({ length: Math.max(1, liste.anzahlTeillisten) }, (_, i) => `${nummer.monat.replace("-", "")}${String(i + 1).padStart(3, "0")}`);
  const [da] = await tx
    .select({ zahl: countDistinct(l.laufendeNummer), eigene: sql<number>`count(*) filter (where ${l.xml} <> '')`.mapWith(Number) })
    .from(l)
    .where(and(eq(l.test, false), eq(l.art, "MONATSLISTE"), inArray(l.laufendeNummer, teile)));
  if (da!.zahl < teile.length || da!.eigene === 0) return;
  await tx
    .insert(elstamVorgaenge)
    .values({ employeeId: null, art: "monatsabfrage", datum, gueltigAb: `${nummer.monat}-01`, angaben: {} })
    .onConflictDoNothing();
}

/**
 * Speichert eine Liste und was sie zu jeder Person sagt; ohne Wirkung, wenn sie schon da ist. Nur eine früher verworfene füllt
 * sich nachträglich, etwa nachdem die Steuernummer in den Einstellungen berichtigt ist
 */
export async function speichereListe(tx: Tx, bereitstellungId: string, { xml, liste, fehler }: EigeneListe, test: boolean, heute: string): Promise<boolean> {
  // Steht jemand unter der früheren und der heutigen Steuernummer, gilt die heutige
  const personen = new Map(liste?.personen.map((p) => [p.idnr, p]));
  const ids = [...personen.keys()];
  const zeilen = ids.length === 0 ? [] : await tx.select().from(schema.employees).where(inArray(schema.employees.steuerId, ids));
  // Nach einer Wiedereinstellung hat dieselbe Person zwei Zeilen: Gemeint ist die der Sendung, sonst die jüngste Beschäftigung
  const sendungen = liste && !test && liste.transferTicket ? (await wartende(tx)).filter((s) => s.transferTicket === liste.transferTicket) : [];
  const zu = (idnr: string) => {
    const eigene = zeilen.filter((e) => e.steuerId === idnr).sort((a, b) => a.eintritt.localeCompare(b.eintritt));
    return eigene.find((e) => sendungen.some((s) => s.employeeId === e.id)) ?? eigene.at(-1);
  };
  const werte = {
    test,
    art: liste?.art ?? "",
    laufendeNummer: liste?.laufendeNummer ?? "",
    anzahlTeillisten: liste?.anzahlTeillisten ?? 0,
    transferTicket: liste?.transferTicket ?? "",
    hinweise: liste?.hinweise ?? [],
    unbekannt: ids.filter((id) => !zu(id)),
    fehler,
    xml,
    datum: heute,
  };
  const neu = tx.insert(elstamListen).values({ bereitstellungId, ...werte });
  const target = elstamListen.bereitstellungId;
  const [gespeichert] = await (xml === ""
    ? neu.onConflictDoNothing({ target })
    : neu.onConflictDoUpdate({ target, set: werte, setWhere: eq(elstamListen.xml, "") })
  ).returning({ id: elstamListen.id });
  if (!gespeichert) return false;
  for (const p of personen.values()) {
    const e = zu(p.idnr);
    if (!e) continue;
    const { idnr: _, ...inhalt } = p;
    const nichtsZuTun = p.merkmale.length === 0 && p.beitraege.length === 0 && p.hinweise.every((h) => UNAUFFAELLIG.has(h.code));
    await tx.insert(elstamErgebnisse).values({ listeId: gespeichert.id, employeeId: e.id, inhalt, erledigtAm: nichtsZuTun ? new Date() : null });
    if (!test)
      await vermerken(
        tx,
        gespeichert.id,
        liste!,
        e.id,
        p,
        sendungen.find((s) => s.employeeId === e.id),
      );
  }
  if (liste && !test) await monatVermerken(tx, liste, heute);
  return true;
}

/** Merkmale, die ohne die Liste in einem Monat (JJJJ-MM) gelten */
const werteImMonat = (daten: Lohndaten, e: EmployeeRow) => (monat: string) => {
  const [jahr, m] = monat.split("-").map(Number) as [number, number];
  return elstamWerteVon(daten.imMonat(e, jahr, m));
};

/** Trägt gelieferte Merkmale ein, in der Folge der Listen; mit `merkmale` false sind sie nur gelesen. Testlisten ändern nie Lohndaten */
export async function elstamUebernehmen(actor: string, ids: readonly string[], merkmale: boolean): Promise<void> {
  await withActor(actor, async (tx) => {
    const zeilen = await tx
      .select({ ergebnis: elstamErgebnisse, liste: elstamListen, e: schema.employees })
      .from(elstamErgebnisse)
      .innerJoin(elstamListen, eq(elstamListen.id, elstamErgebnisse.listeId))
      .innerJoin(schema.employees, eq(schema.employees.id, elstamErgebnisse.employeeId))
      .where(and(inArray(elstamErgebnisse.id, [...ids]), isNull(elstamErgebnisse.erledigtAm)))
      .orderBy(asc(elstamListen.laufendeNummer), asc(elstamListen.createdAt))
      .for("update");
    for (const { ergebnis, liste, e } of zeilen) {
      if (merkmale && !liste.test) {
        const daten = await ladeLohndaten(tx, [e.id]);
        const bisher = werteImMonat(daten, e);
        for (const stand of elstamStaende(ergebnis.inhalt, bisher)) {
          const geprueft = elstamWerteSchema.safeParse(stand.werte);
          if (!geprueft.success) throw new LohnError(`${e.vorname} ${e.nachname}: ${geprueft.error.issues[0]!.message}`);
          await merkmaleEintragen(tx, e, { datum: liste.datum, ab: stand.ab, werte: stand.werte, liste: liste.id });
        }
      }
      await tx.update(elstamErgebnisse).set({ erledigtAm: new Date() }).where(eq(elstamErgebnisse.id, ergebnis.id));
    }
  });
}

/** Offene Sendungen, gelieferte Merkmale und die letzten Listen für die Seite */
export async function elstamEricStand(heute: string) {
  const [sendungen, vorgaenge, offen, listen] = await Promise.all([
    wartende(db),
    vorgaengeVon(db),
    db
      .select({ ergebnis: elstamErgebnisse, art: elstamListen.art, test: elstamListen.test, datum: elstamListen.datum, e: schema.employees })
      .from(elstamErgebnisse)
      .innerJoin(elstamListen, eq(elstamListen.id, elstamErgebnisse.listeId))
      .innerJoin(schema.employees, eq(schema.employees.id, elstamErgebnisse.employeeId))
      .where(isNull(elstamErgebnisse.erledigtAm))
      .orderBy(asc(elstamListen.laufendeNummer), asc(elstamErgebnisse.createdAt)),
    db.select().from(elstamListen).orderBy(desc(elstamListen.createdAt)).limit(12),
  ]);
  const daten = await ladeLohndaten(
    db,
    offen.map((o) => o.e.id),
  );
  return {
    wartend: sendungen
      // Wer die Meldung inzwischen von Hand vermerkt hat, wartet nicht mehr
      .filter((s) => !vorgaenge.some((v) => v.employeeId === s.employeeId && v.art === s.art && v.datum >= s.datum))
      .map((s) => ({ employeeId: s.employeeId, art: s.art, datum: s.datum, ueberfaellig: ueberfaellig(s.datum, heute) })),
    empfangen: offen.map(({ ergebnis, art, test, datum, e }) => {
      const { staende, fehler } = lesbar(() => elstamStaende(ergebnis.inhalt, werteImMonat(daten, e)));
      return {
        id: ergebnis.id,
        employeeId: e.id,
        name: `${e.vorname} ${e.nachname}`,
        art,
        test,
        datum,
        staende,
        fehler,
        abgelehnt: abgelehnt(ergebnis.inhalt.hinweise),
        hinweise: ergebnis.inhalt.hinweise.filter((h) => !UNAUFFAELLIG.has(h.code)).map((h) => h.text),
        /** Beiträge zur privaten Versicherung für jemanden, der hier gesetzlich versichert ist */
        beitraegeOhnePrivat: ergebnis.inhalt.beitraege.length > 0 && e.krankenversicherung !== "privat",
        andereKirche: ergebnis.inhalt.merkmale.some((m) => m.konfessionPartner !== null && m.konfessionPartner !== m.konfession),
      };
    }),
    listen: listen.map((l) => ({
      id: l.id,
      art: l.art,
      test: l.test,
      datum: l.datum,
      monat: listenmonat(l)?.monat ?? null,
      hinweise: l.hinweise.filter((h) => h.typ !== "INFORMATION" || h.code === STEUERNUMMERHINWEIS || h.code === ANDERE_STEUERNUMMER.code).map((h) => h.text),
      unbekannt: l.unbekannt,
      fehler: l.fehler,
      bestaetigt: l.bestaetigtAm !== null,
    })),
  };
}

function lesbar(lesen: () => ReturnType<typeof elstamStaende>) {
  try {
    return { staende: lesen(), fehler: null };
  } catch (error) {
    if (!(error instanceof LohnError)) throw error;
    return { staende: [], fehler: error.message };
  }
}
