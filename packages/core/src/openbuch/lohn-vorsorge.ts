import type { Lohnposten } from "../lohnarten.ts";
import type { RegelmaessigeBezuege } from "../lohnabrechnung/typen.ts";
import { type BasisPoints, type Cents, formatEuro } from "../money.ts";
import { svBeschaeftigtJahr } from "../sozialversicherung/werte-beschaeftigt.ts";

/*
 * Betriebliche Altersversorgung über Direktversicherung, Pensionskasse oder Pensionsfonds, kapitalgedeckt und im ersten Dienstverhältnis
 * (BMF-Schreiben vom 16.12.2026 zur steuerlichen Förderung der betrieblichen Altersversorgung, Rn. genannt):
 *
 * - Steuerfrei sind im Kalenderjahr 8 % der Beitragsbemessungsgrenze der allgemeinen Rentenversicherung (§ 3 Nr. 63 EStG). Der Betrag
 *   gilt für das Jahr, nicht anteilig (Rn. 28); ihn füllen zuerst die Beiträge des Arbeitgebers, dann die Umwandlung mit ihrem
 *   Zuschuss nach § 1a Abs. 1a BetrAVG (Rn. 31).
 * - Förderbetrag für Geringverdiener: 30 % des zusätzlichen Beitrags holt sich der Arbeitgeber aus der Lohnsteuer-Anmeldung (§ 100 EStG).
 *   Dieser Beitrag ist bis zum Höchstbetrag daneben steuerfrei, vor § 3 Nr. 63 EStG (Abs. 6, Rn. 144).
 * - Beitragsfrei ist beides zusammen nur bis 4 % derselben Grenze (§ 1 Abs. 1 Satz 1 Nr. 9 SvEV).
 *
 * Altverträge mit 20 % Pauschalsteuer (§ 40b EStG a. F.), Unterstützungskasse, Direktzusage und umlagefinanzierte Kassen rechnet OpenBuch nicht.
 */

export const VORSORGE_WEGE = {
  direktversicherung: "Direktversicherung",
  pensionskasse: "Pensionskasse",
  pensionsfonds: "Pensionsfonds",
} as const;
export type VorsorgeWeg = keyof typeof VORSORGE_WEGE;

export interface LohnVorsorge {
  /** Bleibt über alle Fassungen gleich, damit Beiträge und Zahlungen beim Vertrag bleiben */
  id: string;
  weg: VorsorgeWeg;
  anbieter: string;
  vertragsnummer: string;
  /** Beiträge ab und bis, JJJJ-MM-TT; der Monat zählt ganz */
  ab: string;
  bis: string | null;
  /** Monate zwischen zwei Beiträgen, gezählt ab dem ersten */
  abstand: 1 | 3 | 6 | 12;
  /** Je Zahlung aus dem Lohn der Person umgewandelt */
  umwandlung: Cents;
  /** Umgewandelt wird eine Einmalzahlung des Monats, etwa Weihnachtsgeld, nicht der laufende Lohn */
  einmalzahlung: boolean;
  /** Zuschuss des Arbeitgebers auf die Umwandlung (§ 1a Abs. 1a BetrAVG) */
  zuschuss: BasisPoints;
  /** Je Zahlung zusätzlich zum ohnehin geschuldeten Lohn */
  arbeitgeber: Cents;
  /** Förderbetrag nach § 100 EStG: Der Vertrag ist ungezillmert und zahlt eine Rente oder einen Auszahlungsplan (Abs. 3 Nr. 4 und 5) */
  foerderung: boolean;
  /** Was der Arbeitgeber schon im Jahr 2016 zusätzlich gezahlt hat (§ 100 Abs. 2 Satz 2 EStG) */
  beitrag2016: Cents;
  /** Ausgesetzt, etwa in der Elternzeit */
  ruht: boolean;
  /** Der Anbieter bucht den Beitrag ab */
  lastschrift: boolean;
  iban: string;
  zweck: string;
}

/** Womit eine Abrechnung rechnet; eine neue Bankverbindung macht sie nicht hinfällig */
export type VorsorgeVertrag = Omit<LohnVorsorge, "vertragsnummer" | "lastschrift" | "iban" | "zweck">;

