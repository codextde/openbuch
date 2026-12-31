import {
  addDays,
  datumText,
  type Fortzahlung,
  fortzahlungBis,
  kalenderjahr,
  kindKrankTage,
  monatsgrenzen,
  monatsname,
  tageText,
  urlaubskonto,
} from "@haben/core";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { type AbwesenheitZeile, fortzahlungVon, ladeAbwesenheiten, ladeUrlaubsdaten } from "./abwesenheit-daten.ts";
import { ladeKrankmeldungen, offeneKrankmeldungen } from "./krankmeldung.ts";
import { loadLohnbetrieb, ladeFeiertage } from "./lohnbetrieb.ts";
import { type Employee, imLaufendenMonat, ladeLohndaten, type Lohndaten } from "./lohndaten.ts";
import { zuschuesseDerPerson } from "./mutterschaft.ts";
import { beschaeftigteImMonat } from "./payroll.ts";
import { abgeltung, kuerzungen } from "./urlaub.ts";

/* Kalender des Teams und Seite einer Person unter Lohn › Abwesenheiten */

const VORLAUF = 14;
/** So lange nach dem Ende erinnert OpenBuch noch an eine fehlende Krankmeldung */
const KRANKMELDUNG_TAGE = 60;

export interface AbwesenheitAufgabe {
  /** Die Krankheit, um die es geht */
  abwesenheitId: string;
  text: string;
}

/** Vornamen aus der Kinderliste, für „Kind krank“ */
const kinderVon = (daten: Lohndaten, id: string): string[] => (daten.angaben(id)?.kinder ?? []).map((k) => k.vorname);

/** Endet die Lohnfortzahlung bald oder ist sie gerade zu Ende, während die Krankheit andauert? */
function fortzahlungEndet(name: string, zeilen: readonly AbwesenheitZeile[], fortzahlung: readonly Fortzahlung[], heute: string): AbwesenheitAufgabe[] {
  const offen = zeilen.find((z) => z.art === "krank" && z.von <= heute && (z.bis === null || z.bis >= heute));
  const lohnBis = fortzahlung.find((f) => f.id === offen?.id)?.lohnBis;
  if (!offen || !lohnBis || (offen.bis !== null && offen.bis <= lohnBis) || lohnBis > addDays(heute, VORLAUF) || lohnBis < addDays(heute, -VORLAUF)) return [];
  const text = `${name} ist länger krank: Die Lohnfortzahlung ${lohnBis < heute ? "endete" : "endet"} am ${datumText(lohnBis)}. Danach zahlt die Krankenkasse Krankengeld; sie braucht dafür eine Verdienstbescheinigung.`;
  return [{ abwesenheitId: offen.id, text }];
}

