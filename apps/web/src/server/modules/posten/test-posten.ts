import type postgres from "postgres";
import { beforeAll, beforeEach } from "vitest";
import { leeren } from "../../test-db.ts";
import type { PostenEingabe } from "./index.ts";

/* Umgebung der Tests zu sonstigen Posten. Alle Daten sind erfunden */

export const actor = "test-user";
export const HEUTE = "2026-12-15";

interface Basis {
  sql: postgres.Sql;
}

export type Postenumgebung = Basis & { p: typeof import("./index.ts") };

export function postenumgebung<U extends Basis>(basis: U): U & Postenumgebung {
  const u = basis as U & Postenumgebung;
  beforeAll(async () => {
    u.p = await import("./index.ts");
  });
  beforeEach(async () => {
    await leeren(u.sql)`truncate openbuch_posten_dateien, openbuch_darlehen_auszahlungen, openbuch_belegzahlungen, openbuch_posten_bewegungen, openbuch_posten,
      loans, documents cascade`;
  });
  return u;
}

/** Legt einen Posten an und liefert seine id */
export async function neuerPosten(
  u: Postenumgebung,
  angaben: Partial<PostenEingabe> & Pick<PostenEingabe, "art">,
  uebernahme: Parameters<Postenumgebung["p"]["postenAnlegen"]>[2] = null,
): Promise<string> {
  const { id } = await u.p.postenAnlegen(
    actor,
    { id: crypto.randomUUID(), bezeichnung: "Testposten", partner: "Beispiel GmbH", beginn: "2026-01-01", ...angaben },
    uebernahme,
  );
  return id;
}

export const bestand = async (u: Postenumgebung, id: string): Promise<number> => (await u.p.postenDetail(id, HEUTE))!.bestand;
