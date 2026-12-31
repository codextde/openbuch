import type { LohnStammdaten } from "./lohnabrechnung/typen.ts";
import { freigestellt } from "./lohnabrechnung/ausland.ts";
import { pauschalBesteuert } from "./lohnabrechnung/pauschal.ts";
import { privateVorsorge2025 } from "./lohnsteuer/index.ts";
import {
  istMinijob,
  type LstbAbrechnung,
  type LstbEingabe,
  type LstbMerkmale,
  type LstbPkvStand,
  type LstbWerte,
  type VORTRAG_ZEILEN,
} from "./lohnsteuerbescheinigung.ts";
import type { BescheinigungZeile } from "./lohnarten.ts";
import type { Cents } from "./money.ts";

/* Beträge und Merkmale der Lohnsteuerbescheinigung aus den Abrechnungen, die nach den ELStAM versteuert sind */

const pad = (n: number) => String(n).padStart(2, "0");

const merkmaleVon = (s: LohnStammdaten): Omit<LstbMerkmale, "gueltigAb"> => ({
  steuerklasse: s.steuerklasse,
  faktor: s.faktor,
  kinderfreibetraege: s.kinderfreibetraege,
  konfession: s.konfession,
  ...(s.freibetragJahr ? { freibetragJahr: s.freibetragJahr } : {}),
  ...(s.hinzurechnungJahr ? { hinzurechnungJahr: s.hinzurechnungJahr } : {}),
});
const gleicheMerkmale = (a: Omit<LstbMerkmale, "gueltigAb">, b: Omit<LstbMerkmale, "gueltigAb">) =>
  a.steuerklasse === b.steuerklasse &&
  a.faktor === b.faktor &&
  a.kinderfreibetraege === b.kinderfreibetraege &&
  a.konfession === b.konfession &&
  a.freibetragJahr === b.freibetragJahr &&
  a.hinzurechnungJahr === b.hinzurechnungJahr;

/** Beiträge zur privaten Versicherung wie in den ELStAM (§ 39 Abs. 4 Nr. 4 EStG), jeder Stand einmal; null ohne Änderung im Jahr */
function pkvVerlauf(jahr: number, abrechnungen: readonly LstbAbrechnung[], von: string): LstbPkvStand[] | null {
  const verlauf = abrechnungen.reduce<LstbPkvStand[]>((liste, { monat, stammdaten: { kv } }) => {
    const privat = kv.art === "privat" ? kv : null;
    const stand = { basisbeitrag: privat?.basisbeitrag ?? 0, zuschussbeitrag: (privat?.beitragKv ?? 0) + (privat?.beitragPv ?? 0) };
    const vorher = liste.at(-1);
    if (vorher?.basisbeitrag === stand.basisbeitrag && vorher.zuschussbeitrag === stand.zuschussbeitrag) return liste;
    liste.push({ gueltigAb: vorher ? `${jahr}-${pad(monat)}-01` : von, ...stand });
    return liste;
  }, []);
  return verlauf.length > 1 ? verlauf : null;
}

/** Aktivrente je Monat; die Schnittstelle ab 2027 verlangt sie neben der Summe (LSTMitteilung Version 3, Abschnitt 3.2.5.2.2) */
const aktivrenteMonate = (abrechnungen: readonly LstbAbrechnung[]) =>
  Object.fromEntries(abrechnungen.filter((a) => a.aktivrente).map((a) => [a.monat, a.aktivrente!]));

