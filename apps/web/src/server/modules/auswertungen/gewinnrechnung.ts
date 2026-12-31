import {
  type AbschlussSaldo,
  abschluss,
  abweichung,
  type BasisPoints,
  type Bericht,
  berichtCsv,
  bwaAbweichungText,
  bwaZeitraumText,
  type Cents,
  type EuerLineKey,
  type EuerNichtAbziehbar,
  euerErgebnis,
  gewinnermittlungImZeitraum,
  GUV_POSTEN,
  type GuvPosten,
  imZeitraum,
  type Kontenrahmen,
  postenForSaldo,
  vorjahreszeitraum,
  type Zeitraum,
  zeitraumImDateinamen,
} from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { formatDate } from "../../../lib/format.ts";
import { JOURNAL_SOURCE, type JournalSource } from "../../../lib/journal-herkunft.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { accountName } from "../buchhaltung/index.ts";
import { refreshOwnAccountNames } from "../eigene-konten/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type BwaGruppe, euerPostenMitAnlagen, vorgaengeJeEuerZeile } from "./bwa.ts";
import { type BwaForm01Anlage, type BwaForm01Konto, type KontoSaldo, saldenMitAnlagen } from "./bwa-form01.ts";

/*
 * EÜR bzw. GuV für ein Jahr, ein Quartal oder einen Monat neben dem Vorjahr (AU-007, AU-014, AU-015, AU-026). Die EÜR nimmt dieselben
 * Beträge wie die BWA und die Zeilen der Anlage EÜR, die GuV die Salden der Erfolgskonten nach § 275 Abs. 5 HGB. Die AfA steht in beiden
 * monatlich anteilig aus dem Anlagenverzeichnis, über das ganze Jahr also wie in der EÜR bzw. nach dem Buchen im Jahresabschluss.
 */

export interface GewinnZeile {
  key: string;
  label: string;
  note?: string;
  /** `titel` ohne Beträge, `summe` und `ergebnis` hervorgehoben, `nachrichtlich` ohne Wirkung auf den Gewinn */
  art: "titel" | "zeile" | "summe" | "ergebnis" | "nachrichtlich";
  betrag: Cents;
  vorjahr: Cents | null;
  abweichung: { betrag: Cents; prozent: BasisPoints | null } | null;
}

export interface Gewinnrechnung {
  art: "euer" | "bilanz";
  zeitraum: Zeitraum;
  /** null, wenn im Vorjahr eine andere Gewinnermittlung galt */
  vergleich: Zeitraum | null;
  zeilen: GewinnZeile[];
}

/** Was in einer Zeile steht: bei EÜR die Vorgänge, bei GuV die Konten und Anlagen */
export type GewinnDetails = { gruppen: BwaGruppe[] } | { konten: BwaForm01Konto[]; anlagen: BwaForm01Anlage[] };

const zeile = (key: string, label: string, art: GewinnZeile["art"], betrag: Cents, vorjahr: Cents | null, note?: string): GewinnZeile => ({
  key,
  label,
  art,
  betrag,
  vorjahr,
  abweichung: vorjahr === null ? null : abweichung(betrag, vorjahr),
  ...(note ? { note } : {}),
});

interface EuerSummen {
  summen: Map<EuerLineKey, Cents>;
  nicht: EuerNichtAbziehbar;
}

const NACHRICHTLICH: readonly [keyof EuerNichtAbziehbar, string][] = [
  ["bewirtungNichtAbziehbar", "Nachrichtlich: Bewirtung, nicht abziehbarer Teil (30 %, § 4 Abs. 5 Satz 1 Nr. 2 EStG)"],
  ["geschenkeNichtAbziehbar", "Nachrichtlich: Geschenke über 50 € je Person und Jahr (§ 4 Abs. 5 Satz 1 Nr. 1 EStG)"],
  ["barzahlungNichtAbziehbar", "Nachrichtlich: Barzahlungen über 10.000 € (§ 4 Abs. 5 Satz 1 Nr. 14 EStG)"],
  ["gewerbesteuerNichtAbziehbar", "Nachrichtlich: Gewerbesteuer mit Nebenleistungen und Hinterziehungszinsen (§ 4 Abs. 5b, Abs. 5 Satz 1 Nr. 8a EStG)"],
];

const OHNE_MONATE = { einnahmen: [], ausgaben: [] };

