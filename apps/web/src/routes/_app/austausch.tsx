import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { type Frage, Faden, Textformular } from "../../openbuch/austausch/Faden.tsx";
import { DateienCard } from "../../openbuch/austausch/DateienCard.tsx";
import { ZuKlaerenCard } from "../../openbuch/austausch/ZuKlaerenCard.tsx";
import { siehtPfad } from "../../openbuch/rechte/navigation.ts";
import { getExchangeFiles } from "../../server/functions/austausch-dateien.ts";
import { askFn, getRueckfragen, setExchangeMailsFn } from "../../server/functions/austausch.ts";

/** Fragen und Dateien zwischen Firma und Steuerberatung; beide Seiten sehen dieselbe Seite */
export const Route = createFileRoute("/_app/austausch")({
  loader: async () => {
    const [rueckfragen, dateien] = await Promise.all([getRueckfragen(), getExchangeFiles()]);
    return { ...rueckfragen, dateien };
  },
  head: () => ({ meta: [{ title: tabTitel("Austausch") }] }),
  component: AustauschPage,
});

function AustauschPage() {
  const { seite, dateien, geparkt } = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{seite === "firma" ? menueGruppe("/austausch") : "Steuerberatung"}</div>
          <h1>Austausch</h1>
        </div>
      </div>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        {seite === "firma" ? "Fragen und Dateien zwischen dir und deiner Steuerberatung." : "Fragen und Dateien zwischen dir und deinem Mandanten."}
      </p>
      <Fragen />
      <DateienCard stand={dateien} seite={seite} />
      <ZuKlaerenCard umsaetze={geparkt} />
      <Mails />
    </>
  );
}

function Fragen() {
  const { seite, fragen } = Route.useLoaderData();
  const router = useRouter();
  const ask = useServerFn(askFn);
  const [neu, setNeu] = useState(false);
  const neuLaden = () => router.invalidate();
  const offene = fragen.filter((frage) => !frage.erledigtAt);
  const erledigte = fragen.filter((frage) => frage.erledigtAt);
  const ziel = seite === "firma" ? "die Steuerberatung" : "den Mandanten";
  return (
    <section className="card" aria-labelledby="fragen-heading">
      <div className="rueckfrage-kopf">
        <h2 id="fragen-heading" style={{ margin: 0 }}>
          Fragen
        </h2>
        {!neu && (
          <button type="button" className="btn btn-primary" onClick={() => setNeu(true)}>
            Frage stellen
          </button>
        )}
      </div>
      {neu && (
        <Textformular
          label={`Frage an ${ziel}`}
          hint="Zu einem Beleg oder Umsatz stellst du die Frage besser dort; dann steht er dabei."
          knopf="Frage stellen"
          onAbbrechen={() => setNeu(false)}
          senden={async (text) => {
            await ask({ data: { bezug: null, text } });
            await neuLaden();
            setNeu(false);
          }}
        />
      )}
      {offene.length === 0 && !neu && (
        <p className="small muted" style={{ margin: 0 }}>
          Keine offenen Fragen.
        </p>
      )}
      {offene.map((frage) => (
        <Faden key={frage.id} frage={frage} seite={seite} titel={<Bezug frage={frage} />} onChange={neuLaden} />
      ))}
      {erledigte.length > 0 && <h3 style={{ margin: "8px 0 0", fontSize: 16 }}>Erledigt</h3>}
      {erledigte.map((frage) => (
        <Faden key={frage.id} frage={frage} seite={seite} titel={<Bezug frage={frage} />} onChange={neuLaden} />
      ))}
    </section>
  );
}

/** Worum es geht, mit Link, soweit der Zugang die Seite öffnet; einen Umsatz findet die Bank über ihre Suche */
function Bezug({ frage: { bezug, bezugText } }: { frage: Frage }) {
  const { user } = Route.useRouteContext();
  if (!bezugText) return <strong>Allgemeine Frage</strong>;
  const art = bezug?.art;
  if (art === "beleg" && siehtPfad(user, "/belege"))
    return (
      <Link to="/belege/$id" params={{ id: bezug!.id }}>
        <strong>{bezugText}</strong>
      </Link>
    );
  if (art === "rechnung" && siehtPfad(user, "/rechnungen"))
    return (
      <Link to="/rechnungen/$id" params={{ id: bezug!.id }}>
        <strong>{bezugText}</strong>
      </Link>
    );
  return <strong>{bezugText}</strong>;
}

/** Der Schalter gilt nur für den eigenen Zugang */
function Mails() {
  const { mails } = Route.useLoaderData();
  const router = useRouter();
  const setMails = useServerFn(setExchangeMailsFn);
  const { busy, notice, run } = useAction();
  if (!mails.moeglich) return null;
  return (
    <section className="card" aria-label="E-Mail">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={mails.an}
          disabled={busy}
          onChange={(event) => {
            const an = event.target.checked;
            void run(async () => {
              await setMails({ data: an });
              await router.invalidate();
            });
          }}
        />
        E-Mail an mich, wenn etwas Neues da ist, höchstens eine in der Stunde
      </label>
      <NoticeBanner notice={notice} />
    </section>
  );
}
