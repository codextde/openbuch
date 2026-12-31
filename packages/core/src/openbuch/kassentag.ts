import type { Cents } from "../money.ts";

/*
 * Erkennt, ob ein Kassenabschluss aus einer Datei schon im Kassenbuch steht. Der Server prüft damit vor dem Buchen, der
 * Browser zeigt dasselbe sofort, wenn sich der Name der Kasse ändert.
 */

export interface GebuchterTag {
  datum: string;
  zNummer: number | null;
  /** Name der Kasse im Kassenbuch; null bei einer Bareinnahme ohne Tageseinnahme */
  kasse: string | null;
  /** ID der Kasse aus dem Export, null bei von Hand eingetragenen Tagen */
  kassenId: string | null;
  umsatz: Cents;
}

export interface NeuerTag {
  datum: string;
  zNummer: number | null;
  kasse: string;
  /** ID der Kasse aus dem Export, leer in einer Tabelle ohne Spalte */
  kassenId: string;
  umsatz: Cents;
}

export type Tagesstand =
  | { art: "neu" | "da" }
  /** „konflikt“ sperrt den Tag, „warnung“ lässt ihn nur nach ausdrücklicher Wahl zu */
  | { art: "konflikt" | "warnung"; text: string };

const deutsch = (tag: string) => tag.split("-").reverse().join(".");
const euro = (cents: Cents) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;

/** Dieselbe Kasse ist es mit derselben ID oder demselben Namen; bekannte, aber verschiedene IDs sind verschiedene Kassen */
export function kassentagStand(tag: NeuerTag, gebuchte: readonly GebuchterTag[]): Tagesstand {
  const gleicheId = (g: GebuchterTag) => tag.kassenId !== "" && g.kassenId === tag.kassenId;
  const andereId = (g: GebuchterTag) => tag.kassenId !== "" && Boolean(g.kassenId) && g.kassenId !== tag.kassenId;
  const gleicherName = (g: GebuchterTag) => g.kasse !== null && g.kasse.toLowerCase() === tag.kasse.trim().toLowerCase();
  const dieselbe = gebuchte.filter((g) => gleicheId(g) || gleicherName(g));

  if (tag.zNummer === null) {
    if (dieselbe.some((g) => g.datum === tag.datum)) return { art: "da" };
  } else {
    const nummer = dieselbe.filter((g) => g.zNummer === tag.zNummer);
    const amTag = nummer.filter((g) => g.datum === tag.datum && !andereId(g));
    if (amTag.some((g) => gleicheId(g) || g.umsatz === tag.umsatz)) return { art: "da" };
    if (amTag[0])
      return {
        art: "konflikt",
        text: `Z ${tag.zNummer} steht schon mit ${euro(amTag[0].umsatz)} Umsatz im Kassenbuch. Ist es eine andere Kasse, gib ihr oben einen eigenen Namen.`,
      };
    const [erster] = nummer;
    if (erster && gleicheId(erster))
      return { art: "konflikt", text: `Z ${tag.zNummer} dieser Kasse steht schon am ${deutsch(erster.datum)} im Kassenbuch. Jede Nummer geht nur einmal.` };
    if (erster)
      return {
        art: "konflikt",
        text: `Z ${tag.zNummer} steht unter diesem Namen schon am ${deutsch(erster.datum)} im Kassenbuch. Ist es eine andere Kasse, gib ihr oben einen eigenen Namen.`,
      };
  }
  // Zwei Kassen mit eigener ID stören sich nicht. Bei gleichem Umsatz ist es eher derselbe Abschluss unter einer neuen ID.
  const [amTag] = gebuchte.filter((g) => g.datum === tag.datum && (!andereId(g) || g.umsatz === tag.umsatz));
  if (!amTag) return { art: "neu" };
  if (amTag.kasse === null)
    return { art: "warnung", text: "An diesem Tag steht schon eine Bareinnahme im Kassenbuch. Buch ihn nur, wenn sie nicht zu diesem Abschluss gehört." };
  const wo = [amTag.zNummer !== null && `Z ${amTag.zNummer}`, amTag.kasse].filter(Boolean).join(", ");
  return {
    art: "warnung",
    text: `An diesem Tag steht schon eine Tageseinnahme im Kassenbuch${wo && ` (${wo})`}. Buch ihn nur, wenn sie von einer anderen Kasse stammt.`,
  };
}