/** Was eine Abrechnung zum Vertrag festhält; die Summen eines Jahres sagen, was von den Grenzen übrig ist */
export interface VorsorgeAnteil {
  /** Zusätzlicher Beitrag des Arbeitgebers, ohne Zuschuss auf die Umwandlung */
  arbeitgeber: Cents;
  /** Steuerfrei nach § 3 Nr. 63 EStG */
  nr63: Cents;
  /** Steuerfrei nach § 100 Abs. 6 EStG und der Förderbetrag darauf */
  gefoerdert: Cents;
  foerderbetrag: Cents;
  svFrei: Cents;
}

export const VORSORGE_LOHNART = "vorsorge";
export const VORSORGE_UMWANDLUNG = "vorsorge_umwandlung";

const NICHTS: VorsorgeAnteil = { arbeitgeber: 0, nr63: 0, gefoerdert: 0, foerderbetrag: 0, svFrei: 0 };

const plus = (a: VorsorgeAnteil, b: VorsorgeAnteil): VorsorgeAnteil => ({
  arbeitgeber: a.arbeitgeber + b.arbeitgeber,
  nr63: a.nr63 + b.nr63,
  gefoerdert: a.gefoerdert + b.gefoerdert,
  foerderbetrag: a.foerderbetrag + b.foerderbetrag,
  svFrei: a.svFrei + b.svFrei,
});

/** Was die Abrechnungen eines Jahres schon genutzt haben */
export const vorsorgeStand = (bestandteile: readonly { vorsorge?: VorsorgeAnteil }[]): VorsorgeAnteil =>
  bestandteile.reduce((s, b) => (b.vorsorge ? plus(s, b.vorsorge) : s), NICHTS);

export interface VorsorgeGrenzen {
  /** Im Jahr: 8 % und 4 % der Beitragsbemessungsgrenze */
  steuerfrei: Cents;
  svFrei: Cents;
  /** § 100 EStG: geförderter Beitrag und Förderbetrag im Jahr, Mindestbeitrag, laufender Arbeitslohn im Monat */
  gefoerdert: Cents;
  foerderbetrag: Cents;
  mindestbeitrag: Cents;
  lohnMonat: Cents;
}

/** Grenzen eines Jahres; null ohne hinterlegte Beitragsbemessungsgrenze */
export function vorsorgeGrenzen(jahr: number): VorsorgeGrenzen | null {
  const bbg = svBeschaeftigtJahr(jahr)?.werte.bbgRvAv;
  if (bbg === undefined) return null;
  const imJahr = bbg * 12;
  // Ab 2027 dynamisch und höher (§ 100 EStG i. d. F. des Zweiten Betriebsrentenstärkungsgesetzes, BMF Rn. 107 und 119)
  const foerderung =
    jahr >= 2027
      ? { gefoerdert: 1200_00, foerderbetrag: 360_00, lohnMonat: Math.round((imJahr * 3) / 100) }
      : { gefoerdert: 960_00, foerderbetrag: 288_00, lohnMonat: 2575_00 };
  return { steuerfrei: Math.round((imJahr * 8) / 100), svFrei: Math.round((imJahr * 4) / 100), mindestbeitrag: 240_00, ...foerderung };
}

/** Beiträge eines Vertrags in einem Monat */
interface Beitrag {
  vertrag: VorsorgeVertrag;
  arbeitgeber: Cents;
  umwandlung: Cents;
  zuschuss: Cents;
}

const monatVon = (tag: string): number => Number(tag.slice(0, 4)) * 12 + Number(tag.slice(5, 7)) - 1;

/** Ob der Vertrag im Monat (Jahr x 12 + Monat - 1) läuft */
const laeuft = (v: VorsorgeVertrag, monat: number): boolean => !v.ruht && monat >= monatVon(v.ab) && (v.bis === null || monat <= monatVon(v.bis));
const zahlt = (v: VorsorgeVertrag, monat: number): boolean => laeuft(v, monat) && (monat - monatVon(v.ab)) % v.abstand === 0;

