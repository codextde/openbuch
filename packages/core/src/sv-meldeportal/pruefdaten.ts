import type { DlsAbrechnung } from "../openbuch/dls-lohn.ts";
import { type EigeneLohnart, dlsLohnarten } from "../openbuch/dls-lohnarten.ts";
import { istZuschlag } from "../lohnarten.ts";
import type { Fehlzeit } from "../lohnabrechnung/fehlzeiten.ts";
import { type Cents, toCsv } from "../money.ts";
import type { Bericht, BerichtZeile } from "../bericht.ts";
import { MONTHS } from "../period.ts";
import type { LohnnachweisPerson } from "./lohnnachweis.ts";
import { MINIJOB_ZENTRALE } from "./beitragsnachweis.ts";
import type { Einzugsstelle } from "./typen.ts";

/*
 * Unterlagen für die Betriebsprüfung der Rentenversicherung (§ 28p SGB IV) als Tabellen:
 * - die Beitragsabrechnung nach § 9 BVV: je Monat und Einzugsstelle alle Beschäftigten mit Entgelt, Tagen und Beiträgen,
 *   Berichtigungen gekennzeichnet (https://www.gesetze-im-internet.de/beitrvv/__9.html);
 * - Stammdaten, Abrechnungen, Lohnarten und Fehlzeiten mit den Kurznamen der Datensätze DSAG, DSAN, DSLA, DBFZ und DSUV der
 *   euBP (Version 3.6.0, https://www.informationsportal.de). Eine Korrektur steht dort mit ihren vollen Beträgen und dem
 *   Kennzeichen K, nicht mit dem Unterschied (Verfahrensbeschreibung 4.9.4.7).
 * Die euBP selbst darf nur ein systemgeprüftes Programm senden (§ 28p Abs. 6a mit § 95b SGB IV). Das hier sind die Werte dafür.
 */

export interface PruefAbrechnung extends DlsAbrechnung {
  /** Innere Kennung der Person */
  employeeId: string;
  svTage: number;
}

export interface Pruefdaten {
  jahr: number;
  arbeitgeber: { name: string; strasse: string; plz: string; ort: string; betriebsnummer: string; uvBetriebsnummer: string; uvUnternehmensnummer: string };
  abrechnungen: readonly PruefAbrechnung[];
  fehlzeiten: ReadonlyMap<string, readonly Fehlzeit[]>;
  unfallversicherung: readonly LohnnachweisPerson[];
  eigene: ReadonlyMap<string, EigeneLohnart>;
}

type Zelle = string | Cents;
export interface Prueftabelle {
  datei: string;
  csv: string;
}

const STAND = { erste: "Abrechnung", berichtigt: "Berichtigung", storniert: "Storniert, gilt nicht" } as const;

const stelle = ({ stammdaten: s, person: p }: PruefAbrechnung): Einzugsstelle | null => {
  if (s.art === "minijob") return s.kurzfristig ? { ...MINIJOB_ZENTRALE, name: "Minijob-Zentrale, kurzfristig" } : MINIJOB_ZENTRALE;
  return s.art === "beschaeftigt" ? { art: "krankenkasse", name: p.krankenkasse, betriebsnummer: p.krankenkasseBetriebsnummer } : null;
};

const name = ({ person: p }: PruefAbrechnung) => `${p.nachname}, ${p.vorname}`;
const tag = (iso: string | null) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
/** Prozentsatz oder Stunden in Hundertsteln, wie ein Betrag geschrieben */
const satz = (wert: number | null | undefined): Zelle => wert ?? "";

/** Reihenfolge der Abrechnungen eines Monats; jede nach der ersten ist eine Berichtigung */
function mitStand(abrechnungen: readonly PruefAbrechnung[]) {
  return abrechnungen
    .toSorted(
      (a, b) =>
        a.jahr - b.jahr ||
        a.monat - b.monat ||
        Number(a.person.personalnummer) - Number(b.person.personalnummer) ||
        a.festgeschrieben.localeCompare(b.festgeschrieben),
    )
    .map((a, i, alle) => {
      const davor = alle.some((b, j) => j < i && b.employeeId === a.employeeId && b.jahr === a.jahr && b.monat === a.monat);
      return { a, korrektur: davor, stand: a.storniert ? STAND.storniert : davor ? STAND.berichtigt : STAND.erste };
    });
}

