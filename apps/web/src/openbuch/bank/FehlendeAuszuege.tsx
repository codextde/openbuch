import { kalenderjahr, periodLabel } from "@haben/core";

/** „2026-11“ als „November 2026“ */
export const monatText = (monat: string) => periodLabel({ year: kalenderjahr(`${monat}-01`), month: Number(monat.slice(5)) });

/** Monate, für die zwischen dem ersten Kontoauszug und dem letzten vollen Monat keiner da ist */
export function FehlendeAuszuege({ monate }: { monate: string[] }) {
  const namen = monate.slice(-6).map((m) => monatText(m));
  const weitere = monate.length - namen.length;
  return (
    <div className="banner banner-info" role="status">
      {monate.length === 1 ? "Ein Kontoauszug fehlt" : `${monate.length} Kontoauszüge fehlen`}: {weitere > 0 && `${weitere} ältere, `}
      {new Intl.ListFormat("de").format(namen)}. Lade sie als PDF hoch oder lass sie über FinTS holen (Einstellungen › Bank).
    </div>
  );
}