export const zuschussBetrag = (v: Pick<VorsorgeVertrag, "umwandlung" | "zuschuss">): Cents => Math.round((v.umwandlung * v.zuschuss) / 10_000);

const beitraegeIm = (vertraege: readonly VorsorgeVertrag[] | undefined, monat: number, mitLohn: boolean): Beitrag[] =>
  (vertraege ?? [])
    .filter((v) => zahlt(v, monat))
    .map((v) => {
      const wandelt = mitLohn || v.einmalzahlung;
      return { vertrag: v, arbeitgeber: v.arbeitgeber, umwandlung: wandelt ? v.umwandlung : 0, zuschuss: wandelt ? zuschussBetrag(v) : 0 };
    })
    .filter((b) => b.arbeitgeber + b.umwandlung > 0);

/** Zusätzliche Beiträge des Arbeitgebers vom Monat bis zum Ende des Jahres oder der Beschäftigung */
function restDesJahres(v: VorsorgeVertrag, monat: number, austritt: string | null): Cents {
  const ende = Math.min(Math.floor(monat / 12) * 12 + 11, austritt === null ? Number.POSITIVE_INFINITY : monatVon(austritt));
  const monate = Array.from({ length: Math.max(ende - monat + 1, 0) }, (_, i) => monat + i);
  return monate.filter((m) => zahlt(v, m)).length * v.arbeitgeber;
}

export function vorsorgeFehler(v: VorsorgeVertrag): string | null {
  const name = v.anbieter || VORSORGE_WEGE[v.weg];
  const pruefungen: [boolean, string][] = [
    [v.bis === null || v.bis >= v.ab, `${name}: Der Vertrag endet vor seinem Beginn`],
    [v.umwandlung + v.arbeitgeber > 0, `${name}: Trag einen Beitrag ein`],
    [
      !v.foerderung || v.arbeitgeber > 0,
      `${name}: Den Förderbetrag gibt es nur auf einen zusätzlichen Beitrag der Firma, nicht auf die Umwandlung (§ 100 Abs. 3 Nr. 2 EStG)`,
    ],
    [v.beitrag2016 === 0 || v.foerderung, `${name}: Der Beitrag von 2016 zählt nur für den Förderbetrag`],
  ];
  return pruefungen.find(([gilt]) => !gilt)?.[1] ?? null;
}

export interface VorsorgeEingabe {
  jahr: number;
  monat: number;
  /** Tage des Lohnzahlungszeitraums, wenn er kein ganzer Monat ist */
  teilmonat: number | null;
  austritt: string | null;
  vertraege: readonly VorsorgeVertrag[] | undefined;
  /** Laufender steuerpflichtiger oder pauschal besteuerter Lohn ohne die Umwandlung */
  laufend: Cents;
  /** Laufender Barlohn, aus dem umgewandelt wird; 0 ohne Lohn im Monat */
  barlohn: Cents;
  /** Einmalzahlungen des Monats in Geld */
  einmalig: Cents;
  art: "ggf" | "minijob" | "beschaeftigt";
  /** Was die Monate davor im Jahr genutzt haben */
  stand: VorsorgeAnteil | undefined;
}

export type VorsorgeErgebnis = { ok: true; posten: Lohnposten[]; hinweise: string[] } | { ok: false; meldung: string };

