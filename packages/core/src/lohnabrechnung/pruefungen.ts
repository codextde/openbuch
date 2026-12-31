import { type Cents, formatEuro } from "../money.ts";
import { renteOffen } from "../openbuch/lohn-versicherung.ts";
import { sozialversicherungJahr } from "../sozialversicherung/index.ts";
import { dienstwagenUngueltig } from "./dienstwagen.ts";
import { type LohnabrechnungEingabe, type LohnDienstwagen, type LohnStammdaten, regelmaessigesEntgelt } from "./typen.ts";

/* Was vor der Rechnung gegen eine Abrechnung spricht; je Prüfung der erste Grund als Satz, sonst null */

const ganzNichtNegativ = (n: number) => Number.isSafeInteger(n) && n >= 0;

/** Fälle, die Haben je Beschäftigungsart nicht rechnet; gibt die erste Beanstandung zurück. `wagen` ist der Dienstwagen des Monats */
export function nichtUnterstuetzt(e: LohnabrechnungEingabe, wagen: LohnDienstwagen | null): string | null {
  const s = e.stammdaten;
  const pruefungen: [boolean, string][] = [
    [s.art === "ggf" && s.kv.art === "privat" && s.kv.arbeitgeberzuschuss > 0, "einem Zuschuss zur Krankenversicherung für Gesellschafter-Geschäftsführer"],
    // Bei Gesellschaftern in der Regel eine verdeckte Gewinnausschüttung (§ 8 Abs. 3 Satz 2 KStG)
    [s.art === "ggf" && (e.posten ?? []).some((p) => p.zuschlag), "steuerfreien Zuschlägen für Gesellschafter-Geschäftsführer"],
    [s.art === "minijob" && (e.posten ?? []).some((p) => p.steuer === "pauschal30"), "einem Geschenk nach § 37b EStG im Minijob"],
    [s.art === "minijob" && wagen !== null, "einem Dienstwagen im Minijob"],
  ];
  const offen = pruefungen.find(([gilt]) => gilt)?.[1];
  if (offen) return `Die Abrechnung mit ${offen} ist nicht unterstützt.`;
  return s.art === "beschaeftigt" ? renteOffen(s.versicherung, e.geburtsdatum, e.jahr, e.monat) : null;
}

export function pruefeBetraege(s: LohnStammdaten, entgelt: Cents): string | null {
  const pruefungen: [boolean, string][] = [
    [ganzNichtNegativ(s.monatsgehalt) && s.monatsgehalt > 0, "Das Monatsgehalt muss ein positiver Betrag in Cent sein"],
    [ganzNichtNegativ(entgelt), "Das Entgelt des Monats muss ein positiver Betrag in Cent sein"],
    [
      s.kv.art === "gesetzlich" || (ganzNichtNegativ(s.kv.basisbeitrag) && ganzNichtNegativ(s.kv.arbeitgeberzuschuss)),
      "Die Beiträge zur privaten Versicherung müssen ganze Beträge in Cent sein",
    ],
  ];
  return pruefungen.find(([gilt]) => !gilt)?.[1] ?? (s.dienstwagen ? dienstwagenUngueltig(s.dienstwagen) : null);
}

/**
 * Ein Minijob ist es nur, wenn auch das regelmäßige Entgelt mit den vertraglichen Sonderzahlungen die Grenze nicht
 * übersteigt (§ 8 Abs. 1 Nr. 1 SGB IV); ein einzelner niedriger Monat ändert daran nichts.
 */
export function regelmaessigUeberMinijob({ jahr, stammdaten: s, regelmaessig }: LohnabrechnungEingabe): string | null {
  const grenze = sozialversicherungJahr(jahr)?.werte.geringfuegigkeitsgrenze;
  const entgelt = regelmaessigesEntgelt(s, regelmaessig);
  if (s.art !== "minijob" || s.kurzfristig || grenze === undefined || entgelt <= grenze) return null;
  return `Regelmäßig sind es${entgelt === s.monatsgehalt ? "" : regelmaessig ? " mit den wiederkehrenden Bezügen" : " mit den Sonderzahlungen"} ${formatEuro(entgelt)} im Monat, ein Minijob endet bei ${formatEuro(grenze)}. Ändere die Beschäftigungsart in „Sozialversicherungspflichtig beschäftigt“.`;
}
