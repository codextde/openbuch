import type { Lohnposten } from "../lohnarten.ts";
import type { Cents } from "../money.ts";
import { ohneUnpfaendbares, pfaendungenImMonat, type PfaendbarerLohn } from "../openbuch/lohn-pfaendung.ts";
import { VORSORGE_LOHNART, vorsorgeImMonat } from "../openbuch/lohn-vorsorge.ts";
import { mitVwl, vwlPosten } from "../openbuch/lohn-vwl.ts";
import { freigestellt } from "./ausland.ts";
import { pauschalBesteuert } from "./pauschal.ts";
import { PAUSCHSTEUER_SELBST } from "./sonderfaelle.ts";
import type { Bestandteil, Lohnabrechnung, LohnabrechnungEingabe, LohnabrechnungErgebnis, LohnStammdaten } from "./typen.ts";
import type { Abrechnungszeitraum } from "./zeitraum.ts";

/* Betriebsrente, vermögenswirksame Leistungen und Pfändungen in der Abrechnung (openbuch/lohn-vorsorge.ts, lohn-vwl.ts, lohn-pfaendung.ts) */

type Ergebnis<T> = { ok: true; posten: T[]; hinweise: string[] } | { ok: false; meldung: string };

/** Was für die Verträge eines Monats nicht zur Beschäftigung passt */
function unpassend(s: LohnStammdaten, vorsorge: boolean, vwl: boolean): string | null {
  if (s.kurzfristig || s.pauschal) return "Betriebsrente und vermögenswirksame Leistungen rechnet OpenBuch bei pauschal besteuerten Aushilfen nicht.";
  if (vorsorge && s.steuerklasse === 6 && !pauschalBesteuert(s))
    return "Mit Steuerklasse VI ist es nicht das erste Dienstverhältnis; Beiträge zur Betriebsrente sind dann nicht steuerfrei (§ 3 Nr. 63 EStG). Das rechnet OpenBuch nicht.";
  if (freigestellt(s) && s.vorsorge?.some((v) => v.foerderung))
    return "Einen Förderbetrag gibt es nur, wenn der Lohn im Inland der Lohnsteuer unterliegt (§ 100 Abs. 3 Nr. 1 EStG), nicht mit einer Freistellung. Nimm ihn beim Vertrag für diese Zeit heraus.";
  if (vwl && (s.art === "ggf" || s.versicherung?.gruppe === "geschaeftsfuehrung"))
    return "Vermögenswirksame Leistungen gibt es nicht für Geschäftsführer einer GmbH oder UG (§ 1 Abs. 3 Nr. 1 des 5. VermBG). Nimm den Vertrag heraus.";
  return null;
}

/** Bezüge und Abzüge aus den Verträgen der Person; `andere` sind die übrigen Bezüge des Monats */
export function vertragsPosten(e: LohnabrechnungEingabe, entgelt: Cents, andere: readonly Lohnposten[], z: Abrechnungszeitraum): Ergebnis<Lohnposten> {
  const s = e.stammdaten;
  const summe = (zaehlt: (p: Lohnposten) => boolean) => andere.filter(zaehlt).reduce((n, p) => n + p.betrag, 0);
  const vorsorge = vorsorgeImMonat({
    ...{ jahr: e.jahr, monat: e.monat, austritt: s.austritt, vertraege: z.tage > 0 ? s.vorsorge : undefined, art: s.art, stand: e.vorsorgeStand },
    teilmonat: z.teilmonat ? z.tage : null,
    laufend: entgelt + summe((p) => p.steuer === "laufend"),
    barlohn: entgelt + summe((p) => p.wirkung === "geld" && p.steuer !== "einmalig"),
    einmalig: summe((p) => p.wirkung === "geld" && p.steuer === "einmalig" && p.sv === "einmalig"),
  });
  if (!vorsorge.ok) return vorsorge;
  const vwl = z.lohnzeiten.length > 0 ? vwlPosten(s.vwl, e.jahr, e.monat) : [];
  const meldung = vorsorge.posten.length + vwl.length > 0 ? unpassend(s, vorsorge.posten.length > 0, vwl.length > 0) : null;
  return meldung ? { ok: false, meldung } : { ok: true, posten: [...vorsorge.posten, ...vwl], hinweise: vorsorge.hinweise };
}

