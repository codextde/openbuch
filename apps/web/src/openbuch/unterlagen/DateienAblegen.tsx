import { UploadButton } from "../../components/UploadButton.tsx";
import { UNTERLAGE_DATEITYPEN } from "./dateitypen.ts";
import type { useAblage } from "./use-ablage.ts";

/** Knopf für eine oder mehrere Unterlagen ohne Formular; am Handy bietet er auch die Kamera an */
export function DateienAblegen({ ablage, children }: { ablage: ReturnType<typeof useAblage>; children: string }) {
  return (
    <UploadButton multiple accept={UNTERLAGE_DATEITYPEN} disabled={ablage.laeuft !== null} inputLabel="Unterlagen auswählen" onFiles={ablage.ablegen}>
      {ablage.laeuft ?? children}
    </UploadButton>
  );
}
