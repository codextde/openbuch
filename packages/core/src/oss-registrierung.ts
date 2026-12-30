import { OSS_BEGINN } from "./eu-steuersaetze.ts";
import { addDays } from "./holidays.ts";
import { type OssEintrag, type OssQuartal, ossQuartalTage, ossQuartalVon, type OssWechsel, ossWechselAm } from "./oss.ts";

/*
 * Anmeldung zum One-Stop-Shop beim BZSt (§ 18j Abs. 1 UStG): Sie bestimmt, für welche Quartale eine Erklärung fällig ist, auch ohne
 * Umsätze, und seit 2027 auch die Steuer. Wer angemeldet ist, hat auf die Schwelle verzichtet: § 3f Satz 4 UStG, Art. 14 Nr. 5 und
 * Art. 35 Abs. 5 des Jahressteuergesetzes 2026, https://www.recht.bund.de/bgbl/1/2026/408/VO.html
 */
export const USTG_3F_AB = "2027-01-01";

/** `bis` ist der letzte Tag der Teilnahme, null = angemeldet */
export interface OssRegistrierung {
  von: string;
  bis: string | null;
}

export const ossRegistriertAm = (registrierungen: readonly OssRegistrierung[], tag: string): boolean =>
  registrierungen.some((r) => r.von <= tag && (r.bis === null || tag <= r.bis));

/** Angemeldet an mindestens einem Tag des Quartals: Dann ist eine Erklärung fällig, ohne Umsätze eine Nullmeldung */
export function ossTeilnahmeIm(registrierungen: readonly OssRegistrierung[], quartal: OssQuartal): boolean {
  const { von, bis } = ossQuartalTage(quartal);
  return registrierungen.some((r) => r.von <= bis && (r.bis === null || von <= r.bis));
}

/** Vorschrift zur Schwelle von 10.000 € am Tag der Leistung; `bindung` = zwei Kalenderjahre nach einem Verzicht */
export function ossSchwelleNorm(tag: string, teil?: "bindung"): string {
  if (tag >= USTG_3F_AB) return teil ? "§ 3f Satz 3 UStG" : "§ 3f UStG";
  return teil ? "§ 3a Abs. 5 Satz 5, § 3c Abs. 4 Satz 3 UStG" : "§ 3a Abs. 5 Satz 3, § 3c Abs. 4 Satz 1 UStG";
}

/** Ab wann welche Steuer gilt: die Einträge des Nutzers, seit 2027 dazu jede Zeit mit Anmeldung */
export function ossWirksam(eintraege: readonly OssEintrag[], registrierungen: readonly OssRegistrierung[]): OssWechsel[] {
  const grenzen = [
    ...eintraege.map((e) => e.ab),
    ...registrierungen.flatMap((r) => [r.von < USTG_3F_AB ? USTG_3F_AB : r.von, ...(r.bis ? [addDays(r.bis, 1)] : [])]),
  ];
  return [...new Set(grenzen)].sort().reduce<OssWechsel[]>((bisher, ab) => {
    const eintrag = ossWechselAm(eintraege, ab);
    const angemeldet = ab >= USTG_3F_AB && ossRegistriertAm(registrierungen, ab);
    const neu: Omit<OssWechsel, "ab"> =
      eintrag?.verfahren === "zielland"
        ? { verfahren: "zielland", grund: eintrag.grund }
        : angemeldet
          ? { verfahren: "zielland", grund: "registrierung" }
          : { verfahren: "inland", grund: null };
    const letzter = bisher.at(-1);
    const gleich = (letzter?.verfahren ?? "inland") === neu.verfahren && (letzter?.grund ?? null) === neu.grund;
    return gleich ? bisher : [...bisher, { ab, ...neu }];
  }, []);
}

/** Letzter Tag, um sich zum Beginn dieses Quartals abzumelden: 15 Tage liegen dazwischen (BZSt, „Abmeldung von der Sonderregelung“) */
export const ossAbmeldefrist = (quartalsbeginn: string): string => addDays(quartalsbeginn, -16);

/** Was gegen eine Anmeldung oder ihr Ende spricht; `andere` sind die übrigen Zeiträume */
export function ossRegistrierungProblem(andere: readonly OssRegistrierung[], { von, bis }: OssRegistrierung): string | null {
  if (von < OSS_BEGINN) return "Das Verfahren gibt es ab dem 1. Juli 2021.";
  if (bis !== null && bis < von) return "Das Ende liegt vor der Anmeldung.";
  if (bis !== null && ossQuartalTage(ossQuartalVon(bis)).bis !== bis) return "Die Teilnahme endet immer am letzten Tag eines Quartals.";
  return andere.some((r) => (bis === null || r.von <= bis) && (r.bis === null || von <= r.bis)) ? "Für diese Zeit ist schon eine Anmeldung eingetragen." : null;
}
