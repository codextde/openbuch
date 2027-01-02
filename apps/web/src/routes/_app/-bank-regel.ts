import { DIRECT_BOOKINGS, formatEuro, type RegelArt, type RegelVorlage, regelTexte } from "@haben/core";
import type { getBankRegeln } from "../../server/functions/bank-abgleich.ts";

export type RegelDaten = Awaited<ReturnType<typeof getBankRegeln>>;
export type Regel = RegelDaten["regeln"][number];

/** Eine Regel im Formular; Beträge als Text, wie jemand sie tippt */
export interface RegelEntwurf
  extends Pick<
    Regel,
    | "name"
    | "aktiv"
    | "richtung"
    | "gegenpartei"
    | "zweck"
    | "bankAccountId"
    | "art"
    | "kategorie"
    | "steuersatz"
    | "ownAccountId"
    | "kost1Id"
    | "kost2Id"
    | "automatisch"
    | "vorlage"
  > {
  id?: string;
  von: string;
  bis: string;
}

const betragText = (cent: number | null) => (cent === null ? "" : formatEuro(cent).replace(/\s*€$/, ""));

export const leereRegel = (): RegelEntwurf => ({
  name: "",
  aktiv: true,
  richtung: "ausgang",
  gegenpartei: "",
  zweck: "",
  von: "",
  bis: "",
  bankAccountId: null,
  art: "kategorie",
  kategorie: null,
  steuersatz: null,
  ownAccountId: null,
  kost1Id: null,
  kost2Id: null,
  automatisch: false,
  vorlage: null,
});

export function regelAusUmsatz({ buchung, ...rest }: NonNullable<RegelDaten["vorgabe"]>): RegelEntwurf {
  return { ...leereRegel(), ...rest, ...(buchung && { ...buchung, ownAccountId: buchung.ownAccountId ?? null }) };
}

export function regelAusVorlage({ key, name, richtung, gegenpartei, zweck, art, kategorie }: RegelVorlage): RegelEntwurf {
  return { ...leereRegel(), name, richtung, gegenpartei, zweck, art, kategorie: kategorie ?? null, steuersatz: kategorie ? 0 : null, vorlage: key };
}

export const regelBearbeiten = ({
  betragVon,
  betragBis,
  konto: _konto,
  alteKostenstelle: _alt,
  createdAt: _angelegt,
  updatedAt: _geaendert,
  ...regel
}: Regel): RegelEntwurf => ({
  ...regel,
  von: betragText(betragVon),
  bis: betragText(betragBis),
});

/** Buchungsarten, die eine Regel je Richtung kennt */
export function regelArten(richtung: RegelEntwurf["richtung"], mitPrivat: boolean): { value: RegelArt; label: string }[] {
  const fest = richtung === "eingang" ? "zinsertrag" : "gebuehren";
  return [
    { value: "kategorie", label: richtung === "eingang" ? "Einnahme nach Kategorie" : "Ausgabe nach Kategorie" },
    { value: fest, label: DIRECT_BOOKINGS[fest] },
    ...(mitPrivat ? [{ value: "privat" as const, label: DIRECT_BOOKINGS.privat }] : []),
  ];
}

const oder = (feld: string) => {
  const texte = feld
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const gezeigt = texte.slice(0, 3).map((t) => `„${t}“`);
  return `${gezeigt.join(", ")}${texte.length > 3 ? ` und ${texte.length - 3} weitere` : ""}`;
};

/** Woran eine Regel Umsätze erkennt, in einem Satz */
export function merkmaleText(regel: Pick<Regel, "richtung" | "gegenpartei" | "zweck" | "betragVon" | "betragBis">, konto?: string): string {
  const { betragVon: von, betragBis: bis } = regel;
  return [
    regel.richtung === "eingang" ? "Eingang" : "Ausgang",
    regelTexte(regel.gegenpartei).length > 0 && `Name mit ${oder(regel.gegenpartei)}`,
    regelTexte(regel.zweck).length > 0 && `Zweck mit ${oder(regel.zweck)}`,
    von !== null && von === bis
      ? `genau ${formatEuro(von)}`
      : [von !== null && `ab ${formatEuro(von)}`, bis !== null && `bis ${formatEuro(bis)}`].filter(Boolean).join(" "),
    konto,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Wie eine Regel bucht: Kategorie mit Steuersatz oder die feste Buchungsart */
export function regelBuchungText(
  { art, kategorie, steuersatz, konto }: Pick<Regel, "art" | "kategorie" | "steuersatz" | "konto">,
  kategorien: RegelDaten["kategorien"],
): string {
  if (art !== "kategorie") return DIRECT_BOOKINGS[art];
  return [
    kategorien.find((k) => k.value === kategorie)?.label ?? kategorie,
    steuersatz ? `${steuersatz / 100} %` : null,
    konto && `${konto.account} ${konto.name}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
