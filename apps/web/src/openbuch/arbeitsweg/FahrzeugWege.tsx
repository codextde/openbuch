import { entfernungspauschale, formatEuro, kalenderjahrZeitraum } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { meldungMitFokus } from "../../lib/fokus-woanders.ts";
import { monateImJahr } from "../../lib/jahre.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { reverseArbeitswegFn, saveArbeitswegFn } from "../../server/functions/arbeitsweg.ts";
import type { WegeZeile } from "../../server/modules/arbeitsweg/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { BuchenDialog } from "./BuchenDialog.tsx";
import { ergebnisZeilen, geaendert, kostenForm, leseMonate, type MonatForm, monateFehler, monateForm, wegeErgebnis } from "./eingabe.ts";

/* Ein Fahrzeug auf der Seite „Wege zur Betriebsstätte“: Strecke und Tage je Monat, was herauskommt, Buchen und Stornieren */

type Props = { jahr: number; heute: string; f: WegeZeile };
type Fertig = { onFertig: (meldung: string) => void };

const methodeText = ({ entnahme, fahrtenbuch }: WegeZeile) =>
  entnahme
    ? "Private Fahrten nach der 1-%-Regel, die Wege mit 0,03 % des Listenpreises je Kilometer und Monat"
    : fahrtenbuch && fahrtenbuch.kmGesamt > 0
      ? "Nach dem Fahrtenbuch: Anteil der Wege an den Kosten des Jahres"
      : "Anteil der Wege an den Kosten des Jahres";

