import type { Bericht, BerichtTabelle, BerichtZeile } from "../../bericht.ts";
import { formatQuantity } from "../../invoice.ts";
import { fahrzeugLabel, type KilometergeldAnbieter, kilometergeldDE } from "../../kilometergeld.ts";
import { type Cents, formatEuro } from "../../money.ts";
import { REISETAG_LABEL } from "../../pauschalen.ts";
import { isEinzelunternehmen, type Rechtsform } from "../../rechtsform.ts";
import { REISEPOSTEN, REISEPOSTEN_KEYS, type Reiseabrechnung } from "./abrechnung.ts";
import { type Reise, REISEKOSTEN_ARTEN, reisendeBezeichnung } from "./reise.ts";
import { MAHLZEIT_LABEL, MAHLZEITEN } from "./saetze.ts";

/* Die Reisekostenabrechnung als Blatt zum Ablegen und Unterschreiben (R 9.4 Abs. 1 Satz 5 LStR: Anlass, Art, Dauer und Weg der Reise) */

export interface Reisebeleg {
  datum: string;
  text: string;
  betrag: Cents;
  /** Von der reisenden Person bezahlt; sie bekommt den Betrag zurück */
  ausgelegt: boolean;
}

export interface ReiseberichtAngaben {
  firma: string;
  rechtsform: Rechtsform;
  nummer: string | null;
  storniert: boolean;
  name: string;
  ziel: string;
  anlass: string;
  notiz: string;
  reise: Reise;
  abrechnung: Reiseabrechnung;
  belege: readonly Reisebeleg[];
}

const tag = (iso: string) => iso.split("-").reverse().join(".");
const breit = { breite: "7em" } as const;
const betragSpalte = { titel: "Betrag", rechts: true, breite: "7em" } as const;
const summe = (betrag: Cents, spalten: number): BerichtZeile => ({ zellen: ["Summe", ...Array<string>(spalten - 2).fill(""), betrag], art: "summe" });

function verpflegung({ reise, abrechnung }: ReiseberichtAngaben): BerichtTabelle {
  const gestellt = (datum: string) => {
    const mahlzeiten = reise.tage.find((t) => t.datum === datum)?.mahlzeiten ?? {};
    return MAHLZEITEN.filter((m) => mahlzeiten[m] !== undefined).map((m) => MAHLZEIT_LABEL[m]);
  };
  return {
    titel: REISEPOSTEN.verpflegung,
    spalten: [
      { titel: "Tag", ...breit },
      { titel: "Land" },
      { titel: "Grundlage" },
      { titel: "Gestellte Mahlzeiten" },
      { titel: "Pauschale", rechts: true, breite: "6em" },
      { titel: "Kürzung", rechts: true, breite: "6em" },
      betragSpalte,
    ],
    zeilen: [
      ...abrechnung.tage.map((t) => ({
        zellen: [
          tag(t.datum),
          t.ort || "Deutschland",
          [t.art && REISETAG_LABEL[t.art], t.grund].filter(Boolean).join(". "),
          gestellt(t.datum).join(", "),
          ...[t.satz, t.kuerzung, t.betrag],
        ],
      })),
      summe(abrechnung.summen.verpflegung, 7),
    ],
  };
}

function fahrten({ abrechnung }: ReiseberichtAngaben, anbieter: KilometergeldAnbieter): BerichtTabelle[] {
  if (abrechnung.fahrten.length === 0) return [];
  const spalten = [
    { titel: "Tag", ...breit },
    { titel: "Strecke" },
    { titel: "Fahrzeug" },
    { titel: "Kilometer", rechts: true, breite: "6em" as const },
    { titel: "Je km", rechts: true, breite: "6em" as const },
    betragSpalte,
  ];
  const zeilen = abrechnung.fahrten.map((f) => ({
    zellen: [tag(f.datum), f.strecke, fahrzeugLabel(anbieter, f.fahrzeug), formatQuantity(f.km), f.satz, f.betrag],
  }));
  return [{ titel: REISEPOSTEN.kilometer, spalten, zeilen: [...zeilen, summe(abrechnung.summen.kilometer, 6)] }];
}

