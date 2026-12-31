import type { AkteArt } from "./arten.ts";

/* Welche Unterlagen eine Person braucht (§ 8 Abs. 2 BVV, § 2 NachwG) */

export interface AktePerson {
  art: "ggf" | "minijob" | "beschaeftigt";
  personengruppe: string;
  /** Von der Rentenversicherung befreit (Minijob) */
  rvBefreit: boolean;
  /** Eltern zahlen weniger Pflegeversicherung und weisen das nach; null, solange es offen ist */
  elternteil: boolean | null;
  /** Kinder, die das digitale Verfahren schon bestätigt hat */
  kinderDigital: boolean;
  privatVersichert: boolean;
  staatsangehoerigkeit: string;
  /** Wirtschaftszweig mit Sofortmeldung */
  sofortmeldung: boolean;
  statusfeststellung: string;
}

export interface Unterlagenbedarf {
  art: AkteArt;
  grund: string;
}

/** Island, Liechtenstein, Norwegen und die Schweiz stehen EU-Bürgern gleich; „deutsch“ und „Deutschland“ zählen beide */
const EWR =
  /^(d|de|deu)$|deutsch|öster|belg|bulgar|dän|est(nisch|land)|finn|franz|frankreich|griech|irland|irisch|ital|kroat|lett|litau|luxemb|malt|niederl|holländ|poln|polen|portug|rumän|schwed|slowak|slowen|span|tschech|ungar|zypr|isländ|island|liechtenst|norweg|schweiz/i;

export function unterlagenBedarf(p: AktePerson): Unterlagenbedarf[] {
  const land = p.staatsangehoerigkeit.trim();
  const bedarf: [boolean, AkteArt, string][] = [
    [true, "arbeitsvertrag", "Kopie des Vertrags oder der Niederschrift nach dem Nachweisgesetz (§ 8 Abs. 2 Nr. 6 BVV)"],
    [p.art !== "ggf", "personalbogen", "Angaben der Person, aus denen Steuer und Beiträge folgen"],
    [p.art === "minijob", "weitere_jobs", "Erklärung, ob es weitere Beschäftigungen gibt (§ 8 Abs. 2 Nr. 7 BVV)"],
    [p.art === "minijob" && p.rvBefreit, "rv_befreiung", "Antrag mit Eingangsdatum (§ 8 Abs. 2 Nr. 4a BVV)"],
    [p.personengruppe === "110", "kv_nachweis", "Krankenversicherung bei kurzfristiger Beschäftigung (§ 8 Abs. 2 Nr. 7a BVV)"],
    [
      p.art === "beschaeftigt" && p.elternteil === true && !p.kinderDigital,
      "elternschaft",
      "Nachweis für den niedrigeren Beitrag zur Pflegeversicherung (§ 8 Abs. 2 Nr. 11 BVV)",
    ],
    // Werkstudenten und vorgeschriebenes Praktikum im Studium
    [["106", "190"].includes(p.personengruppe), "studium", "Für jedes Semester (§ 8 Abs. 2 Nr. 1 BVV)"],
    [p.art === "beschaeftigt" && p.privatVersichert, "pkv", "Beiträge und Bestätigung für den Zuschuss der Firma (§ 257 Abs. 2a SGB V)"],
    [land !== "" && !EWR.test(land), "aufenthalt", "Staatsangehörigkeit und Aufenthaltstitel außerhalb des EWR (§ 8 Abs. 2 Nr. 1 und 2 BVV)"],
    [p.sofortmeldung && p.art !== "ggf", "sofortmeldung", "In deinem Wirtschaftszweig Pflicht vor dem ersten Arbeitstag (§ 28a Abs. 4 SGB IV)"],
    [p.art === "ggf" || p.statusfeststellung !== "", "statusfeststellung", "Bescheid zur Versicherungspflicht (§ 8 Abs. 2 Nr. 8 und 9 BVV)"],
  ];
  return bedarf.filter(([noetig]) => noetig).map(([, art, grund]) => ({ art, grund }));
}
