import { auslagenSumme, type Cents, compactIban, isPersonengesellschaft, isValidIban, reiseBericht } from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { posten } from "../../db/openbuch/posten.ts";
import { reisen, reiseStornos } from "../../db/openbuch/reisen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { kostenstellenZurWahl } from "../kostenstellen/index.ts";
import { type Postenbewegung, postenBestaende, postenBestand, postenBewegungenVon } from "../posten/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { belegeDer } from "./belege.ts";
import type { ReiseEingabe } from "./eingabe.ts";
import { reisendeGesellschafter, reiseSichtbar } from "./person.ts";
import { stornoGesperrt } from "./stornieren.ts";
import { ueberweisungFuerDieSeite } from "./ueberweisen.ts";

/* Reisekosten lesen: Liste, eine Reise mit Zahlungsstand, Vorgaben fürs Formular, Abrechnung als PDF */

type Reisezeile = typeof reisen.$inferSelect;

export type Reisestand = "entwurf" | "gebucht" | "storniert";

export interface Reiselistenzeile extends Pick<Reisezeile, "id" | "nummer" | "reisender" | "name" | "ziel" | "anlass" | "beginn" | "ende"> {
  stand: Reisestand;
  /** Pauschalen, Kilometergeld, Ausgaben und ausgelegte Belege */
  betrag: Cents;
  /** Was die beschäftigte Person noch bekommt; null, wenn nichts auszuzahlen ist */
  offen: Cents | null;
}

const standVon = (r: Pick<Reisezeile, "gebuchtAt">, storniert: boolean): Reisestand => (storniert ? "storniert" : r.gebuchtAt ? "gebucht" : "entwurf");

export async function reisenListe(): Promise<Reiselistenzeile[]> {
  const rows = await db
    .select({ reise: reisen, storno: reiseStornos.id, postenId: posten.id })
    .from(reisen)
    .leftJoin(reiseStornos, eq(reiseStornos.reiseId, reisen.id))
    .leftJoin(posten, eq(posten.reiseId, reisen.id))
    .where(sichtDerAnfrage()("lohn") ? undefined : inArray(reisen.reisender, ["inhaber", "gesellschafter"]))
    .orderBy(desc(reisen.beginn), desc(reisen.createdAt));
  const sichtbare = rows.filter((r) => reiseSichtbar(r.reise.reisender));
  const [belege, bestaende] = await Promise.all([belegeDer(sichtbare.map((r) => r.reise.id)), postenBestaende()]);
  return sichtbare.map(({ reise: r, storno, postenId }) => {
    const offen = postenId && !storno ? (bestaende.get(postenId)?.bestand ?? 0) : 0;
    return {
      ...{ id: r.id, nummer: r.nummer, reisender: r.reisender, name: r.name, ziel: r.ziel, anlass: r.anlass, beginn: r.beginn, ende: r.ende },
      stand: standVon(r, storno !== null),
      betrag: r.gesamt + auslagenSumme(belege.get(r.id) ?? []),
      offen: offen > 0 ? offen : null,
    };
  });
}

async function ladeReise(id: string) {
  const [zeile] = await db
    .select({ reise: reisen, grund: reiseStornos.grund, storniertAt: reiseStornos.createdAt, postenId: posten.id })
    .from(reisen)
    .leftJoin(reiseStornos, eq(reiseStornos.reiseId, reisen.id))
    .leftJoin(posten, eq(posten.reiseId, reisen.id))
    .where(eq(reisen.id, id));
  if (!zeile || !reiseSichtbar(zeile.reise.reisender)) return null;
  return { ...zeile, belege: (await belegeDer([id])).get(id) ?? [] };
}

const verweis = async (bedingung: ReturnType<typeof eq>) =>
  (await db.select({ id: reisen.id, nummer: reisen.nummer }).from(reisen).where(bedingung))[0] ?? null;