async function euerZeilen(zeitraum: Zeitraum, vergleich: Zeitraum | null, q: Db | Tx): Promise<GewinnZeile[]> {
  const posten = await euerPostenMitAnlagen([zeitraum, vergleich], q);
  const summe = (z: Zeitraum | null): EuerSummen => {
    const s: EuerSummen = {
      summen: new Map(),
      nicht: { bewirtungNichtAbziehbar: 0, geschenkeNichtAbziehbar: 0, barzahlungNichtAbziehbar: 0, gewerbesteuerNichtAbziehbar: 0 },
    };
    for (const p of posten) {
      if (!z || !imZeitraum(z, p.datum)) continue;
      for (const [key, betrag] of Object.entries(p.zeilen) as [EuerLineKey, Cents][]) s.summen.set(key, (s.summen.get(key) ?? 0) + betrag);
      for (const [key] of NACHRICHTLICH) s.nicht[key] += p[key];
    }
    return s;
  };
  const ergebnis = (s: EuerSummen) => euerErgebnis(0, s.summen, OHNE_MONATE, s.nicht);
  const [jetztSumme, frueherSumme] = [summe(zeitraum), summe(vergleich)];
  const jetzt = ergebnis(jetztSumme);
  const frueher = vergleich ? ergebnis(frueherSumme) : null;
  // Welche Zeilen dastehen, entscheiden beide Zeiträume: euerErgebnis lässt eine Zeile ohne Betrag weg
  const beide = new Map([...jetztSumme.summen, ...frueherSumme.summen].map(([key]) => [key, 1] as const));
  const form = ergebnis({ ...jetztSumme, summen: beide });
  const abschnitt = (titel: string, art: "einnahmen" | "ausgaben", gesamt: "totalEinnahmen" | "totalAusgaben"): GewinnZeile[] => [
    zeile(`titel:${art}`, titel, "titel", 0, null),
    ...form[art].map((l) => zeile(l.key, l.label, "zeile", jetztSumme.summen.get(l.key) ?? 0, frueher && (frueherSumme.summen.get(l.key) ?? 0), l.note)),
    zeile(gesamt, `Summe ${titel}`, "summe", jetzt[gesamt], frueher ? frueher[gesamt] : null),
  ];
  return [
    ...abschnitt("Betriebseinnahmen", "einnahmen", "totalEinnahmen"),
    ...abschnitt("Betriebsausgaben", "ausgaben", "totalAusgaben"),
    zeile("gewinn", jetzt.gewinn < 0 ? "Verlust" : "Gewinn", "ergebnis", jetzt.gewinn, frueher ? frueher.gewinn : null),
    ...NACHRICHTLICH.filter(([key]) => jetzt[key] !== 0 || (frueher ? frueher[key] !== 0 : false)).map(([key, label]) =>
      zeile(key, label, "nachrichtlich", jetzt[key], frueher ? frueher[key] : null),
    ),
  ];
}

/** Salden der Konten je Kontenrahmen, eigene Konten unter ihrer Elternkategorie wie im Jahresabschluss */
function jeKonto(salden: readonly KontoSaldo[]): Map<Kontenrahmen, AbschlussSaldo[]> {
  const je = new Map<Kontenrahmen, Map<string, Cents>>();
  for (const s of salden) {
    const konten = je.get(s.kontenrahmen) ?? new Map<string, Cents>();
    konten.set(s.account, (konten.get(s.account) ?? 0) + s.saldo);
    je.set(s.kontenrahmen, konten);
  }
  return new Map([...je].map(([kr, konten]) => [kr, [...konten].map(([account, saldo]) => ({ account, saldo }))]));
}

async function guvWerte(zeitraum: Zeitraum, q: Db | Tx) {
  const berichte = [...jeKonto(await saldenMitAnlagen(zeitraum, q))].map(([kr, salden]) => abschluss(kr, salden));
  return {
    posten: (key: GuvPosten) => berichte.reduce((s, b) => s + b.guv[key], 0),
    ergebnis: berichte.reduce((s, b) => s + b.jahresergebnis, 0),
  };
}

async function guvZeilen(zeitraum: Zeitraum, vergleich: Zeitraum | null, q: Db | Tx): Promise<GewinnZeile[]> {
  const jetzt = await guvWerte(zeitraum, q);
  const frueher = vergleich && (await guvWerte(vergleich, q));
  return [
    ...(Object.entries(GUV_POSTEN) as [GuvPosten, string][]).map(([key, label]) =>
      zeile(key, label, "zeile", jetzt.posten(key), frueher ? frueher.posten(key) : null),
    ),
    zeile("ergebnis", `8. ${jetzt.ergebnis < 0 ? "Jahresfehlbetrag" : "Jahresüberschuss"}`, "ergebnis", jetzt.ergebnis, frueher ? frueher.ergebnis : null),
  ];
}

const artImZeitraum = async (z: Zeitraum, q: Db | Tx) => gewinnermittlungImZeitraum(await loadCompany(q), z.von, z.bis);

