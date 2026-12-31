import { formatEuro, kassentagStand, type Tagesstand } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FilePicker } from "../../components/FilePicker.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { KopierWert } from "../../components/sv-meldeportal/KopierWert.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { bucheKassenimportFn, zeigeKassenimportFn } from "../../server/functions/kasse.ts";
import { MEIN_ELSTER } from "../elster/mein-elster.ts";

type Vorschau = Awaited<ReturnType<typeof zeigeKassenimportFn>>;
type Tag = Vorschau["tage"][number];

const tageText = (n: number) => (n === 1 ? "1 Tag" : `${n} Tage`);
const standVon = (tag: Tag, kassen: Record<string, string>): Tagesstand =>
  kassentagStand({ ...tag, kasse: kassen[tag.kasse] ?? "", kassenId: tag.kasse }, tag.gebuchte);
const geht = (tag: Tag, kassen: Record<string, string>) => tag.probleme.length === 0 && ["neu", "warnung"].includes(standVon(tag, kassen).art);
/** Was ohne Frage neu ist, ist angekreuzt; bei schon gemeldeten Monaten und Tagen mit Einnahmen entscheidet der Mensch */
const vorgewaehlt = (tag: Tag, kassen: Record<string, string>) => geht(tag, kassen) && !tag.gemeldet && standVon(tag, kassen).art === "neu";
const tagName = (tag: Tag) => `${formatDate(tag.datum)}${tag.zNummer === null ? "" : `, Z ${tag.zNummer}`}`;

/** Export der Registrierkasse wählen, die Tage ansehen und wie von Hand eingetragene Tageseinnahmen buchen */
export function KasseEinlesen() {
  const router = useRouter();
  const zeige = useServerFn(zeigeKassenimportFn);
  const buche = useServerFn(bucheKassenimportFn);
  const { busy, notice, setNotice, run } = useAction();
  const [file, setFile] = useState<File | null>(null);
  const [vorschau, setVorschau] = useState<Vorschau | null>(null);
  const [gewaehlt, setGewaehlt] = useState<ReadonlySet<string>>(new Set());
  const [kassen, setKassen] = useState<Record<string, string>>({});
  const [anbieter, setAnbieter] = useState<Record<string, string>>({});

  async function lade(datei: File) {
    const form = new FormData();
    form.set("file", datei);
    const daten = await zeige({ data: form });
    setVorschau(daten);
    const namen = Object.fromEntries(daten.kassen.map((k) => [k.id, k.name]));
    setGewaehlt(new Set(daten.tage.filter((tag) => vorgewaehlt(tag, namen)).map((t) => t.id)));
    setKassen(namen);
    setAnbieter(Object.fromEntries(daten.zahlarten.map((z) => [z.name, z.anbieter])));
  }

  function onWahl(datei: File | undefined) {
    setVorschau(null);
    setFile(datei ?? null);
    if (datei) run(() => lade(datei));
  }

  /** Mit dem Namen ändert sich, welche Tage schon da sind: Neu buchbare kommen dazu, gesperrte fallen weg */
  function onKassen(neu: Record<string, string>) {
    setKassen(neu);
    setGewaehlt(
      (alt) =>
        new Set((vorschau?.tage ?? []).filter((tag) => (geht(tag, kassen) ? alt.has(tag.id) && geht(tag, neu) : vorgewaehlt(tag, neu))).map((t) => t.id)),
    );
  }

  function onBuchen() {
    if (!file) return;
    run(async () => {
      const form = new FormData();
      form.set("file", file);
      form.set("wahl", JSON.stringify({ kassen, anbieter, tage: [...gewaehlt] }));
      const { gebucht } = await buche({ data: form });
      await Promise.all([lade(file), router.invalidate()]);
      setNotice({ tone: "ok", text: `${tageText(gebucht)} gebucht.`, fokus: true });
    });
  }

  const waehle = (id: string, an: boolean) =>
    setGewaehlt((alt) => {
      const neu = new Set(alt);
      if (an) neu.add(id);
      else neu.delete(id);
      return neu;
    });

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card stack" aria-labelledby="einlesen-datei" style={{ gap: 12 }}>
        <h2 id="einlesen-datei" style={{ margin: 0 }}>
          Export der Kasse
        </h2>
        <Field label="Datei" hint="ZIP nach DSFinV-K oder eine CSV-Tabelle, höchstens 100 MB.">
          {(control) => (
            <FilePicker {...control} name="file" accept=".zip,.csv,application/zip,text/csv" disabled={busy} onChange={(e) => onWahl(e.target.files?.[0])} />
          )}
        </Field>
        <p className="small muted" style={{ margin: 0 }}>
          Den Export nach DSFinV-K muss jede Kasse mit TSE anbieten. Kommst du nicht heran, füll die <a href="/api/kasse/vorlage">CSV-Vorlage</a> aus.
        </p>
      </section>
      <NoticeBanner notice={notice} />
      {vorschau && (
        <>
          <Namen vorschau={vorschau} kassen={kassen} anbieter={anbieter} busy={busy} onKassen={onKassen} onAnbieter={setAnbieter} />
          <section className="card stack" aria-labelledby="einlesen-tage" style={{ gap: 12 }}>
            <h2 id="einlesen-tage" style={{ margin: 0 }}>
              {tageText(vorschau.tage.length)} in der Datei
            </h2>
            <Tage tage={vorschau.tage} kassen={kassen} mehrereKassen={vorschau.kassen.length > 1} gewaehlt={gewaehlt} busy={busy} onWahl={waehle} />
            <div className="actions">
              <Link to="/kasse" className="btn">
                Zur Kasse
              </Link>
              <button type="button" className="btn btn-primary" disabled={busy || gewaehlt.size === 0} onClick={onBuchen}>
                {busy ? "Arbeitet …" : `${tageText(gewaehlt.size)} buchen`}
              </button>
            </div>
          </section>
          <Meldung geraete={vorschau.geraete} />
        </>
      )}
    </div>
  );
}

