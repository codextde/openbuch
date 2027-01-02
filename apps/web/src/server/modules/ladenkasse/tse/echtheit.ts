import { datumDeutsch } from "@haben/core";
import { today } from "../../../today.ts";
import { LadenkasseError } from "../fehler.ts";
import { ecdsaPasst, tseSeriennummer } from "../signatur/pruefen.ts";
import { AUSSTELLER } from "./aussteller.ts";
import type { TseStand } from "./schnittstelle.ts";
import { liesZertifikate, type Zertifikat, zertifikatZu } from "./zertifikat.ts";

/*
 * Ob eine TSE eine ist. Was sie über sich sagt, genügt nicht: Ihre Seriennummer ist der Hash ihres Schlüssels (BSI TR-03153),
 * ihr Zertifikat gehört zu diesem Schlüssel, und verkauft sie echt, hat ein bekannter Aussteller es unterschrieben. Dass sie
 * den Schlüssel auch besitzt, zeigt danach die Prüfsignatur (tse/pruefsignatur.ts). Keine Einstellung schaltet davon etwas ab.
 */

/** ecdsa-with-SHA256, -384 und -512 (RFC 5758) */
const HASH: Record<string, string> = { "2a8648ce3d040302": "sha256", "2a8648ce3d040303": "sha384", "2a8648ce3d040304": "sha512" };

const unterschriebenVon = (zertifikat: Zertifikat, aussteller: Zertifikat): boolean => {
  const hash = HASH[zertifikat.verfahren];
  return (
    hash !== undefined &&
    zertifikat.aussteller.equals(aussteller.inhaber) &&
    ecdsaPasst(aussteller.schluessel, zertifikat.unterschrieben, hash, zertifikat.signatur) === true
  );
};

/** Name des bekannten Ausstellers, der das Zertifikat zu diesem Schlüssel unterschrieben hat; sonst null */
export function ausstellerVon(zertifikat: string, schluessel: string): string | null {
  const eigenes = zertifikatZu(zertifikat, schluessel);
  const treffer =
    eigenes &&
    AUSSTELLER.find((a) => {
      const [stelle] = liesZertifikate(a.zertifikat);
      return stelle !== undefined && unterschriebenVon(eigenes, stelle);
    });
  return treffer?.name ?? null;
}

export function pruefeEchtheit(stand: TseStand, heute = today()): void {
  const zertifikat = zertifikatZu(stand.zertifikat, stand.schluessel);
  if (tseSeriennummer(stand.schluessel) !== stand.seriennummer.toLowerCase())
    throw new LadenkasseError("Die Seriennummer passt nicht zum Schlüssel der TSE. OpenBuch nimmt sie nicht.");
  if (!zertifikat) throw new LadenkasseError("Das Zertifikat gehört nicht zu dieser TSE. OpenBuch nimmt sie nicht.");
  if (!zertifikat.bis || zertifikat.bis < heute)
    throw new LadenkasseError(`Das Zertifikat dieser TSE ist abgelaufen${zertifikat.bis ? `, am ${datumDeutsch(zertifikat.bis)}` : ""}.`);
  if (stand.umgebung === "echt" && !ausstellerVon(stand.zertifikat, stand.schluessel))
    throw new LadenkasseError(
      "Den Aussteller dieses Zertifikats kennt OpenBuch nicht. Echt verkauft nur eine TSE, deren Zertifikat von der PKI einer zertifizierten TSE kommt.",
    );
}
