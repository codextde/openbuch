import type { BasisPoints, U1Tarif } from "@haben/core";
import { XMLParser } from "fast-xml-parser";
import { unzipBegrenzt } from "./entpack-grenze.ts";

/*
 * Stammdatendatei der Sozialversicherung (§ 98a SGB IV): Zusatzbeitrag und Umlagen jeder Krankenkasse, aktuell und sechs Jahre
 * zurück. Aufbau nach der Spezifikation der ITSG, Version 3.4 vom 22.12.2026 (https://gkv-ag.de/beitragssaetze/stammdatendatei/),
 * Datei zum Herunterladen unter https://download.gkv-ag.de/. Ihr Inhalt darf nicht veröffentlicht oder verändert werden
 * (Nutzungsbedingungen vom 07.10.2025), deshalb liest OpenBuch die Datei beim Betreiber und bringt keine Sätze mit.
 */

export interface StammSatz {
  /** JJJJ-MM-TT */
  gueltigAb: string;
  zusatzbeitrag: BasisPoints;
  u1Tarife: U1Tarif[];
  /** Erstattung des allgemeinen Tarifs (U1_1); er gilt ohne eigene Wahl */
  u1Allgemein: BasisPoints | null;
  u2: BasisPoints;
}

export interface StammKasse {
  betriebsnummer: string;
  name: string;
  /** Letzter Tag und Nachfolgerin nach einer Fusion; null, solange es die Kasse gibt */
  ende: { bis: string; nachfolger: string | null } | null;
  /** Aufsteigend nach Beginn */
  saetze: StammSatz[];
}

export interface Stammdatendatei {
  /** Tag, an dem die Datei erzeugt ist */
  stand: string;
  kassen: StammKasse[];
}

export class StammdatendateiError extends Error {}

type Node = Record<string, unknown>;

const LISTEN = new Set(["Einzugsstelle", "Ume", "Umlage", "Kibs"]);
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  jPath: false,
  isArray: (name) => LISTEN.has(name),
});

/** AOK, BKK, Ersatzkassen, IKK, Knappschaft; die übrigen Arten versichern keine Beschäftigten (Spezifikation, 4.2.6) */
const KASSENARTEN = new Set(["14", "15", "16", "17", "18"]);

const knoten = (v: unknown): Node => (typeof v === "object" && v !== null ? (v as Node) : {});
const liste = (v: unknown): Node[] => (Array.isArray(v) ? v.map(knoten) : []);
const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "object" && v !== null ? text((v as Node)["#text"]) : "").trim();

/** „2.69“ → 269 */
function prozent(v: unknown): BasisPoints | null {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(text(v));
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
}

const beginn = <T extends { ab: string }>(zeilen: readonly T[]) => [...zeilen].sort((a, b) => a.ab.localeCompare(b.ab));

/** Zusatzbeitrag und Umlagen haben getrennte Zeiträume; ab jedem Beginn gilt, was von beiden zuletzt begonnen hat */
function saetzeVon(daten: Node): StammSatz[] {
  const zusatz = beginn(
    liste(daten["Kibs"]).flatMap((k) => {
      const wert = prozent(k["Beitragssatz"]);
      const ab = text(k["Ag_Gueltig_Ab"]);
      return wert === null || !ab ? [] : [{ ab, wert }];
    }),
  );
  const umlagen = beginn(
    liste(daten["Ume"]).flatMap((u) => {
      const saetze = liste(u["Umlage"]).flatMap((x) => {
        const [satz, erstattung] = [prozent(x["Umlagesatz"]), prozent(x["Erstattungssatz"])];
        return satz === null || erstattung === null ? [] : [{ id: text(x["@id"]), satz, erstattung }];
      });
      const u2 = saetze.find((s) => s.id === "U2_1");
      const u1 = saetze.filter((s) => s.id.startsWith("U1_"));
      return u2 ? [{ ab: text(u["@gueltig_ab"]), u2: u2.satz, u1 }] : [];
    }),
  );
  return [...new Set([...zusatz, ...umlagen].map((z) => z.ab))].sort().flatMap((ab) => {
    const z = zusatz.findLast((x) => x.ab <= ab);
    const u = umlagen.findLast((x) => x.ab <= ab);
    if (!z || !u) return [];
    return [
      {
        gueltigAb: ab,
        zusatzbeitrag: z.wert,
        u1Tarife: u.u1.map(({ erstattung, satz }) => ({ erstattung, satz })),
        u1Allgemein: u.u1.find((s) => s.id === "U1_1")?.erstattung ?? null,
        u2: u.u2,
      },
    ];
  });
}

const istZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;

function xmlAus(bytes: Uint8Array): string {
  if (!istZip(bytes)) return new TextDecoder().decode(bytes);
  const [xml] = Object.values(unzipBegrenzt(bytes, undefined, (name) => /\.xml$/i.test(name)));
  if (!xml) throw new StammdatendateiError("In der ZIP-Datei ist keine XML-Datei.");
  return new TextDecoder().decode(xml);
}

/** Liest die Datei so, wie sie zum Herunterladen steht (ZIP), oder entpackt (XML) */
export function leseStammdatendatei(bytes: Uint8Array): Stammdatendatei {
  const falsch = new StammdatendateiError("Das ist keine Stammdatendatei der Sozialversicherung.");
  const xml = xmlAus(bytes);
  // Die Datei hat keine DTD; eigene Entitäten hätten darin nichts zu suchen
  if (!xml.includes("<Einzugsstelle") || xml.includes("<!DOCTYPE")) throw falsch;
  const wurzel = knoten(knoten(parser.parse(xml))["Stammdatendatei"]);
  const version = text(wurzel["@versionsnummer"]);
  if (!version) throw falsch;
  if (!version.startsWith("3.")) throw new StammdatendateiError(`Diese Stammdatendatei hat die Version ${version}. OpenBuch liest die Version 3.0.0.`);
  const kassen = liste(wurzel["Einzugsstelle"]).flatMap((e): StammKasse[] => {
    const betriebsnummer = text(e["@bbnr"]);
    const saetze = saetzeVon(knoten(e["Abrechnungsdaten"]));
    const bis = text(e["@gueltig_bis"]);
    if (!KASSENARTEN.has(text(e["@kassenart"])) || (saetze.length === 0 && !bis)) return [];
    const name = text(knoten(e["Adressdaten"])["Kurzbezeichnung"]) || betriebsnummer;
    return [{ betriebsnummer, name, ende: bis ? { bis, nachfolger: text(e["@nachfolge_bn"]) || null } : null, saetze }];
  });
  return { stand: text(knoten(wurzel["Steuerungsdaten"])["Datum_Erstellung"]).slice(0, 10), kassen };
}
