import type { Lohnposten } from "../lohnarten.ts";
import type { Cents } from "../money.ts";
import { ohneUnpfaendbares, pfaendungenImMonat, type PfaendbarerLohn } from "../openbuch/lohn-pfaendung.ts";
import { VORSORGE_LOHNART, vorsorgeImMonat } from "../openbuch/lohn-vorsorge.ts";
import { mitVwl, vwlPosten } from "../openbuch/lohn-vwl.ts";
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

/** Pfändungen eines Monats: Das maßgebende Netto entsteht aus einer Rechnung ohne die unpfändbaren Bezüge (Nettomethode) */
export function pfaendungenAbziehen(e: LohnabrechnungEingabe, bar: Cents, rechne: (e: LohnabrechnungEingabe) => LohnabrechnungErgebnis): Ergebnis<Bestandteil> {
  const { pfaendungen, jahresausgleich: _, korrekturen: __, vorschussOffen: ___, regelmaessig, stammdaten, ...rest } = e;
  if (!pfaendungen?.length) return { ok: true, posten: [], hinweise: [] };
  if (stammdaten.versorgungswerk) {
    const meldung =
      "Eine Pfändung neben Beiträgen zu einem Versorgungswerk rechnet OpenBuch nicht: Ob sie das pfändbare Netto mindern, sagt § 850e ZPO nicht. Lass die Person extern abrechnen.";
    return { ok: false, meldung };
  }
  const { vwl, ...s } = stammdaten;
  const vertraege = vwlPosten(vwl, e.jahr, e.monat);
  const vomBetrieb = vertraege.filter((p) => p.wirkung === "geld").reduce((n, p) => n + p.betrag, 0);
  const eigeneVwl = -vertraege.reduce((n, p) => n + p.betrag, 0);
  // Die Einordnung in der Sozialversicherung bleibt dieselbe wie mit den vermögenswirksamen Leistungen
  const wiederkehrend = mitVwl(regelmaessig, vwl, e.jahr, e.monat);
  const netto = (unterhalt: boolean): { ok: false; meldung: string } | { ok: true; netto: Cents; unpfaendbar: Cents } => {
    const { posten, summe } = ohneUnpfaendbares(e.posten ?? [], e.jahr, e.monat, unterhalt);
    const r = rechne({ ...rest, ...(wiederkehrend ? { regelmaessig: wiederkehrend } : {}), stammdaten: s, posten });
    if (!r.ok) return { ok: false, meldung: `Das pfändbare Netto lässt sich nicht rechnen: ${r.meldung}` };
    const selbst = summeVon(r.bestandteile, (b) => b.lohnart === PAUSCHSTEUER_SELBST);
    const anVorsorge = summeVon(r.bestandteile, (b) => b.lohnart === VORSORGE_LOHNART && b.wirkung === "sachbezug");
    return { ok: true, netto: Math.max(r.netto + selbst - anVorsorge - eigeneVwl - eigenePkv(s, r), 0), unpfaendbar: summe + vomBetrieb };
  };
  const nachTabelle = netto(false);
  if (!nachTabelle.ok) return nachTabelle;
  const unterhalt = pfaendungen.some((p) => p.art === "unterhalt" && p.freibetrag !== null) ? netto(true) : nachTabelle;
  if (!unterhalt.ok) return unterhalt;
  const lohn: PfaendbarerLohn = { netto: nachTabelle.netto, nettoUnterhalt: unterhalt.netto, bar, unpfaendbar: nachTabelle.unpfaendbar };
  return pfaendungenImMonat(pfaendungen, lohn, e.jahr, e.monat);
}