function kosten({ abrechnung }: ReiseberichtAngaben): BerichtTabelle[] {
  const { naechte, ausgaben } = abrechnung;
  const zeilen = [
    ...naechte.map((n) => ({ zellen: [tag(n.datum), REISEPOSTEN.unterkunft, n.text, n.betrag] })),
    ...ausgaben.map((x) => ({ zellen: [tag(x.datum), REISEKOSTEN_ARTEN[x.art], x.text, x.betrag] })),
  ];
  if (zeilen.length === 0) return [];
  const gesamt = [...naechte, ...ausgaben].reduce((s, x) => s + x.betrag, 0);
  const spalten = [{ titel: "Tag", ...breit }, { titel: "Art" }, { titel: "Text" }, betragSpalte];
  return [{ titel: "Übernachtung und weitere Kosten", spalten, zeilen: [...zeilen, summe(gesamt, 4)] }];
}

function belegliste({ belege }: ReiseberichtAngaben): BerichtTabelle[] {
  if (belege.length === 0) return [];
  const spalten = [{ titel: "Datum", ...breit }, { titel: "Beleg" }, { titel: "Bezahlt", breite: "12em" as const }, betragSpalte];
  const zeilen = belege.map((b) => ({ zellen: [tag(b.datum), b.text, b.ausgelegt ? "ausgelegt" : "vom Betrieb", b.betrag] }));
  return [{ titel: "Belege zur Reise", spalten, zeilen }];
}

/** Was die Person für ausgelegte Belege bekommt */
export const auslagenSumme = (belege: readonly Pick<Reisebeleg, "betrag" | "ausgelegt">[]): Cents =>
  belege.reduce((s, b) => s + (b.ausgelegt ? b.betrag : 0), 0);

export function reiseBericht(a: ReiseberichtAngaben, anbieter: KilometergeldAnbieter = kilometergeldDE): Bericht {
  const { reise, abrechnung } = a;
  const auslagen = auslagenSumme(a.belege);
  const zusammen = [
    ...REISEPOSTEN_KEYS.filter((p) => abrechnung.summen[p] !== 0).map((p) => ({ zellen: [REISEPOSTEN[p], abrechnung.summen[p]] })),
    ...(auslagen > 0 ? [{ zellen: ["Ausgelegte Belege", auslagen] }] : []),
    { zellen: ["Auszahlung", abrechnung.gesamt + auslagen], art: "summe" as const },
  ];
  return {
    titel: a.nummer ? `Reisekostenabrechnung ${a.nummer}` : "Reisekostenabrechnung (Entwurf)",
    firma: a.firma,
    kopf: [
      ["Gereist", a.name],
      ["Als", isEinzelunternehmen(a.rechtsform) && reise.reisender === "inhaber" ? "Inhaber" : reisendeBezeichnung(reise.reisender, a.rechtsform)],
      ["Ziel", a.ziel],
      ["Anlass", a.anlass],
      ["Beginn", `${tag(reise.beginn)}, ${reise.beginnZeit} Uhr`],
      ["Ende", `${tag(reise.ende)}, ${reise.endeZeit} Uhr`],
      ...(reise.unterbrechung > 0 ? [["Unterbrechung", `${reise.unterbrechung} Minuten`] as [string, string]] : []),
      ...(a.notiz ? [["Notiz", a.notiz] as [string, string]] : []),
    ],
    tabellen: [
      verpflegung(a),
      ...fahrten(a, anbieter),
      ...kosten(a),
      ...belegliste(a),
      { titel: "Zusammen", spalten: [{ titel: "" }, betragSpalte], zeilen: zusammen },
    ],
    hinweise: [
      ...(a.storniert ? ["Diese Abrechnung ist storniert."] : []),
      ...(auslagen > 0 ? [`Von der Auszahlung entfallen ${formatEuro(auslagen)} auf Belege, die einzeln gebucht sind.`] : []),
    ],
    quer: false,
    unterschriften: ["Ort, Datum", reise.reisender === "mitarbeiter" ? "Mitarbeiter" : "Gereist", ...(reise.reisender === "inhaber" ? [] : ["Geprüft"])],
  };
}