/** Förderbetrag und geförderter Beitrag eines Vertrags; `grund` sagt, warum es ihn nicht gibt */
function foerderung(b: Beitrag, e: VorsorgeEingabe, g: VorsorgeGrenzen, stand: VorsorgeAnteil, laufend: Cents) {
  const nichts = { gefoerdert: 0, foerderbetrag: 0 };
  if (!b.vertrag.foerderung || b.arbeitgeber === 0) return nichts;
  const lohngrenze = e.teilmonat === null ? g.lohnMonat : Math.round((g.lohnMonat * e.teilmonat) / 30);
  if (laufend > lohngrenze)
    return { ...nichts, grund: `der laufende Lohn von ${formatEuro(laufend)} über ${formatEuro(lohngrenze)} liegt (§ 100 Abs. 3 Nr. 3 EStG)` };
  const imJahr = stand.arbeitgeber + restDesJahres(b.vertrag, e.jahr * 12 + e.monat - 1, e.austritt);
  if (imJahr < g.mindestbeitrag)
    return {
      ...nichts,
      grund: `die Firma im Jahr nur ${formatEuro(imJahr)} zahlt, mindestens nötig sind ${formatEuro(g.mindestbeitrag)} (§ 100 Abs. 3 Nr. 2 EStG)`,
    };
  const gefoerdert = Math.min(b.arbeitgeber, Math.max(g.gefoerdert - stand.gefoerdert, 0));
  const hoechstens = b.vertrag.beitrag2016 > 0 ? Math.min(g.foerderbetrag, Math.max(imJahr - b.vertrag.beitrag2016, 0)) : g.foerderbetrag;
  const bisher = Math.min(Math.round(((stand.gefoerdert + gefoerdert) * 30) / 100), hoechstens);
  return { gefoerdert, foerderbetrag: Math.max(bisher - stand.foerderbetrag, 0) };
}

const name = (v: VorsorgeVertrag) => `${VORSORGE_WEGE[v.weg]} ${v.anbieter}`.trim();

/** Zeilen eines Vertrags: Umwandlung, freier Beitrag und was darüber zu verbeitragen oder ganz zu versteuern ist */
function zeilen(b: Beitrag, anteil: VorsorgeAnteil): Lohnposten[] {
  const gesamt = b.arbeitgeber + b.umwandlung + b.zuschuss;
  const steuerfrei = anteil.nr63 + anteil.gefoerdert;
  const teile = [
    ...(b.arbeitgeber > 0 ? [`${formatEuro(b.arbeitgeber)} Firma`] : []),
    ...(b.umwandlung > 0 ? [`${formatEuro(b.umwandlung)} Umwandlung`] : []),
    ...(b.zuschuss > 0 ? [`${formatEuro(b.zuschuss)} Zuschuss`] : []),
  ];
  const kopf = { lohnart: VORSORGE_LOHNART };
  const art = b.vertrag.einmalzahlung ? "einmalig" : "laufend";
  const beitraege: Lohnposten[] = [
    { ...kopf, bezeichnung: `Beitrag ${name(b.vertrag)}: ${teile.join(", ")}`, betrag: anteil.svFrei, steuer: "frei", sv: "frei", wirkung: "info" },
    {
      ...kopf,
      bezeichnung: `Beitrag ${name(b.vertrag)} über 4 %, nur steuerfrei`,
      betrag: steuerfrei - anteil.svFrei,
      steuer: "frei",
      sv: art,
      wirkung: "sachbezug",
    },
    { ...kopf, bezeichnung: `Beitrag ${name(b.vertrag)} über 8 %`, betrag: gesamt - steuerfrei, steuer: art, sv: art, wirkung: "sachbezug" },
  ];
  const [erste, ...weitere] = beitraege.filter((p) => p.betrag > 0);
  return [
    ...(b.umwandlung > 0
      ? [
          {
            lohnart: VORSORGE_UMWANDLUNG,
            bezeichnung: `Gehaltsumwandlung ${name(b.vertrag)}`,
            betrag: -b.umwandlung,
            steuer: art,
            sv: art,
            wirkung: "geld",
          } satisfies Lohnposten,
        ]
      : []),
    { ...erste!, vorsorge: anteil, dritte: { id: b.vertrag.id, betrag: gesamt } },
    ...weitere,
  ];
}

