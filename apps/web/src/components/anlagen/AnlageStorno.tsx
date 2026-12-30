import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { formatDate } from "../../lib/format.ts";
import type { useAction } from "../../lib/use-action.ts";
import { cancelAssetFn, reenterAssetFn, takeBackDepreciationFn } from "../../server/functions/anlagen.ts";
import type { getAssetDetail } from "../../server/functions/assets.ts";
import { Icon } from "../Icon.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../MoreActionsMenu.tsx";
import { StornoDialog } from "./StornoDialog.tsx";

type Run = ReturnType<typeof useAction>["run"];
type Abgegeben = Awaited<ReturnType<typeof getAssetDetail>>["abgegeben"];

/** `⋯` an der Anlage: Drucken, AfA des letzten Jahres zurücknehmen, stornieren */
export function AnlageMenu({
  asset,
  lastBooked,
  abgegeben,
  storniert,
  stornierbar,
  busy,
  run,
}: {
  asset: { id: string; name: string; documentId: string | null };
  /** Zuletzt gebuchtes Jahr; davor zurück geht es nur der Reihe nach */
  lastBooked: number | null;
  /** Für dieses Jahr schon abgegebene Erklärungen */
  abgegeben: Abgegeben;
  storniert: boolean;
  /** Sonst lässt sich die Anlage einfach löschen */
  stornierbar: boolean;
  busy: boolean;
  run: Run;
}) {
  const [dialog, setDialog] = useState<"storno" | "afa" | null>(null);
  const items: ActionMenuItem[] = [{ key: "karte", label: "Anlagenkarte als PDF", href: `/api/anlagen/karte.pdf?id=${asset.id}` }];
  if (!storniert) items.push({ key: "etikett", label: "Etikett mit QR-Code", href: `/api/anlagen/etiketten.pdf?id=${asset.id}` });
  if (!storniert && lastBooked !== null)
    items.push({ key: "afa", label: `AfA ${lastBooked} zurücknehmen`, trenner: true, disabled: busy, onSelect: () => setDialog("afa") });
  if (!storniert && stornierbar)
    items.push({ key: "storno", label: "Anlage stornieren", trenner: lastBooked === null, danger: true, disabled: busy, onSelect: () => setDialog("storno") });
  return (
    <>
      <MoreActionsMenu label="Aktionen für die Anlage" items={items} />
      {dialog === "storno" && <AnlageStornieren asset={asset} run={run} onClose={() => setDialog(null)} />}
      {dialog === "afa" && lastBooked !== null && (
        <AfaZuruecknehmen id={asset.id} year={lastBooked} abgegeben={abgegeben} run={run} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

/** Rückfrage „Anlage stornieren“: gleich neu erfassen oder nur stornieren */
function AnlageStornieren({ asset, run, onClose }: { asset: { id: string; name: string; documentId: string | null }; run: Run; onClose: () => void }) {
  const navigate = useNavigate();
  const router = useRouter();
  const cancel = useServerFn(cancelAssetFn);
  const stornieren = (reason: string, neu: boolean) =>
    void run(
      async () => {
        const { neueId } = await cancel({ data: { id: asset.id, reason, neu } });
        if (neueId) await navigate({ to: "/anlagen/$id", params: { id: neueId } });
        else await router.invalidate({ sync: true });
      },
      neu ? "Storniert und mit den alten Angaben neu erfasst. Berichtige sie und buche danach die AfA neu." : "Anlage storniert.",
    );
  return (
    <StornoDialog
      title={`${asset.name} stornieren?`}
      confirmLabel="Stornieren und neu erfassen"
      zweite={{ label: "Nur stornieren", onConfirm: (reason) => stornieren(reason, false) }}
      onConfirm={(reason) => stornieren(reason, true)}
      onClose={onClose}
    >
      <p>
        OpenBuch bucht alles zurück, was für die Anlage gebucht ist, jeweils an seinem Tag. Beim neuen Erfassen stehen die alten Angaben schon da, und du kannst
        etwa Nutzungsdauer und Abschreibung ändern.
      </p>
      {asset.documentId && <p>Der Beleg bleibt gebucht. War er selbst falsch, brich hier ab und storniere den Beleg; die Anlage geht dann mit.</p>}
      <p>Hast du für eines der Jahre schon eine Steuererklärung abgegeben, brauchst du sie danach berichtigt.</p>
    </StornoDialog>
  );
}

/** Rückfrage „AfA … zurücknehmen“ für das zuletzt gebuchte Jahr */
function AfaZuruecknehmen({ id, year, abgegeben, run, onClose }: { id: string; year: number; abgegeben: Abgegeben; run: Run; onClose: () => void }) {
  const router = useRouter();
  const takeBack = useServerFn(takeBackDepreciationFn);
  return (
    <StornoDialog
      title={`AfA ${year} zurücknehmen?`}
      confirmLabel="AfA zurücknehmen"
      onConfirm={(reason) =>
        void run(async () => {
          await takeBack({ data: { id, year, reason } });
          await router.invalidate({ sync: true });
        }, `AfA ${year} zurückgenommen. Das Jahr ist für diese Anlage wieder offen.`)
      }
      onClose={onClose}
    >
      <p>
        OpenBuch bucht AfA, Abgang und Privatnutzung der Anlage für {year} zurück. Danach kannst du etwa einen Abgang oder Sonder-AfA nachtragen und das Jahr
        neu buchen. Nutzungsdauer und Kosten bleiben fest; dafür gibt es „Anlage stornieren“.
      </p>
      {abgegeben?.erklaerung && (
        <p className="banner banner-warn">Für {year} ist schon eine Steuererklärung abgegeben. Danach stimmt sie nicht mehr und du musst sie berichtigen.</p>
      )}
      {abgegeben?.voranmeldung && (
        <p className="banner banner-warn">
          Die Umsatzsteuer auf die Privatnutzung steht schon in einer abgegebenen Voranmeldung. Auch sie musst du danach berichtigen.
        </p>
      )}
    </StornoDialog>
  );
}

/** Anstelle des Formulars an einer stornierten Anlage */
export function StornierteAnlage({
  id,
  storno,
  busy,
  run,
}: {
  id: string;
  storno: { reason: string; createdAt: Date; neueId: string | null };
  busy: boolean;
  run: Run;
}) {
  const navigate = useNavigate();
  const reenter = useServerFn(reenterAssetFn);
  return (
    <div className="banner banner-danger" role="status">
      <Icon name="alert" />
      <span>
        Storniert am {formatDate(storno.createdAt)}. Grund: {storno.reason}
      </span>
      {storno.neueId ? (
        <Link to="/anlagen/$id" params={{ id: storno.neueId }} className="btn">
          Zur neuen Anlage
        </Link>
      ) : (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const neu = await reenter({ data: id });
              await navigate({ to: "/anlagen/$id", params: { id: neu.id } });
            }, "Mit den alten Angaben neu erfasst.")
          }
        >
          Neu erfassen
        </button>
      )}
    </div>
  );
}
