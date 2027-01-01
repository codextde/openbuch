import type { BankAnswer, FinTSClient, Message, Segment } from "lib-fints";
import { flickercode, flickercodeImText } from "../flickercode.ts";
import { fintsBankMeldung, fintsChallengeText, type FintsTanAnfrage, ohnePin } from "../sitzung.ts";
import { type Auftragsparameter, auftragsparameter, type Bankparameter, bankparameter, type FintsAuftragsart } from "./arten.ts";
import { auftragssegment, type FintsZahlung } from "./auftrag.ts";
import { type Auftragssegment, beenden, eroeffnen, hktan, senden, type Zahlungsdialog } from "./dialog.ts";
import { type Abgleich, type Abgleichsantwort, abgleichLesen, allesPasst } from "./namensabgleich.ts";
import { binaer, maskieren, type Rohsegment } from "./rohsegment.ts";
import { auftragsnummer, urteilen } from "./urteil.ts";

/*
 * Ablauf eines Zahlungsauftrags über FinTS: anmelden, Auftrag mit Namensabgleich einreichen, abweichende Namen bestätigen lassen,
 * freigeben (FinTS VOP V1.02, E.8.1). Nach jedem Schritt entscheidet die App, wie es weitergeht. Kein Schritt wiederholt eine
 * Nachricht: Bleibt eine Antwort aus, nachdem der Auftrag hinausging, heißt das Ergebnis „unklar“.
 */

export type FintsZahlungsschritt =
  | { art: "tan"; anfrage: FintsTanAnfrage; abgleich: Abgleich | null }
  /** Ein Name weicht ab; ausgeführt wird erst nach `zahlungBestaetigen` */
  | { art: "abgleich"; abgleich: Abgleich }
  | { art: "angenommen"; auftragsnummer: string | null; meldung: string; antworten: BankAnswer[]; abgleich: Abgleich | null }
  | { art: "abgelehnt"; meldung: string; codes: number[]; antworten: BankAnswer[] }
  | { art: "unklar"; meldung: string; antworten: BankAnswer[] };

export interface FintsZahlungssitzung {
  dialog: Zahlungsdialog;
  parameter: Bankparameter;
  /** Worauf sich die offene TAN-Anfrage bezieht */
  offen: { referenz: string; segment: string } | null;
  auftrag: { zahlung: FintsZahlung; segment: Rohsegment; abgleich: Abgleichsantwort | null; bestaetigenMitTan: boolean } | null;
}

export type FintsAnmeldung =
  | { art: "bereit"; sitzung: FintsZahlungssitzung }
  | { art: "tan"; sitzung: FintsZahlungssitzung; anfrage: FintsTanAnfrage }
  | { art: "abgelehnt"; meldung: string; codes: number[] };

type Hitan = Segment & { orderReference?: string; challenge?: string; challengeHhdUc?: string };

/** photoTAN und QR: zwei Byte Länge, MIME-Typ, zwei Byte Länge, Bild (HHD_UC, Matrixcode) */
function matrixbild(hhduc: string | undefined): string | undefined {
  if (!hhduc) return undefined;
  const bytes = Buffer.from(hhduc, "latin1");
  if (bytes.length < 4) return undefined;
  const typ = bytes.subarray(2, 2 + bytes.readUInt16BE(0)).toString("latin1");
  const anfang = 4 + bytes.readUInt16BE(0);
  const bild = bytes.subarray(anfang);
  return /^image\/[a-z.+-]+$/i.test(typ) && bild.length > 0 ? `data:${typ};base64,${bild.toString("base64")}` : undefined;
}

/** Merkt sich, worauf die Bank wartet, und übersetzt ihre Anfrage */
export function tanAnfrage(sitzung: FintsZahlungssitzung, antwort: Message, segment: string): FintsTanAnfrage {
  const hitan = antwort.findSegment<Hitan>("HITAN");
  const referenz = hitan?.orderReference ?? sitzung.offen?.referenz ?? "";
  sitzung.offen = { referenz, segment };
  const { code, text } = flickercodeImText(ohnePin(sitzung.dialog.client, hitan?.challenge ?? ""));
  return {
    referenz,
    text: fintsChallengeText(text) || "Bitte den Auftrag freigeben.",
    entkoppelt: (sitzung.dialog.client.config.selectedTanMethod?.isDecoupled ?? false) && [3955, 3956, 3957].some((c) => antwort.hasReturnCode(c)),
    bild: matrixbild(hitan?.challengeHhdUc),
    flicker: flickercode(hitan?.challengeHhdUc) ?? code ?? undefined,
  };
}