export async function reiseDetail(id: string) {
  const geladen = await ladeReise(id);
  if (!geladen) return null;
  const { reise, grund, storniertAt, postenId, belege } = geladen;
  const e = schema.employees;
  const gebucht = reise.gebuchtAt !== null && storniertAt === null;
  const [bewegungen, bestand, ueberweisung, gesperrt, ersetzt, ersetztDurch, person] = await Promise.all([
    postenId ? postenBewegungenVon(postenId) : ([] as Postenbewegung[]),
    postenId ? postenBestand(postenId) : null,
    postenId && gebucht ? ueberweisungFuerDieSeite(id) : null,
    gebucht ? stornoGesperrt(id) : null,
    reise.ersetztId ? verweis(eq(reisen.id, reise.ersetztId)) : null,
    verweis(eq(reisen.ersetztId, id)),
    reise.employeeId ? db.select({ iban: e.iban }).from(e).where(eq(e.id, reise.employeeId)) : [],
  ]);
  return {
    reise,
    stand: standVon(reise, storniertAt !== null),
    storno: storniertAt && { grund: grund!, am: storniertAt },
    belege,
    postenId,
    offen: bestand && !storniertAt ? bestand.bestand : 0,
    zahlungen: bewegungen.filter((b) => b.quelle === "bank" || b.quelle === "kasse"),
    ueberweisung,
    /** Warum die Gegenbuchung nicht mehr am Tag der Buchung stehen kann */
    gesperrt,
    ibanFehlt: reise.employeeId !== null && !isValidIban(compactIban(person[0]?.iban ?? "")),
    ersetzt,
    ersetztDurch,
  };
}

/** Eine vorhandene Reise als Eingabe fürs Formular */
export async function reiseAlsEingabe(
  id: string,
): Promise<{ eingabe: ReiseEingabe; belege: Awaited<ReturnType<typeof belegeDer>> extends Map<string, infer B> ? B : never } | null> {
  const geladen = await ladeReise(id);
  if (!geladen) return null;
  const { reise: r, belege } = geladen;
  const { beginnZeit, endeZeit, uebernachtung, unterbrechung, tage, einsatzortSeit, fahrten, ausgaben } = r.angaben;
  return {
    eingabe: {
      ...{ id: r.id, reisender: r.reisender, employeeId: r.employeeId, gbrPartnerNumber: r.gbrPartnerNumber, name: r.name },
      ...{ ziel: r.ziel, anlass: r.anlass, notiz: r.notiz, beginn: r.beginn, beginnZeit, ende: r.ende, endeZeit },
      ...{ uebernachtung, unterbrechung, einsatzortSeit, kost1Id: r.kost1Id },
      tage: tage.map((t) => ({ ...t, mahlzeiten: { ...t.mahlzeiten } })),
      fahrten: fahrten.map((f) => ({ ...f })),
      ausgaben: ausgaben.map((x) => ({ ...x })),
      belege: belege.map(({ documentId, ausgelegt, bezahltAm }) => ({ documentId, ausgelegt, bezahltAm })),
    },
    belege,
  };
}

/** Wer reisen kann und was das Formular sonst braucht */
export async function reiseVorgaben() {
  const e = schema.employees;
  const lohn = sichtDerAnfrage()("lohn");
  const [firma, partner, personen, kostenstellen, zuletzt] = await Promise.all([
    loadCompany(),
    reisendeGesellschafter(),
    lohn ? db.select({ id: e.id, vorname: e.vorname, nachname: e.nachname, austritt: e.austritt }).from(e).orderBy(e.nachname, e.vorname) : [],
    kostenstellenZurWahl(),
    db
      .select({ name: reisen.name })
      .from(reisen)
      .where(inArray(reisen.reisender, ["inhaber", "gesellschafter"]))
      .orderBy(desc(reisen.createdAt))
      .limit(1),
  ]);
  return {
    rechtsform: firma.rechtsform,
    partner: isPersonengesellschaft(firma.rechtsform) ? partner : [],
    personen: personen.map(({ id, vorname, nachname, austritt }) => ({ id, name: `${vorname} ${nachname}`.trim(), austritt })),
    kostenstellen,
    name: zuletzt[0]?.name ?? "",
  };
}

/** Reisekostenabrechnung als PDF, bei jedem Abruf neu erstellt */
export async function reisePdf(id: string, heute: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const geladen = await ladeReise(id);
  if (!geladen) return null;
  const { reise: r, belege, storniertAt } = geladen;
  const firma = await loadCompany();
  const bericht = reiseBericht({
    firma: firma.name,
    rechtsform: firma.rechtsform,
    nummer: r.nummer,
    storniert: storniertAt !== null,
    ...{ name: r.name, ziel: r.ziel, anlass: r.anlass, notiz: r.notiz },
    reise: { ...r.angaben, reisender: r.reisender, beginn: r.beginn, ende: r.ende },
    abrechnung: r.abrechnung,
    belege,
  });
  const stamm = ["Reisekosten", r.nummer ?? "Entwurf", r.ziel].filter(Boolean).join("-").replace(/\s+/g, "-");
  return { pdf: await buildBerichtPdf(bericht, heute), filename: companyFilename(stamm, firma.name, "pdf") };
}
