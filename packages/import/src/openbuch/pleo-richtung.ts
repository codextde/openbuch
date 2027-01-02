import { type Cents, formatEuro, germanDay } from "@haben/core";
import type { MovementKind } from "../importvertrag/types.ts";
import { normalizeText } from "../text.ts";
import {
  artSchluessel,
  AUSGELASSEN,
  dagegen,
  type Entscheidung,
  festeArt,
  type FrageGrund,
  fremdbetrag,
  gekuerzt,
  type KartenBuchung,
  type KartenWissen,
  LESARTEN,
  type Lesart,
  lesartBelegt,
  type Richtung,
  wirkung,
} from "./karten-lesart.ts";
import { loesbar, type OffeneProbe, offeneProbe, pruefeAntworten } from "./karten-probe.ts";
import type { PleoBuchung } from "./pleo.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Richtung der Buchungen von Pleo. Welches Vorzeichen `totalBillValue` trägt, sagt die Dokumentation nicht; es gilt aber für alle
 * Beträge. Deshalb bestätigt ein Mensch einmal die Lesart. Arten mit beschriebener Richtung und das Guthaben prüfen sie bei jedem Abruf.
 */

interface Art {
  kind: MovementKind;
  text: string;
  richtung: Richtung;
  /** Kommt Geld unter derselben Art zurück, heißt es so */
  zurueck?: { kind: MovementKind; text: string };
}

const KAUF: Art = { kind: "payment", text: "Kartenzahlung", richtung: -1, zurueck: { kind: "refund", text: "Kartenzahlung, erstattet" } };

/**
 * Buchungen, die das Guthaben bewegen, nach `family/subFamily` mit der Richtung, die ihre Beschreibung im Datenmodell nennt. Steht dort
 * keine (BILL_INVOICE_PAYMENT_RECEIVED), bleibt sie offen.
 */
const ARTEN: Record<string, Art> = {
  "CARD_PURCHASE/ATM": { ...KAUF, text: "Bargeldabhebung" },
  "CARD_PURCHASE/IN_STORE": KAUF,
  "CARD_PURCHASE/ONLINE": KAUF,
  "CASHBACK/": { kind: "adjustment", text: "Cashback von Pleo", richtung: 1 },
  "PLEO_INVOICE/PLEO_INVOICE": { kind: "payment", text: "Rechnung von Pleo", richtung: -1 },
  "PLEO_INVOICE/PLEO_INVOICE_REFUND": { kind: "refund", text: "Rechnung von Pleo, erstattet", richtung: 1 },
  "OVERDRAFT/FEE": { kind: "fee", text: "Überziehungsrahmen", richtung: -1 },
  "OVERDRAFT/INTEREST": { kind: "payment", text: "Zinsen für Überziehung", richtung: -1 },
  "REIMBURSEMENT/REIMBURSEMENT_TO_EMPLOYEE": { kind: "payment", text: "Auslagen erstattet", richtung: -1 },
  "REIMBURSEMENT/REIMBURSEMENT_TO_EMPLOYEE_REFUND": { kind: "refund", text: "Erstattete Auslagen zurückbekommen", richtung: 1 },
  "REIMBURSEMENT/REIMBURSEMENT_TO_COMPANY": { kind: "payment", text: "Rückzahlung an die Firma", richtung: 1 },
  "BILL_INVOICE_PAYMENT/": { kind: "payment", text: "Rechnung bezahlt", richtung: -1 },
  "BILL_INVOICE_PAYMENT/BILL_INVOICE_PAYMENT_RETURNED": { kind: "refund", text: "Rechnungszahlung zurückgekommen", richtung: 1 },
  "BILL_INVOICE_PAYMENT/BILL_INVOICE_PAYMENT_RECEIVED": { kind: "payment", text: "Rechnungszahlung", richtung: 0 },
  "WALLET/LOAD": { kind: "adjustment", text: "Aufladung vom Bankkonto", richtung: 1 },
  "WALLET/UNLOAD": { kind: "payout", text: "Auszahlung aufs Bankkonto", richtung: -1 },
  "WALLET/WITHDRAWAL": { kind: "payout", text: "Auszahlung aufs Bankkonto", richtung: -1 },
  "BALANCE_AMENDMENT/LOAD": { kind: "adjustment", text: "Korrektur durch Pleo", richtung: 1 },
  "BALANCE_AMENDMENT/UNLOAD": { kind: "adjustment", text: "Korrektur durch Pleo", richtung: -1 },
};
/** `null` als Unterart steht laut Datenmodell etwa an einer Rückbelastung; neue Unterarten soll man hinnehmen */
const KAUF_OHNE_UNTERART: Art = { ...KAUF, richtung: 0, zurueck: { kind: "chargeback", text: "Kartenzahlung, rückabgewickelt" } };