const beitraege = ({ sv }: PruefAbrechnung) => {
  const gesamt = (s: "ag" | "an") => sv.kv[s] + sv.kvZusatz[s] + sv.pv[s] + sv.rv[s] + sv.av[s];
  const umlagen = sv.umlagen.u1 + sv.umlagen.u2 + sv.umlagen.insolvenzgeld;
  return { ag: gesamt("ag"), an: gesamt("an"), umlagen, summe: gesamt("ag") + gesamt("an") + umlagen + sv.pauschsteuer };
};

const BEITRAGSABRECHNUNG = [
  "Jahr",
  "Monat",
  "Einzugsstelle",
  "Betriebsnummer",
  "Personalnummer",
  "Name",
  "Stand",
  "Personengruppe",
  "Beitragsgruppen",
  "SV-Tage",
  "Arbeitsentgelt",
  "Beitragspflichtig KV",
  "Beitragspflichtig PV",
  "Beitragspflichtig RV und AV",
  "Grundlage Arbeitnehmer im Übergangsbereich",
  "Beitragspflichtige Zuschläge für Sonntag, Feiertag und Nacht",
  "KV Arbeitgeber",
  "KV Arbeitnehmer",
  "KV-Zusatzbeitrag Arbeitgeber",
  "KV-Zusatzbeitrag Arbeitnehmer",
  "PV Arbeitgeber",
  "PV Arbeitnehmer",
  "RV Arbeitgeber",
  "RV Arbeitnehmer",
  "AV Arbeitgeber",
  "AV Arbeitnehmer",
  "U1 in Prozent",
  "U1",
  "U2 in Prozent",
  "U2",
  "Insolvenzgeldumlage",
  "Pauschsteuer",
  "Summe",
];

/** Nach Einzugsstellen getrennt, wie § 9 Abs. 1 BVV es verlangt; Geschäftsführer ohne Beiträge am Ende (Abs. 2) */
function beitragsabrechnung(d: Pruefdaten): Zelle[][] {
  const zeilen = mitStand(d.abrechnungen).map((z) => ({ ...z, stelle: stelle(z.a) }));
  return zeilen
    .toSorted((x, y) => x.a.jahr - y.a.jahr || x.a.monat - y.a.monat || (x.stelle?.betriebsnummer ?? "~").localeCompare(y.stelle?.betriebsnummer ?? "~"))
    .map(({ a, stand, stelle: s }): Zelle[] => {
      const { sv, stammdaten } = a;
      const zuschlaege = a.bestandteile.filter((b) => b.svPflichtig && istZuschlag(b.lohnart)).reduce((t, b) => t + b.betrag, 0);
      return [
        String(a.jahr),
        String(a.monat),
        s?.name ?? "ohne Beiträge",
        s?.betriebsnummer ?? "",
        a.person.personalnummer,
        name(a),
        stand,
        a.person.personengruppe,
        a.person.beitragsgruppen,
        String(a.svTage),
        a.svBrutto,
        sv.bemessung.kvPv,
        sv.bemessung.pv ?? sv.bemessung.kvPv,
        sv.bemessung.rvAv,
        sv.bemessung.arbeitnehmer ?? "",
        zuschlaege,
        sv.kv.ag,
        sv.kv.an,
        sv.kvZusatz.ag,
        sv.kvZusatz.an,
        sv.pv.ag,
        sv.pv.an,
        sv.rv.ag,
        sv.rv.an,
        sv.av.ag,
        sv.av.an,
        satz(stammdaten.umlagen.u1),
        sv.umlagen.u1,
        satz(stammdaten.umlagen.u2),
        sv.umlagen.u2,
        sv.umlagen.insolvenzgeld,
        sv.pauschsteuer,
        beitraege(a).summe,
      ];
    });
}

const jn = (wert: boolean) => (wert ? "J" : "N");
const ziffer = (gruppen: string, i: number) => gruppen[i] ?? "";

const DSAN = [
  "AZVU",
  "VSNR",
  "GLTAB",
  "ERSTEINTR",
  "EINTR",
  "AUSTR",
  "NAME",
  "GBNAME",
  "VONAME",
  "PLZ",
  "ORT",
  "STR",
  "GBDT",
  "SASC",
  "IBAN",
  "TTSC",
  "BBNRKK",
];
const DSAN_WEITER = ["GESBYPRIVKV", "GESBYPRIVPV", "AZWOECH", "KENNZGLE", "KENNZBEFRVP", "KENNZELT"];

