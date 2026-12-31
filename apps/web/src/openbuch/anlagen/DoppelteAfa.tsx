import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Icon } from "../../components/Icon.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { jahrText } from "../../lib/jahre.ts";
import { useAction } from "../../lib/use-action.ts";
import { reverseDoubleDepreciationFn } from "../../server/functions/anlagen.ts";
import type { getAssets } from "../../server/functions/assets.ts";
import { useRecht } from "../rechte/use-recht.tsx";

type Fund = Awaited<ReturnType<typeof getAssets>>["doppelt"][number];

/** Monatliche AfA, die nach einem Wechsel des Kontenrahmens mehrfach gebucht ist, mit dem Storno je Anlage und Jahr */
export function DoppelteAfa({ funde, wj }: { funde: Fund[]; wj: Parameters<typeof jahrText>[1] }) {
  const router = useRouter();
  const stornieren = useServerFn(reverseDoubleDepreciationFn);
  const { busy, notice, run } = useAction();
  const darf = useRecht("anlagen");
  const [offen, setOffen] = useState<Fund | null>(null);
  const storno = ({ id, jahr }: Fund) =>
    void run(async () => {
      await stornieren({ data: { id, jahr } });
      await router.invalidate({ sync: true });
    }, "Storniert. Die Buchungen und ihre Gegenbuchungen stehen im Journal.");
  return (
    <>
      <NoticeBanner notice={notice} />
      {funde.map((f) => (
        <div key={`${f.id}-${f.jahr}`} className="banner banner-warn" role="status">
          <Icon name="alert" />
          <span>
            Die monatliche AfA {jahrText(f.jahr, wj)} von{" "}
            <Link to="/anlagen/$id" params={{ id: f.id }}>
              {f.name}
            </Link>{" "}
            steht mehrfach im Journal: {f.anzahl === 1 ? "eine Buchung" : `${f.anzahl} Buchungen`} über {formatEuro(f.betrag)} doppelt.
            {f.gesperrt && " Das Jahr nimmt keine Buchung mehr an. Klär die Berichtigung mit deiner Steuerberatung."}
          </span>
          {darf && !f.gesperrt && (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setOffen(f)}>
              Stornieren
            </button>
          )}
        </div>
      ))}
      {offen && (
        <ConfirmDialog
          open
          danger
          title={`Doppelte AfA ${jahrText(offen.jahr, wj)} stornieren?`}
          confirmLabel="Stornieren"
          facts={[
            { label: "Anlage", value: offen.name },
            { label: "Doppelt gebucht", value: formatEuro(offen.betrag), strong: true },
          ]}
          onConfirm={() => storno(offen)}
          onClose={() => setOffen(null)}
        >
          <p>
            OpenBuch storniert die monatliche AfA des Jahres mit Gegenbuchungen am selben Tag. Jeder Monat steht danach einmal im Journal, oder die AfA des
            Jahres, wenn sie schon gebucht ist. Hat ein späterer Monat den Überschuss schon ausgeglichen, wird auch er richtiggestellt.
          </p>
          {offen.erklaert && <p>Die Erklärung für {jahrText(offen.jahr, wj)} ist schon abgegeben. Prüf danach, ob du sie berichtigen musst.</p>}
        </ConfirmDialog>
      )}
    </>
  );
}
