import { type KurzarbeitErgebnis, kugAntragsfrist, mindesterfordernis, monatsgrenzen, monatsname, ohneKurzarbeitergeld } from "@haben/core";
import { and, asc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { kurzarbeit, kurzarbeitMonate } from "../../db/openbuch/lohn-kurzarbeit.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { berechneMonat } from "./berechnung.ts";
import { abgerechnete, andersAlsBeantragt, letzterAntrag, zahlDerBeschaeftigten } from "./kurzarbeit-antrag.ts";
import { dauerIm, jahrMonat, type KurzarbeitZeitraum, stundenDesMonats } from "./kurzarbeit.ts";
import { type KurzarbeitZeile, leistungssatz } from "./kurzarbeit-daten.ts";
import type { Employee } from "./lohndaten.ts";
import { loadLohnbetrieb } from "./lohnbetrieb.ts";
import { beschaeftigteImMonat, payslipsImMonat } from "./payroll.ts";

/* Seite Lohn › Kurzarbeit: Zeiträume, der Ausfall eines Monats und sein Antrag */

/** Zeiträume, die den Monat betreffen */
const imMonatGueltig = (erster: string) => and(lte(kurzarbeit.von, erster), or(isNull(kurzarbeit.bis), gte(kurzarbeit.bis, erster)));

const mitAnspruch = (e: Employee) => e.art === "beschaeftigt" && ohneKurzarbeitergeld(e.versicherung) === null;

interface Stand {
  /** Gerechnet, als Entwurf oder festgeschrieben */
  ergebnis: KurzarbeitErgebnis | null;
  auszahlung: number | null;
  meldung: string | null;
  fest: boolean;
}

async function standJePerson(personen: readonly Employee[], jahr: number, monat: number): Promise<Map<string, Stand>> {
  const [payslips, { bundesland }] = [(await payslipsImMonat(jahr, monat, db)).filter((p) => !p.storno), await loadCompany()];
  return new Map(
    await Promise.all(
      personen.map(async (e): Promise<[string, Stand]> => {
        const p = payslips.find((x) => x.employeeId === e.id);
        if (p) return [e.id, { ergebnis: p.sv.kurzarbeit ?? null, auszahlung: p.auszahlung, meldung: null, fest: p.lockedAt !== null }];
        if (!bundesland) return [e.id, { ergebnis: null, auszahlung: null, meldung: "In den Firmendaten fehlt das Bundesland.", fest: false }];
        const r = await berechneMonat(db, e, jahr, monat, bundesland);
        return [
          e.id,
          r.ok
            ? { ergebnis: r.sv.kurzarbeit ?? null, auszahlung: r.auszahlung, meldung: null, fest: false }
            : { ergebnis: null, auszahlung: null, meldung: r.meldung, fest: false },
        ];
      }),
    ),
  );
}

async function monatsstand(k: KurzarbeitZeitraum, monat: string, alle: readonly Employee[]) {
  const [jahr, m] = jahrMonat(monat);
  const eintraege = await db
    .select()
    .from(kurzarbeitMonate)
    .where(and(eq(kurzarbeitMonate.kurzarbeitId, k.id), eq(kurzarbeitMonate.monat, `${monat}-01`)));
  const moeglich = alle.filter((e) => mitAnspruch(e) || eintraege.some((z) => z.employeeId === e.id));
  const [stunden, stand, fest, antrag, { bundesland }] = [
    await stundenDesMonats(db, moeglich, jahr, m),
    await standJePerson(
      moeglich.filter((e) => eintraege.some((z) => z.employeeId === e.id)),
      jahr,
      m,
    ),
    await abgerechnete(db, k.id, monat),
    await letzterAntrag(db, k.id, monat),
    await loadCompany(),
  ];
  const personen = moeglich.map((e) => {
    const eintrag = eintraege.find((z) => z.employeeId === e.id) ?? null;
    const { soll, voll, feiertag, krank, abwesenheiten } = stunden.get(e.id)!;
    return {
      id: e.id,
      name: `${e.vorname} ${e.nachname}`,
      eintrag: eintrag && ohneZeiten(eintrag),
      stunden: {
        soll,
        voll,
        feiertag,
        krank,
        vorherKrank: abwesenheiten.some((a) => a.art === "krank" && a.von < k.von && (a.bis === null || a.bis >= `${monat}-01`)),
      },
      leistungssatz: leistungssatz(e, eintrag ?? { erhoeht: false }),
      kinderfreibetrag: e.kinderfreibetraege >= 500,
      wohntImAusland: e.ausland?.art === "wohnsitz",
      austritt: e.austritt,
      ...(stand.get(e.id) ?? { ergebnis: null, auszahlung: null, meldung: null, fest: false }),
    };
  });
  const ergebnisse = personen.flatMap((p) => (p.ergebnis ? [p.ergebnis] : []));
  const kassen = new Map<string, { name: string; betriebsnummer: string; betrag: number }>();
  for (const a of fest.filter((f) => f.k.krankengeld > 0)) {
    const bisher = kassen.get(a.kasse.betriebsnummer)?.betrag ?? 0;
    kassen.set(a.kasse.betriebsnummer, { ...a.kasse, betrag: bisher + a.k.krankengeld });
  }
  return {
    id: k.id,
    personen,
    erfordernis: mindesterfordernis(zahlDerBeschaeftigten(k, alle), ergebnisse),
    dauer: await dauerIm(db, k, monat),
    frist: kugAntragsfrist(jahr, m, bundesland),
    festgeschrieben: fest.length,
    summe: fest.reduce((s, a) => s + a.k.kug, 0),
    antrag: antrag && { gestelltAm: antrag.gestelltAm, betrag: antrag.betrag, geaendert: andersAlsBeantragt(fest, antrag) },
    kassen: [...kassen.values()],
  };
}

const ohneZeiten = ({ createdAt: _c, updatedAt: _u, kurzarbeitId: _k, ...z }: KurzarbeitZeile) => z;

export async function kurzarbeitSeite(monat: string, heute: string) {
  const [jahr, m] = jahrMonat(monat);
  const { erster, letzter } = monatsgrenzen(jahr, m);
  const [zeitraeume, alle, betrieb, firma] = [
    await db.select().from(kurzarbeit).orderBy(asc(kurzarbeit.von)),
    await beschaeftigteImMonat(jahr, m, db),
    await loadLohnbetrieb(),
    await loadCompany(),
  ];
  const betroffen = zeitraeume.filter((k) => k.von <= erster && (k.bis === null || k.bis >= erster));
  return {
    heute,
    monat,
    name: monatsname(jahr, m),
    monatVorbei: letzter < heute,
    betriebsnummer: betrieb.betriebsnummer,
    bundesland: firma.bundesland,
    zeitraeume: zeitraeume.toReversed().map(({ createdAt: _c, updatedAt: _u, ...k }) => k),
    monate: await Promise.all(betroffen.map((k) => monatsstand(k, monat, alle))),
  };
}

/** Vor dem Festschreiben: Ohne Anzeige zahlt die Agentur nichts, ohne Bescheid steht es noch nicht fest */
export async function kurzarbeitPunkte(
  employees: readonly Employee[],
  jahr: number,
  monat: number,
): Promise<{ employeeId: string; schwere: "sperrt" | "auffaellig"; text: string }[]> {
  const { erster } = monatsgrenzen(jahr, monat);
  if (employees.length === 0) return [];
  const zeilen = await db
    .select({ employeeId: kurzarbeitMonate.employeeId, angezeigtAm: kurzarbeit.angezeigtAm, bescheidAm: kurzarbeit.bescheidAm })
    .from(kurzarbeitMonate)
    .innerJoin(kurzarbeit, eq(kurzarbeit.id, kurzarbeitMonate.kurzarbeitId))
    .where(
      and(
        eq(kurzarbeitMonate.monat, erster),
        inArray(
          kurzarbeitMonate.employeeId,
          employees.map((e) => e.id),
        ),
      ),
    );
  const ohne = await db
    .select({ id: kurzarbeit.id })
    .from(kurzarbeit)
    .where(and(imMonatGueltig(erster), eq(kurzarbeit.abteilung, "")));
  const fehlend = ohne.length === 0 ? [] : employees.filter((e) => mitAnspruch(e) && !zeilen.some((z) => z.employeeId === e.id));
  return [
    ...zeilen
      .filter((z) => z.bescheidAm === null)
      .map((z) => ({
        employeeId: z.employeeId,
        schwere: z.angezeigtAm === null ? ("sperrt" as const) : ("auffaellig" as const),
        text:
          z.angezeigtAm === null
            ? "Mit Kurzarbeit gerechnet, aber es ist keine Anzeige bei der Agentur für Arbeit eingetragen. Ohne Anzeige in diesem Monat erstattet sie nichts (§ 99 SGB III)."
            : "Mit Kurzarbeit gerechnet, der Bescheid der Agentur für Arbeit ist noch nicht eingetragen. Lehnt sie ab, schuldest du den vollen Lohn.",
      })),
    ...fehlend.map((e) => ({
      employeeId: e.id,
      schwere: "auffaellig" as const,
      text: "Im Betrieb ist Kurzarbeit, für diese Person sind keine Ausfallstunden eingetragen. Sie bekommt den vollen Lohn.",
    })),
  ];
}
