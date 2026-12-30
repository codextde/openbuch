import { createHash } from "node:crypto";
import { binaerText, feldwert, zerlegen } from "./zahlung/rohsegment.ts";

/*
 * Zahlungsaufträge der nachgebauten Bank (testbank.ts): prüft einen Auftrag so streng wie eine echte (Konto, Summe, Datum
 * 1999-01-01 bei Aufträgen ohne Termin, Namensabgleich nach FinTS VOP V1.02) und führt ihn erst nach der Freigabe aus. Was sie
 * ausführt, steht in `ausgefuehrt`; sie erkennt keine Doppel, damit ein Test sieht, wenn ein Auftrag zweimal ankommt.
 */

/** Was die Bank des Empfängers zum Namen sagt; ohne Eintrag passt er */
export interface FintsTestbankAbgleich {
  code: "RVMC" | "RVNM" | "RVNA";
  name?: string;
  grund?: string;
}

export interface FintsTestbankZahlungen {
  /** Segmentkennungen, die jedes Konto senden darf, etwa HKCCS */
  auftraege: string[];
  /** Ergebnis des Namensabgleichs je IBAN des Empfängers */
  abgleich?: Record<string, FintsTestbankAbgleich>;
  /** Der Abgleich eines Sammlers kommt in zwei Teilen (3040 mit Aufsetzpunkt) */
  abgleichInTeilen?: boolean;
  /** Wie die DKB: verlangt die Bestätigung auch, wenn alle Namen passen (3945 neben 0025) */
  immerBestaetigen?: boolean;
  /** Eigener Bericht (pain.002) zum Abgleich statt des selbst erzeugten; bestätigt wird er immer */
  bericht?: (zahlungen: readonly { endToEndId: string; iban: string }[]) => string;
  /** Daueraufträge je IBAN, als pain.001 mit Plan */
  dauerauftraege?: Record<string, { nummer: string; pain: string; plan: string }[]>;
}

export interface FintsTestbankAuftrag {
  segment: string;
  iban: string;
  msgId: string;
  /** Empfänger-IBAN und Betrag je Überweisung */
  zahlungen: { iban: string; name: string; betrag: string; endToEndId: string }[];
  datum: string;
  plan?: string;
}

export interface FintsTestbankZahlungsstand {
  /** Freigegebene Aufträge in der Reihenfolge ihrer Ausführung */
  ausgefuehrt: FintsTestbankAuftrag[];
  /** Führt den nächsten Auftrag bzw. die nächste Freigabe aus, antwortet aber nicht (die Verbindung bricht ab) */
  naechsteAntwortVerlieren: "auftrag" | "freigabe" | null;
  /** Antwortet auf den nächsten Auftrag nur mit diesem Code und Text; ab 9000 ist er abgelehnt */
  naechsterAuftrag: { code: number; text: string } | null;
}

interface Geprueft {
  hash: string;
  zeilen: { endToEndId: string; iban: string; ergebnis: FintsTestbankAbgleich | null }[];
}

/** Zustand über alle Dialoge */
export interface Zahlungsspeicher {
  geprueft: Map<string, Geprueft>;
  zaehler: number;
}