/** Rückmeldungen der Bank ohne die PIN: Sie stehen am Auftrag, und der lässt sich nicht mehr ändern */
const rueckmeldungen = ({ client }: Zahlungsdialog, antwort: Message): BankAnswer[] =>
  antwort.getBankAnswers().map((a) => ({ ...a, text: ohnePin(client, a.text) }));

export const ablehnung = (dialog: Zahlungsdialog, antwort: Message) => {
  const antworten = rueckmeldungen(dialog, antwort);
  return { art: "abgelehnt" as const, meldung: fintsBankMeldung(antworten), codes: antworten.map((a) => a.code), antworten };
};

function angemeldet(sitzung: FintsZahlungssitzung, antwort: Message): FintsAnmeldung {
  if (antwort.getHighestReturnCode() >= 9000) {
    sitzung.dialog.beendet = true;
    return ablehnung(sitzung.dialog, antwort);
  }
  sitzung.parameter = new Map([...sitzung.parameter, ...bankparameter([antwort])]);
  const wartet = [30, 3955, 3956, 3957].some((c) => antwort.hasReturnCode(c)) && antwort.findSegment("HITAN");
  if (wartet) return { art: "tan", sitzung, anfrage: tanAnfrage(sitzung, antwort, "HKIDN") };
  sitzung.offen = null;
  return { art: "bereit", sitzung };
}

/** Meldet sich an; dabei geht kein Auftrag hinaus. Scheitert der Austausch, wirft die Funktion */
export async function zahlungAnmelden(client: FinTSClient): Promise<FintsAnmeldung> {
  const { dialog, segmente } = eroeffnen(client);
  const sitzung: FintsZahlungssitzung = { dialog, parameter: new Map(), offen: null, auftrag: null };
  return angemeldet(sitzung, await senden(dialog, segmente));
}

export async function zahlungAnmeldenWeiter(sitzung: FintsZahlungssitzung, tan?: string): Promise<FintsAnmeldung> {
  return angemeldet(sitzung, await freigabeSenden(sitzung, tan));
}

/** Schickt die TAN (Prozess 2) oder fragt nach der Freigabe in der App (Prozess S) */
export function freigabeSenden({ dialog, offen }: FintsZahlungssitzung, tan: string | undefined, davor: Auftragssegment[] = []): Promise<Message> {
  if (!offen) throw new Error("Zu diesem Dialog wartet keine Freigabe");
  return senden(dialog, [...davor, hktan(dialog, tan ? "2" : "S", offen.segment, offen.referenz)], tan);
}

/** Was die Bank zu dieser Auftragsart sagt; null, wenn sie sie nicht anbietet */
export const zahlungsparameter = (s: FintsZahlungssitzung, art: FintsAuftragsart): Auftragsparameter | null =>
  auftragsparameter(s.dialog.client.config.bankingInformation, s.parameter, art);

/** Kennungen der Überweisungen im Auftrag; NOTPROVIDED ist keine */
const kennungen = ({ pain }: FintsZahlung) => [...pain.matchAll(/<EndToEndId>([^<]*)</g)].map((m) => m[1]!).filter((k) => k !== "NOTPROVIDED");
const bestaetigung = (id: string): Rohsegment => ({ id: "HKVPA", version: 1, text: binaer(id) });

/** Prüfauftrag HKVPP; bei einer Folgefrage mit Kennung und Aufsetzpunkt der Bank */
const pruefauftrag = (formate: readonly string[], weiter?: { pollingId: string | null; aufsetzpunkt: string }): Rohsegment => ({
  id: "HKVPP",
  version: 1,
  text: [formate.map(maskieren).join(":"), ...(weiter ? [weiter.pollingId ? binaer(weiter.pollingId) : "", "", maskieren(weiter.aufsetzpunkt)] : [])].join("+"),
});

/** So oft fragt OpenBuch nach, ob der Abgleich eines großen Sammlers fertig ist */
const NACHFRAGEN = 60;
const warten = (sekunden: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.min(Math.max(sekunden, 1), 9) * 1000));