function hinweiseZu(b: Beitrag, e: VorsorgeEingabe, gruende: string | undefined, anteil: VorsorgeAnteil): string[] {
  const { vertrag: v } = b;
  const spart = e.art === "beschaeftigt" && b.umwandlung > 0 && e.laufend - b.umwandlung < (svBeschaeftigtJahr(e.jahr)?.werte.bbgRvAv ?? 0);
  return [
    ...(gruende ? [`${name(v)}: Einen Förderbetrag gibt es in diesem Monat nicht, weil ${gruende}. Der Beitrag bleibt nach § 3 Nr. 63 EStG steuerfrei.`] : []),
    ...(spart && v.zuschuss < 1500
      ? [
          `${name(v)}: Auf die Umwandlung gehören 15 % Zuschuss, soweit die Firma dadurch Beiträge zur Sozialversicherung spart (§ 1a Abs. 1a BetrAVG). Weniger geht nur nach Tarifvertrag oder wenn die Ersparnis kleiner ist.`,
        ]
      : []),
    ...(anteil.nr63 + anteil.gefoerdert < b.arbeitgeber + b.umwandlung + b.zuschuss
      ? [`${name(v)}: Der Beitrag übersteigt 8 % der Beitragsbemessungsgrenze im Jahr; der Rest ist steuer- und beitragspflichtig (§ 3 Nr. 63 EStG).`]
      : []),
    ...(e.art === "minijob"
      ? [
          `${name(v)}: Steuerfrei ist der Beitrag nur im ersten Dienstverhältnis. Im Minijob brauchst du dafür eine Erklärung der Person, dass sie keinen anderen Hauptarbeitgeber hat, zum Lohnkonto.`,
        ]
      : []),
    ...(e.art === "ggf"
      ? [
          `${name(v)}: Bei Gesellschaftern muss die Zusage einem Fremdvergleich standhalten, sonst ist sie eine verdeckte Gewinnausschüttung (§ 8 Abs. 3 Satz 2 KStG).`,
        ]
      : []),
  ];
}

/** Betriebliche Altersversorgung im Monat als Bezüge der Abrechnung */
export function vorsorgeImMonat(e: VorsorgeEingabe): VorsorgeErgebnis {
  const beitraege = beitraegeIm(e.vertraege, e.jahr * 12 + e.monat - 1, e.barlohn > 0);
  if (beitraege.length === 0) return { ok: true, posten: [], hinweise: [] };
  const ungueltig = beitraege.map((b) => vorsorgeFehler(b.vertrag)).find((f) => f !== null);
  if (ungueltig) return { ok: false, meldung: `${ungueltig}.` };
  const g = vorsorgeGrenzen(e.jahr);
  if (!g) return { ok: false, meldung: `Für ${e.jahr} fehlen die Grenzen der betrieblichen Altersversorgung.` };
  const umgewandelt = (einmalig: boolean) => beitraege.reduce((s, b) => (b.vertrag.einmalzahlung === einmalig ? s + b.umwandlung : s), 0);
  const [umwandlung, ausEinmaligem] = [umgewandelt(false), umgewandelt(true)];
  if (umwandlung > 0 && umwandlung >= e.barlohn) {
    return {
      ok: false,
      meldung: `Der Lohn reicht nicht für die Gehaltsumwandlung von ${formatEuro(umwandlung)}. Setz den Vertrag für diesen Monat aus („Ruht“).`,
    };
  }
  if (ausEinmaligem > e.einmalig) {
    return {
      ok: false,
      meldung: `Aus einer Einmalzahlung sollen ${formatEuro(ausEinmaligem)} in die Betriebsrente gehen, in diesem Monat gibt es aber nur ${formatEuro(e.einmalig)}. Trag die Einmalzahlung ein, oder setz den Vertrag aus („Ruht“).`,
    };
  }
  // let: Jeder Vertrag nimmt vom Jahresbetrag, der nächste bekommt den Rest
  let stand = e.stand ?? NICHTS;
  const nimm = (betrag: Cents, grenze: Cents, schon: Cents) => Math.min(betrag, Math.max(grenze - schon, 0));
  // Erst die Beiträge der Firma aus allen Verträgen, dann die Umwandlungen (Rn. 31)
  const vomBetrieb = beitraege.map((b) => {
    const { grund, ...f }: { gefoerdert: Cents; foerderbetrag: Cents; grund?: string } = foerderung(b, e, g, stand, e.laufend - umwandlung);
    const nr63 = nimm(b.arbeitgeber - f.gefoerdert, g.steuerfrei, stand.nr63);
    stand = plus(stand, { ...NICHTS, ...f, nr63, arbeitgeber: b.arbeitgeber });
    return { ...f, nr63, grund };
  });
  const anteile = beitraege.map((b, i): VorsorgeAnteil => {
    const { grund: _, ...f } = vomBetrieb[i]!;
    const ausUmwandlung = nimm(b.umwandlung + b.zuschuss, g.steuerfrei, stand.nr63);
    const steuerfrei = f.gefoerdert + f.nr63 + ausUmwandlung;
    const svFrei = e.art === "ggf" ? steuerfrei : nimm(steuerfrei, g.svFrei, stand.svFrei);
    stand = plus(stand, { ...NICHTS, nr63: ausUmwandlung, svFrei });
    return { arbeitgeber: b.arbeitgeber, nr63: f.nr63 + ausUmwandlung, gefoerdert: f.gefoerdert, foerderbetrag: f.foerderbetrag, svFrei };
  });
  if (e.art === "minijob" && beitraege.some((b, i) => anteile[i]!.svFrei < b.arbeitgeber + b.umwandlung + b.zuschuss)) {
    return {
      ok: false,
      meldung: `Im Minijob rechnet OpenBuch Beiträge zur Betriebsrente nur bis ${formatEuro(g.svFrei)} im Jahr; darüber sind sie beitragspflichtig (§ 1 Abs. 1 Satz 1 Nr. 9 SvEV).`,
    };
  }
  return {
    ok: true,
    posten: beitraege.flatMap((b, i) => zeilen(b, anteile[i]!)),
    hinweise: beitraege.flatMap((b, i) => hinweiseZu(b, e, vomBetrieb[i]!.grund, anteile[i]!)),
  };
}