/** Ein Zeitraum liegt immer in einem Wirtschaftsjahr und hat damit genau eine Gewinnermittlung */
export async function gewinnrechnung(zeitraum: Zeitraum, q: Db | Tx = db): Promise<Gewinnrechnung> {
  const art = (await artImZeitraum(zeitraum, q)) === "bilanz" ? "bilanz" : "euer";
  const davor = vorjahreszeitraum(zeitraum);
  const vergleich = (await artImZeitraum(davor, q)) === art ? davor : null;
  const zeilen = art === "euer" ? await euerZeilen(zeitraum, vergleich, q) : await guvZeilen(zeitraum, vergleich, q);
  return { art, zeitraum, vergleich, zeilen };
}

async function guvDetails(zeitraum: Zeitraum, posten: string, q: Db | Tx): Promise<{ konten: BwaForm01Konto[]; anlagen: BwaForm01Anlage[] }> {
  await refreshOwnAccountNames(q);
  const salden = await saldenMitAnlagen(zeitraum, q);
  // Der Posten folgt dem Saldo des ganzen Kontos (§ 275 HGB, postenForSaldo), nicht dem einzelner Unterkonten oder Anlagen
  const gehoert = new Set(
    [...jeKonto(salden)].flatMap(([kr, konten]) =>
      konten.filter((k) => k.saldo !== 0 && postenForSaldo(kr, k.account, k.saldo) === posten).map((k) => `${kr}|${k.account}`),
    ),
  );
  const vorzeichen = posten === "umsatzerloese" || posten === "sonstigeErtraege" ? -1 : 1;
  const konten = new Map<string, BwaForm01Konto>();
  const anlagen = new Map<string, BwaForm01Anlage>();
  for (const s of salden) {
    if (!gehoert.has(`${s.kontenrahmen}|${s.account}`)) continue;
    const key = `${s.kontenrahmen}|${s.konto}`;
    const k = konten.get(key) ?? { konto: s.konto, name: accountName(s.kontenrahmen, s.konto), kontenrahmen: s.kontenrahmen, betrag: 0 };
    konten.set(key, { ...k, betrag: k.betrag + vorzeichen * s.saldo });
    if (!s.anlage) continue;
    const a = anlagen.get(s.anlage.id) ?? { ...s.anlage, betrag: 0 };
    anlagen.set(a.id, { ...a, betrag: a.betrag + vorzeichen * s.saldo });
  }
  const groesste = <T extends { betrag: Cents }>(liste: Iterable<T>) =>
    [...liste].filter((x) => x.betrag !== 0).sort((a, b) => Math.abs(b.betrag) - Math.abs(a.betrag));
  return { konten: groesste(konten.values()), anlagen: groesste(anlagen.values()) };
}

export async function gewinnDetails(zeitraum: Zeitraum, position: string, q: Db | Tx = db): Promise<GewinnDetails> {
  if ((await artImZeitraum(zeitraum, q)) === "bilanz") return guvDetails(zeitraum, position, q);
  return { gruppen: await vorgaengeJeEuerZeile(zeitraum, (a) => a.euerZeile === position, q) };
}

/** Was in einer Zeile steht und aus welchem Zeitraum: Hat nur das Vorjahr einen Betrag, sind es dessen Vorgänge */
export async function gewinnZeile({ zeitraum, vergleich }: Pick<Gewinnrechnung, "zeitraum" | "vergleich">, { key, betrag, vorjahr }: GewinnZeile) {
  const details = await gewinnDetails(zeitraum, key);
  const leer = "konten" in details ? details.konten.length === 0 : details.gruppen.length === 0;
  if (!vergleich || !vorjahr || betrag !== 0 || !leer) return { zeitraum, details };
  return { zeitraum: vergleich, details: await gewinnDetails(vergleich, key) };
}

const TITEL = { euer: "Einnahmen-Überschuss-Rechnung", bilanz: "Gewinn- und Verlustrechnung" } as const;
export const GEWINN_KURZ = { euer: "EÜR", bilanz: "GuV" } as const;

const herkunft = ({ rechnungId, belegId, anlage, sourceType, text }: BwaGruppe["vorgaenge"][number]) => {
  const art = anlage?.fahrzeug ? "Fahrzeug" : anlage ? "Anlage" : rechnungId ? "Rechnung" : belegId ? "Beleg" : null;
  return [art ?? JOURNAL_SOURCE[sourceType as JournalSource] ?? sourceType, text].filter(Boolean).join(" ");
};