/** Stammdaten zu Beginn und nach jeder Änderung (Verfahrensbeschreibung 4.8.4.1) */
function stammdaten(d: Pruefdaten): Zelle[][] {
  const zeilen = mitStand(d.abrechnungen)
    .filter((z) => !z.a.storniert)
    .map(({ a }) => {
      const { person: p, stammdaten: s } = a;
      const [erste, letzte] = [p.beschaeftigungen[0]!, p.beschaeftigungen.at(-1)!];
      const werte: Zelle[] = [
        tag(erste.eintritt),
        tag(letzte.eintritt),
        tag(letzte.austritt),
        p.nachname,
        p.geburtsname,
        p.vorname,
        p.plz,
        p.ort,
        p.strasse,
        tag(p.geburtsdatum),
        p.staatsangehoerigkeit,
        p.iban,
        p.taetigkeitsschluessel,
        p.krankenkasseBetriebsnummer,
        s.kv.art === "privat" ? satz(s.kv.beitragKv) : "",
        s.kv.art === "privat" ? satz(s.kv.beitragPv) : "",
        satz(p.wochenstunden),
        jn(a.sv.bemessung.arbeitnehmer !== null),
        s.art === "minijob" ? jn(s.minijob.rvBefreit) : "",
        jn(!s.pflege.kinderlosenzuschlag),
      ];
      return { id: a.employeeId, ab: `01.${String(a.monat).padStart(2, "0")}.${a.jahr}`, kopf: [p.personalnummer, p.svNummer], werte };
    })
    .toSorted((x, y) => Number(x.kopf[0]) - Number(y.kopf[0]));
  return zeilen.flatMap((z, i) => {
    const davor = zeilen[i - 1];
    return davor?.id === z.id && JSON.stringify(davor.werte) === JSON.stringify(z.werte) ? [] : [[...z.kopf, z.ab, ...z.werte]];
  });
}

const DSLA: readonly (readonly [string, (a: PruefAbrechnung, korrektur: boolean) => Zelle])[] = [
  ["AZVU", (a) => a.person.personalnummer],
  ["VSNR", (a) => a.person.svNummer],
  ["KJ", (a) => String(a.jahr)],
  ["KM", (a) => String(a.monat)],
  ["KJIN", (a) => a.festgeschrieben.slice(0, 4)],
  ["KMIN", (a) => String(Number(a.festgeschrieben.slice(5, 7)))],
  ["KENNZART", (_, korrektur) => (korrektur ? "K" : "E")],
  ["Storniert", (a) => tag(a.storniert)],
  ["ABRECHDAT", (a) => a.festgeschrieben.slice(0, 19).replaceAll(/\D/g, "")],
  ["KENNZMK", (a) => jn(a.sv.einmalig?.vorjahr !== undefined)],
  ["SVTG", (a) => String(a.svTage)],
  ["STTG", (a) => String(a.steuertage)],
  ["KENNZPVZ", (a) => jn(a.stammdaten.pflege.kinderlosenzuschlag)],
  ["KINDER-UNTER-25", (a) => String(a.stammdaten.pflege.kinderUnter25)],
  ["PERSGR", (a) => a.person.personengruppe],
  ["BYGRKV", (a) => ziffer(a.person.beitragsgruppen, 0)],
  ["BYGRRV", (a) => ziffer(a.person.beitragsgruppen, 1)],
  ["BYGRAV", (a) => ziffer(a.person.beitragsgruppen, 2)],
  ["BYGRPV", (a) => ziffer(a.person.beitragsgruppen, 3)],
  ["ZBPSATZ", (a) => (a.stammdaten.kv.art === "gesetzlich" ? a.stammdaten.kv.zusatzbeitrag : "")],
  ["BBNREZU", (a) => stelle(a)?.betriebsnummer ?? ""],
  ["PAUSCHSTEUERGB", (a) => a.pauschsteuer],
  ["STKL", (a) => String(a.stammdaten.steuerklasse)],
  ["KISTPF", (a) => jn(a.stammdaten.konfession !== null)],
  ["GESBRUTTO", (a) => a.bestandteile.filter((b) => b.gesamtbrutto).reduce((s, b) => s + b.betrag, 0)],
  ["SVBRUTTO+SVBRUTTOEGA", (a) => a.svBrutto],
  ["STEUERBRUTTO+STBRUTTOEGA", (a) => a.steuerBrutto],
  ["KVBRUTTO", (a) => a.sv.bemessung.kvPv - (a.sv.einmalig?.kvPv ?? 0)],
  ["RVBRUTTO", (a) => a.sv.bemessung.rvAv - (a.sv.einmalig?.rvAv ?? 0)],
  ["KVBRUTTOEGA", (a) => a.sv.einmalig?.kvPv ?? 0],
  ["RVBRUTTOEGA", (a) => a.sv.einmalig?.rvAv ?? 0],
  ["BBGRUANBUEB", (a) => a.sv.bemessung.arbeitnehmer ?? ""],
  ["LOHNSTEUER+LOHNSTEUEREGA", (a) => a.lohnsteuer],
  ["SOLI+SOLIEGA", (a) => a.soli],
  ["KIRCHENST+KIRCHENSTEGA", (a) => a.kirchensteuer],
  ["KVBYAG+KVBYAGEGA", (a) => a.sv.kv.ag],
  ["KVBYAGZUSATZ+KVBYAGEGAZUSATZ", (a) => a.sv.kvZusatz.ag],
  ["KVBYAN+KVBYANEGA", (a) => a.sv.kv.an],
  ["KVBYANZUSATZ+KVBYANEGAZUSATZ", (a) => a.sv.kvZusatz.an],
  ["RVBYAG+RVBYAGEGA", (a) => a.sv.rv.ag],
  ["RVBYAN+RVBYANEGA", (a) => a.sv.rv.an],
  ["AVBYAG+AVBYAGEGA", (a) => a.sv.av.ag],
  ["AVBYAN+AVBYANEGA", (a) => a.sv.av.an],
  ["PVBYAG+PVBYAGEGA", (a) => a.sv.pv.ag],
  ["PVBYAN+PVBYANEGA", (a) => a.sv.pv.an],
  ["U1BYAG", (a) => a.sv.umlagen.u1],
  ["U2BYAG", (a) => a.sv.umlagen.u2],
  ["INSOBYAG+INSOBYAGEGA", (a) => a.sv.umlagen.insolvenzgeld],
  ["HINZUBTRG", (a) => a.stammdaten.hinzurechnung ?? 0],
  ["NETTO", (a) => a.netto],
  ["ZAHLBTRG", (a) => a.auszahlung],
];

