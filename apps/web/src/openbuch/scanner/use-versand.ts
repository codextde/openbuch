import { useCallback, useEffect, useRef, useState } from "react";
import { beiAenderung, type Reihe, reiheAufDemGeraet, reiheImFenster, type Wartender } from "./ablage.ts";
import { type Besitzer, ohneNetz, type ScanFirma } from "./einstellung.ts";
import { type Bilanz, leereReihe, SYNC } from "./senden.ts";

/** Was in diesem Fenster schon angekommen ist, für die Liste nach dem Scannen */
export type Angekommen = Wartender & { beleg: string };

const NOCHMAL_MS = 20_000;

/** Bittet den Browser, die Reihe auch nach dem Schließen der App zu leeren (Background Sync, bisher Chromium) */
async function syncAnmelden() {
  const worker = (await navigator.serviceWorker?.getRegistration()) as
    | (ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } })
    | undefined;
  await worker?.sync?.register(SYNC);
}

/** Was an diesem Gerät noch wartet und nicht hierher gehört */
interface Andere {
  /** Scans anderer Zugänge, gleich in welcher Firma */
  zugaenge: number;
  /** Eigene Scans, die in andere Firmen gehören */
  firmen: { firma: ScanFirma; scans: number }[];
}

function zaehleAndere(auf: Wartender[], konto: string, nr: number): Andere {
  const eigene = auf.filter((w) => w.konto === konto && w.firma.nr !== nr);
  const nummern = [...new Set(eigene.map((w) => w.firma.nr))];
  return {
    zugaenge: auf.filter((w) => w.konto !== konto).length,
    firmen: nummern.map((nummer) => {
      const scans = eigene.filter((w) => w.firma.nr === nummer);
      return { firma: scans.at(-1)!.firma, scans: scans.length };
    }),
  };
}

/** Schickt fertige Belege von selbst: sofort, wenn das Netz zurück ist, beim Zurückkehren in die App und alle 20 Sekunden */
export function useVersand({ konto, firma: { nr } }: Besitzer, geraet: boolean) {
  const fenster = useRef<Reihe>(null);
  fenster.current ??= reiheImFenster();
  const [wartend, setWartend] = useState<Wartender[]>([]);
  const [andere, setAndere] = useState<Andere>({ zugaenge: 0, firmen: [] });
  const [angekommen, setAngekommen] = useState<Angekommen[]>([]);
  const [halt, setHalt] = useState<Bilanz["halt"]>();
  const [sendet, setSendet] = useState(false);
  const laeuft = useRef(false);
  const nochmal = useRef(false);

  const lade = useCallback(async () => {
    // Auch wo „Ohne Netz scannen“ aus ist: Hier kann etwas für eine andere Firma warten
    const auf = ohneNetz().length > 0 ? await reiheAufDemGeraet.wartende().catch(() => []) : [];
    setAndere(zaehleAndere(auf, konto, nr));
    setWartend([...auf.filter((w) => w.konto === konto && w.firma.nr === nr), ...(await fenster.current!.wartende())]);
  }, [konto, nr]);

  const versende = useCallback(
    async (auchAbgelehnte = false) => {
      if (laeuft.current) {
        nochmal.current = true;
        return;
      }
      laeuft.current = true;
      setSendet(true);
      try {
        do {
          nochmal.current = false;
          const gehalten: Bilanz["halt"][] = [];
          for (const reihe of geraet ? [reiheAufDemGeraet, fenster.current!] : [fenster.current!]) {
            const vorher = await reihe.wartende();
            const bilanz = await leereReihe(reihe, { konto, firma: nr, auchAbgelehnte });
            gehalten.push(bilanz.halt);
            const neu = bilanz.angekommen.flatMap(({ scan, beleg }) => vorher.filter((w) => w.id === scan).map((w) => ({ ...w, beleg })));
            if (neu.length > 0) setAngekommen((alt) => [...alt, ...neu]);
          }
          setHalt(gehalten.find(Boolean));
          await lade();
        } while (nochmal.current);
      } catch {
        // Der Speicher des Browsers antwortet gerade nicht; der nächste Anlauf kommt von selbst
      } finally {
        laeuft.current = false;
        setSendet(false);
      }
    },
    [geraet, konto, nr, lade],
  );

  useEffect(() => {
    void versende();
    return beiAenderung(() => void lade());
  }, [versende, lade]);

  const offen = wartend.some((w) => !w.fehler);
  useEffect(() => {
    if (!offen) return;
    const los = () => document.visibilityState === "visible" && void versende();
    const uhr = setInterval(los, NOCHMAL_MS);
    addEventListener("online", los);
    document.addEventListener("visibilitychange", los);
    return () => {
      clearInterval(uhr);
      removeEventListener("online", los);
      document.removeEventListener("visibilitychange", los);
    };
  }, [offen, versende]);

  async function einreihen(wartender: Wartender, datei: Uint8Array<ArrayBuffer>, beleg: string): Promise<{ aufDemGeraet: boolean }> {
    const aufDemGeraet =
      geraet &&
      (await reiheAufDemGeraet.ein(wartender, datei, beleg).then(
        () => true,
        () => false,
      ));
    if (aufDemGeraet) void syncAnmelden().catch(() => {});
    else await fenster.current!.ein(wartender, datei);
    await lade();
    void versende();
    return { aufDemGeraet };
  }

  /** Verschiebt, was nur im Fenster wartet, auf das Gerät; erst dann ist es im Fenster entbehrlich */
  async function aufsGeraet() {
    for (const wartender of await fenster.current!.wartende()) {
      const datei = await fenster.current!.datei(wartender.id);
      if (datei) await reiheAufDemGeraet.ein(wartender, datei);
      await fenster.current!.entferne(wartender.id);
    }
  }

  const reiheVon = async (id: string) => ((await fenster.current!.datei(id)) ? fenster.current! : reiheAufDemGeraet);
  return {
    wartend,
    andere,
    angekommen,
    halt,
    sendet,
    versende,
    einreihen,
    aufsGeraet,
    nurImFenster: async () => (await fenster.current!.wartende()).length > 0,
    datei: async (id: string) => (await reiheVon(id)).datei(id),
    loesche: async (id: string) => {
      await (await reiheVon(id)).entferne(id);
      await lade();
    },
  };
}