function detailTabellen(details: GewinnDetails): Bericht["tabellen"] {
  if ("konten" in details)
    return [
      {
        spalten: [{ titel: "Konto", breite: "6em" }, { titel: "Bezeichnung" }, { titel: "Betrag", rechts: true, breite: "9em" }],
        zeilen: [
          ...details.konten.map((k) => ({ zellen: [k.konto, k.name, k.betrag] })),
          { zellen: ["", "Summe", details.konten.reduce((s, k) => s + k.betrag, 0)], art: "summe" as const },
        ],
      },
      ...(details.anlagen.length > 0
        ? [
            {
              titel: "Davon aus dem Anlagenverzeichnis",
              spalten: [{ titel: "Anlage" }, { titel: "Betrag", rechts: true, breite: "9em" as const }],
              zeilen: details.anlagen.map((a) => ({ zellen: [a.name, a.betrag] })),
            },
          ]
        : []),
    ];
  return details.gruppen.map((g) => ({
    ...(g.konto ? { titel: `Konto ${g.konto}` } : {}),
    spalten: [{ titel: "Datum", breite: "7em" as const }, { titel: "Vorgang" }, { titel: "Betrag", rechts: true, breite: "9em" as const }],
    zeilen: [
      ...g.vorgaenge.map((v) => ({ zellen: [v.monate ? bwaZeitraumText(v.monate, true) : formatDate(v.datum), herkunft(v), v.betrag] })),
      { zellen: ["", "Summe", g.betrag], art: "summe" as const },
    ],
  }));
}

/** Die ganze Rechnung mit Vorjahr oder mit `position` nur eine Zeile und was in ihr steht; null ohne diese Zeile */
export async function gewinnDatei(zeitraum: Zeitraum, position: string | undefined, format: "csv" | "pdf", heute: string) {
  const b = await gewinnrechnung(zeitraum);
  const { name: firma } = await loadCompany();
  const offen = position ? b.zeilen.find((z) => z.key === position && z.art === "zeile") : undefined;
  if (position && !offen) return null;
  const gezeigt = offen && (await gewinnZeile(b, offen));
  const kurz = GEWINN_KURZ[b.art];
  const mitVorjahr = b.vergleich !== null;
  const tabellen: Bericht["tabellen"] = gezeigt
    ? detailTabellen(gezeigt.details)
    : [
        {
          spalten: [
            { titel: "Position" },
            { titel: bwaZeitraumText(zeitraum, true), rechts: true, breite: "8em" },
            ...(mitVorjahr
              ? [
                  { titel: bwaZeitraumText(b.vergleich!, true), rechts: true, breite: "8em" as const },
                  { titel: "Abweichung", rechts: true, breite: "8em" as const },
                  { titel: "in %", rechts: true, breite: "6em" as const },
                ]
              : []),
          ],
          zeilen: b.zeilen.map((z) => {
            const titel = z.art === "titel";
            const vergleich = mitVorjahr ? (titel ? ["", "", ""] : [z.vorjahr, z.abweichung!.betrag, bwaAbweichungText(z.abweichung!.prozent)]) : [];
            return {
              zellen: [z.note ? `${z.label} (${z.note})` : z.label, titel ? "" : z.betrag, ...vergleich],
              ...(titel ? { art: "gruppe" as const } : z.art === "summe" || z.art === "ergebnis" ? { art: "summe" as const } : {}),
            };
          }),
        },
      ];
  const bericht: Bericht = {
    titel: offen ? `${kurz}: ${offen.label}` : TITEL[b.art],
    firma,
    quer: false,
    kopf: [
      ["Zeitraum", bwaZeitraumText(gezeigt?.zeitraum ?? zeitraum)],
      ["Stand", formatDate(heute)],
    ],
    tabellen,
    hinweise: [
      "Beträge in Euro. Vorläufig: Was später gebucht wird, ändert die Zahlen.",
      ...(offen
        ? []
        : [
            b.art === "euer"
              ? "Nach Zufluss und Abfluss (§ 11 EStG) mit vereinnahmter Umsatzsteuer und gezahlter Vorsteuer wie in der Anlage EÜR. Abschreibungen anteilig aus dem Anlagenverzeichnis."
              : "Gliederung nach § 275 Abs. 5 HGB. Abschreibungen anteilig aus dem Anlagenverzeichnis.",
          ]),
    ],
  };
  const name = [kurz, ...(offen ? [offen.label] : []), zeitraumImDateinamen(gezeigt?.zeitraum ?? zeitraum)].join("-");
  const filename = companyFilename(name.replaceAll(/[^\p{L}\p{N}-]+/gu, "-"), firma, format);
  return format === "csv" ? { format, csv: berichtCsv(bericht), filename } : { format, pdf: await buildBerichtPdf(bericht, heute), filename };
}