/** Holt den Rest eines Abgleichs, den die Bank in Teilen liefert (3040 mit Aufsetzpunkt); der letzte Teil trägt die VOP-ID */
async function abgleichVollstaendig(dialog: Zahlungsdialog, erste: Message, formate: readonly string[], anzahl: number): Promise<Abgleichsantwort | null> {
  // let: Der Abgleich wächst mit jeder Teillieferung
  let abgleich = abgleichLesen(erste, anzahl);
  // let: die zuletzt gelesene Antwort nennt den nächsten Aufsetzpunkt
  let antwort = erste;
  // let: Zähler, damit eine Bank ohne Ende nicht endlos fragt
  for (let i = 0; i < NACHFRAGEN && abgleich && !abgleich.vopId; i++) {
    const aufsetzpunkt = antwort.getBankAnswers().find((a) => a.code === 3040)?.params?.[0];
    if (!aufsetzpunkt) return abgleich;
    await warten(abgleich.warten);
    antwort = await senden(dialog, [pruefauftrag(formate, { pollingId: abgleich.pollingId, aufsetzpunkt })]);
    if (antwort.getHighestReturnCode() >= 9000) return null;
    const teil = abgleichLesen(antwort, anzahl);
    if (!teil) return abgleich;
    // Ein Teil nennt nur, was neu entschieden ist; ein späteres Ergebnis gilt vor dem früheren
    abgleich = {
      ...teil,
      geprueft: teil.geprueft || abgleich.geprueft,
      pollingId: teil.pollingId ?? abgleich.pollingId,
      hinweis: teil.hinweis ?? abgleich.hinweis,
      zeilen: { ...abgleich.zeilen, ...teil.zeilen },
    };
  }
  return abgleich;
}

/** Kennung eines Netzfehlers wie ECONNRESET; der Text dahinter gilt Entwicklern */
const fehlercode = (error: unknown): string => {
  const code = /\b(E[A-Z]{4,}|[45]\d\d)\b/.exec(error instanceof Error ? error.message : String(error))?.[1];
  return code ? ` (${code})` : "";
};

const UNKLAR = "Die Bank hat nicht eindeutig geantwortet. Ob sie den Auftrag ausführt, steht erst in deinen Umsätzen.";

/** Übersetzt die Antwort auf eine Nachricht mit Auftrag oder Freigabe */
function schritt(sitzung: FintsZahlungssitzung, antwort: Message, urteil: Exclude<ReturnType<typeof urteilen>, "abgleich">): FintsZahlungsschritt {
  const antworten = rueckmeldungen(sitzung.dialog, antwort);
  const abgleich = sitzung.auftrag?.abgleich ?? null;
  if (urteil === "tan") return { art: "tan", anfrage: tanAnfrage(sitzung, antwort, sitzung.auftrag!.segment.id), abgleich };
  sitzung.offen = null;
  if (urteil === "unklar")
    return { art: "unklar", meldung: antworten.some((a) => a.code >= 3000) ? `${UNKLAR} ${fintsBankMeldung(antworten)}` : UNKLAR, antworten };
  if (urteil === "abgelehnt") return ablehnung(sitzung.dialog, antwort);
  return {
    art: "angenommen",
    auftragsnummer: auftragsnummer(antwort),
    meldung: antworten.some((a) => a.code >= 3000 && a.code !== 3076) ? fintsBankMeldung(antworten.filter((a) => a.code !== 3076)) : "",
    antworten,
    abgleich,
  };
}

/** Der Austausch scheiterte, nachdem der Auftrag hinausging: niemand weiß, ob die Bank ihn hat */
const ohneAntwort = (error: unknown): FintsZahlungsschritt => ({
  art: "unklar",
  meldung: `Die Bank hat nicht geantwortet${fehlercode(error)}. Ob sie den Auftrag hat, steht erst in deinen Umsätzen.`,
  antworten: [],
});

