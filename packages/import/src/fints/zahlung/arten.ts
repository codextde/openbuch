import type { BankingInformation, Message, Segment } from "lib-fints";
import { feldwert, zerlegen } from "./rohsegment.ts";

/* Welche Zahlungsaufträge es gibt, welche die Bank für ein Konto annimmt und was sie dabei verlangt (BPD und UPD) */

/** Geschäftsvorfall und höchste Version, die OpenBuch schreibt (FinTS 3.0, Messages Kap. C.10) */
const AUFTRAEGE = {
  ueberweisung: { segment: "HKCCS", version: 1 },
  termin: { segment: "HKCSE", version: 1 },
  echtzeit: { segment: "HKIPZ", version: 2 },
  sammler: { segment: "HKCCM", version: 1 },
  sammler_termin: { segment: "HKCME", version: 1 },
  sammler_echtzeit: { segment: "HKIPM", version: 2 },
  dauerauftrag: { segment: "HKCDE", version: 1 },
  dauerauftrag_loeschen: { segment: "HKCDL", version: 1 },
  dauerauftraege: { segment: "HKCDB", version: 1 },
} as const;

export type FintsAuftragsart = keyof typeof AUFTRAEGE;
/** Alles, was Geld bewegt oder bewegen wird; die Liste der Daueraufträge nicht */
export type FintsZahlungsart = Exclude<FintsAuftragsart, "dauerauftraege">;

export const segmentFuer = (art: FintsAuftragsart): string => AUFTRAEGE[art].segment;
const ARTEN = Object.keys(AUFTRAEGE) as FintsAuftragsart[];

/** Parametersegment zu einem Geschäftsvorfall: HKCCS → HICCSS */
const parametersegment = (segment: string) => `HI${segment.slice(2)}S`;

function versionDerBank(info: BankingInformation, art: FintsAuftragsart): number | undefined {
  const { segment, version } = AUFTRAEGE[art];
  const versionen = info.bpd?.allowedTransactions.find((t) => t.transId === segment)?.versions ?? [];
  return Math.max(0, ...versionen.filter((v) => v <= version)) || undefined;
}

/**
 * Was die Bank für dieses Konto annimmt. Die Liste je Konto gilt; fehlt ein Auftrag darin, ist er nur dann offen, wenn die Bank
 * dazu ausdrücklich nichts sagt (UPD-Verwendung 1).
 */
export function fintsAuftragsarten(info: BankingInformation, iban: string): FintsAuftragsart[] {
  const konto = info.upd?.bankAccounts.find((k) => k.iban === iban);
  if (!konto) return [];
  const erlaubt = new Set(konto.allowedTransactions?.map((t) => t.transId));
  return ARTEN.filter((art) => versionDerBank(info, art) !== undefined && (erlaubt.has(segmentFuer(art)) || info.upd?.usage === 1));
}

/** Verlangt oder erlaubt die Bank den Namensabgleich bzw. den Verzicht darauf für diesen Auftrag? */
export interface Namensabgleich {
  pflicht: boolean;
  /** Berichtsformat, das die Bank anbietet; steht im Prüfauftrag */
  formate: string[];
  verzicht: boolean;
}

/** Parameter der Bank, die lib-fints nicht liest: Segment-ID → Felder hinter Anzahl, Signaturen und Sicherheitsklasse */
export type Bankparameter = ReadonlyMap<string, string[]>;

export function bankparameter(nachrichten: readonly Message[]): Bankparameter {
  const map = new Map<string, string[]>();
  for (const { segments } of nachrichten) {
    for (const s of segments as (Segment & { originalId?: string; rawData?: string; params?: { supportedSepaFormats?: string[] } })[]) {
      if (s.header.segId === "HISPAS") map.set("HISPAS", s.params?.supportedSepaFormats ?? []);
      // Höhere Versionen haben andere Felder; die eines Auftrags, den OpenBuch nicht schreibt, liest niemand
      if (s.originalId?.endsWith("S") && s.rawData !== undefined) {
        map.set(
          `${s.originalId}:${s.header.version}`,
          zerlegen(zerlegen(s.rawData, "+")[3] ?? "", ":").map((f) => feldwert(f) ?? ""),
        );
      }
    }
  }
  return map;
}

export interface Auftragsparameter {
  segment: string;
  version: number;
  /** Bezeichnung des pain-Formats, wie die Bank es nennt */
  descriptor: string;
  felder: string[];
  abgleich: Namensabgleich;
}

const PAIN_001_001_09 = "urn:iso:std:iso:20022:tech:xsd:pain.001.001.09";

/** Parameter der Bank zu einem Auftrag; null, wenn sie ihn nicht anbietet oder das heutige pain-Format nicht annimmt */
export function auftragsparameter(info: BankingInformation, bpd: Bankparameter, art: FintsAuftragsart): Auftragsparameter | null {
  const version = versionDerBank(info, art);
  if (version === undefined) return null;
  const formate = bpd.get("HISPAS") ?? [];
  const descriptor = formate.length === 0 ? PAIN_001_001_09 : formate.find((f) => f.includes("pain.001.001.09"));
  if (!descriptor) return null;
  const segment = segmentFuer(art);
  const pruefung = bpd.get("HIVPPS:1") ?? [];
  const verzicht = bpd.get("HIVOOS:1") ?? [];
  return {
    segment,
    version,
    descriptor,
    felder: bpd.get(`${parametersegment(segment)}:${version}`) ?? [],
    abgleich: {
      pflicht: pruefung.slice(6).includes(segment),
      formate: (pruefung[5] ?? "").split(";").filter(Boolean),
      verzicht: verzicht.slice(1).includes(segment),
    },
  };
}