const LOHNARTEN = ["AZVU", "KJ", "KM", "KENNZART", "ABRECHDAT", "LA", "NAME", "BEZAHLTEMENGE", "FAKTOR", "LABTRGGES"];

function lohnarten(d: Pruefdaten): Zelle[][] {
  return mitStand(d.abrechnungen).flatMap(({ a, korrektur }) =>
    [...dlsLohnarten(a, d.eigene).values()].map((l): Zelle[] => [
      a.person.personalnummer,
      String(a.jahr),
      String(a.monat),
      korrektur ? "K" : "E",
      a.festgeschrieben.slice(0, 19).replaceAll(/\D/g, ""),
      l.art.nummer,
      String(l.art.werte["LA_Bez"]),
      satz(l.stunden?.menge),
      satz(l.stunden?.satz),
      l.betrag,
    ]),
  );
}

const FEHLZEIT: Record<Fehlzeit["art"], string> = {
  leistung: "Krankengeld, Mutterschaftsgeld oder eine andere Leistung",
  elternzeit: "Elternzeit",
  dienst: "Freiwilliger Wehrdienst oder Reservedienst",
  unbezahlt: "Unbezahlt frei",
};

function fehlzeiten(d: Pruefdaten): Zelle[][] {
  const personen = [...new Map(d.abrechnungen.map((a) => [a.employeeId, a])).values()];
  return personen.flatMap((a) =>
    (d.fehlzeiten.get(a.employeeId) ?? [])
      .filter((f) => f.von <= `${d.jahr}-12-31` && (f.bis === null || f.bis >= `${d.jahr}-01-01`))
      .map((f): Zelle[] => [a.person.personalnummer, name(a), f.art, FEHLZEIT[f.art], tag(f.von), tag(f.bis)]),
  );
}

/** CSV-Dateien der Prüfdaten eines Jahres; die Kurznamen verbindet ein Pluszeichen, wo OpenBuch laufend und einmalig nicht trennt */
export function pruefdaten(d: Pruefdaten): Prueftabelle[] {
  const ag = d.arbeitgeber;
  const tabelle = (datei: string, kopf: readonly string[], zeilen: Zelle[][]): Prueftabelle => ({ datei, csv: toCsv([[...kopf], ...zeilen]) });
  return [
    tabelle("Beitragsabrechnung.csv", BEITRAGSABRECHNUNG, beitragsabrechnung(d)),
    tabelle("DSAG-Arbeitgeber.csv", ["BBNRVU", "NAME", "STR", "PLZ", "ORT"], [[ag.betriebsnummer, ag.name, ag.strasse, ag.plz, ag.ort]]),
    tabelle("DSAN-Personen.csv", [...DSAN, ...DSAN_WEITER], stammdaten(d)),
    tabelle(
      "DSLA-Abrechnungen.csv",
      DSLA.map(([kurz]) => kurz),
      mitStand(d.abrechnungen).map(({ a, korrektur }) => DSLA.map(([, wert]) => wert(a, korrektur))),
    ),
    tabelle("DSLA-Lohnarten.csv", LOHNARTEN, lohnarten(d)),
    tabelle("DBFZ-Fehlzeiten.csv", ["AZVU", "Name", "FZKENNZ", "FZNAME", "Von", "Bis"], fehlzeiten(d)),
    tabelle(
      "DSUV-Unfallversicherung.csv",
      ["BBNRUV", "UNRS", "Name", "GTST", "Entgelt", "Stunden"],
      d.unfallversicherung.flatMap((p) =>
        (p.teile ?? []).map((t): Zelle[] => [
          ag.uvBetriebsnummer,
          ag.uvUnternehmensnummer,
          p.name,
          t.tarifstelle.nummer,
          t.euro * 100,
          t.stunden === null ? "" : String(t.stunden),
        ]),
      ),
    ),
  ];
}