/** Summen der Zeilen 3 bis 28 und die Merkmale aus den Abrechnungen nach den ELStAM, mit dem Vortrag */
export function werteAus(e: LstbEingabe, abrechnungen: readonly LstbAbrechnung[], dauer: { von: string; bis: string }): LstbWerte {
  const { jahr } = e;
  const vortrag = e.vortrag?.bescheinigung === "gemeinsam" ? e.vortrag : null;
  const summe = (f: (a: LstbAbrechnung) => Cents) => abrechnungen.reduce((s, a) => s + f(a), 0);
  // Beiträge auf pauschal Besteuertes gehören nicht hinein; im Minijob mit Pauschsteuer ist nur die Abfindung nach den ELStAM
  // versteuert. Nach den ELStAM besteuert zählen auch die 15 % des Arbeitgebers zur Rentenversicherung (LStH, Anhang 23 I Nr. 11)
  const beitraege = (f: (sv: LstbAbrechnung["sv"]) => Cents) => summe((a) => (pauschalBesteuert(a.stammdaten) ? 0 : f(a.sv)));
  // Beiträge auf freigestellten Lohn gehören nicht in die Zeilen 22 bis 27; ganz bescheinigt werden in 24 bis 26 die freiwillig und
  // privat Versicherter (BMF-Schreiben vom 29.8.2025, Bescheinigung bei steuerfreiem Arbeitslohn)
  const versteuert = (f: (sv: LstbAbrechnung["sv"]) => Cents) => summe((a) => (pauschalBesteuert(a.stammdaten) || freigestellt(a.stammdaten) ? 0 : f(a.sv)));
  const krankPflege = (f: (sv: LstbAbrechnung["sv"]) => Cents) =>
    summe((a) => {
      const { kv } = a.stammdaten;
      const pflichtversichert = kv.art === "gesetzlich" && !kv.freiwillig;
      return pauschalBesteuert(a.stammdaten) || (freigestellt(a.stammdaten) && pflichtversichert) ? 0 : f(a.sv);
    });
  const freiwillig = (f: (sv: LstbAbrechnung["sv"]) => Cents) =>
    summe((a) => (!istMinijob(a) && a.stammdaten.kv.art === "gesetzlich" && a.stammdaten.kv.freiwillig ? f(a.sv) : 0));
  // Auf steuerfreien Lohn entfallende Beiträge gehören nicht hinein; geteilt wird nach dem Verhältnis des steuerpflichtigen zum ganzen
  // beitragspflichtigen Lohn des Zeitraums, auch über der Beitragsbemessungsgrenze und ohne Abfindungen. Freiwillig und privat Versicherte
  // stehen mit den vollen Beträgen da (LStH 2026, Anhang 23 I, „Bescheinigung bei steuerfreiem … Arbeitslohn“)
  const aktivrente = summe((a) => a.aktivrente ?? 0);
  const steuerfrei = aktivrente + summe((a) => (freigestellt(a.stammdaten) ? 0 : (a.steuerfrei ?? 0)));
  const svBrutto = summe((a) => (freigestellt(a.stammdaten) ? 0 : a.svBrutto));
  const anteil = (n: Cents) => (steuerfrei > 0 ? Math.round((n * (svBrutto - steuerfrei)) / svBrutto) : n);
  const pflicht = (f: (sv: LstbAbrechnung["sv"]) => Cents) => anteil(krankPflege(f) - freiwillig(f)) + freiwillig(f);
  // Der Anteil des Betriebs für versicherungsfreie Rentner (§ 172 SGB VI) ist kein Arbeitslohn und nicht zu bescheinigen
  const rentner = summe((a) =>
    a.stammdaten.versicherung?.rv === "arbeitgeber" && !pauschalBesteuert(a.stammdaten) && !freigestellt(a.stammdaten) ? a.sv.rv.ag : 0,
  );
  const rvArbeitgeber = versteuert((sv) => sv.rv.ag - (sv.fiktiv?.beitraege.rv ?? 0)) - rentner;
  const werkArbeitgeber = anteil(versteuert((sv) => sv.zuschuss?.rv ?? 0));
  const werkArbeitnehmer = anteil(summe((a) => (freigestellt(a.stammdaten) ? 0 : (a.versorgungswerk ?? 0))));
  const zuschussGkv = freiwillig((sv) => sv.kv.ag + sv.kvZusatz.ag);
  const pvFreiwillig = freiwillig((sv) => sv.pv.ag);
  const zuschussPkv = beitraege((sv) => sv.zuschuss?.kv ?? 0);
  const zuschussPv = pvFreiwillig + beitraege((sv) => sv.zuschuss?.pv ?? 0);
  const merkmale = abrechnungen.reduce<LstbMerkmale[]>((liste, a) => {
    const m = merkmaleVon(a.stammdaten);
    const vorher = liste.at(-1);
    if (!vorher || !gleicheMerkmale(vorher, m)) liste.push({ gueltigAb: vorher ? `${jahr}-${pad(a.monat)}-01` : dauer.von, ...m });
    return liste;
  }, []);
  // LStH 2025, Anhang 23 I Nr. 6. Zeile 28 berücksichtigt die Mindestvorsorgepauschale je Lohnzahlungszeitraum.
  // https://ao.bundesfinanzministerium.de/lsth/2025/B-Anhaenge/Anhang-23/I/inhalt.html
  const pkv = abrechnungen.map(({ stammdaten: s, steuerBrutto }) => {
    if (s.kv.art !== "privat") return 0;
    return jahr === 2025 ? privateVorsorge2025(steuerBrutto, s.steuerklasse, s.kv.basisbeitrag) : s.kv.basisbeitrag;
  });
  const letzteKv = abrechnungen.at(-1)!.stammdaten.kv;
  const zuschussbeitrag = letzteKv.art === "privat" ? (letzteKv.beitragKv ?? 0) + (letzteKv.beitragPv ?? 0) : 0;
  const davor = (zeile: (typeof VORTRAG_ZEILEN)[number]) => vortrag?.werte[zeile] ?? 0;
  const pkvDavor = vortrag?.werte.pkvBasis ?? 0;
  const zeilen = [...new Set(abrechnungen.flatMap((a) => Object.keys(a.weitere ?? {})))] as unknown as BescheinigungZeile[];
  const weitere = Object.fromEntries(zeilen.map((zeile) => [zeile, summe((a) => a.weitere?.[zeile] ?? 0)]));
  const fr = abrechnungen.findLast((a) => a.stammdaten.ausland?.fr)?.stammdaten.ausland?.fr;
  const mehrjaehrig = summe((a) => a.mehrjaehrig ?? 0) + davor("mehrjaehrig");
  const pkvStaende = jahr >= 2026 ? pkvVerlauf(jahr, abrechnungen, dauer.von) : null;
  return {
    jahr,
    ...dauer,
    ...(e.unterbrechungen ? { unterbrechungen: e.unterbrechungen } : {}),
    ...(fr ? { grenzgaengerFr: fr } : {}),
    bruttoarbeitslohn: summe((a) => a.steuerBrutto) + (vortrag?.werte.arbeitslohn ?? 0),
    lohnsteuer: summe((a) => a.lohnsteuer) + davor("lohnsteuer"),
    soli: summe((a) => a.soli) + davor("soli"),
    kirchensteuer: summe((a) => a.kirchensteuer) + davor("kirchensteuer"),
    ...(mehrjaehrig > 0 ? { mehrjaehrig } : {}),
    ...(zeilen.length > 0 ? { weitere } : {}),
    ...(aktivrente > 0 ? { aktivrente } : {}),
    ...(aktivrente > 0 && jahr >= 2027 ? { aktivrenteMonate: aktivrenteMonate(abrechnungen) } : {}),
    // Beiträge des Arbeitgebers wegen Kurzarbeitergeld gehören nicht in 22a (LStH, Anhang 23 I Nr. 11), die Zuschüsse ganz in 24a und 24c
    rvArbeitgeber: anteil(rvArbeitgeber) + davor("rvArbeitgeber"),
    rvArbeitnehmer: anteil(versteuert((sv) => sv.rv.an)) + davor("rvArbeitnehmer"),
    ...(werkArbeitgeber > 0 ? { werkArbeitgeber } : {}),
    ...(werkArbeitnehmer > 0 ? { werkArbeitnehmer } : {}),
    ...(zuschussGkv > 0 ? { zuschussGkv } : {}),
    ...(zuschussPkv > 0 ? { zuschussPkv } : {}),
    ...(zuschussPv > 0 ? { zuschussPv } : {}),
    kvArbeitnehmer: pflicht((sv) => sv.kv.an + sv.kvZusatz.an) + zuschussGkv + davor("kvArbeitnehmer"),
    pvArbeitnehmer: pflicht((sv) => sv.pv.an) + pvFreiwillig + davor("pvArbeitnehmer"),
    avArbeitnehmer: anteil(versteuert((sv) => sv.av.an)) + davor("avArbeitnehmer"),
    pkvBasis:
      pkv.some((b) => b > 0) || pkvDavor > 0
        ? { letzterMonat: letzteKv.art === "privat" ? letzteKv.basisbeitrag : 0, jahr: pkv.reduce((s, b) => s + b, pkvDavor) }
        : null,
    ...(zuschussbeitrag > 0 ? { pkvZuschussbeitrag: zuschussbeitrag } : {}),
    ...(pkvStaende ? { pkvVerlauf: pkvStaende } : {}),
    merkmale,
  };
}
