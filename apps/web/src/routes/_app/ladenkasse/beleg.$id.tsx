import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../../components/Field.tsx";
import { FormDialog } from "../../../components/FormDialog.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { VORGANG } from "../../../openbuch/ladenkasse/Belegliste.tsx";
import type { Bonansicht } from "../../../openbuch/ladenkasse/daten.ts";
import { Kassenbon, qrBild, useBondruck } from "../../../openbuch/ladenkasse/Kassenbon.tsx";
import { mitKassenfehler } from "../../../openbuch/ladenkasse/verbindung.ts";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { getKassenbon, storniereBelegFn } from "../../../server/functions/ladenkasse.ts";
import styles from "../../../styles/ladenkasse.css?url";

/** Ein Beleg der Ladenkasse: noch einmal drucken, digital geben oder stornieren */
export const Route = createFileRoute("/_app/ladenkasse/beleg/$id")({
  loader: ({ params }) => getKassenbon({ data: params.id }),
  head: ({ loaderData }) => ({ meta: [{ title: tabTitel(`Kassenbeleg ${loaderData?.nummer ?? ""}`) }], links: [{ rel: "stylesheet", href: styles }] }),
  component: BelegSeite,
});

function BelegSeite() {
  const bon = Route.useLoaderData();
  const darf = useRecht("ladenkasse");
  const { drucke, druck } = useBondruck();
  const { busy, notice, setNotice, run } = useAction();
  const [stornieren, setStornieren] = useState(false);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/ladenkasse">Ladenkasse</Link>
          </div>
          <h1>
            Kassenbeleg {bon.nummer}
            {bon.test && " (Test)"}
          </h1>
        </div>
        <div className="actions">
          {darf && bon.stornierbar && (
            <button type="button" className="btn btn-danger" onClick={() => setStornieren(true)}>
              Stornieren
            </button>
          )}
          <a className="btn" href={`/api/ladenkasse/beleg/${bon.id}`} download>
            PDF
          </a>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => drucke(bon.id))}>
            Drucken
          </button>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      {bon.hinweis && <p className="banner banner-info">{bon.hinweis}</p>}
      <div className="lk-beleg">
        <Kassenbon bon={bon} />
        <section className="card stack" aria-labelledby="lk-vorgang">
          <h2 id="lk-vorgang" style={{ margin: 0 }}>
            {VORGANG[bon.art]}
          </h2>
          <Verweise bon={bon} />
          {bon.link && (
            <div className="lk-digital stack">
              <p style={{ margin: 0 }}>Mit diesem Code öffnet der Kunde den Beleg auf seinem Telefon.</p>
              <img src={qrBild(bon.link.qr)} alt="QR-Code zum Beleg" />
            </div>
          )}
        </section>
      </div>
      {stornieren && (
        <Stornieren bon={bon} onClose={() => setStornieren(false)} onFertig={(nummer) => setNotice({ tone: "ok", text: `Storniert mit Beleg ${nummer}.` })} />
      )}
      {druck}
    </>
  );
}

function Verweise({ bon }: { bon: Bonansicht }) {
  return (
    <>
      {bon.storniert && (
        <p style={{ margin: 0 }}>
          Storniert{" "}
          <Link to="/ladenkasse/beleg/$id" params={{ id: bon.storniert.id }}>
            Beleg {bon.storniert.nummer}
          </Link>
          .
        </p>
      )}
      {bon.storniertMit && (
        <p style={{ margin: 0 }}>
          Dieser Beleg ist storniert, mit{" "}
          <Link to="/ladenkasse/beleg/$id" params={{ id: bon.storniertMit.id }}>
            Beleg {bon.storniertMit.nummer}
          </Link>
          .
        </p>
      )}
      {bon.notiz && <p style={{ margin: 0 }}>{bon.notiz}</p>}
      <p className="small muted" style={{ margin: 0 }}>
        Kassiert von {bon.bediener}.{" "}
        {bon.test ? "Der Beleg kommt von einer Testkasse und steht in keinem Buch." : "Ein Beleg lässt sich nicht ändern oder löschen, nur stornieren."}
      </p>
    </>
  );
}

function Stornieren({ bon, onClose, onFertig }: { bon: Bonansicht; onClose: () => void; onFertig: (nummer: number) => void }) {
  const router = useRouter();
  const storniere = useServerFn(storniereBelegFn);
  const { busy, notice, run } = useAction();
  const [grund, setGrund] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const pruefung = useSubmitCheck({ grund: grund.trim().length < 3 ? "Schreib kurz dazu, warum." : null });
  const absenden = async (event: FormEvent) => {
    event.preventDefault();
    if (!pruefung.check()) return;
    const fertig = await run(async () => {
      const { nummer } = await mitKassenfehler(storniere({ data: { id, vorgangId: bon.id, grund } }));
      onFertig(nummer);
      onClose();
    });
    // Auch nach einem Fehler: Kam der Storno an und nur die Antwort nicht, steht er danach auf der Seite
    await router.invalidate().catch((error: unknown) => {
      if (fertig) throw error;
    });
  };
  const karte = bon.zahlart !== "Bar";
  return (
    <FormDialog open title={`Beleg ${bon.nummer} stornieren`} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden}>
        <fieldset className="fieldset-plain stack" disabled={busy}>
          <p style={{ margin: 0 }}>
            {karte
              ? "Erstatte den Betrag zuerst an deinem Kartengerät. Der Storno hält ihn hier fest, er schickt kein Geld zurück."
              : "Gib dem Kunden das Bargeld zurück. Der Storno ist ein eigener Beleg mit umgekehrten Vorzeichen."}
          </p>
          <Field label="Grund" hint="Steht nur in deinen Aufzeichnungen, nicht auf dem Beleg." error={pruefung.error("grund")}>
            {(feld) => <input {...feld} type="text" required maxLength={200} value={grund} onChange={(event) => setGrund(event.target.value)} />}
          </Field>
          <NoticeBanner notice={notice} />
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-destructive" disabled={busy}>
            {busy ? "Wird storniert …" : "Stornieren"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