/** Ansprüche und Eingangsrechnungen: Bewegt wird das Guthaben erst mit ihrer Zahlung, die als eigene Buchung kommt */
const OHNE_GUTHABEN = ["BILL_INVOICE", "CREDIT_NOTE", "MILEAGE", "OUT_OF_POCKET", "PER_DIEM"];

/** Gehört die Buchung zum Guthaben, steht sie also als Umsatz im Konto? */
export const pleoImGuthaben = ({ family, status }: Pick<PleoBuchung, "family" | "status">) =>
  !OHNE_GUTHABEN.includes(family) && status !== "COMPLETED_EXTERNALLY";

export const pleoTag = ({ settledAt }: Pick<PleoBuchung, "settledAt">) => (settledAt ? germanDay(new Date(settledAt)) : null);

const schluessel = (b: PleoBuchung) => `${b.family}/${b.subFamily ?? ""}`;
const lesbar = (art: string) => gekuerzt(art.replace(/\/$/, ""), 80);

const artVon = (b: PleoBuchung): Art & { unbekannt?: true } =>
  ARTEN[schluessel(b)] ??
  (b.family === "CARD_PURCHASE"
    ? KAUF_OHNE_UNTERART
    : { kind: "adjustment", text: `Buchung der Art „${lesbar(schluessel(b))}“`, richtung: 0, unbekannt: true });

export interface PleoKarte extends KartenBuchung {
  buchung: PleoBuchung;
}

const benannt = (art: Art, betrag: Cents) => (betrag > 0 && art.zurueck ? art.zurueck : art);

/** Buchungen des Guthabens, jede einmal; eine über 0 bewegt nichts */
export function pleoKarten(buchungen: readonly PleoBuchung[]): PleoKarte[] {
  return [...new Map(buchungen.map((b) => [b.id, b])).values()].filter(pleoImGuthaben).flatMap((b): PleoKarte[] => {
    const [art, wert] = [artVon(b), b.totalBillValue ?? b.transactionValue];
    if (wert?.minors === 0) return [];
    const genannt = wert?.currency === "EUR" ? wert.minors : null;
    const original = b.transactionValue ? fremdbetrag(b.transactionValue.currency, b.transactionValue.minors) : "";
    const zusatz = [gekuerzt(b.note ?? "", 300), original].filter(Boolean);
    return [
      {
        ...{ buchung: b, id: b.id, tag: pleoTag(b), name: gekuerzt(normalizeText(b.merchant?.name ?? ""), 200), genannt },
        ...{ art: artSchluessel(schluessel(b), genannt ?? 1), richtung: art.richtung, umkehrbar: Boolean(art.zurueck), unbekannt: Boolean(art.unbekannt) },
        bezeichnung: art.text,
        als: (betrag) => ({ kind: benannt(art, betrag).kind, text: normalizeText([benannt(art, betrag).text, ...zusatz].join(" · ")) }),
      },
    ];
  });
}

