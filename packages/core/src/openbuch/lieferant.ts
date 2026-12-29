import { digitsOf } from "../own-invoice/identifiers.ts";
import { compactIban } from "../sepa-text.ts";
import { normalizeUstId } from "../zm.ts";
import { aehnlicherName, namensschluessel } from "./dubletten.ts";

/*
 * Lieferant eines Belegs unter den Kontakten: Was auf dem Beleg steht, gegen das, was über den Kontakt bekannt ist. Ein
 * eindeutiger Treffer wird verknüpft, mehrere stehen zur Wahl; der Kontakt selbst ändert sich dabei nie.
 */

export type LieferantMerkmal = "ustId" | "iban" | "alias" | "steuernummer" | "name" | "aehnlich" | "domain" | "plz";

/** Für „Automatisch erkannt (USt-IdNr., PLZ)“ */
export const LIEFERANT_MERKMAL: Record<LieferantMerkmal, string> = {
  ustId: "USt-IdNr.",
  iban: "IBAN",
  alias: "früher gewählt",
  steuernummer: "Steuernummer",
  name: "Name",
  aehnlich: "ähnlicher Name",
  domain: "E-Mail-Domain",
  plz: "PLZ",
};

const PUNKTE: Record<LieferantMerkmal, number> = { ustId: 100, iban: 100, alias: 100, name: 70, steuernummer: 60, aehnlich: 40, domain: 30, plz: 30 };
/** Ab hier genügt es zum Verknüpfen, etwa USt-IdNr. allein oder ähnlicher Name und PLZ */
const VERKNUEPFEN = 70;
/** So weit muss der beste Treffer vor dem nächsten liegen, etwa bei Eheleuten mit einer gemeinsamen IBAN */
const VORSPRUNG = 40;
/** Ab hier steht der Kontakt wenigstens zur Wahl */
const ZUR_WAHL = 40;

export interface GelesenerLieferant {
  name: string;
  ustId?: string;
  steuernummer?: string;
  iban?: string;
  email?: string;
  plz?: string;
}

export interface LieferantKontakt {
  id: string;
  name: string;
  /** Schlüssel (`namensschluessel`) der Namen, unter denen der Kontakt schon von Hand gewählt wurde */
  aliase: readonly string[];
  ustId: string;
  steuernummer: string;
  ibans: readonly string[];
  emails: readonly string[];
  plz: readonly string[];
}

export interface LieferantTreffer {
  id: string;
  name: string;
  merkmale: LieferantMerkmal[];
}

/** Bei diesen Anbietern sagt die Domain nichts über die Firma */
const POSTFACHANBIETER = new Set(
  "gmail.com googlemail.com gmx.de gmx.net gmx.at gmx.ch web.de t-online.de magenta.de freenet.de arcor.de vodafone.de vodafonemail.de online.de outlook.com outlook.de hotmail.com hotmail.de live.com live.de msn.com yahoo.com yahoo.de icloud.com me.com mac.com aol.com posteo.de mailbox.org mail.de proton.me protonmail.com kabelmail.de unitybox.de bluewin.ch aon.at".split(
    " ",
  ),
);

const domain = (email: string) => {
  const teil = email.trim().toLowerCase().split("@")[1] ?? "";
  return POSTFACHANBIETER.has(teil) ? "" : teil;
};
const gleicheDomain = (a: string, b: string) => a !== "" && b !== "" && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));

function bewertet(gelesen: GelesenerLieferant, kontakt: LieferantKontakt): LieferantTreffer & { punkte: number } {
  const ustId = normalizeUstId(gelesen.ustId ?? "");
  const kontaktUstId = normalizeUstId(kontakt.ustId);
  const steuernummer = digitsOf(gelesen.steuernummer ?? "");
  const iban = compactIban(gelesen.iban ?? "");
  const schluessel = namensschluessel(gelesen.name);
  const vonHand = schluessel !== "" && kontakt.aliase.includes(schluessel);
  const gleicherName = schluessel !== "" && schluessel === namensschluessel(kontakt.name);
  const plz = (gelesen.plz ?? "").trim();
  const treffer: Record<LieferantMerkmal, boolean> = {
    ustId: ustId !== "" && ustId === kontaktUstId,
    iban: iban !== "" && kontakt.ibans.some((k) => compactIban(k) === iban),
    alias: vonHand && !gleicherName,
    steuernummer: steuernummer !== "" && steuernummer === digitsOf(kontakt.steuernummer),
    name: gleicherName,
    aehnlich: !gleicherName && !vonHand && aehnlicherName(gelesen.name, kontakt.name),
    domain: kontakt.emails.some((email) => gleicheDomain(domain(email), domain(gelesen.email ?? ""))),
    plz: plz !== "" && kontakt.plz.some((k) => k.trim() === plz),
  };
  const merkmale = (Object.keys(treffer) as LieferantMerkmal[]).filter((merkmal) => treffer[merkmal]);
  const punkte = merkmale.reduce((summe, merkmal) => summe + PUNKTE[merkmal], 0);
  // Zwei verschiedene USt-IdNrn.: höchstens zur Wahl, außer jemand hat den Kontakt für diesen Namen schon gewählt
  const widerspruch = ustId !== "" && kontaktUstId !== "" && ustId !== kontaktUstId && !vonHand;
  return { id: kontakt.id, name: kontakt.name, merkmale, punkte: widerspruch ? Math.min(punkte, ZUR_WAHL) : punkte };
}

/** Der eindeutige Treffer oder bis zu vier zur Wahl, die besten zuerst */
export function lieferantErkennen(
  gelesen: GelesenerLieferant,
  kontakte: readonly LieferantKontakt[],
): { treffer: LieferantTreffer | null; zurWahl: LieferantTreffer[] } {
  const liste = kontakte
    .map((kontakt) => bewertet(gelesen, kontakt))
    .filter(({ punkte }) => punkte >= ZUR_WAHL)
    .sort((a, b) => b.punkte - a.punkte || a.name.localeCompare(b.name, "de"));
  const [bester, naechster] = liste;
  const ohnePunkte = ({ id, name, merkmale }: (typeof liste)[number]): LieferantTreffer => ({ id, name, merkmale });
  const eindeutig = bester && bester.punkte >= VERKNUEPFEN && bester.punkte - (naechster?.punkte ?? 0) >= VORSPRUNG;
  return eindeutig ? { treffer: ohnePunkte(bester), zurWahl: [] } : { treffer: null, zurWahl: liste.slice(0, 4).map(ohnePunkte) };
}
