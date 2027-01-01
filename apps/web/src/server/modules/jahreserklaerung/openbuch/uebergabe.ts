import {
  type Bericht,
  berichtCsv,
  type BerichtSpalte,
  type BerichtTabelle,
  type BerichtZeile,
  type Cents,
  EIGENKAPITAL_STELLEN,
  GESELLSCHAFTER_ROLLEN,
  KAPITAL_STELLEN,
  RECHTSFORMEN,
  SONDERBETRIEB_UNTERARTEN,
  stellenName,
  VERGUETUNG_UNTERARTEN,
} from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { formatDate } from "../../../../lib/format.ts";
import { type Company, loadCompany } from "../../stammdaten/index.ts";
import { einzelBilanzgewinn } from "../bilanzgewinn.ts";
import { listGbrSpecialItems } from "../gbr-sonderbetrieb.ts";
import { type Kapitalkonten, kapitalkonten } from "./kapital.ts";
import { type GesellschafterSteuern, gesellschafterSteuern } from "./steuern.ts";

/*
 * Übergabe der Feststellung an die Steuerberatung oder zum Abschreiben in Mein ELSTER (ESt 1 B mit den Anlagen FB und FE):
 * Gesellschafter, Gewinn, Sonderbetrieb, Kapitalkonten, § 15a EStG, Gewerbesteuer. Senden kann OpenBuch die Erklärung nicht.
 */

const PERSON = { natuerlich: "Natürliche Person", gesellschaft: "Personengesellschaft", koerperschaft: "Kapitalgesellschaft" } as const;

type Zeile = GesellschafterSteuern["rows"][number];
const betrag = (titel: string): BerichtSpalte => ({ titel, rechts: true, breite: "10em" });
const name = (r: { number: number; name: string }) => `${r.number} · ${r.name}`;
const summe = (rows: readonly Zeile[], wert: (r: Zeile) => Cents | null) => rows.reduce((s, r) => s + (wert(r) ?? 0), 0);

const gesellschafter = ({ rows }: GesellschafterSteuern): BerichtTabelle => ({
  titel: "Gesellschafter",
  spalten: ["Gesellschafter", "Stellung", "Anschrift", "Steuernummer, Finanzamt", "IdNr., geboren", "Beteiligt"].map((titel) => ({ titel })),
  zeilen: rows.map(({ person: p, ...r }) => ({
    zellen: [
      name(r),
      `${GESELLSCHAFTER_ROLLEN[p.role]}, ${PERSON[p.person]}${p.receivesNotices ? ", empfängt die Bescheide (§ 183 AO)" : ""}`,
      [p.street, `${p.postalCode} ${p.city}`.trim(), p.country === "DE" ? "" : p.country].filter(Boolean).join(", "),
      [p.taxNumber, p.taxOffice].filter(Boolean).join(", "),
      [p.taxId, p.birthDate ? formatDate(p.birthDate) : ""].filter(Boolean).join(", "),
      [p.enteredOn ? `seit ${formatDate(p.enteredOn)}` : "", p.leftOn ? `bis ${formatDate(p.leftOn)}` : ""].filter(Boolean).join(" "),
    ],
  })),
});

/** Vom Ergebnis der Bücher zum steuerlichen Gewinn der Gesellschaft */
async function gewinn(s: GesellschafterSteuern): Promise<BerichtTabelle> {
  const spalten = [{ titel: "Gewinn der Gesellschaft" }, betrag("Betrag €")];
  if (!s.bilanz) return { titel: "Gewinn", spalten, zeilen: [{ zellen: ["Gewinn laut Anlage EÜR", s.gewinn], art: "summe" }] };
  const { hinzurechnungen, uebergang, jahresergebnis, zulagen } = await einzelBilanzgewinn(s.year);
  const posten: [string, Cents][] = [
    ["Nicht abziehbare Betriebsausgaben (§ 4 Abs. 5 EStG)", hinzurechnungen.nichtAbziehbar],
    ["Gewerbesteuer (§ 4 Abs. 5b EStG)", hinzurechnungen.gewerbesteuer],
    ["Übergangsgewinn aus dem Wechsel von der EÜR", uebergang],
    ["Steuerfreie Zulagen", -zulagen],
  ];
  const investition = s.gewinn - jahresergebnis - posten.reduce((x, [, b]) => x + b, 0);
  return {
    titel: "Gewinn",
    spalten,
    zeilen: [
      { zellen: ["Jahresergebnis laut Bilanz", jahresergebnis] },
      ...[...posten, ["Investitionsabzugsbetrag (§ 7g EStG)", investition] as const].filter(([, b]) => b !== 0).map((z) => ({ zellen: [...z] })),
      { zellen: ["Steuerlicher Gewinn der Gesellschaft", s.gewinn], art: "summe" },
    ],
  };
}

