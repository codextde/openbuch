import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { umsatzMit } from "../auswertungen/test-umsatz.ts";
import { createDocumentHandler } from "./documents.ts";
import type { ApiRequest } from "./http.ts";

/** `POST /belege` mit `bankTransactionReference`. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Beleg mit Referenz auf den Bankumsatz (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const hochladen = (nr: number, bankTransactionReference?: string) => {
    const datei = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 9, nr])], `beleg-${nr}.jpg`);
    return createDocumentHandler({ actor, baseUrl: "https://haben.example.de", body: { datei, bankTransactionReference } } as unknown as ApiRequest);
  };
  const gemerkt = () => u.sql<{ transaction_id: string }[]>`select transaction_id from openbuch_beleg_umsatz`;

  beforeEach(async () => {
    await u.sql`delete from documents where locked_at is null`;
  });

  it("merkt den Umsatz am Beleg und ordnet nichts zu", async () => {
    const id = await umsatzMit(u, { betrag: -4_590, name: "Papierhandel" });
    expect(await hochladen(1, id)).toMatchObject({ status: 201 });
    expect(await gemerkt()).toEqual([{ transaction_id: id }]);
    expect(await u.sql`select 1 from allocations`).toHaveLength(0);
  });

  it("ohne passende Abbuchung legt die API nichts ab", async () => {
    const eingang = await umsatzMit(u, { betrag: 4_590 });
    for (const referenz of ["GIBT-ES-NICHT", eingang]) expect(await hochladen(2, referenz)).toMatchObject({ status: 422 });
    expect(await u.sql`select 1 from documents`).toHaveLength(0);
  });

  it("ohne Referenz bleibt alles, wie es war", async () => {
    expect(await hochladen(3)).toMatchObject({ status: 201 });
    expect(await gemerkt()).toHaveLength(0);
  });
});