/** Beiträge zur privaten Versicherung, die der Zuschuss nicht deckt (§ 850e Nr. 1 Satz 2 Buchst. b ZPO) */
function eigenePkv({ kv, art }: LohnStammdaten, r: Lohnabrechnung): Cents {
  if (kv.art !== "privat") return 0;
  if (art === "ggf") return Math.max(kv.basisbeitrag - kv.arbeitgeberzuschuss, 0);
  return Math.max((kv.beitragKv ?? 0) + (kv.beitragPv ?? 0) - (r.sv.zuschuss ? r.sv.zuschuss.kv + r.sv.zuschuss.pv : 0), 0);
}

const summeVon = (bestandteile: readonly Bestandteil[], zaehlt: (b: Bestandteil) => boolean) => bestandteile.filter(zaehlt).reduce((s, b) => s + b.betrag, 0);

/** Von der Abrechnung, aus der gepfändet wird */
interface Gerechnet {
  /** Netto in Geld ohne Posten danach: Abschlag und Vorschuss sind Zahlungen, sie mindern den Anteil der Gläubiger nicht (BAG vom 11.2.1987, 4 AZR 144/86) */
  bar: Cents;
  entgelt: Cents;
  posten: readonly Lohnposten[];
  /** Dienstwagen auf dem Weg zur Arbeit: zu versteuern, aber kein Einkommen im Sinn der Pfändung (BAG vom 31.5.2023, 5 AZR 273/22, Rn. 21 bis 27) */
  wege: Cents;
}

interface Massgebend extends Pick<PfaendbarerLohn, "sachbezug" | "unpfaendbar"> {
  ok: true;
  netto: Cents;
  hinweise: string[];
}

/** Warum sich das maßgebende Netto nicht rechnen lässt; mit einem festen Betrag je Pfändung geht es */
function nichtRechenbar({ versorgungswerk, art, kv }: LohnStammdaten): string | null {
  const fest = "Trag bei jeder Pfändung den Betrag im Monat selbst ein (Zahlung und Sonderfälle).";
  if (versorgungswerk)
    return `Eine Pfändung neben Beiträgen zu einem Versorgungswerk rechnet OpenBuch nicht: Ob sie das pfändbare Netto mindern, sagt § 850e ZPO nicht. ${fest}`;
  if (art === "ggf" && kv.art === "gesetzlich")
    return `Freiwillige Beiträge zur gesetzlichen Krankenkasse mindern das pfändbare Netto (§ 850e Nr. 1 Satz 2 ZPO). Wer sie selbst zahlt, bei dem kennt OpenBuch sie nicht. ${fest}`;
  return null;
}

const ABSCHLAG_HINWEIS =
  "Der Abschlag mindert nicht, was an die Gläubiger geht: Er zählt zum unpfändbaren Teil (BAG, 4 AZR 144/86). Reicht der Rest dafür nicht, wird der fehlende Betrag zum Vorschuss.";

/** Sozialleistung, die der Betrieb nur auszahlt; vorherrschend ist, dass zusammengerechnet wird, wenn das Gericht es anordnet */
const KURZARBEIT_HINWEIS =
  "Gepfändet ist nur aus dem Lohn. Das Kurzarbeitergeld ist eine Sozialleistung: Es gehört dazu, wenn der Beschluss es nennt (§ 54 Abs. 4 SGB I, § 108 Abs. 2 SGB III), und wird nur auf Beschluss des Gerichts mit dem Lohn zusammengerechnet (§ 850e Nr. 2a ZPO). Dann trägst du den Betrag im Monat selbst ein.";

const eigeneKasse = ({ kv }: LohnStammdaten, r: Lohnabrechnung): string[] =>
  kv.art === "gesetzlich" && r.sv.kv.an === 0
    ? [
        "In dieser Abrechnung sind keine Beiträge der Person zur Krankenkasse. Zahlt sie selbst welche, mindern sie das pfändbare Netto (§ 850e Nr. 1 Satz 2 ZPO); dann trägst du den Betrag im Monat selbst ein.",
      ]
    : [];