/** Kalender eines Monats für alle, die in ihm beschäftigt sind */
export async function teamKalender(jahr: number, monat: number, heute: string) {
  const [personen, feiertage, { attestAbTag }] = await Promise.all([beschaeftigteImMonat(jahr, monat, db), ladeFeiertage(), loadLohnbetrieb()]);
  const ids = personen.map((e) => e.id);
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  const [alle, urlaub] = await Promise.all([ladeAbwesenheiten(db, ids), ladeUrlaubsdaten(db, personen, kalenderjahr(heute))]);
  const lohndaten = await ladeLohndaten(db, ids);
  const antworten = await ladeKrankmeldungen(
    db,
    ids.flatMap((id) => alle.get(id)!.map((a) => a.id)),
  );
  const zeile = (e: Employee) => {
    const zeilen = alle.get(e.id) ?? [];
    const daten = urlaub.get(e.id)!;
    const jahrHeute = urlaubskonto(daten.eingabe, heute).at(-1);
    const fortzahlung = fortzahlungVon(zeilen, e).map((f) => fortzahlungBis(f, e.austritt));
    const name = `${e.vorname} ${e.nachname}`;
    return {
      id: e.id,
      name,
      eintritt: e.eintritt,
      austritt: e.austritt,
      arbeitszeit: e.arbeitszeit,
      arbeitetFeiertags: e.arbeitetFeiertags,
      abwesenheiten: zeilen.filter((z) => z.von <= letzter && (z.bis === null || z.bis >= erster)),
      /** Zur Auswahl, wenn eine Krankheit dieselbe ist wie eine frühere */
      krankheiten: zeilen
        .filter((z) => z.art === "krank")
        .toReversed()
        .slice(0, 12),
      kinder: kinderVon(lohndaten, e.id),
      ohneLohn: fortzahlung.flatMap((f) => f.ohneLohn),
      frei: jahrHeute ? jahrHeute.rest - jahrHeute.geplant : null,
      hinweis: daten.buchungen.some((b) => b.art === "hinweis" && b.jahr === kalenderjahr(heute)),
      aufgaben: [
        ...fortzahlungEndet(name, zeilen, fortzahlung, heute),
        ...(e.art === "ggf"
          ? []
          : offeneKrankmeldungen(zeilen, antworten, {
              name,
              attestAbTag,
              heute,
              ab: addDays(heute, -KRANKMELDUNG_TAGE),
              privat: e.krankenversicherung === "privat",
            })),
      ],
    };
  };
  const zeilen = personen.map(zeile);
  const ohneHinweis = zeilen.filter((z) => (z.frei ?? 0) > 0 && !z.hinweis && (z.austritt === null || z.austritt > heute));
  return {
    jahr,
    monat,
    name: monatsname(jahr, monat),
    heute,
    feiertage: [...feiertage(jahr)].filter(([tag]) => tag >= erster && tag <= letzter).map(([tag, name]) => ({ tag, name })),
    personen: zeilen.map(({ aufgaben: _, hinweis: __, ...z }) => z),
    aufgaben: zeilen.flatMap((z) => z.aufgaben),
    /** Wer dieses Jahr noch Urlaub hat und keinen Hinweis bekommen hat, dass er sonst verfällt */
    ohneHinweis: ohneHinweis.map((z) => ({ id: z.id, name: z.name, tage: tageText(z.frei ?? 0) })),
  };
}

/** Alles zu einer Person: Abwesenheiten, Lohnfortzahlung, Urlaubskonto */
export async function abwesenheitenDerPerson(id: string, heute: string) {
  const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  if (!row) return null;
  const jahr = kalenderjahr(heute);
  const [e] = await imLaufendenMonat(db, [row]);
  const daten = (await ladeUrlaubsdaten(db, [row], jahr)).get(id)!;
  // Eingetragener Urlaub im nächsten Jahr gehört schon ins Konto
  const letztes = Math.max(jahr, ...daten.abwesenheiten.filter((a) => a.art === "urlaub" && a.bis).map((a) => kalenderjahr(a.bis!)));
  const stichtag = row.austritt && row.austritt < heute ? row.austritt : heute;
  const konto = urlaubskonto(daten.eingabe, stichtag, row.austritt ? Math.min(letztes, kalenderjahr(row.austritt)) : letztes);
  const [feiertage, betrieb] = await Promise.all([ladeFeiertage(), loadLohnbetrieb()]);
  return {
    person: {
      id,
      name: `${row.vorname} ${row.nachname}`,
      eintritt: row.eintritt,
      austritt: row.austritt,
      art: row.art,
      stundenlohn: e!.stundenlohn,
      arbeitszeit: e!.arbeitszeit,
      arbeitetFeiertags: e!.arbeitetFeiertags,
      urlaubstage: e!.urlaubstage,
    },
    heute,
    abwesenheiten: daten.abwesenheiten.toReversed(),
    kinder: kinderVon(await ladeLohndaten(db, [id]), id),
    zuschuesse: await zuschuesseDerPerson(row, daten.abwesenheiten),
    kindKrank: [jahr, jahr - 1]
      .map((j) => kindKrankTage(j, daten.abwesenheiten, { arbeitszeit: e!.arbeitszeit, feiertage: e!.arbeitetFeiertags ? new Map() : feiertage(j) }, heute))
      .filter((k) => k.tage > 0),
    fortzahlung: fortzahlungVon(daten.abwesenheiten, row).map((f) => fortzahlungBis(f, row.austritt)),
    konto: konto.toReversed(),
    verfall: betrieb.urlaubsverfall,
    buchungen: daten.buchungen,
    vortragJahr: daten.vortragJahr,
    kuerzungen: kuerzungen(daten, konto),
    abgeltung: await abgeltung(db, row, daten),
    /** Feiertage der Jahre, die der Kalender zeigt */
    feiertage: [jahr - 1, jahr, jahr + 1].flatMap((j) => [...feiertage(j)].map(([tag, name]) => ({ tag, name }))),
  };
}