export const pleoBewegung = ({ buchung: b, id, tag, name, als }: PleoKarte, betrag: Cents): PspBewegung => ({
  ...{ id, tag: tag!, zeit: b.settledAt!, betrag, gebuehr: 0, ...als(betrag) },
  ...(name ? { name } : {}),
  referenzen: { providerReference: id, eventCode: schluessel(b) },
});

export interface PleoLage extends KartenWissen {
  /** Bestätigte Lesart; null, solange niemand geantwortet hat */
  lesart: Lesart | null;
  /** Arten oder Guthaben haben die Lesart bewiesen: Eine einzelne unpassende Buchung stellt sie nicht mehr infrage */
  belegt: boolean;
  /** Zum ersten Mal geliefert, seit das Guthaben `unterschied` kleiner oder größer war */
  neu: ReadonlySet<string>;
  /** Was sich am Guthaben änderte; null, solange es nichts zu vergleichen gibt */
  unterschied: Cents | null;
  /** Gruppen wartender Buchungen, deren Wirkung auf das Guthaben feststeht */
  proben: readonly OffeneProbe[];
}

export interface PleoErgebnis {
  entscheidungen: Map<string, Entscheidung>;
  belegt: boolean;
  proben: OffeneProbe[];
  /** Was sich am Guthaben änderte, ohne dass die neuen Buchungen es ergeben */
  unerklaert: Cents;
  /** Es fehlt eine Buchung: Die gelesenen ergeben in keiner Richtung, was sich am Guthaben änderte */
  luecke: boolean;
  /** Gesetzt, wenn ein Mensch die Lesart bestätigen muss */
  frage: FrageGrund | null;
}

/** Ohne Vorzeichen belegen nur die beiden Enden etwas: Alle Buchungen mit offener Richtung gingen hinaus, oder alle kamen herein */
function ohneVorzeichen(liste: readonly KartenBuchung[], unterschied: Cents): Map<string, Cents> | null {
  const je = (richtung: 1 | -1) =>
    new Map(liste.map((b) => [b.id, festeArt(b) ? wirkung(b, "ohne") : b.genannt !== null && b.genannt >= 0 ? richtung * b.genannt : null]));
  const passend = ([-1, 1] as const).map(je).find((m) => summe([...m.values()]) === unterschied);
  return (passend as Map<string, Cents> | undefined) ?? null;
}

const summe = (werte: readonly (Cents | null)[]): Cents | null => (werte.includes(null) ? null : werte.reduce<Cents>((s, w) => s + w!, 0));

/** Die Probe am Guthaben: welche Lesarten den Unterschied auf den Cent ergeben, und was sie aus jeder neuen Buchung machen */
function probe(neue: readonly KartenBuchung[], lesart: Lesart | null, unterschied: Cents | null) {
  if (unterschied === null) return { passend: [], belegte: new Map<string, Cents>() };
  // Eine unbekannte Art bewegt das Guthaben vielleicht gar nicht
  const listen = [neue, neue.filter((b) => !b.unbekannt)];
  const liste = listen.find((l) => LESARTEN.some((x) => summe(l.map((b) => wirkung(b, x))) === unterschied)) ?? neue;
  if (lesart === "ohne") {
    const belegte = listen.map((l) => ohneVorzeichen(l, unterschied)).find((m) => m !== null);
    return { passend: belegte ? (["ohne"] as Lesart[]) : [], belegte: belegte ?? new Map<string, Cents>() };
  }
  const passend = LESARTEN.filter((l) => summe(liste.map((b) => wirkung(b, l))) === unterschied);
  const erste = passend[0];
  const einig = erste !== undefined && passend.every((l) => liste.every((b) => wirkung(b, l) === wirkung(b, erste)));
  const gilt = einig && (lesart === null || passend.includes(lesart));
  return { passend, belegte: new Map(gilt ? liste.map((b) => [b.id, wirkung(b, erste)!]) : []) };
}