/** Förderbeträge und wie viele Beschäftigte sie haben, für Kz 45 und 90 der Lohnsteuer-Anmeldung */
export const foerderbetragAus = (bestandteile: readonly { vorsorge?: VorsorgeAnteil }[]): Cents => vorsorgeStand(bestandteile).foerderbetrag;

/** Beiträge an die Anbieter in einer Abrechnung: Aufwand für Altersversorgung */
export const vorsorgeBeitrag = (bestandteile: readonly { lohnart?: string; dritte?: { betrag: Cents } }[]): Cents =>
  bestandteile.reduce((s, b) => (b.lohnart === VORSORGE_LOHNART ? s + (b.dritte?.betrag ?? 0) : s), 0);

/**
 * Wiederkehrende Bezüge mit der Betriebsrente: Umgewandelter Lohn ist kein Arbeitsentgelt, soweit er im Jahr beitragsfrei bleibt; danach
 * richten sich Übergangsbereich, Minijob und Jahresarbeitsentgeltgrenze
 */
export function mitVorsorge(
  regelmaessig: RegelmaessigeBezuege | undefined,
  vertraege: readonly VorsorgeVertrag[] | undefined,
  jahr: number,
  monat: number,
): RegelmaessigeBezuege | undefined {
  const g = vorsorgeGrenzen(jahr);
  const laufende = (vertraege ?? []).filter((v) => laeuft(v, jahr * 12 + monat - 1));
  if (!g || laufende.length === 0) return regelmaessig;
  const imJahr = (wert: (v: VorsorgeVertrag) => Cents) => laufende.reduce((s, v) => s + (wert(v) * 12) / v.abstand, 0);
  const umwandlung = imJahr((v) => v.umwandlung);
  const beitrag = umwandlung + imJahr(zuschussBetrag) + imJahr((v) => v.arbeitgeber);
  const mehr = (frei: Cents) => Math.round((Math.max(beitrag - frei, 0) - umwandlung) / 12);
  const { monatlich, imJahr: jaehrlich, steuerMonatlich } = regelmaessig ?? { monatlich: 0, imJahr: 0, steuerMonatlich: 0 };
  return { monatlich: monatlich + mehr(g.svFrei), imJahr: jaehrlich, steuerMonatlich: steuerMonatlich + mehr(g.steuerfrei) };
}
