import { AKTE_ARTEN, type AkteArt, type AktePerson, kalenderjahr, unterlagenBedarf } from "@haben/core";
import { asc, inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { personalakteVermerke } from "../../db/openbuch/personalakte.ts";
import { type Employee, imLaufendenMonat, ladeLohndaten, loadLohnbetrieb, payslipMitarbeiter, sofortmeldungPflicht } from "../lohn/index.ts";
import { abgelaufen, type AkteDokument, type AkteFilter, gefiltert, ladeDokumente, zeitAlsTag } from "./dokumente.ts";
import { VORLAGEN_PERSON } from "./vorlagen.ts";
import { letzteZugriffe } from "./zugriff.ts";

/* Seite Lohn › Personalakte: gefilterte Dokumente, was je Person fehlt und was gelöscht werden kann */

/** So viele Zeilen zeigt die Liste; danach hilft nur ein engerer Filter */
const HOECHSTENS = 200;

function aktePerson(e: Employee, angaben: ReturnType<Awaited<ReturnType<typeof ladeLohndaten>>["angaben"]>, sofortmeldung: boolean): AktePerson {
  const kinder = angaben?.kinder ?? null;
  return {
    art: e.art,
    personengruppe: payslipMitarbeiter(e).personengruppe,
    rvBefreit: e.rvBefreit,
    elternteil: angaben?.elternteil || (kinder?.length ?? 0) > 0 || e.kinderUnter25 > 0,
    kinderDigital: kinder !== null && kinder.length > 0 && kinder.every((k) => k.digital),
    privatVersichert: e.krankenversicherung === "privat",
    staatsangehoerigkeit: angaben?.staatsangehoerigkeit ?? "",
    sofortmeldung,
    statusfeststellung: e.statusfeststellung,
  };
}

export interface FehlendeUnterlage {
  art: AkteArt;
  label: string;
  grund: string;
  /** Warum sie bewusst fehlt; null, solange sie offen ist */
  vermerk: { id: string; notiz: string } | null;
}

/** Je Person die nötigen Unterlagen, die nicht in der Akte liegen */
async function fehlende(dokumente: readonly AkteDokument[]) {
  const rows = await db.select().from(schema.employees).orderBy(asc(schema.employees.nachname), asc(schema.employees.vorname));
  const ids = rows.map((r) => r.id);
  const [personen, daten, betrieb, vermerke] = await Promise.all([
    imLaufendenMonat(db, rows),
    ladeLohndaten(db, ids),
    loadLohnbetrieb(),
    ids.length > 0 ? db.select().from(personalakteVermerke).where(inArray(personalakteVermerke.employeeId, ids)) : [],
  ]);
  return personen.map((e) => {
    const da = new Set(dokumente.filter((d) => d.employeeId === e.id && !d.papierkorbAt).map((d) => d.art));
    const offen = unterlagenBedarf(aktePerson(e, daten.angaben(e.id), sofortmeldungPflicht(betrieb) === true)).filter((b) => !da.has(b.art));
    const liste = offen.map(({ art, grund }): FehlendeUnterlage => {
      const v = vermerke.find((x) => x.employeeId === e.id && x.art === art);
      return { art, label: AKTE_ARTEN[art].label, grund, vermerk: v ? { id: v.id, notiz: v.notiz } : null };
    });
    return { id: e.id, name: `${e.vorname} ${e.nachname}`, personalnummer: e.personalnummer, austritt: e.austritt, fehlend: liste };
  });
}

export async function akteUebersicht(filter: AkteFilter, heute: string) {
  const alle = await ladeDokumente();
  const treffer = gefiltert(alle, filter);
  const personen = await fehlende(alle);
  const offen = alle.filter((d) => !d.papierkorbAt && abgelaufen(d, heute));
  return {
    heute,
    dokumente: treffer.slice(0, HOECHSTENS),
    anzahl: treffer.length,
    imPapierkorb: alle.filter((d) => d.papierkorbAt).length,
    personen,
    jahre: [...new Set(alle.map((d) => String(kalenderjahr(zeitAlsTag(d.zeit)))))].sort().reverse(),
    /** Aufbewahrung vorbei: Vorschlag, gelöscht wird nur auf Klick */
    abgelaufen: offen.filter((d) => !filter.person || d.employeeId === filter.person),
    vorlagen: VORLAGEN_PERSON,
    zugriffe: filter.person ? await letzteZugriffe(filter.person) : [],
  };
}
