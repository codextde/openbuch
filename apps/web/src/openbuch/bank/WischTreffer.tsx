import type { Detail } from "../../routes/_app/-bank-daten.ts";
import { BesterTreffer } from "../../routes/_app/-bank-zuordnung-teile.tsx";
import type { Zuordnung } from "../../routes/_app/-bank-zuordnung-zustand.ts";
import { useBedenkzeit, useWischen, type Wischziel } from "./wischen.ts";

const TEXTE: Record<Wischziel, { knopf: string; meldung: string }> = {
  zuordnen: { knopf: "Zuordnen", meldung: "Wird gleich zugeordnet." },
  ablehnen: { knopf: "Ablehnen", meldung: "Wird gleich abgelehnt." },
};

/** Der beste Treffer; am Handy nimmt ihn ein Wisch nach rechts an und einer nach links lehnt ihn ab. Die Knöpfe darunter bleiben */
export function WischTreffer({ z, best }: { z: Zuordnung; best: Detail["suggestions"][number] }) {
  const { tx, wahl, busy } = z;
  // Gebucht wird, was beim Wischen dastand: Wer danach etwas ändert, entscheidet neu
  const stand = JSON.stringify([wahl.amount, wahl.partnerNumber, z.reassignment, z.gebuehrWahl]);
  const [vorgemerkt, merkeVor] = useBedenkzeit(stand, busy, (ziel) =>
    ziel === "zuordnen"
      ? void z.submitAllocation()
      : void z.run(() => z.aufrufe.lehneVorschlagAbFn({ data: { transactionId: tx.id, art: "posten", ziel: best.item.id } })),
  );
  const { versatz, ziel, griffe } = useWischen(busy || vorgemerkt !== null, (gewischt) => {
    // Fehlt eine Angabe, steht die Meldung sofort am Feld, nicht erst nach der Bedenkzeit
    if (gewischt === "ablehnen" || z.check()) merkeVor(gewischt);
  });
  return (
    <>
      <div className={versatz === 0 ? "wisch" : "wisch wisch-laeuft"} {...griffe}>
        {versatz !== 0 && (
          <span className={`wisch-ziel ${versatz > 0 ? "wisch-zuordnen" : "wisch-ablehnen"}`} data-bereit={ziel !== null || undefined} aria-hidden="true">
            {TEXTE[versatz > 0 ? "zuordnen" : "ablehnen"].knopf}
          </span>
        )}
        <div className="wisch-karte" style={versatz === 0 ? undefined : { translate: `${versatz}px 0` }}>
          <BesterTreffer best={best} gegenpartei={tx.counterpartyName} />
        </div>
      </div>
      {vorgemerkt ? (
        <div className="beleg-dazu-offen" role="status">
          <span>{TEXTE[vorgemerkt].meldung}</span>
          <button type="button" className="btn btn-sm" onClick={() => merkeVor(null)}>
            Rückgängig
          </button>
        </div>
      ) : (
        <p className="small muted wisch-hinweis">Nach rechts wischen ordnet zu, nach links lehnt ab.</p>
      )}
    </>
  );
}
