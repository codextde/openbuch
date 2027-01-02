import { randomInt } from "node:crypto";
import { alsAdmin, bsiIdAus, type EpsonZugang, ladeInfo, umgebungAus } from "./epson.ts";
import { EpsonAbgelehntError, type EpsonGeraet, mitEpson } from "./epson-protokoll.ts";
import { TseError } from "./schnittstelle.ts";

/*
 * TSE im Drucker in Betrieb nehmen. Ihre PINs und ihre PUK stehen gespeichert, bevor sie gesetzt werden: Scheitert das,
 * verlangt Epson für den nächsten Versuch dieselben, sonst ist die TSE verloren.
 */

const ziffern = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");
export const neueEpsonPins = (): Required<EpsonZugang> => ({ puk: ziffern(6), adminPin: ziffern(5), timeAdminPin: ziffern(5) });

export interface EpsonFund {
  umgebung: "test" | "echt";
  bsiId: string;
  zertifikatBis: string | null;
  /** Ein anderes Programm hat sie schon in Betrieb genommen: Dann braucht OpenBuch deren PINs */
  inBetrieb: boolean;
}

/** Sieht nach, welche TSE im Drucker steckt; ändert nichts an ihr */
export const sucheEpson = (geraet: EpsonGeraet): Promise<EpsonFund> =>
  mitEpson(geraet, AbortSignal.timeout(20_000), async (rufe) => {
    const info = await ladeInfo(rufe);
    if (info.tseInitializationState === "DECOMMISSIONED") throw new TseError("Diese TSE ist stillgelegt und signiert nicht mehr.");
    return {
      umgebung: umgebungAus(info),
      bsiId: bsiIdAus(info.tseDescription),
      zertifikatBis: info.certificateExpirationDate.slice(0, 10) || null,
      inBetrieb: info.tseInitializationState === "INITIALIZED",
    };
  });

const SETUP_GRENZE = 120_000;

/** Richtet eine neue TSE ein oder prüft bei einer schon eingerichteten die Admin-PIN; noch einmal aufgerufen passiert nichts */
export const richteEpsonEin = (geraet: EpsonGeraet, { puk, adminPin, timeAdminPin }: EpsonZugang): Promise<void> =>
  mitEpson(geraet, AbortSignal.timeout(SETUP_GRENZE + 30_000), async (rufe) => {
    const { tseInitializationState: stand } = await ladeInfo(rufe);
    if (stand === "UNINITIALIZED") {
      if (!puk || !adminPin) throw new TseError("Diese TSE ist noch nicht in Betrieb, dafür legt OpenBuch eigene PINs fest. Verwirf sie und beginne von vorn.");
      const setze = (namePin: string) => rufe("SetUp", { puk, adminPIN: adminPin, [namePin]: timeAdminPin }, { grenze: SETUP_GRENZE });
      // Epsons Anleitung und Spezifikation schreiben den Namen verschieden; fehlt er dem Gerät, hat es noch nichts gesetzt
      await setze("timeAdminPIN").catch((error: unknown) => {
        if (!(error instanceof EpsonAbgelehntError) || error.code !== "JSON_ERROR_NOT_ENOUGH_CONTENTS") throw error;
        return setze("timeAdminPin");
      });
    }
    // Falsche PINs zeigen sich hier, mit einem Versuch von dreien, und nicht erst beim ersten Verkauf
    if (adminPin) await alsAdmin(rufe, adminPin, () => Promise.resolve());
  });