/** Grund, die bestätigte Lesart noch einmal zu prüfen, solange nichts sie bewiesen hat */
function zweifel(neue: readonly KartenBuchung[], lesart: Lesart, passend: readonly Lesart[], unterschied: Cents | null): FrageGrund | null {
  if (neue.some((b) => b.genannt !== null && wirkung(b, lesart) === null && (festeArt(b) || b.genannt < 0)))
    return { anlass: "Neue Buchungen von Pleo passen nicht zur bestätigten Richtung.", nur: LESARTEN };
  if (lesart === "ohne" || unterschied === null || passend.includes(lesart) || !neue.some((b) => !festeArt(b) && b.genannt !== null)) return null;
  // Eine Erstattung ohne Vorzeichen sähe genauso aus
  if (passend.length > 0) return { anlass: "Das Guthaben bei Pleo hat sich andersherum verändert als die Umsätze.", nur: [...passend, "ohne"] };
  return { anlass: `Das Guthaben bei Pleo änderte sich um ${formatEuro(unterschied)}. Das ergeben die neuen Buchungen so nicht.`, nur: LESARTEN };
}

const fehlt = (b: KartenBuchung, betragFehlt: string): Entscheidung | null =>
  b.genannt === null || b.tag === null
    ? { ergebnis: "wartet", braucht: "hand", grund: b.genannt === null ? betragFehlt : "Pleo nennt für eine abgeschlossene Buchung keinen Tag." }
    : null;

/**
 * Entscheidet jede Buchung für sich: gebucht wird, was belegt ist, der Rest wartet mit seinem Grund. Die Reihenfolge ist die der
 * Belege: was schon im Konto steht, das Guthaben, die Antwort zu dieser Buchung oder Art, die beschriebene Art, die Lesart.
 */
