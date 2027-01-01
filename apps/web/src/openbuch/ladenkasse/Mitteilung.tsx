import { datumDeutsch } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useHeute } from "../../lib/heute.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { copyText } from "../../lib/zwischenablage.ts";
import { type getKassenmitteilung, merkeKassenmitteilungFn } from "../../server/functions/ladenkasse-einrichten.ts";
import { useRecht } from "../rechte/use-recht.tsx";

type Daten = Awaited<ReturnType<typeof getKassenmitteilung>>;
type Angaben = Daten["betriebsstaette"];

const ANLASS = { inbetriebnahme: "neue Kasse", aenderung: "neue TSE", ausserbetriebnahme: "Kasse außer Betrieb" } as const;

/** Ein Wert mit seinem Namen aus dem Formular und einem Knopf, der ihn kopiert */
function Angabenliste({ titel, angaben }: { titel: string; angaben: Angaben }) {
  const id = useId();
  const [kopiert, setKopiert] = useState<string | null>(null);
  const kopiere = async (label: string, wert: string) => setKopiert((await copyText(wert)) ? label : null);
  return (
    <section aria-labelledby={id}>
      <h3 id={id} style={{ margin: "0 0 8px" }}>
        {titel}
      </h3>
      <dl className="lk-angaben">
        {angaben.map(({ label, wert }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{wert || "fehlt"}</dd>
            {wert && (
              <button type="button" className="btn btn-sm" aria-label={`${label} kopieren`} onClick={() => void kopiere(label, wert)}>
                {kopiert === label ? "Kopiert" : "Kopieren"}
              </button>
            )}
          </div>
        ))}
      </dl>
      <p className="visually-hidden" role="status">
        {kopiert ? `${kopiert} kopiert` : ""}
      </p>
    </section>
  );
}

function Abgeschickt() {
  const router = useRouter();
  const heute = useHeute();
  const merke = useServerFn(merkeKassenmitteilungFn);
  const { busy, notice, run } = useAction();
  const [am, setAm] = useState(heute);
  const pruefung = useSubmitCheck({ am: !am ? "An welchem Tag hast du sie abgeschickt?" : am > heute ? "Der Tag liegt in der Zukunft." : null });
  const absenden = async (event: FormEvent) => {
    event.preventDefault();
    if (pruefung.check()) await run(() => merke({ data: { am } }).then(() => router.invalidate()));
  };
  return (
    <form ref={pruefung.form} className="stack" noValidate onSubmit={absenden} aria-label="Mitteilung abgeschickt">
      <Field label="Abgeschickt am" hint="OpenBuch hält dazu fest, was heute in der Liste steht." error={pruefung.error("am")}>
        {(feld) => <DatumFeld {...feld} value={am} max={heute} onChange={setAm} required />}
      </Field>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Ich habe sie abgeschickt
        </button>
      </div>
    </form>
  );
}

/** Mitteilung nach § 146a Abs. 4 AO: OpenBuch sendet sie nicht, es legt jeden Wert zum Kopieren bereit */
export function Mitteilung({ daten: { pflichten, betriebsstaette, kassen, verlauf } }: { daten: Daten }) {
  const heute = useHeute();
  const darfMelden = useRecht("ladenkasse");
  return (
    <section className="card stack" aria-labelledby="lk-mitteilung">
      <h2 id="lk-mitteilung" style={{ margin: 0 }}>
        Kasse beim Finanzamt melden
      </h2>
      {kassen.length === 0 ? (
        <p style={{ margin: 0 }}>Eine Testkasse meldest du nicht. Sobald eine echte Kasse in Betrieb ist, stehen hier die Angaben für Mein ELSTER.</p>
      ) : (
        <>
          {pflichten.map((p) => (
            <p key={`${p.kasseId}:${p.anlass}`} className={`banner ${p.frist < heute ? "banner-danger" : "banner-warn"}`} role="status">
              {p.kasse} ({ANLASS[p.anlass]}): {p.frist < heute ? "Die Frist ist abgelaufen, sie endete am" : "Melde sie bis zum"} {datumDeutsch(p.frist)}
              {p.frist < heute ? ". Hol die Mitteilung jetzt nach." : "."}
            </p>
          ))}
          {pflichten.length === 0 && (
            <p className="banner banner-ok" role="status">
              Alles gemeldet.
            </p>
          )}
          <p style={{ margin: 0 }}>
            Du schickst die Mitteilung selbst in <NewTabLink href="https://www.elster.de/eportal/start">Mein ELSTER</NewTabLink>: Formulare &amp; Leistungen,
            Alle Formulare, Sonstige Formulare, „Mitteilung über elektronische Aufzeichnungssysteme (§ 146a Absatz 4 AO)“. In eine Mitteilung gehören alle
            Kassen der Betriebsstätte, auch die schon gemeldeten und die aus anderen Programmen.
          </p>
          <Angabenliste titel="Betriebsstätte" angaben={betriebsstaette} />
          {kassen.map((kasse) => (
            <Angabenliste key={kasse.id} titel={kasse.name} angaben={kasse.angaben} />
          ))}
          {pflichten.length > 0 && darfMelden && <Abgeschickt />}
        </>
      )}
      {verlauf.length > 0 && (
        <ul className="small muted" style={{ margin: 0, paddingLeft: 16 }}>
          {verlauf.map((m) => (
            <li key={m.id}>
              {m.kasse} ({ANLASS[m.anlass]}): abgeschickt am {datumDeutsch(m.am)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
