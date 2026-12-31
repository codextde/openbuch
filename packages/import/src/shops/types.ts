import type { BasisPoints, Cents } from "@haben/core";

/*
 * Bestellung eines Webshops in der Form, mit der OpenBuch weiterarbeitet, gleich aus welchem Shop. Beträge sind brutto in Cent in
 * der Währung der Bestellung, nach allen Rabatten; die Steuer rechnet erst die Rechnung aus Brutto und Satz.
 */

export type ShopAnbieter = "woocommerce" | "shopify" | "shopware" | "epages";

export interface ShopPosition {
  id: string;
  art: "artikel" | "versand" | "gebuehr" | "gutschein";
  bezeichnung: string;
  artikelnummer: string;
  menge: number;
  brutto: Cents;
  steuer: Cents;
  /** null, wenn der Shop keinen einzelnen Satz nennt */
  satz: BasisPoints | null;
  /** Ob etwas verschickt wird; null, wenn der Shop es nicht sagt */
  versand: boolean | null;
}

export interface ShopAnschrift {
  name: string;
  firma: string;
  strasse: string;
  zusatz: string;
  plz: string;
  ort: string;
  land: string;
}

/** Ein Teil einer Erstattung je Steuersatz, brutto und positiv */
export interface ShopErstattungTeil {
  satz: BasisPoints;
  brutto: Cents;
}

export interface ShopErstattung {
  id: string;
  datum: string;
  brutto: Cents;
  grund: string;
  /** null, wenn der Shop nicht sagt, wofür erstattet wurde, und mehrere Sätze in Frage kommen */
  teile: ShopErstattungTeil[] | null;
  /** Steht nur als Gutschrift an der Bestellung, neben einer Rückzahlung über einen anderen Betrag: Der Shop sagt nicht, ob beide dasselbe Geld meinen */
  unklar?: true;
}

export interface ShopBestellung {
  id: string;
  nummer: string;
  waehrung: string;
  brutto: Cents;
  bestelltAm: string;
  /** Tag der Zahlung; null, solange nicht ganz bezahlt. Bleibt stehen, wenn die Bestellung danach storniert wird */
  bezahltAm: string | null;
  /** Tag, an dem alles verschickt oder die Bestellung abgeschlossen war */
  geliefertAm: string | null;
  storniert: boolean;
  test: boolean;
  zahlungsart: { id: string; name: string };
  /** Kennung der Zahlung beim Zahlungsdienst, soweit der Shop sie nennt */
  zahlungsreferenz: string;
  /** Davon mit Gutschein oder Shop-Guthaben bezahlt, soweit der Shop es nennt: Dieses Geld kam schon früher */
  mitGutschein: Cents;
  /** Einbehaltene Gebühr, soweit der Shop sie nennt */
  gebuehr: Cents;
  email: string;
  ustId: string;
  rechnung: ShopAnschrift;
  lieferung: ShopAnschrift | null;
  positionen: ShopPosition[];
  erstattungen: ShopErstattung[];
  /** Was im Shop geschehen ist, ohne dass er den Betrag nennt; steht als Hinweis am gebuchten Vorgang */
  hinweis?: string;
  /** Warum OpenBuch sie nicht übernehmen kann; damit steht sie unter „Zu klären“ */
  problem?: string;
  geaendertAm: string;
}

export interface ShopSeite {
  bestellungen: ShopBestellung[];
  /** Stand für den nächsten Abruf: Zeitpunkt der letzten Änderung auf dieser Seite */
  bis: string | null;
  weitere: boolean;
  /** Nur ePages: Abdruck je gelesener Bestellung. Wer ihn speichert, gibt ihn dem nächsten Client mit, und der holt nur, was anders ist */
  gesehen?: ReadonlyMap<string, string>;
}

export interface ShopKonto {
  name: string;
  waehrung: string;
  hinweise: string[];
}

export interface ShopClient {
  /** Prüft den Zugang und nennt den Shop */
  pruefen(): Promise<ShopKonto>;
  /** Eine Seite Bestellungen, die seit `seit` (ISO-Zeitpunkt) geändert wurden, älteste Änderung zuerst */
  seite(seit: string): Promise<ShopSeite>;
}
