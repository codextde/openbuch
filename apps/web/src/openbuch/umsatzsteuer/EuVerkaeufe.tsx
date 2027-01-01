import { type Cents, formatEuro, landName } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { OSS_LAENDER } from "../../components/OssFelder.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { Select } from "../../components/Select.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { getEuVerkaeufe, saveEuVerkaeufe } from "../../server/functions/oss.ts";
import type { EuOhneLand, EuVerkauf } from "../../server/modules/rechnungen/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";

const ZAEHLT_NICHT = "keins";
const KASSE = "kasse";
/** So viele Zeilen zeigt der Dialog auf einmal; „Alle“ markiert trotzdem die ganze Auswahl */
const SICHTBAR = 100;

const verkaeufe = (anzahl: number) => (anzahl === 1 ? "1 Verkauf" : `${anzahl.toLocaleString("de-DE")} Verkäufe`);

/** Verkäufe ohne Rechnung mit deutscher Umsatzsteuer: was zu klären ist, und der Weg zur Angabe */
export function EuVerkaeufe({ jahr, ohneLand }: { jahr: number; ohneLand: EuOhneLand }) {
  const [offen, setOffen] = useState(false);
  const darf = useRecht("steuern");
  const { anzahl, netto, konten } = ohneLand;
  return (
    <>
      {anzahl > 0 && (
        <p className="small" style={{ margin: 0 }}>
          Bei {verkaeufe(anzahl)} ohne Rechnung über {new Intl.ListFormat("de").format(konten.map((k) => k.konto))} ({formatEuro(netto)} netto) fehlt das Land.
          Ging etwas an Privatkunden in anderen EU-Ländern, zählt es mit.
        </p>
      )}
      {darf && (
        <div>
          <button type="button" className={anzahl > 0 ? "btn" : "link-button"} aria-haspopup="dialog" onClick={() => setOffen(true)}>
            {anzahl > 0 ? "Länder angeben" : "Länder der Verkäufe ohne Rechnung"}
          </button>
        </div>
      )}
      <FormDialog open={offen} title="Verkäufe ohne Rechnung: Land des Kunden" onClose={() => setOffen(false)}>
        <LaenderFormular jahr={jahr} onClose={() => setOffen(false)} />
      </FormDialog>
    </>
  );
}

const kontoVon = (v: EuVerkauf) => v.kontoId ?? KASSE;
const antwortText = ({ antwort, fragt }: EuVerkauf) => (antwort ? (antwort.land ? landName(antwort.land) : "Zählt nicht") : fragt ? "Offen" : "Keine Angabe");

