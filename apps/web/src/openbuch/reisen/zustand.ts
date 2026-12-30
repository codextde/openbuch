import {
  addDays,
  type Cents,
  formatDecimal,
  formatDuration,
  kalendertage,
  type Mahlzeit,
  MAHLZEITEN,
  type Millis,
  type Nacht,
  parseClockTime,
  parseDuration,
  parseEuro,
  type Rechtsform,
  type Reise,
  reisedauer,
  type ReisekostenArt,
  type Reisender,
  isKapitalgesellschaft,
  wieArbeitnehmer,
} from "@haben/core";
import type { ReiseEingabe } from "../../server/modules/reisen/index.ts";

/* Zustand des Formulars „Reise erfassen“: Texte, wie sie im Feld stehen, und was daraus für Vorschau und Server wird */

export interface FormTag {
  datum: string;
  ort: string;
  /** Gestellte Mahlzeiten mit dem Text der eigenen Zuzahlung */
  mahlzeiten: Partial<Record<Mahlzeit, string>>;
  nacht: Nacht | null;
  privat: boolean;
}

export interface FormFahrt {
  key: string;
  datum: string;
  strecke: string;
  km: string;
  fahrzeug: string;
  tripId?: string | undefined;
}

export interface FormAusgabe {
  key: string;
  datum: string;
  art: ReisekostenArt;
  text: string;
  betrag: string;
}

export interface ReiseFormular {
  id: string;
  reisender: Reisender;
  employeeId: string | null;
  gbrPartnerNumber: number | null;
  name: string;
  ziel: string;
  anlass: string;
  notiz: string;
  beginn: string;
  beginnZeit: string;
  ende: string;
  endeZeit: string;
  /** Über Nacht unterwegs, ohne zu übernachten; nur wenn die Reise am nächsten Tag endet */
  ohneUebernachtung: boolean;
  /** Zwischendurch in Wohnung oder Betrieb, „1:30“; zählt nur ohne Übernachtung */
  unterbrechung: string;
  tage: FormTag[];
  einsatzortSeit: string | null;
  fahrten: FormFahrt[];
  ausgaben: FormAusgabe[];
  /** `bezahltAm`: nur bei Auslagen des Inhabers */
  belege: { documentId: string; ausgelegt: boolean; bezahltAm: string | null }[];
  kost1Id: string;
}

export const neuerSchluessel = (): string => crypto.randomUUID();

const tageZwischen = (f: Pick<ReiseFormular, "beginn" | "ende">): number => (f.beginn && f.ende >= f.beginn ? kalendertage(f.beginn, f.ende).length : 0);

export const mitUebernachtung = (f: Pick<ReiseFormular, "beginn" | "ende" | "ohneUebernachtung">): boolean => {
  const tage = tageZwischen(f);
  return tage > 2 || (tage === 2 && !f.ohneUebernachtung);
};

/** Ob die Frage „ohne Übernachtung“ überhaupt einen Sinn hat */
export const nachtFraglich = (f: Pick<ReiseFormular, "beginn" | "ende">): boolean => tageZwischen(f) === 2;

const HOECHSTENS_TAGE = 100;

/** Ein Reisetag je Kalendertag: Was schon eingetragen ist, bleibt; ein neuer Tag übernimmt Land und Nacht des Tages davor */
export function tageAnpassen(f: ReiseFormular): ReiseFormular {
  const daten = tageZwischen(f) > HOECHSTENS_TAGE ? [] : kalendertage(f.beginn, f.ende || f.beginn);
  const nachts = mitUebernachtung(f);
  const bisher = new Map(f.tage.map((t) => [t.datum, t]));
  const tage = daten.reduce<FormTag[]>((liste, datum, i) => {
    const davor = liste.at(-1) ?? f.tage[0];
    const tag = bisher.get(datum) ?? { datum, ort: davor?.ort ?? "", mahlzeiten: {}, nacht: davor?.nacht ?? null, privat: false };
    const letzter = i === daten.length - 1;
    liste.push({ ...tag, nacht: nachts && !letzter ? (tag.nacht ?? "beleg") : null });
    return liste;
  }, []);
  return { ...f, tage };
}

/** Ein Land für alle Tage */
export const einLand = (tage: readonly FormTag[], ort: string): FormTag[] => tage.map((t) => ({ ...t, ort }));

/** Gestellte Mahlzeiten bleiben, die eigene Zuzahlung fällt weg */
export const ohneZuzahlung = (tage: readonly FormTag[]): FormTag[] =>
  tage.map((t) => ({ ...t, mahlzeiten: Object.fromEntries(Object.keys(t.mahlzeiten).map((m) => [m, ""])) }));

const uhrzeit = (text: string): string => {
  const minuten = parseClockTime(text);
  return minuten === null ? "" : formatDuration(minuten).padStart(5, "0");
};