const einkuenfte = ({ rows, gewichtSumme }: GesellschafterSteuern): BerichtTabelle => ({
  titel: "Einkünfte je Gesellschafter",
  spalten: [
    { titel: "Gesellschafter" },
    { titel: "Anteil", rechts: true, breite: "6em" },
    ...["Gewinnanteil €", "Ergänzungsbilanz €", "Vergütungen €", "Sondereinnahmen €", "Sonderausgaben €", "Einkünfte €"].map(betrag),
  ],
  zeilen: [
    ...rows.map((r) => ({
      zellen: [
        name(r),
        r.gewicht === null ? "" : `${r.gewicht}/${gewichtSumme}`,
        r.gewinnanteil,
        r.ergaenzung,
        r.sonderbetrieb.verguetungen,
        r.sonderbetrieb.einnahmen,
        -r.sonderbetrieb.ausgaben,
        r.einkuenfte,
      ],
    })),
    {
      art: "summe",
      zellen: [
        "Summe",
        "",
        summe(rows, (r) => r.gewinnanteil),
        summe(rows, (r) => r.ergaenzung),
        summe(rows, (r) => r.sonderbetrieb.verguetungen),
        summe(rows, (r) => r.sonderbetrieb.einnahmen),
        -summe(rows, (r) => r.sonderbetrieb.ausgaben),
        summe(rows, (r) => r.einkuenfte),
      ],
    },
  ],
});

/** Vergütungen je Unterart und die einzelnen Posten des Sonderbetriebs mit Datum */
async function sonderbetrieb({ year, rows, verguetungen }: GesellschafterSteuern): Promise<BerichtTabelle[]> {
  const je = (number: number | null, art: string) =>
    verguetungen.filter((v) => v.partnerNumber === number && v.subkind === art).reduce((s, v) => s + v.amount, 0);
  const arten = VERGUETUNG_UNTERARTEN.filter((art) => verguetungen.some((v) => v.subkind === art));
  const ohne = verguetungen.some((v) => v.partnerNumber === null);
  const posten = (await listGbrSpecialItems(year)).filter((p) => p.kind !== "verguetung");
  return [
    {
      titel: "Vergütungen an Gesellschafter (§ 15 Abs. 1 Satz 1 Nr. 2 EStG)",
      spalten: [{ titel: "Gesellschafter" }, ...arten.map((art) => betrag(`${SONDERBETRIEB_UNTERARTEN[art]} €`))],
      zeilen: [
        ...rows
          .filter((r) => verguetungen.some((v) => v.partnerNumber === r.number))
          .map((r) => ({ zellen: [name(r), ...arten.map((art) => je(r.number, art))] })),
        ...(ohne ? [{ zellen: ["Ohne Gesellschafter gebucht", ...arten.map((art) => je(null, art))] }] : []),
      ],
      leer: "Keine Vergütungen gebucht.",
    },
    ...(posten.length > 0
      ? [
          {
            titel: "Weitere Einnahmen und Ausgaben im Sonderbetrieb",
            spalten: [{ titel: "Datum", breite: "6em" as const }, { titel: "Gesellschafter" }, { titel: "Wofür" }, betrag("Einnahme €"), betrag("Ausgabe €")],
            zeilen: posten.map((p) => ({
              zellen: [
                formatDate(p.date),
                name({ number: p.partnerNumber, name: rows.find((r) => r.number === p.partnerNumber)?.name ?? "" }),
                p.text,
                p.kind === "einnahme" ? p.amount : null,
                p.kind === "ausgabe" ? p.amount : null,
              ],
            })),
          },
        ]
      : []),
  ];
}

const FELDER = ["anfang", "einlagen", "entnahmen", "ergebnis", "umbuchungen", "ende"] as const;

