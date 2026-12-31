import { finanzamtsnummer, type LstbMerkmale, type LstbWerte } from "@haben/core";
import {
  buildLStBStornoXml,
  buildLStBXml,
  faktor,
  kinder,
  LST_MITTEILUNG_VERSIONEN,
  lstbOhneSchnittstelle,
  pruefeIdnr,
  pruefeLaenge,
  pruefeOrdnungsmerkmal,
  tag,
  text,
  umschlag,
  wert,
  type LStBArbeitgeber,
  type LStBInput,
  type LStBStornoInput,
} from "../lstb.ts";
import { splitStrasse } from "../nachricht.ts";
import { checkSteuernummer13, elsterDecimal, ElsterEingabeError } from "../xml.ts";

/*
 * Elektronische Lohnsteuerbescheinigung ab 2026 (§ 41b EStG): Verfahren ElsterKMV, Datenart LSTMitteilung. Aufbau aus den
 * Schnittstellenbeschreibungen „KM7 LST“ Version 2 (Jahr 2026, abgestimmt, 1.3 vom 16.3.2026) und Version 3 (Jahr 2027, in
 * Abstimmung, Stand 21.7.2026) mit ihren Schemas und Beispielen, https://www.esteuer.de. Umschlag nach dem ERiC-Entwicklerhandbuch,
 * Kap. 9.8: ERiC prüft die Nutzdaten nicht, Fehler nennt erst das Verarbeitungsprotokoll (KMVProtokoll).
 */

/** Nur Prüfung im Annahmeserver und Protokoll (Kap. 9.8.1) */
export const TESTMERKER_LST_MITTEILUNG = "240000000";