export function Ergebnis({ zeilen }: { zeilen: ReturnType<typeof ergebnisZeilen> }) {
  return (
    <dl className="wege-ergebnis">
      {zeilen.map(({ label, value, strong }) => (
        <div key={label} className={strong && "wege-gesamt"}>
          <dt>{label}</dt>
          <dd className="amount">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

type MonateProps = { jahr: number; form: MonatForm[]; setForm: (f: MonatForm[]) => void; error: (feld: string) => string | undefined };

function Monate(props: MonateProps) {
  const { form } = props;
  // Ein ganzes Jahr steht in zwei Spalten, Januar bis Juni und Juli bis Dezember
  const spalten = [form.filter((m) => m.monat <= 6), form.filter((m) => m.monat > 6)].filter((s) => s.length > 0);
  return (
    <div className="wege-monate">
      {spalten.map((monate) => (
        <div key={monate[0]!.monat} className="wege-spalte">
          <div className="wege-zeile small muted" aria-hidden="true">
            <span />
            <span>Kilometer einfach</span>
            <span>Tage</span>
          </div>
          {monate.map((m) => (
            <Monatszeile key={m.monat} m={m} {...props} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Monatszeile({ m, jahr, form, setForm, error }: MonateProps & { m: MonatForm }) {
  const name = monateImJahr(jahr, 1)[m.monat - 1]!.name;
  const aendern = (neu: Partial<MonatForm>) => setForm(form.map((alt) => (alt.monat === m.monat ? { ...alt, ...neu } : alt)));
  return (
    <div className="wege-zeile">
      <span className="wege-monat" aria-hidden="true">
        {name}
      </span>
      <Field label={`${name}, Kilometer einfach`} hideLabel error={error(`km${m.monat}`)}>
        {(control) => (
          <input {...control} inputMode="decimal" autoComplete="off" value={m.km} onChange={(e) => aendern({ km: e.target.value.replace(/[^\d,]/g, "") })} />
        )}
      </Field>
      <Field label={`${name}, Tage`} hideLabel error={error(`tage${m.monat}`)}>
        {(control) => (
          <input {...control} inputMode="numeric" autoComplete="off" value={m.tage} onChange={(e) => aendern({ tage: e.target.value.replace(/\D/g, "") })} />
        )}
      </Field>
    </div>
  );
}

/** Füllt alle Monate auf einmal: dieselbe Strecke, die Tage von Hand oder aus dem Fahrtenbuch */
function AlleMonate({ f, form, setForm }: { f: WegeZeile; form: MonatForm[]; setForm: (f: MonatForm[]) => void }) {
  const [km, setKm] = useState("");
  const [tage, setTage] = useState("");
  const ausFahrtenbuch = f.fahrtenbuch?.tage.some((t) => t > 0) ? f.fahrtenbuch.tage : null;
  return (
    <div className="wege-alle">
      <Field label="Kilometer einfach">
        {(control) => <input {...control} inputMode="decimal" autoComplete="off" value={km} onChange={(e) => setKm(e.target.value.replace(/[^\d,]/g, ""))} />}
      </Field>
      <Field label="Tage je Monat">
        {(control) => <input {...control} inputMode="numeric" autoComplete="off" value={tage} onChange={(e) => setTage(e.target.value.replace(/\D/g, ""))} />}
      </Field>
      <button type="button" className="btn" disabled={!km && !tage} onClick={() => setForm(form.map((m) => ({ ...m, km: km || m.km, tage: tage || m.tage })))}>
        In alle Monate übernehmen
      </button>
      {ausFahrtenbuch && (
        <button type="button" className="btn" onClick={() => setForm(form.map((m) => ({ ...m, tage: String(ausFahrtenbuch[m.monat - 1]) })))}>
          Tage aus dem Fahrtenbuch
        </button>
      )}
    </div>
  );
}

/** Kosten und Pauschale schon beim Eintragen; ohne die Kosten des Jahres nur die Pauschale */
function Vorschau({ jahr, f, form }: { jahr: number; f: WegeZeile; form: MonatForm[] }) {
  const wege = leseMonate(form);
  const rechnung = wegeErgebnis(jahr, { ...f, wege }, kostenForm({ ...f, wege }));
  const pauschale = wege.reduce((s, m) => s + entfernungspauschale(jahr, m.tage, m.km), 0);
  if (pauschale === 0) return null;
  return rechnung ? (
    <>
      <Ergebnis zeilen={ergebnisZeilen(rechnung.ergebnis)} />
      {rechnung.ergebnis.abziehbar < pauschale && <Gedeckelt pauschale={pauschale} />}
    </>
  ) : (
    <p className="small" style={{ margin: 0 }}>
      Entfernungspauschale: <strong>{formatEuro(pauschale)}</strong>. Die Kosten der Wege rechnet OpenBuch beim Buchen aus den Kosten und Kilometern des Jahres.
    </p>
  );
}

export const Gedeckelt = ({ pauschale }: { pauschale: number }) => (
  <p className="small muted" style={{ margin: 0 }}>
    Die Entfernungspauschale wäre {formatEuro(pauschale)}. Abziehbar ist sie höchstens bis zu den Kosten der Wege.
  </p>
);

export function FahrzeugWege({ jahr, heute, f }: Props) {
  const darf = useRecht("anlagen");
  const [offen, setOffen] = useState(f.wege.length > 0);
  // Nach Buchen und Stornieren wechselt die Karte ihren Inhalt; die Meldung bleibt stehen
  const [meldung, setMeldung] = useState<Notice>(null);
  const fertig = (text: string) => setMeldung(meldungMitFokus(text, null));
  return (
    <section className="card stack" aria-labelledby={`wege-${f.id}`}>
      <div className="wege-kopf">
        <h2 id={`wege-${f.id}`}>{f.name}</h2>
        {f.buchung ? <Status tone="ok">Gebucht</Status> : f.wege.some((m) => m.tage > 0) && <Status detail="nicht gebucht">Offen</Status>}
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        {methodeText(f)}
      </p>
      <NoticeBanner notice={meldung} />
      {f.buchung || !darf ? (
        <Eingetragen f={f} darf={darf} jahr={jahr} onFertig={fertig} />
      ) : offen ? (
        <Formular jahr={jahr} heute={heute} f={f} onFertig={fertig} />
      ) : (
        <div className="actions">
          <button type="button" className="btn" onClick={() => setOffen(true)}>
            Wege eintragen
          </button>
        </div>
      )}
    </section>
  );
}

function Formular({ jahr, heute, f, onFertig }: Props & Fertig) {
  const router = useRouter();
  const speichern = useServerFn(saveArbeitswegFn);
  const { busy, notice, run } = useAction();
  const [form, setForm] = useState(() => monateForm(f));
  const [buchen, setBuchen] = useState(false);
  const { form: ref, error, check } = useSubmitCheck(monateFehler(jahr, form));
  const neu = geaendert(form, f.wege);
  const sichern = async () => {
    if (!neu) return;
    await speichern({ data: { fahrzeug: { art: f.art, id: f.id }, jahr, monate: leseMonate(form) } });
    await router.invalidate({ sync: true });
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (check()) void run(sichern, "Gespeichert.");
  };
  const zumBuchen = () => {
    if (!check()) return;
    void run(async () => {
      await sichern();
      setBuchen(true);
    });
  };
  const eingetragen = leseMonate(form).some((m) => m.tage > 0 && m.km > 0);
  const fertig = heute >= kalenderjahrZeitraum(jahr).bis;
  return (
    <form ref={ref} className="stack" onSubmit={onSubmit} noValidate aria-label={`Wege mit ${f.name}`}>
      <AlleMonate f={f} form={form} setForm={setForm} />
      <Monate jahr={jahr} form={form} setForm={setForm} error={error} />
      <Vorschau jahr={jahr} f={f} form={form} />
      {eingetragen && <WannBuchen jahr={jahr} fertig={fertig} offen={f.offen} />}
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn" disabled={busy || !neu}>
          Speichern
        </button>
        {eingetragen && fertig && !f.offen && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={zumBuchen}>
            Buchen
          </button>
        )}
      </div>
      {buchen && <BuchenDialog jahr={jahr} f={f} onClose={() => setBuchen(false)} onDone={() => onFertig(`Wege ${jahr} gebucht.`)} />}
    </form>
  );
}

function WannBuchen({ jahr, fertig, offen }: { jahr: number; fertig: boolean; offen: boolean }) {
  if (!fertig)
    return (
      <p className="small muted" style={{ margin: 0 }}>
        Buchen kannst du ab dem 31.12.{jahr}, wenn alle Tage feststehen.
      </p>
    );
  return (
    offen && (
      <p className="small" style={{ margin: 0 }}>
        Zuerst buchst du AfA und Privatnutzung {jahr} unter{" "}
        <Link to="/anlagen" search={{ jahr }}>
          Anlagen
        </Link>
        , danach die Wege.
      </p>
    )
  );
}

/** Gebuchtes Jahr oder Lesezugang: die Monate als Text */
function Eingetragen({ f, darf, jahr, onFertig }: Omit<Props, "heute"> & Fertig & { darf: boolean }) {
  const router = useRouter();
  const stornieren = useServerFn(reverseArbeitswegFn);
  const { busy, notice, run } = useAction();
  const [frage, setFrage] = useState(false);
  const b = f.buchung;
  const wege = (b?.monate ?? f.wege).filter((m) => m.tage > 0);
  const namen = monateImJahr(jahr, 1);
  return (
    <>
      {wege.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Keine Wege eingetragen.
        </p>
      ) : (
        <ul className="wege-liste small">
          {wege.map((m) => (
            <li key={m.monat}>
              <span>{namen[m.monat - 1]!.name}</span>
              <span className="muted">
                {m.km} km, {m.tage} {m.tage === 1 ? "Tag" : "Tage"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {b && <Ergebnis zeilen={ergebnisZeilen(b)} />}
      {b && b.abziehbar < b.pauschale && <Gedeckelt pauschale={b.pauschale} />}
      <NoticeBanner notice={notice} />
      {b && darf && (
        <div className="actions">
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setFrage(true)}>
            Stornieren
          </button>
        </div>
      )}
      <ConfirmDialog
        open={frage}
        danger
        title={`Wege ${jahr} mit ${f.name} stornieren?`}
        confirmLabel="Stornieren"
        onClose={() => setFrage(false)}
        onConfirm={() =>
          void run(async () => {
            await stornieren({ data: b!.id });
            await router.invalidate({ sync: true });
            onFertig("Storniert. Du kannst die Monate wieder ändern.");
          })
        }
      >
        <p>OpenBuch hebt die Buchung mit einer Gegenbuchung auf. Strecke und Tage bleiben stehen.</p>
      </ConfirmDialog>
    </>
  );
}
