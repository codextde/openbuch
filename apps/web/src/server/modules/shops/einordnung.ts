import {
  type BasisPoints,
  type Cents,
  EU_ZIELLAENDER,
  euGebiet,
  euSteuersaetzeAm,
  formatEuro,
  formatPercent,
  type OutgoingTaxDetails,
  steuerland,
  TAX_RATES,
  type TaxTreatment,
  vatTerritory,
} from "@haben/core";
import type { ShopBestellung } from "@haben/import";
import { land as inlandDaten } from "../../../lib/land.ts";
import type { shops } from "../../db/openbuch/shops.ts";

/*
 * Umsatzsteuer einer Bestellung. Maßgeblich ist, was der Kunde bezahlt hat: Der Shop hat die Steuer berechnet und ausgewiesen. OpenBuch
 * prüft, ob sie zu Zielland, Kunde und den eigenen Einstellungen passt, und gibt alles andere zurück statt zu raten.
 */

export interface Steuerlage {
  leistung: (typeof shops.$inferSelect)["leistung"];
  kleinunternehmer: boolean;
  /** Ob am Tag der Leistung die Steuer des Ziellands gilt (One-Stop-Shop) */
  zielland: boolean;
  /** Tag der Leistung */
  tag: string;
}

export type Urteil =
  | {
      ok: true;
      behandlung: TaxTreatment;
      steuerangaben: OutgoingTaxDetails | null /** Was eine Person prüft, bevor die Rechnung gilt */;
      pruefen: string | null;
    }
  | { ok: false; grund: string };

const nein = (grund: string): Urteil => ({ ok: false, grund });
const angaben = (teil: Partial<OutgoingTaxDetails>): OutgoingTaxDetails => ({
  exemption: null,
  ancillary: null,
  foreignPlace: null,
  assetDisposal: false,
  ...teil,
});
const ja = (behandlung: TaxTreatment, steuerangaben: OutgoingTaxDetails | null = null, pruefen: string | null = null): Urteil => ({
  ok: true,
  behandlung,
  steuerangaben,
  pruefen,
});

const satzText = (satz: BasisPoints): string => formatPercent(satz).replace("\u00a0", " ");

export type Gebiet = "inland" | "eu" | "drittland";

/** Steuerliches Gebiet einer Anschrift; Helgoland, die Kanaren und ähnliche Gebiete zählen zum Drittland */
export function gebietVon({ land, plz }: { land: string; plz: string }): Gebiet {
  if (vatTerritory(land, plz || undefined)) return "drittland";
  const steuergebiet = steuerland(land);
  if (steuergebiet === inlandDaten.inland) return "inland";
  return EU_ZIELLAENDER.includes(steuergebiet) ? "eu" : "drittland";
}

const belegt = (b: ShopBestellung) => b.positionen.filter((p) => p.brutto !== 0);

/** Jungholz und das Kleinwalsertal (Mittelberg) mit eigenem Satz von 19 % (§ 10 Abs. 4 des österreichischen UStG) */
const MIT_EIGENEM_SATZ = new Set(["6691", "6991", "6992", "6993"]);

/**
 * Ob das Zielland diesen Satz an diesem Ort kennt. Ein Satz, der nur in einem Gebiet gilt, zählt nur mit dessen Postleitzahl: Sonst ginge
 * deutsche Steuer von 19 % nach ganz Österreich als österreichische durch.
 */
function satzGiltDort({ land, plz }: { land: string; plz: string }, satz: BasisPoints, tag: string): boolean {
  const passend = euSteuersaetzeAm(land, tag).filter((s) => s.satz === satz);
  return passend.some((s) => !s.gebiet || s.gebiet === euGebiet(land, plz) || (steuerland(land) === "AT" && MIT_EIGENEM_SATZ.has(plz.trim())));
}

/** Beträge je Satz, brutto */
export function betraegeJeSatz(b: ShopBestellung): { satz: BasisPoints; brutto: Cents }[] {
  const saetze = [...new Set(belegt(b).map((p) => p.satz ?? 0))].sort((a, z) => z - a);
  return saetze.map((satz) => ({
    satz,
    brutto: belegt(b)
      .filter((p) => (p.satz ?? 0) === satz)
      .reduce((s, p) => s + p.brutto, 0),
  }));
}

/** Digital, wenn der Shop für jeden Artikel sagt, dass nichts verschickt wird; ohne Angabe gilt die Einstellung */
export function leistungVon(b: ShopBestellung, vorgabe: Steuerlage["leistung"]): Steuerlage["leistung"] | "gemischt" {
  const artikel = b.positionen.filter((p) => p.art === "artikel" && p.versand !== null);
  if (artikel.length === 0) return vorgabe;
  if (artikel.every((p) => p.versand)) return "ware";
  return artikel.some((p) => p.versand) ? "gemischt" : "digital";
}

/** Anschrift, die über die Steuer entscheidet: bei Digitalem die des Kunden, bei Ware die der Lieferung */
export const leistungsort = (b: ShopBestellung, leistung: ReturnType<typeof leistungVon>) =>
  leistung === "digital" ? b.rechnung : (b.lieferung ?? b.rechnung);