const KM = "http://finkonsens.de/rms/kmv/km/v7";
const BASIS = "http://finkonsens.de/rms/kmv/base/v7";
const ART = { verfahren: "ElsterKMV", datenArt: "LSTMitteilung", testmerker: TESTMERKER_LST_MITTEILUNG };
const MONATE = ["Jan", "Feb", "Mar", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

const jjjjmmtt = (iso: string) => iso.replaceAll("-", "");
/** Pflichtfeld, auch mit 0 */
const betrag = (name: string, cents: number) => text(name, elsterDecimal(cents).replace(",", "."));

/** StrassenAdresseCType: die Reihenfolge weicht vom alten Verfahren ab, die Straße ist Pflicht */
function adresse(feld: string, a: { strasse: string; plz: string; ort: string }): string {
  if (!/^\d{5}$/.test(a.plz)) throw new ElsterEingabeError(`${feld}: Die Postleitzahl muss fünfstellig sein (nur Inland).`);
  const s = splitStrasse(a.strasse);
  if (s && s.hausnummer.length > 5) throw new ElsterEingabeError(`${feld}: Die Hausnummer darf höchstens fünf Ziffern haben.`);
  return tag(
    "StrAdresse",
    {},
    text("Hausnummer", s?.hausnummer),
    text("HNrZusatz", s?.zusatz),
    text("Ort", pruefeLaenge(`${feld}: Ort`, a.ort, 72)),
    text("Str", pruefeLaenge(`${feld}: Straße`, s?.strasse ?? a.strasse, 72)),
    text("PLZ", a.plz),
  );
}

const verfasser = (a: LStBArbeitgeber) =>
  tag(
    "Verfasser",
    { xmlns: BASIS },
    text("Name", pruefeLaenge("Name des Arbeitgebers", a.name, 72)),
    tag("VerfasserAdresse", {}, adresse("Anschrift des Arbeitgebers", a)),
    tag("Ordnungsbegriff", { art: "StNr" }, a.steuernummer13),
    tag("VerfasserInfo", { typ: "FANr" }, finanzamtsnummer(a.steuernummer13)),
    tag("VerfasserInfo", { typ: "FAName" }, pruefeLaenge("Name des Finanzamts", a.finanzamt, 72)),
  );

/** Frei- und Hinzurechnungsbetrag stehen in den ELStAM als volle Euro im Jahr */
function jahresbetrag(name: string, cents: number | undefined) {
  if (!cents) return null;
  if (cents % 100 !== 0)
    throw new ElsterEingabeError("Freibetrag und Hinzurechnungsbetrag im Jahr stehen in den ELStAM in vollen Euro; prüfe sie in den Stammdaten.");
  return tag(name, { jahr: String(cents / 100) });
}

type Stand = Omit<LstbMerkmale, "gueltigAb"> & { basisbeitrag: number; zuschussbeitrag: number };

/** Ein Element je Stand; Steuermerkmale und Beiträge zur privaten Versicherung ändern sich unabhängig (Abschnitt 3.2.5.1.1) */
function merkmale(w: LstbWerte): string[] {
  const pkv = w.pkvVerlauf ?? [{ gueltigAb: w.von, basisbeitrag: w.pkvBasis?.letzterMonat ?? 0, zuschussbeitrag: w.pkvZuschussbeitrag ?? 0 }];
  const tage = [...new Set([...w.merkmale, ...pkv].map((x) => x.gueltigAb))].sort();
  const am = <T extends { gueltigAb: string }>(liste: readonly T[], t: string) => liste.findLast((x) => x.gueltigAb <= t) ?? liste[0]!;
  return tage.map((t) => elstam(t, { ...am(w.merkmale, t), ...am(pkv, t) }));
}

function elstam(gueltigAb: string, m: Stand): string {
  const mitFaktor = m.faktor !== 1000;
  if (mitFaktor && (m.freibetragJahr || m.steuerklasse !== 4))
    throw new ElsterEingabeError("Ein Faktor geht nur mit Steuerklasse 4 und ohne Freibetrag (§ 39f EStG).");
  // Kinderfreibeträge gibt es nur in den Steuerklassen I bis IV (§ 38b Abs. 2 EStG); in V und VI weist die Annahme sie ab
  const mitKindern = m.kinderfreibetraege > 0 && m.steuerklasse < 5;
  if (mitKindern && m.kinderfreibetraege % 500 !== 0) throw new ElsterEingabeError("Die Zahl der Kinderfreibeträge muss durch 0,5 teilbar sein.");
  return tag(
    "ELStAM",
    { gueltig_ab: gueltigAb },
    tag("Steuerklasse", { faktor: mitFaktor ? faktor(m.faktor) : undefined }, String(m.steuerklasse)),
    mitKindern && text("Kinder", kinder(m.kinderfreibetraege)),
    m.konfession && tag("Kirchensteuerabzug", { konfession: m.konfession }),
    jahresbetrag("Steuerfreibetrag", m.freibetragJahr),
    jahresbetrag("Hinzurechnungsbetrag", m.hinzurechnungJahr),
    wert("BeitrPkv", m.zuschussbeitrag),
    wert("BeitrPkvBasis", m.basisbeitrag),
  );
}

/** Zeile 16c: 2027 ein eigenes Element mit den Monaten, 2026 der benannte Wert (Abschnitte 3.2.5.2.2 und 3.2.5.2.10) */
function aktivrente(w: LstbWerte): string | null {
  if (!w.aktivrente || w.jahr === 2026) return null;
  const monate = w.aktivrenteMonate ?? {};
  if (Object.values(monate).reduce<number>((s, n) => s + (n ?? 0), 0) !== w.aktivrente) {
    throw new ElsterEingabeError("Die Aktivrente je Monat ergibt nicht die Summe des Jahres; die Schnittstelle verlangt beides.");
  }
  return tag(
    "Aktivrente",
    {},
    betrag("FreibetragAktivrenteGesamt", w.aktivrente),
    tag("FreibetragAktivrenteMonatlich", {}, ...MONATE.map((name, i) => wert(name, monate[i + 1] ?? 0))),
  );
}

function grundlage(w: LstbWerte): string {
  const zeile = w.weitere ?? {};
  return tag(
    "Besteuerungsgrundlage",
    {},
    w.unterbrechungen ? text("AnzahlU", String(w.unterbrechungen)) : null,
    betrag("BruttoArbLohn", w.bruttoarbeitslohn),
    betrag("LSteuer", w.lohnsteuer),
    betrag("Soli", w.soli),
    // Mit Konfession Pflicht, auch mit 0, ohne unzulässig (Prüfungen 240851021 und 240851022)
    w.merkmale.some((m) => m.konfession) || w.kirchensteuer !== 0 ? betrag("ArbnKiSteuer", w.kirchensteuer) : null,
    wert("ErmStBetrMKalJahr", w.mehrjaehrig ?? 0),
    wert("LeistungenProgVorbeh", zeile[15] ?? 0),
    wert("KurzArbGeld", zeile["15a"] ?? 0),
    wert("StFreiArbLohnDBA", zeile["16a"] ?? 0),
    wert("StFreiArbLohnATE", zeile["16b"] ?? 0),
    aktivrente(w),
    wert("StFreiArbgLeistg", zeile[17] ?? 0),
    wert("PauschArbgLeistg", zeile[18] ?? 0),
    wert("StFreiVerpfleg", zeile[20] ?? 0),
    wert("StFreiDopHaushalt", zeile[21] ?? 0),
    wert("ArbgAnteilRenVers", w.rvArbeitgeber),
    wert("ArbgAnteilBerufsVers", w.werkArbeitgeber ?? 0),
    wert("ArbnAnteilRenVers", w.rvArbeitnehmer),
    wert("ArbnAnteilBerufsVers", w.werkArbeitnehmer ?? 0),
    wert("StFreiGeKrankVers", w.zuschussGkv ?? 0),
    wert("StFreiPrKrankVers", w.zuschussPkv ?? 0),
    wert("StFreiGePflegeVers", w.zuschussPv ?? 0),
    wert("ArbnAnteilKrankVers", w.kvArbeitnehmer),
    wert("ArbnAnteilPflegVers", w.pvArbeitnehmer),
    wert("ArbnAnteilArblVers", w.avArbeitnehmer),
    text("Grossbuchstaben", w.grenzgaengerFr),
    w.jahr === 2026 && w.aktivrente ? tag("Wert", { name: "SteuerfreibetragAktivrente" }, elsterDecimal(w.aktivrente).replace(",", ".")) : null,
  );
}

function version(jahr: number): string {
  const v = LST_MITTEILUNG_VERSIONEN[jahr];
  if (!v) throw new ElsterEingabeError(lstbOhneSchnittstelle(jahr) ?? `Für ${jahr} gilt das Verfahren ElsterLohn.`);
  return String(v);
}

function buildLstMitteilungXml(input: LStBInput): string {
  const { werte: w, arbeitnehmer: n, arbeitgeber: a, anweisung } = input;
  const v = version(w.jahr);
  checkSteuernummer13(a.steuernummer13);
  pruefeIdnr(n.idnr);
  pruefeOrdnungsmerkmal(n.ordnungsmerkmal);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(n.geburtsdatum)) throw new ElsterEingabeError("Das Geburtsdatum des Arbeitnehmers fehlt.");
  const elstamListe = merkmale(w);
  if (w.merkmale.length === 0 || elstamListe.length > 24) throw new ElsterEingabeError("Die Bescheinigung braucht 1 bis 24 Stände der Besteuerungsmerkmale.");
  const fall = tag(
    "BetroffenerFall",
    { xmlns: BASIS },
    tag("Zeitraum", { von: jjjjmmtt(w.von), bis: jjjjmmtt(w.bis) }),
    tag(
      "Steuerfall",
      {},
      tag("Ordnungsbegriff", { art: "AgOb" }, n.ordnungsmerkmal),
      tag(
        "BetroffenePerson",
        {},
        tag(
          "NatPers",
          { idNr: n.idnr },
          text("Name", pruefeLaenge("Familienname", n.nachname, 72)),
          text("Vorname", pruefeLaenge("Vorname", n.vorname, 72)),
          tag("Geburtsdaten", { gebDat: jjjjmmtt(n.geburtsdatum) }),
        ),
        tag("Adresse", {}, adresse("Anschrift des Arbeitnehmers", n)),
      ),
    ),
  );
  const nutzdaten = tag(
    "Kontrollmitteilung",
    { xmlns: KM, version: "7" },
    tag(
      "Anweisung",
      { art: anweisung.art },
      text("KmId", anweisung.kmId),
      anweisung.art === "Korrektur" && text("RefKmId", anweisung.refKmId),
      anweisung.art === "Korrektur" && text("KorrekturGrund", anweisung.korrekturGrund),
    ),
    verfasser(a),
    fall,
    tag("LST", { xmlns: `http://finkonsens.de/rms/kmv/lst/v${v}`, version: v }, grundlage(w), tag("Besteuerungsmerkmale", {}, ...elstamListe)),
  );
  return umschlag(input, nutzdaten, ART);
}

function buildLstMitteilungStornoXml(input: LStBStornoInput): string {
  version(input.jahr);
  checkSteuernummer13(input.arbeitgeber.steuernummer13);
  const nutzdaten = tag(
    "KMStorno",
    { xmlns: "http://finkonsens.de/rms/kmv/storno/v7", version: "7", kmArt: "LST" },
    tag("Anweisung", { art: "Storno" }, text("KmId", input.kmId), text("RefKmId", input.refKmId)),
    verfasser(input.arbeitgeber),
    tag("Zeitraum", { xmlns: BASIS, von: `${input.jahr}0101`, bis: `${input.jahr}1231` }),
  );
  return umschlag(input, nutzdaten, ART);
}

/** Die Bescheinigung in der Schnittstelle ihres Jahres: bis 2025 ElsterLohn, danach die LSTMitteilung */
export const lohnsteuerbescheinigungXml = (input: LStBInput): string => (input.werte.jahr >= 2026 ? buildLstMitteilungXml(input) : buildLStBXml(input));

export const lohnsteuerbescheinigungStornoXml = (input: LStBStornoInput): string =>
  input.jahr >= 2026 ? buildLstMitteilungStornoXml(input) : buildLStBStornoXml(input);