export function pleoEntscheide(karten: readonly PleoKarte[], lage: PleoLage, einzelnOffen: ReadonlySet<string> = new Set()): PleoErgebnis {
  const { lesart, neu, unterschied } = lage;
  const neue = karten.filter((b) => neu.has(b.id));
  const offen = neue.some((b) => !festeArt(b));
  const { passend, belegte } = probe(neue, lesart, unterschied);
  const belegt =
    lesart !== null && (lage.belegt || lesartBelegt(karten, lesart) || (offen && passend.length === 1 && passend[0] === lesart && lesart !== "ohne"));
  const grund = lesart !== null && !belegt ? zweifel(neue, lesart, passend, unterschied) : null;
  const widerlegt = belegt && offen && passend.length > 0 && !passend.includes(lesart!);
  const artenEinig = LESARTEN.some((l) => dagegen(karten, l) === 0);

  const gebucht = (beleg: "art" | "guthaben" | "lesart" | "antwort", betrag: Cents): Entscheidung => ({ ergebnis: "gebucht", beleg, betrag, gebuehr: 0 });
  const wartet = (braucht: "lesart" | "art" | "einzeln", text: string): Entscheidung => ({ ergebnis: "wartet", braucht, grund: text });
  const nachAntwort = (b: KartenBuchung, antwort: Richtung): Entscheidung =>
    antwort === 0 ? { ergebnis: "ausgelassen", grund: AUSGELASSEN } : gebucht("antwort", antwort * Math.abs(b.genannt ?? 0));

  const nachArt = (b: PleoKarte): Entscheidung => {
    const betrag = lesart === null ? (artenEinig ? b.richtung * Math.abs(b.genannt!) : null) : wirkung(b, lesart);
    if (betrag !== null) return gebucht("art", betrag);
    if (lesart === null || grund) return wartet("lesart", "Die Richtung der Beträge ist noch nicht bestätigt.");
    return wartet("art", `„${b.bezeichnung}“ kommt hier ${b.genannt! < 0 ? "mit" : "ohne"} Minus. Das passt nicht zur bestätigten Richtung.`);
  };
  const offeneArt = (b: PleoKarte): Entscheidung => {
    if (lesart === null || (grund && !b.unbekannt)) return wartet("lesart", "Die Richtung der Beträge ist noch nicht bestätigt.");
    if (b.unbekannt) return wartet("art", `Pleo nennt die Art „${lesbar(schluessel(b.buchung))}“, die OpenBuch nicht kennt.`);
    if (!b.umkehrbar || b.richtung === 0) return wartet("art", `Pleo beschreibt bei „${b.bezeichnung}“ nicht, in welche Richtung das Geld geht.`);
    if (lesart === "ohne") return wartet("einzeln", "Ohne Vorzeichen sieht eine Erstattung aus wie ein Kauf.");
    if ((widerlegt && neu.has(b.id)) || einzelnOffen.has(b.id))
      return wartet("einzeln", "Das Guthaben bei Pleo hat sich andersherum verändert, als der Betrag sagt.");
    return gebucht("lesart", wirkung(b, lesart)!);
  };
  const entscheide = (b: PleoKarte): Entscheidung => {
    const [imKonto, einzeln, artAntwort] = [lage.uebernommen.get(b.id), lage.einzeln.get(b.id), lage.antworten[b.art]];
    if (imKonto !== undefined) return gebucht("lesart", b.genannt === null ? imKonto : Math.sign(imKonto) * Math.abs(b.genannt));
    if (einzeln?.richtung === 0 || (einzeln && b.genannt !== null && b.tag !== null)) return nachAntwort(b, einzeln.richtung);
    const waehrung = b.buchung.totalBillValue ?? b.buchung.transactionValue;
    const luecke = fehlt(b, `Pleo nennt für eine Buchung keinen Betrag in Euro${waehrung ? ` (${waehrung.currency.slice(0, 10)})` : ""}.`);
    if (luecke) return luecke;
    const amGuthaben = belegte.get(b.id);
    if (amGuthaben !== undefined && !festeArt(b)) return gebucht("guthaben", amGuthaben);
    if (artAntwort !== undefined) return nachAntwort(b, artAntwort);
    return festeArt(b) ? nachArt(b) : offeneArt(b);
  };

  const entscheidungen = new Map(karten.map((b) => [b.id, entscheide(b)]));
  const fragt = [...entscheidungen.values()].some((e) => e.ergebnis === "wartet" && e.braucht === "lesart");
  const nur: readonly Lesart[] = offen && passend.length > 0 ? [...passend, "ohne"] : LESARTEN;
  const nachId = new Map(karten.map((b) => [b.id, b]));
  const proben = lage.proben.map((p) => pruefeAntworten(p, nachId, entscheidungen, lage.uebernommen));
  for (const [id, e] of proben.flatMap((p) => p.entscheidungen)) entscheidungen.set(id, e);
  const neueProbe = unterschied === null ? null : offeneProbe(neue, entscheidungen, unterschied);
  const ergibt = summe(neue.map((b) => betragNach(entscheidungen.get(b.id)!)));
  const offenGeblieben = unterschied !== null && passend.length === 0;
  const ohneErklaerung = offenGeblieben && ergibt !== null ? unterschied - ergibt : 0;
  return {
    entscheidungen,
    belegt,
    // Solange die Frage offen ist, umfasst die neue Gruppe die vom vorigen Abruf
    proben: [...proben.flatMap((p) => (p.offen?.ids.some((id) => neu.has(id)) ? [] : (p.offen ?? []))), ...(neueProbe ? [neueProbe] : [])],
    unerklaert: proben.reduce((s, p) => s + p.unerklaert, ohneErklaerung),
    luecke: offenGeblieben && (neueProbe ? !loesbar(neueProbe, nachId) : ergibt !== null && ergibt !== unterschied),
    frage: fragt ? (grund ?? { anlass: "", nur }) : null,
  };
}

/** null, solange die Buchung wartet */
const betragNach = (e: Entscheidung): Cents | null => (e.ergebnis === "gebucht" ? e.betrag : e.ergebnis === "ausgelassen" ? 0 : null);