/** Pfändungen eines Monats: Das maßgebende Netto entsteht aus einer Rechnung ohne die unpfändbaren Bezüge (Nettomethode) */
export function pfaendungenAbziehen(
  e: LohnabrechnungEingabe,
  g: Gerechnet,
  rechne: (e: LohnabrechnungEingabe) => LohnabrechnungErgebnis,
): Ergebnis<Bestandteil> {
  const { pfaendungen, jahresausgleich: _, korrekturen: __, vorschussOffen: ___, regelmaessig, stammdaten, ...rest } = e;
  if (!pfaendungen?.length) return { ok: true, posten: [], hinweise: [] };
  const verteilt = (lohn: Omit<PfaendbarerLohn, "bar">, hinweise: readonly string[]): Ergebnis<Bestandteil> => {
    const r = pfaendungenImMonat(pfaendungen, { ...lohn, bar: g.bar }, e.jahr, e.monat);
    if (!r.ok) return r;
    const abschlag = r.posten.length > 0 && e.posten?.some((p) => p.lohnart === "abschlag") ? [ABSCHLAG_HINWEIS] : [];
    return { ...r, hinweise: [...r.hinweise, ...hinweise, ...abschlag] };
  };
  if (pfaendungen.every((p) => p.betrag !== null)) return verteilt({ netto: null, nettoUnterhalt: 0, sachbezug: 0, unpfaendbar: 0 }, []);
  const meldung = nichtRechenbar(stammdaten);
  if (meldung) return { ok: false, meldung };
  const { vwl, ...s } = stammdaten;
  const vertraege = vwlPosten(vwl, e.jahr, e.monat);
  const vomBetrieb = vertraege.filter((p) => p.wirkung === "geld").reduce((n, p) => n + p.betrag, 0);
  const eigeneVwl = -vertraege.reduce((n, p) => n + p.betrag, 0);
  // Die Einordnung in der Sozialversicherung bleibt dieselbe wie mit den vermögenswirksamen Leistungen
  const wiederkehrend = mitVwl(regelmaessig, vwl, e.jahr, e.monat);
  const geld = (einmalig: boolean) => g.posten.reduce((n, p) => (p.wirkung === "geld" && (p.steuer === "einmalig") === einmalig ? n + p.betrag : n), 0);
  // Der laufende Lohn muss über der Umwandlung bleiben, sonst lehnt die Rechnung ihn ab
  const nachUmwandlung = { laufend: g.entgelt + geld(false) - vomBetrieb - 1, einmalig: geld(true) };
  const netto = (unterhalt: boolean): Massgebend | { ok: false; meldung: string } => {
    const { posten, summe } = ohneUnpfaendbares(e.posten ?? [], e.jahr, e.monat, unterhalt, nachUmwandlung);
    const unpfaendbar = summe + vomBetrieb;
    // Es gab nur Unpfändbares, etwa Urlaubsgeld in einem Monat ohne Lohn
    if (g.entgelt === 0 && posten.length === 0) return { ok: true, netto: 0, sachbezug: 0, unpfaendbar, hinweise: [] };
    const r = rechne({ ...rest, ...(wiederkehrend ? { regelmaessig: wiederkehrend } : {}), stammdaten: s, posten });
    if (!r.ok) return { ok: false, meldung: `Das pfändbare Netto lässt sich nicht rechnen: ${r.meldung}` };
    const selbst = summeVon(r.bestandteile, (b) => b.lohnart === PAUSCHSTEUER_SELBST);
    const anVorsorge = summeVon(r.bestandteile, (b) => b.lohnart === VORSORGE_LOHNART && b.wirkung === "sachbezug");
    const sachbezug = summeVon(r.bestandteile, (b) => b.wirkung === "sachbezug") - anVorsorge - g.wege;
    const massgebend = Math.max(r.netto + selbst - anVorsorge - g.wege - eigeneVwl - eigenePkv(s, r), 0);
    return { ok: true, netto: massgebend, sachbezug, unpfaendbar, hinweise: eigeneKasse(s, r) };
  };
  const nachTabelle = netto(false);
  if (!nachTabelle.ok) return nachTabelle;
  const unterhalt = pfaendungen.some((p) => p.art === "unterhalt" && p.freibetrag !== null) ? netto(true) : nachTabelle;
  if (!unterhalt.ok) return unterhalt;
  const { ok: ____, hinweise, ...lohn } = nachTabelle;
  return verteilt({ ...lohn, nettoUnterhalt: unterhalt.netto }, [...hinweise, ...(e.kurzarbeit ? [KURZARBEIT_HINWEIS] : [])]);
}
