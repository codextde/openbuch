import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { searchOptions } from "../../lib/combobox.ts";
import { errorMessage } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { saveDatevKonto, saveDatevOptionen } from "../../server/functions/datev-paket.ts";
import type { datevAnpassung } from "../../server/modules/auswertungen/index.ts";
import { Combobox } from "../Combobox.tsx";
import { Field } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { ScrollTable } from "../ScrollTable.tsx";

type Anpassung = Awaited<ReturnType<typeof datevAnpassung>>;

const LAENGEN = [4, 5, 6, 7, 8];

/** Wie die Kanzlei den Stapel braucht; wirkt nur in der Datei, nicht im Journal */
export function DatevAnpassungCard({ anpassung }: { anpassung: Anpassung }) {
  return (
    <section className="card" aria-labelledby="datev-anpassung-heading">
      <h2 id="datev-anpassung-heading">Stapel an die Kanzlei anpassen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Gilt für jeden DATEV-Export ab dem Speichern, auch für vergangene Zeiträume. Deine Buchungen bleiben unverändert. Frag deine Steuerberatung, bevor du
        hier etwas umstellst.
      </p>
      <Optionen anfang={anpassung.optionen} />
      <Kontenzuordnung anpassung={anpassung} />
    </section>
  );
}

function Optionen({ anfang }: { anfang: Anpassung["optionen"] }) {
  const speichern = useServerFn(saveDatevOptionen);
  const [werte, setWerte] = useState({ ...anfang, paketMb: String(anfang.paketMb) });
  const { busy, notice, run } = useAction();
  const hint = useId();
  const paketMb = Number(werte.paketMb);
  const pruefung = useSubmitCheck({ paketMb: paketMb >= 10 && paketMb <= 450 ? null : "Trag 10 bis 450 MB ein." }, { feldregeln: true });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(() => speichern({ data: { ...werte, paketMb } }), "Gespeichert.");
  }

  return (
    <form ref={pruefung.form} noValidate className="stack" style={{ gap: 16 }} onSubmit={onSubmit}>
      <div className="form-grid">
        <Field label="Stellen der Sachkonten" hint="Personenkonten haben eine Stelle mehr. Fehlende Stellen füllt der Export mit Nullen auf.">
          {(control) => (
            <select {...control} value={werte.kontenlaenge} onChange={(e) => setWerte({ ...werte, kontenlaenge: Number(e.target.value) })}>
              {LAENGEN.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Größe eines Belegpakets in MB" hint="Größere Pakete teilt der Export auf. DATEV nimmt bis 465 MB an." error={pruefung.error("paketMb")}>
          {(control) => (
            <input
              {...control}
              value={werte.paketMb}
              onChange={(e) => setWerte({ ...werte, paketMb: e.target.value.replace(/\D/g, "") })}
              inputMode="numeric"
              maxLength={3}
              autoComplete="off"
            />
          )}
        </Field>
      </div>
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={werte.leistungsdatum}
            onChange={(e) => setWerte({ ...werte, leistungsdatum: e.target.checked })}
            aria-describedby={`${hint}-leistung`}
          />
          Leistungsdatum mitgeben
        </label>
        <span id={`${hint}-leistung`} className="field-hint">
          Die Kanzlei muss das Leistungsdatum in ihrem Rechnungswesen freigeschaltet haben, sonst lehnt DATEV den Stapel ab.
        </span>
      </div>
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input type="checkbox" checked={werte.ustId} onChange={(e) => setWerte({ ...werte, ustId: e.target.checked })} aria-describedby={`${hint}-ustid`} />
          USt-IdNr. bei Umsätzen in der EU mitgeben
        </label>
        <span id={`${hint}-ustid`} className="field-hint">
          Damit kann die Kanzlei die Zusammenfassende Meldung abgleichen.
        </span>
      </div>
      <div className="actions">
        <button type="submit" className="btn" disabled={busy}>
          Speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}

/** Eigene Kontonummern der Kanzlei je Konto, etwa für ihr Bankkonto */
function Kontenzuordnung({ anpassung: { kontenrahmen, konten, zuordnungen: anfang } }: { anpassung: Anpassung }) {
  const speichern = useServerFn(saveDatevKonto);
  const [zuordnungen, setZuordnungen] = useState(anfang);
  const [konto, setKonto] = useState("");
  const [ziel, setZiel] = useState("");
  const [vomServer, setVomServer] = useState<string | null>(null);
  const { busy, notice, run } = useAction();
  const items = Object.entries(konten).map(([number, name]) => ({ number, name }));
  const nummer = konto.trim().split(" ")[0] ?? "";
  const pruefung = useSubmitCheck({
    konto: /^\d{4}$/.test(nummer) ? null : "Wähle ein Konto mit vier Ziffern.",
    ziel: /^(?!0+$)\d{4,8}$/.test(ziel) ? null : "Trag 4 bis 8 Ziffern ein.",
  });

  async function setze(daten: { konto: string; ziel: string }) {
    setZuordnungen(await speichern({ data: { kontenrahmen, ...daten } }));
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setVomServer(null);
    if (!pruefung.check()) return;
    void run(async () => {
      try {
        await setze({ konto: nummer, ziel });
        setKonto("");
        setZiel("");
      } catch (error) {
        setVomServer(errorMessage(error));
      }
    });
  }

  return (
    <form ref={pruefung.form} noValidate className="stack" style={{ gap: 12, borderTop: "1px solid var(--line)", paddingTop: 16 }} onSubmit={onSubmit}>
      <h3 style={{ margin: 0 }}>Konten der Kanzlei</h3>
      <p className="small muted" style={{ margin: 0 }}>
        Führt die Kanzlei ein Konto unter einer anderen Nummer, etwa dein Bankkonto, steht im Stapel ihre Nummer. Erlös- und Steuerkonten und andere, an denen
        DATEV die Steuer erkennt, behalten ihre.
      </p>
      {zuordnungen.length > 0 && (
        <ScrollTable className="report-table">
          <thead>
            <tr>
              <th scope="col">Konto</th>
              <th scope="col">Bei der Steuerberatung</th>
              <th scope="col">
                <span className="visually-hidden">Aktion</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {zuordnungen.map((z) => (
              <tr key={z.konto}>
                <td>
                  {z.konto} {konten[z.konto] ?? ""}
                </td>
                <td className="mono">{z.ziel}</td>
                <td style={{ textAlign: "right" }}>
                  <button
                    type="button"
                    className="btn-icon btn-ghost btn-sm btn-danger"
                    aria-label={`Zuordnung für ${z.konto} entfernen`}
                    disabled={busy}
                    onClick={() => void run(() => setze({ konto: z.konto, ziel: "" }))}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
      <div className="form-grid">
        <Field label="Konto in OpenBuch" error={pruefung.error("konto")}>
          {(control) => (
            <Combobox
              {...control}
              value={konto}
              onInput={setKonto}
              placeholder="Nummer oder Name"
              search={() =>
                searchOptions(items, nummer === konto.trim() ? nummer : konto, (a) => [a.number.startsWith(konto.trim()) ? a.number : null, a.name])
              }
              describe={(a) => ({ key: a.number, label: a.name ? `${a.number} · ${a.name}` : a.number, selected: a.number === nummer })}
              onPick={(a) => setKonto(a.number)}
            />
          )}
        </Field>
        <Field
          label="Konto bei der Steuerberatung"
          error={pruefung.error("ziel") ?? vomServer}
          announceError={vomServer !== null}
          hint={nummer in konten ? konten[nummer] : undefined}
        >
          {(control) => (
            <input
              {...control}
              value={ziel}
              onChange={(e) => {
                setZiel(e.target.value.replace(/\D/g, ""));
                setVomServer(null);
              }}
              inputMode="numeric"
              maxLength={8}
              autoComplete="off"
            />
          )}
        </Field>
      </div>
      <div className="actions">
        <button type="submit" className="btn" disabled={busy}>
          Zuordnen
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
