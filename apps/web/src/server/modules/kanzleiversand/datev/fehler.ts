import { z } from "zod";
import type { Antwort } from "./protokoll.ts";

/* Was DATEV meldet, in eigenen Worten: was passiert ist und wer etwas tun muss. Die Hilfeseite von DATEV steht als Link dabei. */

/**
 * `anmeldung`: ohne neue Anmeldung geht nichts. `abgelehnt`: DATEV hat sicher nichts angenommen, ein zweiter Versuch hilft nicht.
 * `gebremst`: sicher nichts angenommen, später noch einmal. `gestoert`: offen, ob etwas ankam.
 */
export type Fehlerart = "anmeldung" | "abgelehnt" | "gebremst" | "gestoert";

export interface DatevFehler {
  art: Fehlerart;
  /** null = keine Antwort */
  status: number | null;
  /** Kennung von DATEV, sonst „HTTP <Status>“ */
  code: string;
  text: string;
  hilfe: string | null;
  /** So lange soll OpenBuch warten, in Sekunden */
  warten: number | null;
}

const ZU_GROSS = "Die Datei ist größer als 20 MB, mehr nimmt DATEV nicht an. OpenBuch verkleinert Belege nicht; gib ihn der Kanzlei auf anderem Weg.";
const FALSCHES_FORMAT = "DATEV nimmt dieses Dateiformat nicht an, oder die Datei ist etwas anderes, als ihre Endung sagt. Lade den Beleg als PDF neu hoch.";
const STOERUNG = "DATEV ist gerade gestört. OpenBuch versucht es später von selbst.";
const UNSER_FEHLER = "DATEV versteht die Anfrage von OpenBuch nicht. Lade das Protokoll unter Einstellungen › DATEV herunter und melde es uns.";
const KEIN_RECHT = "In DATEV fehlt dir das Recht für diesen Mandanten. Die Kanzlei gibt es frei.";
const VIRUS = "DATEV meldet einen Virus in der Datei. OpenBuch sendet sie nicht noch einmal. Prüfe den Beleg und lade ihn sauber neu hoch.";

const TEXTE: Record<string, string> = {
  DCO01005: UNSER_FEHLER,
  DCO01009: "Die Daten deines Rechnungsbuchs in DATEV passen nicht zusammen. Das kann nur die Kanzlei richten.",
  DCO01010: "Diesen Belegtyp gibt es in DATEV nicht mehr. Prüfe die Verbindung unter Einstellungen › DATEV und sende den Beleg noch einmal.",
  DCO01012: "Der Beleg liegt schon bei DATEV.",
  DCO01013: "Dein Zugang zu DATEV darf diesen Dienst nicht nutzen. Frag die Kanzlei, welches Anmeldemedium du brauchst.",
  DCO01015: FALSCHES_FORMAT,
  DCO01016: ZU_GROSS,
  DCO01019: "Für dich ist DATEV Belege online noch nicht angelegt. Das macht die Kanzlei.",
  DCO01020: STOERUNG,
  DCO01215: FALSCHES_FORMAT,
  DCO01216: ZU_GROSS,
  DCO01219: FALSCHES_FORMAT,
  DCO01243: VIRUS,
  DCO01245: "DATEV kann das PDF nicht lesen. Öffne es, drucke es als neues PDF und lade es am Beleg hoch.",
  DCO01253: "Dieselbe Datei liegt schon unter einer anderen Kennung bei DATEV. Die Kanzlei verknüpft sie dort von Hand mit der Buchung.",
  1008829: KEIN_RECHT,
  1008833: "DATEV findet in der Datei keine Buchungen, die es lesen kann, oder es sind zu viele.",
  1008834: "Die Angaben im Kopf des Stapels passen nicht zu DATEV, etwa Wirtschaftsjahr, Länge der Sachkonten oder Mandant.",
  1008836: VIRUS,
  1008837: "DATEV konnte den Stapel gerade nicht verarbeiten. Sende den Monat noch einmal.",
  1008838: KEIN_RECHT,
};

const JE_STATUS: Record<number, string> = {
  403: KEIN_RECHT,
  404: "DATEV kennt diese Berater- und Mandantennummer nicht. Prüfe beide mit der Kanzlei.",
  409: TEXTE.DCO01012!,
  413: "Die Datei ist DATEV zu groß.",
  415: FALSCHES_FORMAT,
  423: "DATEV hat den Bestand gerade gesperrt. OpenBuch versucht es später von selbst.",
  429: "DATEV bremst OpenBuch gerade, weil zu viele Anfragen kamen. Es geht von selbst weiter.",
};

/** Belegbilderservice: error, error_uri; übrige Schnittstellen: type mit der Nummer des Hilfedokuments (RFC 9457) */
const fehlerSchema = z.object({
  error: z.string().catch(""),
  error_uri: z.string().catch(""),
  type: z.string().catch(""),
  affected_elements: z.array(z.object({ name: z.string().catch(""), reason: z.string().catch("") })).catch([]),
});
export type Meldung = z.output<typeof fehlerSchema>;

/** Nur Seiten von DATEV: Die Adresse kommt aus einer Antwort und steht danach als Link auf der Seite */
export function hilfeseite(adresse: string): string | null {
  if (!URL.canParse(adresse)) return null;
  const { protocol, hostname, href } = new URL(adresse);
  return protocol === "https:" && (hostname === "datev.de" || hostname.endsWith(".datev.de")) ? href : null;
}

export const codeAus = ({ error, type }: Pick<Meldung, "error" | "type">): string => /DCO\d{5}/.exec(error)?.[0] ?? /\/(\d{6,8})$/.exec(type)?.[1] ?? "";

/** Die Felder nennt DATEV auf Englisch; sie stehen so da, damit Kanzlei und Support sie wiederfinden */
export const felderText = (elemente: Meldung["affected_elements"]): string => {
  const namen = [...new Set(elemente.map((e) => e.name.replace(/[^\p{L}\p{N} ._()/-]/gu, "").slice(0, 60)).filter(Boolean))].slice(0, 5);
  return namen.length > 0 ? ` DATEV nennt: ${namen.join(", ")}.` : "";
};

export const textZu = (code: string): string | undefined => TEXTE[code];

const wartezeit = (kopf: Headers): number | null => {
  const sekunden = Number(kopf.get("retry-after") ?? Number.NaN);
  return Number.isFinite(sekunden) && sekunden > 0 ? sekunden : null;
};

const art = (status: number): Fehlerart => (status === 423 || status === 429 ? "gebremst" : status >= 500 || status < 400 ? "gestoert" : "abgelehnt");

export function alsFehler({ status, kopf, text }: Antwort): DatevFehler {
  const meldung = ((): Meldung => {
    try {
      return fehlerSchema.parse(JSON.parse(text));
    } catch {
      return fehlerSchema.parse({});
    }
  })();
  const code = codeAus(meldung);
  const gestoert = art(status) === "gestoert";
  return {
    art: art(status),
    status,
    code: code || `HTTP ${status}`,
    text: (TEXTE[code] ?? JE_STATUS[status] ?? (gestoert ? STOERUNG : UNSER_FEHLER)) + felderText(meldung.affected_elements),
    hilfe: hilfeseite(meldung.error_uri) ?? hilfeseite(meldung.type),
    warten: wartezeit(kopf),
  };
}

export const ohneAntwort = (): DatevFehler => ({
  ...{ art: "gestoert", status: null, code: "Keine Antwort", hilfe: null, warten: null },
  text: "DATEV hat nicht geantwortet. OpenBuch versucht es später von selbst.",
});
