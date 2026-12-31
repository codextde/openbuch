import { type RefObject, useCallback, useEffect, useState } from "react";

export type KameraStand = "startet" | "laeuft" | "abgelehnt" | "fehlt" | "unsicher";

/** Licht am Gerät; die Typen von TypeScript kennen `torch` nicht (W3C, „MediaStream Image Capture“) */
type MitLicht = { torch?: boolean };

function grund(fehler: unknown): KameraStand {
  return fehler instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(fehler.name) ? "abgelehnt" : "fehlt";
}

function beende(strom: MediaStream) {
  for (const spur of strom.getTracks()) spur.stop();
}

/** Die Rückkamera im Videoelement, solange `an` gilt. Nach dem Wechsel in eine andere App startet sie neu, iOS beendet sie dabei. */
export function useKamera(video: RefObject<HTMLVideoElement | null>, an: boolean) {
  const [stand, setStand] = useState<KameraStand>("startet");
  const [spur, setSpur] = useState<MediaStreamTrack | null>(null);
  const [licht, setLicht] = useState(false);
  const [versuch, setVersuch] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: ein neuer Versuch startet die Kamera noch einmal
  useEffect(() => {
    if (!an) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStand(window.isSecureContext ? "fehlt" : "unsicher");
      return;
    }
    const ende = new AbortController();
    setStand("startet");
    const strom = navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } } })
      .then(async (neu) => {
        const element = video.current;
        if (ende.signal.aborted || !element) return beende(neu);
        element.srcObject = neu;
        await element.play().catch(() => {});
        setSpur(neu.getVideoTracks()[0] ?? null);
        setStand("laeuft");
        return neu;
      })
      .catch((fehler: unknown) => {
        if (!ende.signal.aborted) setStand(grund(fehler));
      });
    return () => {
      ende.abort();
      void strom.then((neu) => neu && beende(neu));
      setSpur(null);
      setLicht(false);
    };
  }, [an, versuch, video]);

  useEffect(() => {
    if (!spur) return;
    const wiederDa = () => document.visibilityState === "visible" && spur.readyState === "ended" && setVersuch((v) => v + 1);
    spur.addEventListener("ended", wiederDa);
    document.addEventListener("visibilitychange", wiederDa);
    return () => {
      spur.removeEventListener("ended", wiederDa);
      document.removeEventListener("visibilitychange", wiederDa);
    };
  }, [spur]);

  const lichtSchalten = useCallback(async () => {
    if (!spur) return;
    const neu = !licht;
    await spur.applyConstraints({ advanced: [{ torch: neu } as MediaTrackConstraintSet] }).then(
      () => setLicht(neu),
      () => {},
    );
  }, [licht, spur]);

  const hatLicht = Boolean(spur && "getCapabilities" in spur && (spur.getCapabilities() as MitLicht).torch);
  return { stand, licht, hatLicht, lichtSchalten, nochmal: () => setVersuch((v) => v + 1) };
}
