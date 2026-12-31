import type { Frist } from "../finanzamt/index.ts";

export interface NaechsteFrist {
  name: string;
  /** JJJJ-MM-TT */
  tag: string;
}

/** Der Titel besteht bei diesen Arten nur aus der Abgabe und ihrem Zeitraum */
const titel = (frist: Frist) => frist.titel;

/** Eigene Tokens und Webhooks tragen im Titel den Namen, den der Nutzer ihnen gab */
const zugang = ({ id }: Frist) =>
  id.startsWith("token-") ? "API-Token läuft ab" : id.startsWith("webhook-") ? "Webhook pausiert" : "Freigabe für den Abruf der Umsätze erneuern";

/**
 * Wie eine Frist außerhalb der Instanz heißt (#4220). Ein fester Name, wo der Titel einen Dateinamen, eine Bank oder eine
 * Person nennen kann; null, wo sie dort nicht erscheint. Kündigungstage fehlen, weil der Name des Vertrags frei eingegeben ist
 * und sie neben Steuerfristen wie eine aussähen (#4050), wie in den nächsten Fristen für KI-Assistenten.
 */
const NAME: Record<Frist["art"], ((frist: Frist) => string) | null> = {
  ustva: titel,
  zm: titel,
  oss: titel,
  kapest: titel,
  lsta: titel,
  lstb: titel,
  erklaerung: titel,
  hinterlegung: titel,
  // Steht unter Fristen nur als Hinweis: Haben weiß nicht, ob sie festgesetzt oder schon bezahlt ist
  vorauszahlung: null,
  zertifikat: titel,
  einspruch: () => "Einspruch gegen einen Bescheid",
  sv: () => "Meldung zur Sozialversicherung",
  lohn: titel,
  zugang,
  einbehalt: () => "Sicherheitseinbehalt anfordern",
  freistellung: titel,
  vertrag: null,
};

/** Token und Webhook tragen einen vergangenen Tag, bis sich jemand kümmert, und stünden sonst so lange vor jeder Steuerfrist */
const nachrangig = ({ id }: Frist) => id.startsWith("token-") || id.startsWith("webhook-");

/**
 * Die früheste offene Frist, auch wenn ihr Tag schon vorbei ist, Token und Webhook nur ohne eine andere; `fristen` wie aus
 * listFristen nach Datum sortiert
 */
export function naechsteFrist(fristen: readonly Frist[]): NaechsteFrist | null {
  const offen = fristen.filter((frist) => NAME[frist.art] && frist.status === "offen");
  const frist = offen.find((f) => !nachrangig(f)) ?? offen[0];
  return frist ? { name: NAME[frist.art]!(frist), tag: frist.datum } : null;
}