/** Reicht den Auftrag ein, mit Namensabgleich, wenn die Bank ihn dafür verlangt. Ab hier gilt jeder Ausfall als „unklar“ */
export async function zahlungEinreichen(sitzung: FintsZahlungssitzung, zahlung: FintsZahlung): Promise<FintsZahlungsschritt> {
  if (sitzung.auftrag) throw new Error("In diesem Dialog ist schon ein Auftrag unterwegs");
  const p = zahlungsparameter(sitzung, zahlung.art);
  if (!p) return { art: "abgelehnt", meldung: "Diese Art von Auftrag nimmt die Bank für das Konto nicht an.", codes: [], antworten: [] };
  const segment = auftragssegment(p, zahlung);
  sitzung.auftrag = { zahlung, segment, abgleich: null, bestaetigenMitTan: false };
  const verzicht = zahlung.ohneAbgleich && zahlung.anzahl > 1 && p.abgleich.verzicht;
  const davor: Rohsegment[] = verzicht ? [{ id: "HKVOO", version: 1, text: "" }] : p.abgleich.pflicht ? [pruefauftrag(p.abgleich.formate)] : [];
  try {
    const antwort = await senden(sitzung.dialog, [...davor, segment, hktan(sitzung.dialog, "4", segment.id)]);
    const urteil = urteilen(antwort, davor.length > 0 ? { abgleichSegment: 3 } : {});
    const abgleich = davor.length > 0 ? await abgleichVollstaendig(sitzung.dialog, antwort, p.abgleich.formate, zahlung.anzahl) : null;
    sitzung.auftrag.abgleich = abgleich;
    if (urteil !== "abgleich") {
      // Ohne 3091 erwartet die Bank die Bestätigung des Ergebnisses zusammen mit der TAN
      sitzung.auftrag.bestaetigenMitTan = abgleich?.vopId != null && !antwort.hasReturnCode(3091);
      return schritt(sitzung, antwort, urteil);
    }
    if (!abgleich?.vopId)
      return { ...ablehnung(sitzung.dialog, antwort), meldung: "Die Bank konnte den Namen des Empfängers nicht abgleichen. Versuche es später noch einmal." };
    // Den Verzicht hat die Person schon erklärt; einem Namen, von dem die Bank ausdrücklich sagt, dass er passt, muss sie nicht zustimmen
    return verzicht || allesPasst(abgleich, kennungen(zahlung)) ? await zahlungBestaetigen(sitzung) : { art: "abgleich", abgleich };
  } catch (error) {
    return ohneAntwort(error);
  }
}

/** Bestätigt das Ergebnis des Abgleichs (HKVPA) und reicht denselben Auftrag noch einmal ein; der erste ist entwertet (3945) */
export async function zahlungBestaetigen(sitzung: FintsZahlungssitzung): Promise<FintsZahlungsschritt> {
  const { auftrag, dialog } = sitzung;
  if (!auftrag?.abgleich?.vopId) throw new Error("Zu diesem Auftrag gibt es kein Ergebnis des Namensabgleichs");
  try {
    const antwort = await senden(dialog, [bestaetigung(auftrag.abgleich.vopId), auftrag.segment, hktan(dialog, "4", auftrag.segment.id)]);
    const urteil = urteilen(antwort, { abgleichSegment: 3 });
    // Nach der Bestätigung verlangt keine Bank eine zweite; käme sie doch, ist der Auftrag wieder entwertet
    return urteil === "abgleich" ? ablehnung(sitzung.dialog, antwort) : schritt(sitzung, antwort, urteil);
  } catch (error) {
    return ohneAntwort(error);
  }
}

/** Gibt den Auftrag mit TAN frei oder fragt, ob er in der App freigegeben ist */
export async function zahlungFreigeben(sitzung: FintsZahlungssitzung, tan?: string): Promise<FintsZahlungsschritt> {
  const { auftrag } = sitzung;
  if (!auftrag) throw new Error("In diesem Dialog ist kein Auftrag unterwegs");
  const davor = auftrag.bestaetigenMitTan && auftrag.abgleich?.vopId ? [bestaetigung(auftrag.abgleich.vopId)] : [];
  auftrag.bestaetigenMitTan = false;
  try {
    const antwort = await freigabeSenden(sitzung, tan, davor);
    const urteil = urteilen(antwort, { ...(davor.length > 0 ? { abgleichSegment: 3 } : {}), status: !tan });
    return urteil === "abgleich" ? ablehnung(sitzung.dialog, antwort) : schritt(sitzung, antwort, urteil);
  } catch (error) {
    return ohneAntwort(error);
  }
}

export const zahlungBeenden = (sitzung: FintsZahlungssitzung): Promise<void> => beenden(sitzung.dialog);
