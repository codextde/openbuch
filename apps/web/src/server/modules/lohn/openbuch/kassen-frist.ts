import { db } from "../../../db/index.ts";
import { listKassen } from "../krankenkassen.ts";
import type { LohnlaufFrist } from "../lohnlauf-frist.ts";
import { beschaeftigteImMonat } from "../payroll.ts";

/**
 * Erinnerung an die Sätze der Krankenkassen für das neue Jahr, von Dezember bis März. Vor der ersten Abrechnung des Jahres
 * müssen sie stimmen (Gemeinsame Grundsätze nach § 98a Abs. 2 SGB IV, Nr. 6); erledigt, sobald jede Kasse Sätze mit Beginn im
 * neuen Jahr hat.
 */
export async function kassenFristen(heute: string): Promise<LohnlaufFrist[]> {
  const [jahr, monat] = heute.split("-").map(Number) as [number, number];
  if (monat > 3 && monat < 12) return [];
  const neu = monat === 12 ? jahr + 1 : jahr;
  const [kassen, personen] = await Promise.all([listKassen(), beschaeftigteImMonat(neu, 1, db)]);
  const benutzt = new Map(
    personen.filter((p) => p.art === "beschaeftigt" && p.krankenkasseBetriebsnummer).map((p) => [p.krankenkasseBetriebsnummer, p.krankenkasse]),
  );
  if (benutzt.size === 0) return [];
  const fest = new Set(kassen.filter((k) => k.saetze.some((s) => s.gueltigAb.startsWith(`${neu}-`))).map((k) => k.betriebsnummer));
  const offen = [...benutzt].filter(([nummer]) => !fest.has(nummer)).map(([, name]) => name);
  return [
    {
      id: `kassensaetze-${neu}`,
      datum: `${neu}-01-15`,
      titel: `Sätze der Krankenkassen für ${neu} übernehmen`,
      detail: offen.length > 0 ? offen.join(", ") : "Alle Krankenkassen haben Sätze für das Jahr",
      erledigt: offen.length === 0,
      link: "/lohn/krankenkassen",
    },
  ];
}
