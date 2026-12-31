import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { removeWebshop, syncWebshop } from "../../server/functions/webshops.ts";
import { ShopFormular } from "./ShopFormular.tsx";
import { belegartName, type Webshop, type WebshopDaten } from "./texte.ts";

const zahl = (anzahl: number, einzahl: string, mehrzahl: string) => `${anzahl.toLocaleString("de-DE")} ${anzahl === 1 ? einzahl : mehrzahl}`;

function Stand({ shop }: { shop: Webshop }) {
  if (!shop.verbunden) return <Status tone="neutral">Getrennt</Status>;
  if (shop.letzterFehler) return <Status tone="warn">Abgleich fehlgeschlagen</Status>;
  return (
    <Status tone="ok" inline detail={shop.letzterAbruf ? `abgeglichen ${formatDateTime(shop.letzterAbruf)}` : "noch nicht abgeglichen"}>
      Verbunden
    </Status>
  );
}

function Angaben({ shop }: { shop: Webshop }) {
  return (
    <dl className="facts" style={{ maxWidth: 560 }}>
      <dt>Stand</dt>
      <dd>
        <Stand shop={shop} />
      </dd>
      <dt>Adresse</dt>
      <dd style={{ overflowWrap: "anywhere" }}>{shop.adresse.replace(/^https:\/\//, "")}</dd>
      <dt>Belege</dt>
      <dd>
        {belegartName(shop.belegart)}, ab {formatDate(shop.ab)}
      </dd>
      <dt>Übernommen</dt>
      <dd>
        {zahl(shop.gebucht, "Vorgang", "Vorgänge")}
        {shop.offen > 0 && `, ${zahl(shop.offen, "wartet", "warten")}`}
      </dd>
      {shop.verbunden && (
        <>
          <dt>Verrechnungskonto</dt>
          <dd>
            {shop.konto ? (
              <Link to="/bank" search={{ konto: shop.konto.id }}>
                {shop.konto.name}
              </Link>
            ) : (
              "Zahlungen werden nicht abgerufen"
            )}
          </dd>
        </>
      )}
    </dl>
  );
}

/** Ein Shop: sein Stand, abgleichen, ändern und trennen */
export function ShopKarte({ daten, shop, onHinweise }: { daten: WebshopDaten; shop: Webshop; onHinweise: (hinweise: string[]) => void }) {
  const router = useRouter();
  const abgleichen = useServerFn(syncWebshop);
  const trennen = useServerFn(removeWebshop);
  const { busy, notice, run } = useAction();
  const [bearbeiten, setBearbeiten] = useState(false);
  const [weg, setWeg] = useState(false);
  const id = `shop-${shop.id}`;

  const jetzt = () =>
    run(async () => {
      try {
        const { fehler } = await abgleichen({ data: { id: shop.id } });
        if (fehler.length > 0) throw new Error(fehler.join(" "));
      } finally {
        await router.invalidate();
      }
    }, "Abgeglichen.");

  return (
    <section className="card" aria-labelledby={id}>
      <h2 id={id}>{shop.name}</h2>
      {shop.verbunden && shop.letzterFehler && (
        <div className="banner banner-warn" role="status">
          <span>{shop.letzterFehler}</span>
        </div>
      )}
      {shop.konto?.fehler && (
        <div className="banner banner-warn" role="status">
          <span>Die Zahlungen ließen sich nicht abrufen: {shop.konto.fehler}</span>
        </div>
      )}
      <Angaben shop={shop} />
      <NoticeBanner notice={notice} />
      <div className="actions">
        {shop.verbunden && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setWeg(true)}>
            Trennen
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => setBearbeiten(true)}>
          {shop.verbunden ? "Bearbeiten" : "Wieder verbinden"}
        </button>
        {shop.verbunden && (
          <button type="button" className="btn" disabled={busy} onClick={() => void jetzt()}>
            {busy ? "Gleiche ab …" : "Jetzt abgleichen"}
          </button>
        )}
      </div>
      <FormDialog open={bearbeiten} title={shop.verbunden ? `${shop.name} bearbeiten` : `${shop.name} wieder verbinden`} onClose={() => setBearbeiten(false)}>
        <ShopFormular
          daten={daten}
          shop={shop}
          onFertig={(hinweise) => {
            setBearbeiten(false);
            if (hinweise) onHinweise(hinweise);
          }}
        />
      </FormDialog>
      <ConfirmDialog
        open={weg}
        title={`${shop.name} trennen?`}
        confirmLabel="Trennen"
        danger
        onClose={() => setWeg(false)}
        onConfirm={() =>
          void run(async () => {
            await trennen({ data: { id: shop.id } });
            await router.invalidate();
          })
        }
      >
        <p>
          OpenBuch löscht den Zugang und holt keine Bestellungen und Zahlungen mehr. Belege und Umsätze bleiben. Verbindest du den Shop wieder, kommt nichts
          doppelt.
        </p>
      </ConfirmDialog>
    </section>
  );
}
