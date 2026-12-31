import { type Beschaeftigungsgruppe, isKapitalgesellschaft } from "@haben/core";
import { type ColumnMapping, type CsvTable, employeeCandidates, type EmployeeImportRow, employeeKeys, type PlannedRow, planRows } from "@haben/import";
import type { z } from "zod";
import { type Db, schema, type Tx } from "../../db/index.ts";
import type { PersonAngaben } from "../../db/openbuch/lohn.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { employeeSchema, legeAn, LohnError, mitUeblichemMonat } from "./employees.ts";
import { type Kassendaten, ladeKassen, listKassen } from "./krankenkassen.ts";
import { personAngabenSchema } from "./lohndaten.ts";

/*
 * Mitarbeiter aus einer CSV-Datei (docs/lohn-umstieg.md) mit denselben Regeln wie im Formular. Die Sätze der Krankenkasse
 * kommen von der hinterlegten Kasse, deshalb muss es sie vorher geben.
 */

export interface NeuerMitarbeiter {
  daten: z.output<typeof employeeSchema>;
  angaben: PersonAngaben | null;
  nummer: number | null;
}

interface Kontext {
  kassen: Awaited<ReturnType<typeof listKassen>>;
  saetze: Kassendaten;
  gesellschaft: boolean;
}

/** Besondere Beschäftigungen, die an der Personengruppe abzulesen sind (Gemeinsames Rundschreiben „Gemeinsames Meldeverfahren“, Anlage 2) */
const GRUPPEN: Record<string, Beschaeftigungsgruppe> = { "102": "azubi", "121": "azubi", "105": "praktikum", "106": "werkstudent", "190": "zwischenpraktikum" };

/**
 * Gesetzlich pflichtversichert, freiwillig oder privat, abgelesen an der Beitragsgruppe zur Krankenversicherung; im Studium steht dort
 * immer 0. Eine Altersrente mit ermäßigtem Beitrag kommt aus der Rentenversicherung, sonst aus einem Versorgungswerk.
 */
function versicherung(r: EmployeeImportRow) {
  const gruppe = r.art === "beschaeftigt" ? (GRUPPEN[r.personengruppe] ?? "") : "";
  const altersrente = r.art === "beschaeftigt" && ["119", "120"].includes(r.personengruppe) && r.beitragsgruppen !== "";
  const studium = gruppe === "werkstudent" || gruppe === "zwischenpraktikum";
  return {
    ...(gruppe ? { gruppe } : {}),
    ...(altersrente ? { rente: { art: r.beitragsgruppen.startsWith("1") ? ("versorgungswerk" as const) : ("altersvollrente" as const) } } : {}),
    krankenversicherung: r.art === "beschaeftigt" && r.beitragsgruppen.startsWith("0") && !studium ? ("privat" as const) : ("gesetzlich" as const),
    kvFreiwillig: r.beitragsgruppen.startsWith("9"),
  };
}

function kasseZu(r: EmployeeImportRow, { kassen }: Kontext) {
  if (r.krankenkasseBetriebsnummer) return kassen.find((k) => k.betriebsnummer === r.krankenkasseBetriebsnummer) ?? null;
  return kassen.find((k) => k.name.toLowerCase() === r.krankenkasse.toLowerCase()) ?? null;
}

/** Ohne Kinder in der Datei bleibt die Elterneigenschaft offen; die Abrechnung fragt dann danach */
const angabenZu = (r: EmployeeImportRow): PersonAngaben | null =>
  r.elternteil === null || r.kinderUnter25 > 0 ? null : personAngabenSchema.parse({ elternteil: r.elternteil, kinder: [] });