/** Beitragsabrechnung zum Lesen: je Monat und Einzugsstelle die Personen und die Summe (§ 9 Abs. 1 Satz 2 BVV) */
export function beitragsabrechnungBericht(d: Pick<Pruefdaten, "jahr" | "arbeitgeber" | "abrechnungen">, heute: string): Bericht {
  const zeilen = mitStand(d.abrechnungen.filter((a) => a.jahr === d.jahr)).flatMap((z) => {
    const s = stelle(z.a);
    return s ? [{ ...z, stelle: s }] : [];
  });
  const gruppen = [...new Map(zeilen.map((z) => [`${String(z.a.monat).padStart(2, "0")}|${z.stelle.betriebsnummer}|${z.stelle.name}`, z] as const)).entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([, z]) => z);
  return {
    titel: `Beitragsabrechnung ${d.jahr}`,
    firma: d.arbeitgeber.name,
    kopf: [
      ["Betriebsnummer", d.arbeitgeber.betriebsnummer || "fehlt"],
      ["Stand", tag(heute)],
    ],
    tabellen: gruppen.map(({ a: { monat }, stelle: s }) => {
      const eigene = zeilen.filter((z) => z.a.monat === monat && z.stelle.betriebsnummer === s.betriebsnummer && z.stelle.name === s.name);
      const gueltig = eigene.filter((z) => !z.a.storniert).map(({ a }) => ({ a, b: beitraege(a) }));
      const summe = (f: (z: (typeof gueltig)[number]) => Cents) => gueltig.reduce((t, z) => t + f(z), 0);
      return {
        titel: `${MONTHS[monat - 1]} ${d.jahr}, ${s.name}${s.betriebsnummer ? ` (${s.betriebsnummer})` : ""}`,
        spalten: [
          { titel: "Person" },
          { titel: "Gruppen", breite: "6em" },
          { titel: "Tage", rechts: true, breite: "3em" },
          ...["Entgelt", "Pflichtig KV", "Pflichtig RV", "Arbeitnehmer", "Arbeitgeber", "Umlagen", "Gesamt"].map((titel) => ({
            titel,
            rechts: true,
            breite: "7em" as const,
          })),
        ],
        zeilen: [
          ...eigene.map(({ a, stand }): BerichtZeile => {
            const b = beitraege(a);
            return {
              zellen: [
                `${a.person.personalnummer} ${name(a)}${stand === STAND.erste ? "" : ` (${stand})`}`,
                a.person.beitragsgruppen,
                String(a.svTage),
                a.svBrutto,
                a.sv.bemessung.kvPv,
                a.sv.bemessung.rvAv,
                b.an,
                b.ag,
                b.umlagen,
                b.summe,
              ],
            };
          }),
          {
            art: "summe",
            zellen: [
              "Summe",
              "",
              "",
              summe(({ a }) => a.svBrutto),
              summe(({ a }) => a.sv.bemessung.kvPv),
              summe(({ a }) => a.sv.bemessung.rvAv),
              summe(({ b }) => b.an),
              summe(({ b }) => b.ag),
              summe(({ b }) => b.umlagen),
              summe(({ b }) => b.summe),
            ],
          },
        ],
        leer: "",
      };
    }),
    hinweise: [
      "Stornierte Abrechnungen stehen zur Kennzeichnung der Berichtigung dabei und zählen nicht zur Summe (§ 9 Abs. 1 Satz 3 BVV).",
      "Die Pauschsteuer im Minijob ist in der Spalte Gesamt enthalten.",
    ],
    quer: true,
  };
}