export const parseKilometer = (text: string): Millis => {
  const km = Number(text.trim().replaceAll(".", "").replace(",", "."));
  return Number.isFinite(km) && km > 0 ? Math.round(km * 10) * 100 : 0;
};

const zuzahlungen = (mahlzeiten: FormTag["mahlzeiten"]): Partial<Record<Mahlzeit, Cents>> =>
  Object.fromEntries(MAHLZEITEN.flatMap((m) => (mahlzeiten[m] === undefined ? [] : [[m, parseEuro(mahlzeiten[m]) ?? 0]])));

/** Die Reise für die Rechnung im Formular; unlesbare Beträge zählen als 0, bis die Prüfung sie anmahnt */
export function reiseVon(f: ReiseFormular): Reise {
  const uebernachtung = mitUebernachtung(f);
  const mahlzeitenZaehlen = wieArbeitnehmer(f.reisender);
  return {
    ...{ reisender: f.reisender, beginn: f.beginn, beginnZeit: uhrzeit(f.beginnZeit), ende: f.ende, endeZeit: uhrzeit(f.endeZeit), uebernachtung },
    unterbrechung: uebernachtung ? 0 : (parseDuration(f.unterbrechung) ?? 0),
    tage: f.tage.map((t) => ({ ...t, mahlzeiten: mahlzeitenZaehlen ? zuzahlungen(t.mahlzeiten) : {} })),
    einsatzortSeit: f.einsatzortSeit,
    fahrten: f.fahrten.map(({ datum, strecke, km, fahrzeug, tripId }) => ({
      datum,
      strecke: strecke.trim(),
      km: parseKilometer(km),
      fahrzeug,
      ...(tripId && { tripId }),
    })),
    ausgaben: f.ausgaben.map(({ datum, art, text, betrag }) => ({ datum, art, text: text.trim(), betrag: parseEuro(betrag) ?? 0 })),
  };
}

/** Was an den Server geht */
export function eingabeVon(f: ReiseFormular): ReiseEingabe {
  const { reisender, tage, fahrten, ausgaben, ...rest } = reiseVon(f);
  return {
    ...rest,
    ...{ id: f.id, reisender, employeeId: f.employeeId, gbrPartnerNumber: f.gbrPartnerNumber, name: f.name.trim() },
    ...{ ziel: f.ziel.trim(), anlass: f.anlass.trim(), notiz: f.notiz.trim(), kost1Id: f.kost1Id || null },
    ...{ tage: [...tage], fahrten: [...fahrten], ausgaben: [...ausgaben], belege: f.belege },
  };
}

const kilometerText = (km: Millis): string => (km / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1, useGrouping: false });

/** Das Formular zu einer gespeicherten Reise */
export function formularVon(e: ReiseEingabe): ReiseFormular {
  return {
    ...{ id: e.id, reisender: e.reisender, employeeId: e.employeeId ?? null, gbrPartnerNumber: e.gbrPartnerNumber ?? null, name: e.name ?? "" },
    ...{ ziel: e.ziel ?? "", anlass: e.anlass ?? "", notiz: e.notiz ?? "", kost1Id: e.kost1Id ?? "" },
    ...{ beginn: e.beginn, beginnZeit: e.beginnZeit, ende: e.ende, endeZeit: e.endeZeit, ohneUebernachtung: !e.uebernachtung },
    unterbrechung: e.unterbrechung ? formatDuration(e.unterbrechung) : "",
    tage: e.tage.map((t) => ({
      datum: t.datum,
      ort: t.ort ?? "",
      mahlzeiten: Object.fromEntries(Object.entries(t.mahlzeiten ?? {}).map(([m, z]) => [m, z ? formatDecimal(z) : ""])),
      nacht: t.nacht ?? null,
      privat: t.privat ?? false,
    })),
    einsatzortSeit: e.einsatzortSeit ?? null,
    fahrten: (e.fahrten ?? []).map((f) => ({ ...f, key: neuerSchluessel(), km: kilometerText(f.km) })),
    ausgaben: (e.ausgaben ?? []).map((x) => ({ key: neuerSchluessel(), datum: x.datum, art: x.art, text: x.text ?? "", betrag: formatDecimal(x.betrag) })),
    belege: (e.belege ?? []).map((b) => ({ ...b, bezahltAm: b.bezahltAm ?? null })),
  };
}

/** Eine neue Reise mit den Angaben einer anderen, verschoben auf den Tag `beginn`; Belege und Fahrten aus dem Fahrtenbuch bleiben zurück */
export function kopieVon(e: ReiseEingabe, beginn: string): ReiseFormular {
  const f = formularVon(e);
  const versatz = Math.round((Date.parse(beginn) - Date.parse(f.beginn)) / 86_400_000);
  const schieben = (datum: string) => addDays(datum, versatz);
  return {
    ...f,
    ...{ id: neuerSchluessel(), beginn, ende: schieben(f.ende), einsatzortSeit: null, belege: [], ausgaben: [] },
    tage: f.tage.map((t) => ({ ...t, datum: schieben(t.datum) })),
    fahrten: f.fahrten.map(({ tripId: _, ...fahrt }) => ({ ...fahrt, datum: schieben(fahrt.datum) })),
  };
}