export const FORMAT = "urn:iso:std:iso:20022:tech:xsd:pain.001.001.09";
const BERICHT = "urn:iso:std:iso:20022:tech:xsd:pain.002.001.10";
const esc = (text: string) => text.replace(/[?+:'@]/g, (c) => `?${c}`);
const TERMINIERT = new Set(["HKCSE", "HKCME", "HKCDE", "HKCDL"]);
const SAMMLER = new Set(["HKCCM", "HKCME", "HKIPM"]);
const ALLE = ["HKCCS", "HKCSE", "HKCCM", "HKCME", "HKIPZ", "HKIPM", "HKCDE", "HKCDL"];

/** Parameter je Auftrag: Vorlauf von 1 bis 365 Tagen, Summenfeld Pflicht, Einzelbuchung erlaubt */
const PARAMETER: Record<string, string> = {
  HKCCS: "",
  HKCSE: "1:365",
  HKCCM: "1000:J:J",
  HKCME: "1:365:1000:J:J",
  HKIPZ: ";",
  HKIPM: "1000:J:;",
  HKCDE: "4:1:365:0102030612:0102030405060708091011121314151617181920212223242526272829309798990",
  HKCDL: "0:365:N:J",
  HKCDB: "N",
};

export const zahlungenBpd = (z: FintsTestbankZahlungen, r: number): string[] => [
  `HISPAS:{n}:1:${r}+1+1+0+J:N:N:${esc(FORMAT)}`,
  ...z.auftraege.map((s) => `HI${s.slice(2)}S:{n}:1:${r}+1+1+0${PARAMETER[s] ? `+${PARAMETER[s]}` : ""}`),
  `HIVPPS:{n}:1:${r}+1+0+0+1000:N:V:N:N:${esc(BERICHT)}:${ALLE.filter((s) => s !== "HKCDL").join(":")}`,
  `HIVPAS:{n}:1:${r}+1+0+0`,
  `HIVOOS:{n}:1:${r}+1+0+0+N:HKCCM:HKCME`,
];

export const zahlungenVorfaelle = (z: FintsTestbankZahlungen): string => `:HKSPA:N${z.auftraege.map((s) => `:${s}:${s === "HKCDB" ? "N" : "J"}`).join("")}`;
export const zahlungenErlaubt = (z: FintsTestbankZahlungen): string => z.auftraege.map((s) => `+${s}:1`).join("");

/** SEPA-Kontoverbindungen (HISPA Version 1): lib-fints fragt sie bei der Anmeldung ab, sobald die Bank HKSPA nennt */
export const sepaKonten = (konten: readonly { iban: string; nummer: string }[], blz: string, r: number): string[] => [
  `HIRMS:{n}:2:${r}+0020::Auftrag ausgeführt.`,
  `HISPA:{n}:1:${r}+${konten.map((k) => `J:${k.iban}:TESTDEFFXXX:${k.nummer}::280:${blz}`).join("+")}`,
];

export interface RohesSegment {
  id: string;
  nr: number;
  daten: string;
}

const werte = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}(?: [^>]*)?>([^<]*)</${name}>`, "g"))].map((m) => m[1]!);

function auftragLesen(s: RohesSegment): FintsTestbankAuftrag & { pain: string; summe?: string; nummer?: string } {
  const felder = zerlegen(s.daten, "+");
  const stelle = felder.findIndex((f) => f.startsWith("@"));
  const pain = feldwert(felder[stelle]) ?? "";
  const [, ...empfaenger] = werte(pain, "IBAN");
  const namen = werte(pain, "Nm");
  const betraege = werte(pain, "InstdAmt");
  const kennungen = werte(pain, "EndToEndId");
  return {
    segment: s.id,
    iban: feldwert(zerlegen(felder[0] ?? "", ":")[0]) ?? "",
    msgId: werte(pain, "MsgId")[0] ?? "",
    datum: werte(pain, "Dt")[0] ?? "",
    zahlungen: betraege.map((betrag, i) => ({
      betrag,
      iban: empfaenger[i] ?? "",
      name: namen.slice(-betraege.length)[i] ?? "",
      endToEndId: kennungen[i] ?? "",
    })),
    pain,
    summe: SAMMLER.has(s.id) ? feldwert(zerlegen(felder[1] ?? "", ":")[0]) : undefined,
    nummer: s.id === "HKCDL" ? feldwert(felder[4]) : undefined,
    plan: s.id === "HKCDE" ? felder[stelle + 1] : s.id === "HKCDL" ? felder[5] : undefined,
  };
}

/** Warum die Bank den Auftrag nicht annimmt */
function mangel(z: FintsTestbankZahlungen, a: ReturnType<typeof auftragLesen>, konten: readonly string[], heute: string): string | null {
  if (!konten.includes(a.iban) || !z.auftraege.includes(a.segment)) return "9210::Keine Berechtigung für dieses Konto.";
  if (!a.pain.includes(FORMAT) || a.zahlungen.length === 0) return "9110::Unbekannter Aufbau.";
  if (!TERMINIERT.has(a.segment) && a.datum !== "1999-01-01") return "9150::Ausführungsdatum darf nicht belegt werden.";
  if ((a.segment === "HKCSE" || a.segment === "HKCME") && a.datum <= heute) return "9210::Datum liegt nicht in der Zukunft.";
  if (SAMMLER.has(a.segment) !== a.zahlungen.length > 1) return "9210::Anzahl der Überweisungen passt nicht zum Auftrag.";
  const summe = a.zahlungen.reduce((s, x) => s + Math.round(Number(x.betrag) * 100), 0);
  if (SAMMLER.has(a.segment) && Math.round(Number(a.summe?.replace(",", ".")) * 100) !== summe) return "9210::Summenfeld stimmt nicht.";
  return null;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

function ergebnis(vopId: string, geprueft: Geprueft, sammler: boolean, teil: boolean): string {
  const id = teil ? "" : binaerText(vopId);
  const polling = teil ? binaerText(`P-${vopId}`) : "";
  const hinweis = esc("Weicht der Name ab, kann das Geld bei einer anderen Person ankommen. <b>Ihre Bank haftet dann nicht.</b>");
  if (!sammler) {
    const { iban, ergebnis: e } = geprueft.zeilen[0]!;
    const einzeln = [iban, "", e?.code === "RVMC" ? esc(e.name ?? "") : "", "", e?.code ?? "RCVC", esc(e?.grund ?? "")];
    return `${id}++${polling}+++${einzeln.join(":")}+${hinweis}`;
  }
  const zeilen = geprueft.zeilen.filter((_, i) => !teil || i === 0);
  const xml = zeilen.map(({ endToEndId, ergebnis: e }) => {
    const status = teil && !e ? "PDNG" : (e?.code ?? "RCVC");
    const text = e?.name ?? e?.grund;
    return `<TxInfAndSts><OrgnlEndToEndId>${endToEndId}</OrgnlEndToEndId><TxSts>${status}</TxSts>${text ? `<StsRsnInf><AddtlInf>${text}</AddtlInf></StsRsnInf>` : ""}</TxInfAndSts>`;
  });
  const bericht = `<Document xmlns="${BERICHT}"><CstmrPmtStsRpt><OrgnlPmtInfAndSts>${xml.join("")}</OrgnlPmtInfAndSts></CstmrPmtStsRpt></Document>`;
  return `${id}++${polling}+${esc(BERICHT)}+${binaerText(bericht)}++${teil ? "" : hinweis}+1`;
}

export type Zahlungsantwort =
  /** Fertige Antwort ohne Freigabe */
  | { art: "antwort"; segmente: string[] }
  /** Die Bank verlangt jetzt die Freigabe; `davor` steht vor HITAN */
  | { art: "freigabe"; davor: string[]; auftrag: FintsTestbankAuftrag }
  | { art: "weg" };

const OK = "HIRMG:{n}:2+3060::Teilweise liegen Warnungen vor.+0010::Nachricht entgegengenommen.";
const fehler = (nr: number, text: string): Zahlungsantwort => ({
  art: "antwort",
  segmente: [Number.parseInt(text, 10) < 9000 ? OK : "HIRMG:{n}:2+9050::Teilweise fehlerhaft.", `HIRMS:{n}:2:${nr}+${text}`],
});

/** Eine Nachricht mit Zahlungsauftrag oder Folgefrage zum Namensabgleich */
interface Eingang {
  z: FintsTestbankZahlungen;
  speicher: Zahlungsspeicher;
  stand: FintsTestbankZahlungsstand;
  segmente: readonly RohesSegment[];
  konten: readonly string[];
  /** Segmentnummer von HKTAN */
  hktan: number | undefined;
}

/** Folgefrage zu einem Abgleich, der beim ersten Mal nicht fertig war */
function folgefrage(speicher: Zahlungsspeicher, vpp: RohesSegment): Zahlungsantwort {
  const vopId = feldwert(zerlegen(vpp.daten, "+")[1])?.slice(2) ?? "";
  const geprueft = speicher.geprueft.get(vopId);
  if (!geprueft) return fehler(vpp.nr, "9210::Polling-ID unbekannt.");
  return {
    art: "antwort",
    segmente: [
      OK,
      `HIRMS:{n}:2:${vpp.nr}+3094::Namensabgleich ist komplett.+3090::Ergebnis Namensabgleich prüfen.`,
      `HIVPP:{n}:1:${vpp.nr}+${ergebnis(vopId, geprueft, true, false)}`,
    ],
  };
}

/** Namensabgleich zu einem angenommenen Auftrag: Prüfung, Bestätigung oder Verzicht */
function abgleichen({ z, speicher, segmente, hktan }: Eingang, auftrag: FintsTestbankAuftrag & { pain: string }, nr: number): Zahlungsantwort {
  const finde = (id: string) => segmente.find((s) => s.id === id);
  const inhalt = hash(auftrag.pain);
  const bestaetigung = finde("HKVPA");
  if (bestaetigung) {
    const vopId = feldwert(bestaetigung.daten) ?? "";
    if (speicher.geprueft.get(vopId)?.hash !== inhalt) return fehler(bestaetigung.nr, "9010::Auftrag weicht vom Ursprungsauftrag ab.");
    speicher.geprueft.delete(vopId);
    return { art: "freigabe", davor: [OK, `HIRMS:{n}:2:${bestaetigung.nr}+0020::Auftrag ausgeführt.`], auftrag };
  }
  const vopId = `VOP/+${++speicher.zaehler}`;
  const verzicht = finde("HKVOO");
  if (verzicht) {
    if (auftrag.zahlungen.length < 2) return fehler(verzicht.nr, "9010::Opt-Out für Sammelzahlungen mit nur einem Auftrag sind nicht zulässig.");
    const hinweis = esc("Ohne Abgleich prüft niemand, ob Name und IBAN zusammengehören.");
    const rueckmeldung = `HIRMS:{n}:2:${verzicht.nr}+3091::VOP-Ausführungsauftrag nicht benötigt.`;
    return { art: "freigabe", davor: [OK, rueckmeldung, `HIVOO:{n}:1:${verzicht.nr}+${binaerText(vopId)}+${hinweis}`], auftrag };
  }
  const vpp = finde("HKVPP");
  if (!vpp) return fehler(nr, "9076::Namensabgleich erforderlich.");
  const zeilen = auftrag.zahlungen.map((x) => ({ endToEndId: x.endToEndId, iban: x.iban, ergebnis: z.abgleich?.[x.iban] ?? null }));
  const passt = zeilen.every((x) => !x.ergebnis);
  const sammler = SAMMLER.has(auftrag.segment);
  const teil = sammler && z.abgleichInTeilen === true;
  const eigener = z.bericht && `${binaerText(vopId)}+++${esc(BERICHT)}+${binaerText(z.bericht(zeilen))}`;
  const hivpp = `HIVPP:{n}:1:${vpp.nr}+${eigener ?? ergebnis(vopId, { hash: inhalt, zeilen }, sammler, teil)}`;
  if (passt && !teil && !z.immerBestaetigen && !eigener) {
    const rueckmeldung = "0025::Keine Namensabweichung.+3091::VOP-Ausführungsauftrag nicht benötigt.";
    return { art: "freigabe", davor: [OK, `HIRMS:{n}:2:${vpp.nr}+${rueckmeldung}`, hivpp], auftrag };
  }
  speicher.geprueft.set(vopId, { hash: inhalt, zeilen });
  const rueckmeldung = teil
    ? "3040::Auftrag nur teilweise ausgeführt.:W1+3093::Namensabgleich ist noch in Bearbeitung."
    : `3090::Ergebnis Namensabgleich prüfen.${passt && !eigener ? "+0025::Keine Namensabweichung." : ""}`;
  const entwertet = `HIRMS:{n}:2:${hktan}+3945::Freigabe erst nach Empfängerabgleich möglich.`;
  return { art: "antwort", segmente: [OK, `HIRMS:{n}:2:${vpp.nr}+${rueckmeldung}`, entwertet, hivpp] };
}

/** Prüft Auftrag und Namensabgleich einer Nachricht; undefined, wenn sie keinen Zahlungsauftrag enthält */
export function zahlungAnnehmen(eingang: Eingang, heute = new Date().toISOString().slice(0, 10)): Zahlungsantwort | undefined {
  const { z, speicher, stand, segmente, konten, hktan } = eingang;
  const roh = segmente.find((s) => ALLE.includes(s.id));
  if (!roh) {
    const vpp = segmente.find((s) => s.id === "HKVPP");
    return vpp && folgefrage(speicher, vpp);
  }
  const auftrag = auftragLesen(roh);
  if (stand.naechsterAuftrag) {
    const { code, text } = stand.naechsterAuftrag;
    stand.naechsterAuftrag = null;
    return fehler(roh.nr, `${String(code).padStart(4, "0")}::${esc(text)}`);
  }
  const grund = hktan === undefined ? "9075::Starke Authentifizierung erforderlich." : mangel(z, auftrag, konten, heute);
  if (grund) return fehler(roh.nr, grund);
  if (stand.naechsteAntwortVerlieren === "auftrag") {
    stand.naechsteAntwortVerlieren = null;
    stand.ausgefuehrt.push(auftrag);
    return { art: "weg" };
  }
  return roh.id === "HKCDL" ? { art: "freigabe", davor: [OK], auftrag } : abgleichen(eingang, auftrag, roh.nr);
}

const MIT_NUMMER: Record<string, string> = { HKCSE: "HICSE", HKCME: "HICME", HKCDE: "HICDE", HKIPZ: "HIIPZ", HKIPM: "HIIPM" };

/** Führt einen freigegebenen Auftrag aus und bestätigt ihn; undefined, wenn die Antwort verloren geht */
export function zahlungAusfuehren(
  z: FintsTestbankZahlungen,
  stand: FintsTestbankZahlungsstand,
  auftrag: FintsTestbankAuftrag,
  r: number,
): string[] | undefined {
  stand.ausgefuehrt.push(auftrag);
  const nummer = `A${stand.ausgefuehrt.length}`;
  const bestand = z.dauerauftraege?.[auftrag.iban];
  const voll = auftrag as ReturnType<typeof auftragLesen>;
  if (auftrag.segment === "HKCDE") bestand?.push({ nummer, pain: voll.pain, plan: auftrag.plan ?? "" });
  if (auftrag.segment === "HKCDL") bestand?.splice(0, bestand.length, ...bestand.filter((d) => d.nummer !== voll.nummer));
  if (stand.naechsteAntwortVerlieren === "freigabe") {
    stand.naechsteAntwortVerlieren = null;
    return undefined;
  }
  const code = TERMINIERT.has(auftrag.segment) ? "0020::Auftrag zur Ausführung vorgemerkt." : "0010::Auftrag entgegengenommen.";
  const echtzeit = auftrag.segment === "HKIPZ" ? "++7" : "";
  const segment = MIT_NUMMER[auftrag.segment];
  return ["HIRMG:{n}:2+0010::Nachricht entgegengenommen.", `HIRMS:{n}:2:${r}+${code}`, ...(segment ? [`${segment}:{n}:1:${r}+${nummer}${echtzeit}`] : [])];
}

export function dauerauftraegeAntwort(z: FintsTestbankZahlungen, s: RohesSegment): string[] {
  const iban = feldwert(zerlegen(zerlegen(s.daten, "+")[0] ?? "", ":")[0]) ?? "";
  const bestand = z.dauerauftraege?.[iban] ?? [];
  if (bestand.length === 0) return [`HIRMS:{n}:2:${s.nr}+3010::Es liegen keine Einträge vor.`];
  return [
    `HIRMS:{n}:2:${s.nr}+0020::Auftrag ausgeführt.`,
    ...bestand.map((d) => `HICDB:{n}:1:${s.nr}+${iban}+${esc(FORMAT)}+${binaerText(d.pain)}+${d.nummer}+${d.plan}++J+J+J`),
  ];
}