/** Kapitalkontenentwicklung, wie sie auch die E-Bilanz einer Personengesellschaft verlangt */
const kapital = ({ rows }: Kapitalkonten): BerichtTabelle => ({
  titel: "Kapitalkonten",
  spalten: [{ titel: "Konto" }, ...["Anfang €", "Einlagen €", "Entnahmen €", "Ergebnis €", "Umbuchung €", "Ende €"].map(betrag)],
  zeilen: rows.flatMap(({ gesellschafter: g, konten }) => {
    const eigen = FELDER.map((f) => EIGENKAPITAL_STELLEN.reduce((s, stelle) => s + (konten[stelle]?.[f] ?? 0), 0));
    return [
      { art: "gruppe" as const, zellen: [name(g), ...FELDER.map(() => null)] },
      ...KAPITAL_STELLEN.flatMap((stelle) => {
        const k = konten[stelle];
        return k ? [{ zellen: [stellenName(stelle, g.role), ...FELDER.map((f) => k[f])] }] : [];
      }),
      { art: "summe" as const, zellen: ["Eigenkapital", ...eigen] },
    ];
  }),
});

/** § 15a EStG und § 172 HGB je Kommanditist, eine Spalte je Person */
function verluste({ rows }: GesellschafterSteuern): BerichtTabelle[] {
  const mit = rows.flatMap((r) => (r.verlust ? [{ ...r, a: r.verlust.aufstellung }] : []));
  if (mit.length === 0) return [];
  type Aufstellung = (typeof mit)[number]["a"];
  const zeile = (titel: string, wert: (a: Aufstellung) => Cents, art?: BerichtZeile["art"]): BerichtZeile => ({
    zellen: [titel, ...mit.map((r) => wert(r.a))],
    art,
  });
  return [
    {
      titel: "Kommanditisten: Verluste (§ 15a EStG) und Haftung (§§ 171, 172 HGB)",
      spalten: [{ titel: "" }, ...mit.map((r) => betrag(name(r)))],
      zeilen: [
        zeile("Kapitalkonto zu Beginn, mit Ergänzungsbilanz", (a) => a.kapital.anfang),
        zeile("Kapitalkonto am Ende", (a) => a.kapital.ende),
        zeile("Anteil am Gewinn oder Verlust", (a) => a.ergebnis),
        zeile("Ausgleichsfähiger Verlust", (a) => a.ausgleichsfaehig),
        zeile("davon wegen offener Haftung (Abs. 1 Satz 2)", (a) => a.davonHaftung, "unter"),
        zeile("Nur verrechenbarer Verlust (Abs. 2)", (a) => a.nichtAusgleichsfaehig),
        zeile("Zurechnung wegen Einlageminderung (Abs. 3 Satz 1)", (a) => a.einlageminderung),
        zeile("Zurechnung wegen Haftungsminderung (Abs. 3 Satz 3)", (a) => a.haftungsminderung),
        zeile("Mit Gewinnen verrechnet", (a) => a.verrechnet),
        zeile("Verrechenbarer Verlust am Ende (Abs. 4)", (a) => a.verrechenbar.ende, "summe"),
        zeile("Haftsumme laut Handelsregister", (a) => a.haftung.haftsumme),
        zeile("Geleistete Einlage bis zur Haftsumme", (a) => a.haftung.geleistet),
        zeile("Durch Entnahmen wieder aufgelebt", (a) => a.haftung.wiederaufgelebt),
        zeile("Offene Haftung", (a) => a.haftung.offen, "summe"),
      ],
    },
  ];
}

const gewerbesteuer = ({ gewst, rows }: GesellschafterSteuern): BerichtTabelle[] =>
  gewst
    ? [
        {
          titel: "Gewerbesteuer für § 35 EStG",
          spalten: [{ titel: "Gesellschafter" }, { titel: "Anteil %", rechts: true, breite: "6em" }, betrag("Messbetrag €"), betrag("Gewerbesteuer €")],
          zeilen: [
            ...gewst.anteile.map((a) => ({
              zellen: [name({ number: a.number, name: rows.find((r) => r.number === a.number)?.name ?? "" }), prozent(a.prozent), a.messbetrag, a.gewst],
            })),
            { art: "summe", zellen: [gewst.laut === "bescheid" ? "Summe laut Bescheid" : "Summe laut Rechnung", "", gewst.messbetrag, gewst.betrag] },
          ],
        },
      ]
    : [];
const prozent = (p: number) => (p / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 });