function LaenderFormular({ jahr, onClose }: { jahr: number; onClose: () => void }) {
  const router = useRouter();
  const laden = useServerFn(getEuVerkaeufe);
  const speichern = useServerFn(saveEuVerkaeufe);
  const { busy, notice, run } = useAction();
  const [liste, setListe] = useState<EuVerkauf[] | null>(null);
  const [konto, setKonto] = useState<string | null>(null);
  const [nurOffene, setNurOffene] = useState(true);
  const [markiert, setMarkiert] = useState<ReadonlySet<string>>(new Set());
  const [land, setLand] = useState<string | null>(null);
  const [erstattungstag, setErstattungstag] = useState("");
  const [tagFehlt, setTagFehlt] = useState(false);

  const lade = async () => setListe(await laden({ data: { jahr } }));
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen; danach lädt das Speichern neu
  useEffect(() => void run(lade), []);

  if (!liste)
    return (
      <form method="dialog" noValidate>
        {notice ? <NoticeBanner notice={notice} /> : <p className="muted">Verkäufe werden geladen …</p>}
      </form>
    );
  const konten = [...new Map(liste.map((v) => [kontoVon(v), v.konto]))].map(([value, label]) => ({ value, label }));
  const gewaehlt = konto ?? liste.find((v) => v.fragt && !v.antwort)?.kontoId ?? konten[0]?.value ?? null;
  const zeilen = liste.filter((v) => kontoVon(v) === gewaehlt && !(nurOffene && v.antwort));
  const auswahl = zeilen.filter((v) => markiert.has(v.id));
  const wechsle = (id: string) => setMarkiert((alt) => (alt.has(id) ? new Set([...alt].filter((x) => x !== id)) : new Set([...alt, id])));
  const alle = auswahl.length === zeilen.length && zeilen.length > 0;
  const erstattungen = land !== null && land !== ZAEHLT_NICHT ? auswahl.filter((v) => v.netto < 0).length : 0;

  const uebernehmen = (e: FormEvent) => {
    e.preventDefault();
    if (!land || auswahl.length === 0) return;
    setTagFehlt(erstattungen > 0 && !erstattungstag);
    if (erstattungen > 0 && !erstattungstag) return;
    const ids = (quelle: EuVerkauf["quelle"]) => auswahl.filter((v) => v.quelle === quelle).map((v) => v.id);
    void run(
      async () => {
        const angabe = { land: land === ZAEHLT_NICHT ? null : land, erstattungstag: erstattungen > 0 ? erstattungstag : null };
        await speichern({ data: { bank: ids("bank"), kasse: ids("kasse"), ...angabe } });
        setErstattungstag("");
        setMarkiert(new Set());
        await lade();
        await router.invalidate();
      },
      `Für ${verkaeufe(auswahl.length)} übernommen.`,
    );
  };

  return (
    <form onSubmit={uebernehmen} noValidate>
      <NoticeBanner notice={notice} />
      {konten.length === 0 ? (
        <p className="muted">
          In {jahr - 1} und {jahr} gibt es keine Verkäufe ohne Rechnung mit deutscher Umsatzsteuer.
        </p>
      ) : (
        <>
          <div className="form-row cols-2">
            <Field label="Konto">{(control) => <Select {...control} value={gewaehlt} options={konten} onChange={(neu) => setKonto(neu)} />}</Field>
            <label className="checkbox" style={{ alignSelf: "end" }}>
              <input type="checkbox" checked={nurOffene} onChange={(e) => setNurOffene(e.target.checked)} />
              <span>Nur ohne Angabe</span>
            </label>
          </div>
          {gewaehlt === KASSE && <p className="small muted">Über den Tresen verkauft zählt nicht. Gib hier nur an, was du ins EU-Ausland verschickt hast.</p>}
          {zeilen.length === 0 ? (
            <p className="muted">Für alle Verkäufe dieses Kontos ist das Land angegeben.</p>
          ) : (
            <Tabelle
              zeilen={zeilen}
              markiert={markiert}
              alle={alle}
              onAlle={() => setMarkiert(alle ? new Set() : new Set(zeilen.map((v) => v.id)))}
              wechsle={wechsle}
            />
          )}
          <div className="form-row cols-2">
            <Field label="Land für die markierten" hint="Es zählt Ware und Digitales an Privatkunden, bei Ware das Land, in das sie geht.">
              {(control) => (
                <Select
                  {...control}
                  value={land}
                  placeholder="Land wählen"
                  options={[
                    { value: ZAEHLT_NICHT, label: "Zählt nicht", description: "Deutschland, ein Unternehmen oder ein Land außerhalb der EU" },
                    ...OSS_LAENDER,
                  ]}
                  onChange={setLand}
                />
              )}
            </Field>
            {erstattungen > 0 && (
              <Field
                label="Tag des ursprünglichen Verkaufs"
                hint={`Für ${erstattungen === 1 ? "die markierte Erstattung" : `die ${erstattungen} markierten Erstattungen`}: Sie mindern das Jahr, in dem du geliefert hast. Übernimm Erstattungen zu Verkäufen aus verschiedenen Jahren getrennt.`}
                error={tagFehlt && !erstattungstag ? "Gib den Tag des ursprünglichen Verkaufs an." : undefined}
              >
                {(control) => <DatumFeld {...control} value={erstattungstag} required onChange={(tag) => setErstattungstag(tag || "")} />}
              </Field>
            )}
          </div>
        </>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Schließen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || !land || auswahl.length === 0}>
          {auswahl.length > 0 ? `Für ${verkaeufe(auswahl.length)} übernehmen` : "Übernehmen"}
        </button>
      </div>
    </form>
  );
}

function Tabelle({
  zeilen,
  markiert,
  alle,
  onAlle,
  wechsle,
}: {
  zeilen: readonly EuVerkauf[];
  markiert: ReadonlySet<string>;
  alle: boolean;
  onAlle: () => void;
  wechsle: (id: string) => void;
}) {
  const netto: Cents = zeilen.reduce((s, v) => s + v.netto, 0);
  return (
    <>
      <label className="checkbox">
        <input type="checkbox" checked={alle} onChange={onAlle} />
        <span>
          Alle {verkaeufe(zeilen.length)}, {formatEuro(netto)} netto
        </span>
      </label>
      <div style={{ maxHeight: "40vh", overflowY: "auto" }}>
        <ScrollTable className="report-table stack-table">
          <caption className="visually-hidden">Verkäufe ohne Rechnung</caption>
          <thead>
            <tr>
              <th scope="col">Verkauf</th>
              <th scope="col">Land</th>
              <th scope="col" className="num">
                Netto
              </th>
            </tr>
          </thead>
          <tbody>
            {zeilen.slice(0, SICHTBAR).map((v) => (
              <tr key={v.id}>
                <td data-label="Verkauf" style={{ overflowWrap: "anywhere" }}>
                  <label className="checkbox">
                    <input type="checkbox" checked={markiert.has(v.id)} onChange={() => wechsle(v.id)} />
                    <span>
                      {formatDate(v.datum)} {v.kunde || v.text}
                      {v.kunde && v.text && <span className="small muted"> {v.text}</span>}
                    </span>
                  </label>
                </td>
                <td data-label="Land">{antwortText(v)}</td>
                <td data-label="Netto" className="num">
                  {formatEuro(v.netto)}
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      </div>
      {zeilen.length > SICHTBAR && (
        <p className="small muted">
          Hier stehen die neuesten {SICHTBAR}. Die übrigen {(zeilen.length - SICHTBAR).toLocaleString("de-DE")} markierst du mit „Alle“ oder nach dem Übernehmen
          dieser.
        </p>
      )}
    </>
  );
}