/** Was sich mit keiner Einordnung übernehmen lässt */
function hindernis(b: ShopBestellung): string | null {
  if (b.waehrung !== "EUR") return `Die Bestellung ist in ${b.waehrung} bezahlt. Schreib die Rechnung von Hand.`;
  const summe = b.positionen.reduce((s, p) => s + p.brutto, 0);
  if (summe !== b.brutto)
    return `Die Positionen ergeben ${formatEuro(summe)}, bezahlt sind ${formatEuro(b.brutto)}. Trinkgeld oder ein eingelöster Gutschein fehlt in den Angaben des Shops.`;
  if (b.mitGutschein > 0)
    return `${formatEuro(b.mitGutschein)} sind mit einem Gutschein oder Guthaben bezahlt. Schreib die Rechnung über den ganzen Betrag von Hand und verrechne den Teil mit dem früher verkauften Gutschein.`;
  if (b.positionen.some((p) => p.art === "gutschein"))
    return "Die Bestellung enthält einen Gutschein. Ob schon der Verkauf Steuer auslöst, hängt von der Art des Gutscheins ab (§ 3 Abs. 14 und 15 UStG).";
  const offen = belegt(b).find((p) => p.satz === null);
  return offen ? `Der Shop nennt für „${offen.bezeichnung}“ keinen eindeutigen Steuersatz.` : null;
}

function ohneSteuer(gebiet: Gebiet, ustId: string, leistung: "ware" | "digital"): Urteil {
  if (gebiet === "inland") return nein("Der Shop hat keine Umsatzsteuer berechnet. Prüf die Steuereinstellungen des Shops und schreib die Rechnung von Hand.");
  if (gebiet === "drittland")
    return leistung === "ware"
      ? ja("ausfuhr", null, "Prüf den Entwurf: Steuerfrei ist die Ausfuhr nur mit Nachweis (§ 6 Abs. 4 UStG).")
      : ja("drittland", null, "Prüf den Entwurf: Der Ort der Leistung muss außerhalb der EU liegen (§ 3a UStG).");
  if (!ustId) return nein("Der Shop hat einem Kunden in der EU ohne USt-IdNr. keine Umsatzsteuer berechnet.");
  return leistung === "ware"
    ? ja("ig_lieferung", null, "Prüf die USt-IdNr. und den Entwurf: Steuerfrei ist die Lieferung nur mit gültiger Nummer und Nachweis (§ 6a UStG).")
    : ja("reverse_charge", null, "Prüf die USt-IdNr. und den Entwurf: Der Kunde muss Unternehmer sein (§ 13b, § 3a Abs. 2 UStG).");
}

function mitSteuer(b: ShopBestellung, ort: { land: string; plz: string }, gebiet: Gebiet, leistung: "ware" | "digital", { zielland, tag }: Steuerlage): Urteil {
  const saetze = betraegeJeSatz(b).map((s) => s.satz);
  const deutsch = saetze.every((satz) => (TAX_RATES as readonly number[]).includes(satz));
  const fremd = () => nein(`Der Shop hat ${saetze.map(satzText).join(" und ")} Umsatzsteuer berechnet. Das passt nicht zu ${ort.land}.`);
  if (gebiet !== "eu") return deutsch ? ja("regulaer") : fremd();
  if (b.ustId) return deutsch ? ja("regulaer", angaben({ euConsumer: { isPrivateCustomer: false, supplyKind: null } })) : fremd();
  const land = steuerland(ort.land);
  const vomZielland = saetze.every((satz) => satzGiltDort(ort, satz, tag));
  if (zielland) {
    if (vomZielland) return ja(leistung === "ware" ? "oss_ware" : "oss_digital", angaben({ foreignPlace: { country: land, noForeignVat: false } }));
    return nein(
      `Am Tag der Leistung gilt die Steuer des Ziellands (One-Stop-Shop), der Shop hat ${saetze.map(satzText).join(" und ")} berechnet. Prüf die Steuersätze des Shops für ${ort.land}.`,
    );
  }
  if (deutsch) return ja("regulaer", angaben({ euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" } }));
  return vomZielland ? nein("Der Shop berechnet die Steuer des Ziellands. Trag zuerst den Wechsel unter Umsatzsteuer › One-Stop-Shop ein.") : fremd();
}

export function einordnen(b: ShopBestellung, lage: Steuerlage): Urteil {
  const problem = hindernis(b);
  if (problem) return nein(problem);
  const steuer = belegt(b).some((p) => p.steuer !== 0 || (p.satz ?? 0) !== 0);
  if (lage.kleinunternehmer)
    return steuer
      ? nein("Du bist Kleinunternehmer, der Shop hat aber Umsatzsteuer berechnet. Ausgewiesene Steuer schuldest du (§ 14c Abs. 2 UStG). Schalt sie im Shop ab.")
      : ja("kleinunternehmer");
  const leistung = leistungVon(b, lage.leistung);
  const ort = leistungsort(b, leistung);
  if (!ort.land) return nein("Der Shop nennt kein Land des Kunden. Bei Shopify braucht deine App dafür die Freigabe für Kundendaten.");
  const gebiet = gebietVon(ort);
  if (leistung === "gemischt" && gebiet !== "inland")
    return nein("Ware und Digitales in einer Bestellung ins Ausland folgen verschiedenen Regeln. Schreib die Rechnung von Hand.");
  const art = leistung === "gemischt" ? lage.leistung : leistung;
  if (!steuer) return ohneSteuer(gebiet, b.ustId, art);
  if (belegt(b).some((p) => p.satz === 0))
    return nein("Ein Teil der Bestellung ist ohne Umsatzsteuer berechnet. Prüf, warum, und schreib die Rechnung von Hand.");
  return mitSteuer(b, ort, gebiet, art, lage);
}