export interface Vorgaben {
  rechtsform: Rechtsform;
  name: string;
  today: string;
  personen: readonly { id: string; name: string }[];
  darf: { buchhaltung: boolean; lohn: boolean };
}

/** Eine leere Reise von heute; ohne das Recht „Buchhaltung“ gleich für eine beschäftigte Person */
export function leeresFormular({ rechtsform, name, today, personen, darf }: Vorgaben): ReiseFormular {
  const selbst: Reisender = isKapitalgesellschaft(rechtsform) ? "gesellschafter" : "inhaber";
  const einzige = personen.length === 1 ? personen[0]!.id : null;
  return tageAnpassen({
    ...{ id: neuerSchluessel(), reisender: darf.buchhaltung ? selbst : "mitarbeiter", employeeId: darf.buchhaltung ? null : einzige },
    ...{ gbrPartnerNumber: null, name, ziel: "", anlass: "", notiz: "", beginn: today, beginnZeit: "8:00", ende: today, endeZeit: "18:00" },
    ...{ ohneUebernachtung: false, unterbrechung: "", tage: [], einsatzortSeit: null, fahrten: [], ausgaben: [], belege: [], kost1Id: "" },
  });
}

/** Was ein Entwurf noch offen lassen darf */
export const ERST_BEIM_BUCHEN = ["ziel", "anlass", "zukunft"] as const;

/** Fehler an den Feldern über der Liste der Tage */
export function kopfFehler(f: ReiseFormular, { gbr, today }: { gbr: boolean; today: string }) {
  const person =
    f.reisender === "mitarbeiter"
      ? f.employeeId === null && "Wähle, wer gereist ist."
      : gbr
        ? f.gbrPartnerNumber === null && "Wähle, wer gereist ist."
        : f.name.trim() === "" && "Trag den Namen ein, er steht auf der Abrechnung.";
  const zeit = (text: string) => (parseClockTime(text) === null ? "Trag die Uhrzeit ein, etwa 8:30." : null);
  const zuFrueh = f.ende < f.beginn || (f.ende === f.beginn && uhrzeit(f.endeZeit) <= uhrzeit(f.beginnZeit));
  return {
    person: person || null,
    ziel: f.ziel.trim() === "" ? "Trag das Ziel der Reise ein." : null,
    anlass: f.anlass.trim() === "" ? "Trag ein, warum du gereist bist." : null,
    beginn: f.beginn === "" ? "Trag den Tag ein." : null,
    beginnZeit: zeit(f.beginnZeit),
    ende: f.ende === "" ? "Trag den Tag ein." : zuFrueh ? "Das Ende liegt nicht nach dem Beginn." : null,
    unterbrechung: pauseFehler(f),
    zukunft: f.ende > today ? "Buchen kannst du erst nach der Reise. Speichere sie solange als Entwurf." : null,
    endeZeit: zeit(f.endeZeit),
  };
}

/** Länger als die Reise selbst ist keine Pause; mit Übernachtung gibt es das Feld nicht */
function pauseFehler(f: ReiseFormular): string | null {
  if (f.unterbrechung.trim() === "" || mitUebernachtung(f)) return null;
  const minuten = parseDuration(f.unterbrechung);
  if (minuten === null) return "Trag die Dauer ein, etwa 1:30.";
  return f.beginn && f.ende >= f.beginn && minuten >= reisedauer({ ...reiseVon(f), unterbrechung: 0 }) ? "Die Pause ist so lang wie die Reise." : null;
}

export const fahrtFehler = (x: FormFahrt, f: ReiseFormular) => ({
  datum: x.datum < f.beginn || x.datum > f.ende ? "Liegt außerhalb der Reise." : null,
  strecke: x.strecke.trim() === "" ? "Trag die Strecke ein." : null,
  km: parseKilometer(x.km) === 0 ? "Trag die Kilometer ein." : null,
});

/** Tag, an dem der Inhaber einen ausgelegten Beleg bezahlt hat; `datum` ist der Tag der Rechnung */
export const auslageFehler = ({ bezahltAm }: ReiseFormular["belege"][number], datum: string, today: string) => ({
  bezahltAm: bezahltAm === null ? null : bezahltAm < datum ? "Liegt vor der Rechnung." : bezahltAm > today ? "Liegt in der Zukunft." : null,
});

export const ausgabeFehler = (x: FormAusgabe, today: string) => ({
  datum: x.datum === "" ? "Trag den Tag ein." : x.datum > today ? "Liegt in der Zukunft." : null,
  betrag: (parseEuro(x.betrag) ?? 0) <= 0 ? "Trag den Betrag ein." : null,
});