function Namen(props: {
  vorschau: Vorschau;
  kassen: Record<string, string>;
  anbieter: Record<string, string>;
  busy: boolean;
  onKassen: (neu: Record<string, string>) => void;
  onAnbieter: (neu: Record<string, string>) => void;
}) {
  const { vorschau, kassen, anbieter, busy, onKassen, onAnbieter } = props;
  return (
    <section className="card stack" aria-labelledby="einlesen-namen" style={{ gap: 12 }}>
      <h2 id="einlesen-namen" style={{ margin: 0 }}>
        Namen im Kassenbuch
      </h2>
      <div className="form-grid">
        {vorschau.zahlarten.map(({ name }) => (
          <Field key={name} label={`Wer zahlt „${name}“ aus?`} hint="Der Name, der später auf dem Kontoauszug steht.">
            {(control) => (
              <input
                {...control}
                maxLength={60}
                disabled={busy}
                value={anbieter[name] ?? ""}
                onChange={(e) => onAnbieter({ ...anbieter, [name]: e.target.value })}
              />
            )}
          </Field>
        ))}
        {vorschau.kassen.map(({ id }) => (
          <Field
            key={id}
            label={id ? `Name der Kasse ${id}` : "Name der Kasse"}
            hint="Bei nur einer Kasse kann das Feld leer bleiben. Jede weitere braucht einen eigenen Namen."
          >
            {(control) => (
              <input {...control} maxLength={60} disabled={busy} value={kassen[id] ?? ""} onChange={(e) => onKassen({ ...kassen, [id]: e.target.value })} />
            )}
          </Field>
        ))}
      </div>
    </section>
  );
}

const GEMELDET = "Dieser Zeitraum ist beim Finanzamt schon gemeldet. Buchst du den Tag, gib danach eine berichtigte Meldung ab.";

function standText(tag: Tag, kassen: Record<string, string>): string {
  const stand = standVon(tag, kassen);
  if (stand.art === "da") return "Schon im Kassenbuch";
  if (tag.probleme.length > 0) return tag.probleme.join(" ");
  return "text" in stand ? stand.text : "Neu";
}

