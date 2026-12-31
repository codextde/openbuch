import {
  type ArbeitswegErgebnis,
  arbeitsweg,
  arbeitswegFehler,
  type ArbeitswegMonat,
  formatDecimal,
  formatEuro,
  parseEuro,
  volleKilometer,
  wegeKilometer,
} from "@haben/core";
import type { FieldErrors } from "../../lib/use-submit-check.ts";
import type { WegeZeile } from "../../server/modules/arbeitsweg/index.ts";

/* Eingaben der Seite „Wege zur Betriebsstätte“ als Text und was daraus wird */

export interface MonatForm {
  monat: number;
  km: string;
  tage: string;
}

/** Ein Eintrag je Monat, in dem das Fahrzeug zum Betrieb gehört */
export const monateForm = ({ monate, wege }: Pick<WegeZeile, "monate" | "wege">): MonatForm[] =>
  monate.map((monat) => {
    const weg = wege.find((w) => w.monat === monat);
    return { monat, km: weg ? String(weg.km) : "", tage: weg ? String(weg.tage) : "" };
  });

export const leseMonate = (form: readonly MonatForm[]): ArbeitswegMonat[] =>
  form.map(({ monat, km, tage }) => ({ monat, km: volleKilometer(km), tage: Number(tage) || 0 }));

export function monateFehler(jahr: number, form: readonly MonatForm[]): FieldErrors<string> {
  return Object.fromEntries(
    leseMonate(form).flatMap((m) => {
      const { km = null, tage = null } = arbeitswegFehler(jahr, m);
      return [
        [`km${m.monat}`, km],
        [`tage${m.monat}`, tage],
      ];
    }),
  );
}

const alsText = (monate: readonly ArbeitswegMonat[]) => JSON.stringify(monate.filter((m) => m.km > 0).map(({ monat, km, tage }) => [monat, km, tage]));

export const geaendert = (form: readonly MonatForm[], wege: readonly ArbeitswegMonat[]): boolean => alsText(leseMonate(form)) !== alsText(wege);

/** Kosten und Kilometer des Jahres im Dialog „Buchen“ */
export interface KostenForm {
  gesamtkosten: string;
  kmWege: string;
  kmGesamt: string;
}

export function kostenForm({ entnahme, fahrtenbuch, wege }: Pick<WegeZeile, "entnahme" | "fahrtenbuch" | "wege">): KostenForm {
  if (entnahme) return { gesamtkosten: "", kmWege: "", kmGesamt: "" };
  const kmWege = fahrtenbuch?.kmWege || wegeKilometer(wege);
  return {
    gesamtkosten: fahrtenbuch?.gesamtkosten ? formatDecimal(fahrtenbuch.gesamtkosten) : "",
    kmWege: kmWege > 0 ? String(kmWege) : "",
    kmGesamt: fahrtenbuch && fahrtenbuch.kmGesamt > 0 ? String(fahrtenbuch.kmGesamt) : "",
  };
}

const kilometer = (text: string) => Number(text.replace(/\D/g, ""));

export function kostenFehler(form: KostenForm, nachListenpreis: boolean): FieldErrors<keyof KostenForm> {
  const kosten = parseEuro(form.gesamtkosten);
  const leer = form.gesamtkosten.trim() === "";
  const zahl = leer || (kosten !== null && kosten >= 0) ? null : "Schreib den Betrag wie 6.200,00.";
  if (nachListenpreis) return { gesamtkosten: zahl, kmWege: null, kmGesamt: null };
  return {
    gesamtkosten: leer ? "Trag die Kosten des Jahres ein." : zahl,
    kmWege: kilometer(form.kmWege) > kilometer(form.kmGesamt) ? "Mehr als insgesamt gefahren." : null,
    kmGesamt: kilometer(form.kmGesamt) > 0 ? null : "Trag die Kilometer des Jahres ein.",
  };
}

/** Was gebucht würde; null, solange Kosten oder Kilometer fehlen */
export function wegeErgebnis(
  jahr: number,
  { entnahme, wege }: Pick<WegeZeile, "entnahme" | "wege">,
  form: KostenForm,
): { ergebnis: ArbeitswegErgebnis; gesamtkosten: number | null; km: { wege: number; gesamt: number } | null } | null {
  const gesamtkosten = parseEuro(form.gesamtkosten);
  if (entnahme) {
    const methode = { art: "listenpreis", entnahmeJeMonat: entnahme.jeMonat, entnahmeImJahr: entnahme.imJahr, gesamtkosten } as const;
    return { ergebnis: arbeitsweg(jahr, wege, methode), gesamtkosten, km: null };
  }
  const km = { wege: kilometer(form.kmWege), gesamt: kilometer(form.kmGesamt) };
  if (gesamtkosten === null || km.gesamt === 0) return null;
  return { ergebnis: arbeitsweg(jahr, wege, { art: "kosten", gesamtkosten, kmWege: km.wege, kmGesamt: km.gesamt }), gesamtkosten, km };
}

/** Beide Summen, wie sie in der Anlage EÜR stehen, und was davon den Gewinn erhöht */
export function ergebnisZeilen(e: Omit<ArbeitswegErgebnis, "pauschale">): { label: string; value: string; strong?: true }[] {
  return [
    { label: "Kosten der Wege, nicht abziehbar", value: formatEuro(-e.kosten) },
    { label: "Entfernungspauschale, abziehbar", value: formatEuro(e.abziehbar) },
    ...(e.entnahmeMinderung > 0 ? [{ label: "Entnahme für private Fahrten, Kostendeckelung", value: formatEuro(-e.entnahmeMinderung) }] : []),
    gewinnwirkung(e.nichtAbziehbar - e.entnahmeMinderung),
  ];
}

const gewinnwirkung = (mehr: number) =>
  ({ label: mehr < 0 ? "Dein Gewinn sinkt um" : "Dein Gewinn steigt um", value: formatEuro(Math.abs(mehr)), strong: true }) as const;
