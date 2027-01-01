import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { erlaubeAppFn, type getAppKarte } from "../../server/functions/openbuch-app.ts";
import { GeraeteListe } from "./GeraeteListe.tsx";
import { wasFehlt } from "./rechte-texte.ts";
import { StoreLinks } from "./StoreLinks.tsx";
import { appErhaeltlich, inAppOeffnen } from "./vertrag.ts";

type Daten = Awaited<ReturnType<typeof getAppKarte>>;

/**
 * „OpenBuch-App“ unter „Am Handy“: verbinden und die eigenen Geräte. Nicht erlaubt steht hier nur für den Inhaber etwas, und auch das
 * erst, wenn es die App zu laden gibt.
 */
export function AppKarte({ daten }: { daten: Daten }) {
  if (!daten.erlaubt && !(daten.darfErlauben && appErhaeltlich())) return null;
  return (
    <section className="card" aria-labelledby="openbuch-app-heading">
      <h2 id="openbuch-app-heading">OpenBuch-App</h2>
      {daten.erlaubt ? <Verbinden daten={daten} /> : <Erlauben />}
    </section>
  );
}

function Erlauben() {
  const router = useRouter();
  const erlauben = useServerFn(erlaubeAppFn);
  const { busy, notice, run } = useAction();
  return (
    <>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Belege fotografieren, Zahlen auf dem Startbildschirm, OpenBuch mit Gesicht oder Finger öffnen. Jede Person verbindet ihr Handy selbst und sieht darin
        nur, was ihr Zugang erlaubt.
      </p>
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await erlauben({ data: { erlaubt: true } });
              await router.invalidate();
            })
          }
        >
          OpenBuch-App erlauben
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </>
  );
}

function Verbinden({ daten: { adresse, qr, rechte, geraete } }: { daten: Daten }) {
  const fehlt = wasFehlt(rechte);
  return (
    <>
      <div className="nicht-in-der-app" style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 24 }}>
        {qr && (
          <div className="girocode-bild">
            <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`} width={176} height={176} alt={`QR-Code mit der Adresse ${adresse}`} />
          </div>
        )}
        <div className="stack" style={{ flex: "1 1 320px" }}>
          <StoreLinks />
          <p style={{ margin: 0 }}>Scanne in der App den Code oder gib dort die Adresse ein. Danach meldest du dich wie gewohnt an.</p>
          <span className="nur-handy">
            <a href={inAppOeffnen(adresse)} className="btn btn-primary">
              In der App öffnen
            </a>
          </span>
          <Adresse adresse={adresse} />
          {fehlt && <p className="small muted" style={{ margin: 0 }}>{`${fehlt} Rechte vergibt ein Inhaber.`}</p>}
        </div>
      </div>
      <h3 style={{ margin: "8px 0 0", fontSize: 16 }}>Deine Geräte</h3>
      {geraete.length > 0 ? (
        <GeraeteListe geraete={geraete} />
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Noch kein Gerät verbunden.
        </p>
      )}
    </>
  );
}

function Adresse({ adresse }: { adresse: string }) {
  const [kopiert, setKopiert] = useState(false);
  return (
    <div className="kurzbefehl-adresse">
      <Field label="Adresse für die App">
        {(control) => <input {...control} readOnly className="mono" value={adresse} onFocus={(event) => event.currentTarget.select()} />}
      </Field>
      <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(adresse).then(() => setKopiert(true))}>
        {kopiert ? "Kopiert" : "Kopieren"}
      </button>
    </div>
  );
}