function Tage(props: {
  tage: Tag[];
  kassen: Record<string, string>;
  mehrereKassen: boolean;
  gewaehlt: ReadonlySet<string>;
  busy: boolean;
  onWahl: (id: string, an: boolean) => void;
}) {
  const { tage, kassen, mehrereKassen, gewaehlt, busy, onWahl } = props;
  return (
    <table className="report-table stack-table">
      <thead>
        <tr>
          <th scope="col">Tag</th>
          <th scope="col" className="num">
            Umsatz
          </th>
          <th scope="col" className="num">
            Karten
          </th>
          <th scope="col" className="num">
            Bar
          </th>
          <th scope="col">Stand</th>
        </tr>
      </thead>
      <tbody>
        {tage.map((tag) => (
          <tr key={tag.id}>
            <th scope="row" data-label="Tag">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={gewaehlt.has(tag.id)}
                  disabled={busy || !geht(tag, kassen)}
                  onChange={(e) => onWahl(tag.id, e.target.checked)}
                />
                <span style={{ whiteSpace: "nowrap" }}>{tagName(tag)}</span>
              </label>
              {mehrereKassen && <span className="small muted">{tag.kasse}</span>}
            </th>
            <td className="num" data-label="Umsatz">
              {formatEuro(tag.umsatz)}
            </td>
            <td className="num" data-label="Karten">
              {formatEuro(tag.karten)}
            </td>
            <td className="num" data-label="Bar">
              {formatEuro(tag.bar)}
            </td>
            <td data-label="Stand">
              {standText(tag, kassen)}
              {[...(tag.gemeldet && geht(tag, kassen) ? [GEMELDET] : []), ...tag.hinweise].map((h) => (
                <span key={h} className="small muted" style={{ display: "block" }}>
                  {h}
                </span>
              ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Was die Datei über die Kasse sagt, braucht das Finanzamt bei Anschaffung und Außerbetriebnahme (§ 146a Abs. 4 AO) */
function Meldung({ geraete }: { geraete: Vorschau["geraete"] }) {
  if (geraete.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="einlesen-meldung" style={{ gap: 12 }}>
      <h2 id="einlesen-meldung" style={{ margin: 0 }}>
        Kasse beim Finanzamt melden
      </h2>
      <p style={{ margin: 0 }}>
        Jede elektronische Kasse mit TSE meldest du innerhalb eines Monats nach der Anschaffung, ebenso wenn du sie außer Betrieb nimmst (§ 146a Abs. 4 AO). Das
        geht in <NewTabLink href={MEIN_ELSTER}>Mein ELSTER</NewTabLink>. Hast du sie schon gemeldet, ist nichts zu tun.
      </p>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Kasse</th>
            <th scope="col">Seriennummer</th>
            <th scope="col">Seriennummer der TSE</th>
          </tr>
        </thead>
        <tbody>
          {geraete.map((g) => (
            <tr key={g.kasse}>
              <th scope="row" data-label="Kasse">
                {[g.hersteller, g.modell].filter(Boolean).join(" ") || g.kasse}
                {g.software && (
                  <span className="small muted" style={{ display: "block" }}>
                    {g.software}
                  </span>
                )}
              </th>
              <td data-label="Seriennummer">{g.seriennummer ? <KopierWert name="Seriennummer" wert={g.seriennummer} /> : "Steht nicht in der Datei"}</td>
              <td data-label="Seriennummer der TSE">
                {g.tse.length === 0 ? "Steht nicht in der Datei" : g.tse.map((nr) => <KopierWert key={nr} name="Seriennummer der TSE" wert={nr} />)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted" style={{ margin: 0 }}>
        Dazu kommen der Tag der Anschaffung und die Zertifizierungs-ID der TSE. Sie beginnt mit „BSI-K-TR“ und steht in den Unterlagen der Kasse oder beim
        Hersteller.
      </p>
    </section>
  );
}
