import { formatDecimal, formatPercent, parseEuro, parsePercent, type TopfArt } from "@haben/core";
import type { TopfBericht, TopfEingabe } from "../../server/modules/liquiditaet/index.ts";

/* Formular eines Topfs ohne React: Vorgaben, Fehler und der Satz, der seine Regel beschreibt */

export type TopfZeile = TopfBericht["toepfe"][number];

export interface TopfFormular {
  id: string | null;
  name: string;
  art: TopfArt;
  /** Prozentsatz oder Betrag, wie getippt */
  wert: string;
  ziel: string;
  ab: string;
  kontoId: string;
  konten: string[];
  kontakte: string[];
  arten: string[];
  aktiv: boolean;
}

export const TOPF_ART_TEXT: Record<TopfArt, string> = {
  umsatzsteuer: "Enthaltene Umsatzsteuer",
  netto: "Prozent vom Netto",
  prozent: "Prozent vom ganzen Eingang",
  betrag: "Fester Betrag je Eingang",
};

export const LEERER_TOPF: TopfFormular = {
  ...{ id: null, name: "", art: "netto", wert: "", ziel: "", ab: "", kontoId: "", konten: [], kontakte: [], arten: [], aktiv: true },
};

/** Vorschläge auf der leeren Seite */
export const TOPF_VORLAGEN: { titel: string; text: string; topf: TopfFormular }[] = [
  { titel: "Umsatzsteuer", text: "genau die Steuer aus jeder bezahlten Rechnung", topf: { ...LEERER_TOPF, name: "Umsatzsteuer", art: "umsatzsteuer" } },
  {
    titel: "Steuern vom Gewinn",
    text: "25 % vom Netto, den Satz stellst du ein",
    topf: { ...LEERER_TOPF, name: "Steuern vom Gewinn", art: "netto", wert: "25" },
  },
  { titel: "Eigener Topf", text: "etwa für Urlaub, Weihnachtsgeld oder ein neues Gerät", topf: LEERER_TOPF },
];

const prozentual = (art: TopfArt) => art === "prozent" || art === "netto";

export function formularAus({ id, name, ziel, kontoId, regel }: TopfZeile): TopfFormular {
  const wert = regel.satz !== null ? formatPercent(regel.satz).replace(/\s*%$/, "") : regel.betrag !== null ? formatDecimal(regel.betrag) : "";
  const { art, konten, kontakte, arten, aktiv } = regel;
  return {
    id,
    name,
    art,
    wert,
    ziel: ziel === null ? "" : formatDecimal(ziel),
    ab: "",
    kontoId: kontoId ?? "",
    konten: [...konten],
    kontakte: [...kontakte],
    arten: [...arten],
    aktiv,
  };
}

export function topfFehler(f: TopfFormular) {
  const satz = parsePercent(f.wert);
  const betrag = parseEuro(f.wert);
  const ziel = f.ziel.trim() ? parseEuro(f.ziel) : 1;
  return {
    name: f.name.trim() ? null : "Gib dem Topf einen Namen.",
    wert: prozentual(f.art)
      ? satz === null || satz <= 0 || satz > 10_000
        ? "Gib einen Satz über 0 bis 100 % an."
        : null
      : f.art === "betrag" && (betrag === null || betrag <= 0)
        ? "Gib einen Betrag über 0 € an."
        : null,
    ziel: ziel === null || ziel <= 0 ? "Gib einen Betrag über 0 € an oder lass das Feld leer." : null,
  };
}

export function eingabeAus({ wert, ziel, ab, kontoId, ...rest }: TopfFormular): TopfEingabe {
  return {
    ...rest,
    satz: prozentual(rest.art) ? parsePercent(wert) : null,
    betrag: rest.art === "betrag" ? parseEuro(wert) : null,
    ziel: ziel.trim() ? parseEuro(ziel) : null,
    ab: ab || null,
    kontoId: kontoId || null,
  };
}

/** Die Regel in einem Satz, etwa „30 % vom Netto, nur Sparkasse“ */
export function regelText({ regel }: Pick<TopfZeile, "regel">, { konten, kontakte, arten }: Pick<TopfBericht, "konten" | "kontakte" | "arten">): string {
  const namen = <T>(ids: readonly string[], liste: readonly T[], id: (t: T) => string, name: (t: T) => string) =>
    ids.map((i) => liste.find((t) => id(t) === i)).flatMap((t) => (t ? [name(t)] : []));
  const nur = [
    ...namen(
      regel.arten,
      arten,
      (a) => a.key,
      (a) => a.label,
    ),
    ...namen(
      regel.konten,
      konten,
      (k) => k.id,
      (k) => k.name,
    ),
    ...namen(
      regel.kontakte,
      kontakte,
      (k) => k.id,
      (k) => k.name,
    ),
  ];
  const was =
    regel.art === "umsatzsteuer"
      ? "Umsatzsteuer aus jeder Einnahme"
      : regel.art === "betrag"
        ? `${formatDecimal(regel.betrag!)} € je Eingang`
        : `${formatPercent(regel.satz!)} ${regel.art === "netto" ? "vom Netto" : "vom Eingang"}`;
  return `${regel.aktiv ? "" : "Angehalten: "}${was}${nur.length > 0 ? `, nur ${nur.join(", ")}` : ""}`;
}