const privat = ({ rows, ohneZuordnung, spendenOhneZuordnung }: GesellschafterSteuern): BerichtTabelle => ({
  titel: "Einlagen, Entnahmen und Spenden",
  spalten: [{ titel: "Gesellschafter" }, betrag("Einlagen €"), betrag("Entnahmen €"), betrag("davon Spenden €")],
  zeilen: [
    ...rows.map((r) => ({ zellen: [name(r), r.einlagen, r.entnahmen, r.spenden] })),
    ...(ohneZuordnung.einlagen || ohneZuordnung.entnahmen
      ? [{ zellen: ["Ohne Zuordnung", ohneZuordnung.einlagen, ohneZuordnung.entnahmen, spendenOhneZuordnung] }]
      : []),
  ],
});

const vermoegen = (s: GesellschafterSteuern): BerichtTabelle[] =>
  s.vermoegen.length > 0
    ? [
        {
          titel: "Sonderbetriebsvermögen",
          spalten: [
            { titel: "Gesellschafter" },
            { titel: "Was" },
            { titel: "Von", breite: "6em" },
            { titel: "Bis", breite: "6em" },
            betrag("Vermögen €"),
            betrag("Schulden €"),
          ],
          zeilen: s.vermoegen.map((v) => ({
            zellen: [
              name({ number: v.partnerNumber, name: v.partner }),
              v.note ? `${v.name} (${v.note})` : v.name,
              formatDate(v.since),
              v.until ? formatDate(v.until) : "",
              v.kind === "wirtschaftsgut" ? v.amount : null,
              v.kind === "schuld" ? v.amount : null,
            ],
          })),
        },
      ]
    : [];

function hinweise(s: GesellschafterSteuern): string[] {
  const vorlaeufig = s.rows.some((r) => r.verlust?.vorlaeufig);
  return [
    "Diese Übergabe enthält, was in OpenBuch steht. Ob eine Vergütung, ein Wirtschaftsgut oder ein Verlust steuerlich so zu behandeln ist, prüft die Steuerberatung.",
    ...(s.bilanz ? ["Als Steuerbilanz gilt die Handelsbilanz. Weichen Ansätze ab, ändert das Gewinn, Kapitalkonten und die Aufstellung nach § 15a EStG."] : []),
    ...(vorlaeufig ? ["Die Gewinnverteilung ist noch nicht für alle Jahre gebucht; Kapitalkonten und Verluste der Kommanditisten sind vorläufig."] : []),
    ...(s.gewst || s.rows.length === 0
      ? []
      : ["Anteile an der Gewerbesteuer fehlen: Dafür ist kein Hebesatz eingetragen, oder es fällt keine Gewerbesteuer an."]),
    "Nicht enthalten: nicht abziehbare Schuldzinsen (§ 4 Abs. 4a EStG), einbehaltene Kapitalertragsteuer und Beteiligungserträge (§ 3 Nr. 40 EStG).",
  ];
}

const kopf = (s: GesellschafterSteuern, c: Company): [string, string][] => [
  ["Rechtsform", RECHTSFORMEN[s.rechtsform]],
  ["Anschrift", `${c.strasse}, ${c.plz} ${c.ort}`],
  ["Steuernummer", c.steuernummer || "nicht eingetragen"],
  ...(c.registernummer ? [["Register", `${c.registergericht} ${c.registernummer}`.trim()] as [string, string]] : []),
  ["Zeitraum", `${formatDate(s.jahr.von)} bis ${formatDate(s.jahr.bis)}`],
  ["Gewinnermittlung", s.bilanz ? "Bilanz" : "Einnahmenüberschussrechnung"],
];

export async function feststellungUebergabe(year: number, format: "csv" | "pdf", heute: string) {
  const [company, s] = [await loadCompany(), await gesellschafterSteuern(year)];
  const bericht: Bericht = {
    titel: `Feststellung ${year}`,
    firma: company.name,
    quer: true,
    kopf: kopf(s, company),
    tabellen: [
      gesellschafter(s),
      await gewinn(s),
      einkuenfte(s),
      ...(await sonderbetrieb(s)),
      ...(s.bilanz ? [kapital(await kapitalkonten(year))] : []),
      ...verluste(s),
      ...gewerbesteuer(s),
      privat(s),
      ...vermoegen(s),
    ],
    hinweise: hinweise(s),
  };
  const filename = companyFilename(`Feststellung-Uebergabe-${year}`, company.name, format);
  return format === "csv" ? { format, csv: berichtCsv(bericht), filename } : { format, pdf: await buildBerichtPdf(bericht, heute), filename };
}