function pruefe(r: EmployeeImportRow, k: Kontext): { neu: NeuerMitarbeiter; hinweis: string | null } | { fehler: string } {
  if (r.art === "ggf" && !k.gesellschaft) return { fehler: "Einen Gesellschafter-Geschäftsführer gibt es nur in GmbH und UG" };
  const versichert = versicherung(r);
  const kasse = r.krankenkasse || r.krankenkasseBetriebsnummer ? kasseZu(r, k) : null;
  if (r.art === "beschaeftigt" && !kasse && (r.krankenkasse || r.krankenkasseBetriebsnummer)) {
    return { fehler: `Die Krankenkasse ${r.krankenkasse || r.krankenkasseBetriebsnummer} ist noch nicht unter Personal › Krankenkassen angelegt` };
  }
  const { personalnummer, elternteil: _, kinderUnter25, ...felder } = r;
  const saetze = kasse && r.art === "beschaeftigt" ? k.saetze.saetzeAm(kasse.betriebsnummer, `${r.eintritt.slice(0, 7)}-01`) : null;
  const gelesen = employeeSchema.safeParse({
    ...felder,
    ...versichert,
    ...saetze,
    // Beim Stundenlohn folgt der übliche Monatslohn aus der Arbeitszeit, bis dahin nur größer als 0
    monatsgehalt: r.stundenlohn === null ? r.monatsgehalt : 1,
    kinderUnter25,
    krankenkasse: kasse?.name ?? r.krankenkasse,
    krankenkasseBetriebsnummer: kasse?.betriebsnummer ?? "",
    // Im Minijob stehen die Umlagesätze in den Jahreswerten; 0 heißt, dass der Betrieb am U1-Verfahren teilnimmt
    ...(r.art === "minijob" ? { u1Satz: 0 } : {}),
  });
  if (!gelesen.success) return { fehler: gelesen.error.issues.map((i) => i.message).join("; ") };
  const hinweise = [
    ...(r.art === "beschaeftigt" && !kasse && versichert.krankenversicherung === "gesetzlich" ? ["Krankenkasse fehlt noch"] : []),
    ...(versichert.krankenversicherung === "privat" ? ["Beiträge zur privaten Versicherung nachtragen"] : []),
    ...(r.elternteil === null && r.kinderUnter25 === 0 && r.art !== "ggf" ? ["Elterneigenschaft nachtragen"] : []),
  ];
  try {
    return {
      neu: { daten: mitUeblichemMonat(gelesen.data), angaben: angabenZu(r), nummer: personalnummer },
      hinweis: hinweise.length > 0 ? hinweise.join("; ") : null,
    };
  } catch (error) {
    if (error instanceof LohnError) return { fehler: error.message };
    throw error;
  }
}

export async function planMitarbeiterImport(q: Db | Tx, table: CsvTable, mapping: ColumnMapping): Promise<PlannedRow<NeuerMitarbeiter>[]> {
  const e = schema.employees;
  const vorhanden = await q
    .select({
      personalnummer: e.personalnummer,
      steuerId: e.steuerId,
      svNummer: e.svNummer,
      vorname: e.vorname,
      nachname: e.nachname,
      geburtsdatum: e.geburtsdatum,
    })
    .from(e);
  const kontext: Kontext = {
    kassen: await listKassen(q),
    saetze: await ladeKassen(q),
    gesellschaft: isKapitalgesellschaft((await loadCompany(q)).rechtsform),
  };
  const zeilen = employeeCandidates(table, mapping).map((zeile) => {
    if (zeile.value === null) return { ...zeile, value: null };
    const ergebnis = pruefe(zeile.value, kontext);
    return "fehler" in ergebnis
      ? { ...zeile, value: null, errors: [...zeile.errors, ergebnis.fehler] }
      : { ...zeile, value: ergebnis.neu, hint: ergebnis.hinweis };
  });
  return planRows(zeilen, vorhanden.flatMap(employeeKeys));
}

/** Legt die Personen in der Reihenfolge der Datei an, erst die mit eigener Personalnummer: So nimmt keine andere sie weg */
export async function importierteMitarbeiterAnlegen(tx: Tx, neue: readonly NeuerMitarbeiter[]): Promise<number> {
  for (const m of [...neue.filter((n) => n.nummer !== null), ...neue.filter((n) => n.nummer === null)]) {
    await legeAn(tx, m.daten, m.angaben, m.nummer);
  }
  return neue.length;
}
