import { Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ohneNetz } from "./einstellung.ts";

/** Ablage und Versand lädt erst, wer Scans auf dem Gerät aufbewahrt */
const laden = () => Promise.all([import("./ablage.ts"), import("./senden.ts")]);

/** Schickt wartende Scans auch dann, wenn die App ohne den Scanner geöffnet wird; zu sehen ist davon nichts */
export function ScanVersand({ konto }: { konto: string }) {
  const router = useRouter();
  useEffect(() => {
    if (ohneNetz()?.konto !== konto) return;
    const los = async () => {
      if (document.visibilityState !== "visible") return;
      const [{ reiheAufDemGeraet }, { leereReihe }] = await laden();
      const { angekommen } = await leereReihe(reiheAufDemGeraet, { konto });
      if (angekommen.length > 0) await router.invalidate();
    };
    const versuche = () => void los().catch(() => {});
    versuche();
    addEventListener("online", versuche);
    document.addEventListener("visibilitychange", versuche);
    return () => {
      removeEventListener("online", versuche);
      document.removeEventListener("visibilitychange", versuche);
    };
  }, [konto, router]);
  return null;
}

/** Hinweis über der Belegliste, solange auf diesem Gerät Scans warten */
export function WartendeScans({ konto }: { konto: string }) {
  const [stand, setStand] = useState({ wartend: 0, abgelehnt: 0 });
  useEffect(() => {
    if (ohneNetz()?.konto !== konto) return;
    const ende = new AbortController();
    void laden()
      .then(async ([{ beiAenderung, reiheAufDemGeraet }]) => {
        const zaehle = async () => {
          const eigene = (await reiheAufDemGeraet.wartende()).filter((w) => w.konto === konto);
          if (!ende.signal.aborted) setStand({ wartend: eigene.length, abgelehnt: eigene.filter((w) => w.fehler).length });
        };
        if (ende.signal.aborted) return;
        ende.signal.addEventListener(
          "abort",
          beiAenderung(() => void zaehle().catch(() => {})),
        );
        await zaehle();
      })
      .catch(() => {});
    return () => ende.abort();
  }, [konto]);
  if (stand.wartend === 0) return null;
  return (
    <div className={`banner banner-aktion ${stand.abgelehnt > 0 ? "banner-warn" : "banner-info"}`} role="status">
      <span>
        {stand.abgelehnt > 0
          ? stand.abgelehnt === 1
            ? "Ein Scan auf diesem Gerät wurde nicht angenommen."
            : `${stand.abgelehnt} Scans auf diesem Gerät wurden nicht angenommen.`
          : stand.wartend === 1
            ? "Ein Scan wartet auf diesem Gerät auf das Hochladen."
            : `${stand.wartend} Scans warten auf diesem Gerät auf das Hochladen.`}
      </span>
      <Link className="btn btn-sm" to="/belege/scannen" search={{ liste: true }}>
        Ansehen
      </Link>
    </div>
  );
}
