import { DARLEHEN_LAUFZEITEN, entgeltName, formatEuro, POSTEN_ARTEN } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { UnterlagenCard } from "../../components/UnterlagenCard.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { deletePostenDatei, postenVorgangStornierenFn, savePostenDatei, uploadPostenDatei } from "../../server/functions/posten.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { BelegUeberDialog } from "./BelegUeber.tsx";
import { belegeZuerst } from "./eingabe.ts";
import { GewinnanteilDialog } from "./GewinnanteilDialog.tsx";
import { Offen } from "./PostenListe.tsx";
import { BarDialog, EinbehaltDialog, type PostenDaten, ZinsenDialog } from "./Vorgaenge.tsx";

/* Ein sonstiger Posten: Bestand, Bewegungen, Buchungen daran, Unterlagen und was rechtlich gilt */

export function Bestand({ d }: { d: PostenDaten }) {
  const { posten: p } = d;
  return (
    <section className="card stack" aria-labelledby="bestand-heading">
      <h2 id="bestand-heading">Bestand</h2>
      {d.auffaellig && (
        <p style={{ margin: 0 }}>
          <Status tone="warn" emphasis="notice">
            {d.auffaellig}
          </Status>
        </p>
      )}
      <dl className="facts facts-lang">
        <dt>Offen</dt>
        <dd className="amount">
          <strong>
            <Offen art={p.art} bestand={d.bestand} bewegungen={d.bewegungen.length} />
          </strong>
        </dd>
        {d.zinsen !== 0 && (
          <>
            <dt>{d.zinsen > 0 ? "Erhaltene Zinsen" : p.art === "stilleBeteiligung" ? "Gezahlter Gewinnanteil" : "Gezahlte Zinsen"}</dt>
            <dd className="amount">{formatEuro(Math.abs(d.zinsen))}</dd>
          </>
        )}
        <dt>Art</dt>
        <dd>{POSTEN_ARTEN[p.art].label}</dd>
        {p.partner && (
          <>
            <dt>Mit wem</dt>
            <dd>{p.partner}</dd>
          </>
        )}
        <dt>Beginn</dt>
        <dd>{formatDate(p.beginn)}</dd>
        {p.ende && (
          <>
            <dt>Ende laut Vertrag</dt>
            <dd>{formatDate(p.ende)}</dd>
          </>
        )}
        {p.betrag !== null && (
          <>
            <dt>Betrag laut Vertrag</dt>
            <dd className="amount">{formatEuro(p.betrag)}</dd>
          </>
        )}
        {p.zinssatz !== null && (
          <>
            <dt>Zinssatz</dt>
            <dd>{(p.zinssatz / 100).toLocaleString("de-DE")} % im Jahr</dd>
          </>
        )}
        {p.art === "gesellschafterdarlehen" && (
          <>
            <dt>Restlaufzeit beim Anlegen</dt>
            <dd>{DARLEHEN_LAUFZEITEN[p.laufzeit].replace(/^Restlaufzeit /, "")}</dd>
          </>
        )}
        <dt>Konto</dt>
        <dd className="mono">
          <Link to="/konten/$konto" params={{ konto: d.konto }}>
            {d.konto}
          </Link>
        </dd>
      </dl>
      {p.notiz && (
        <p className="small muted" style={{ margin: 0 }}>
          {p.notiz}
        </p>
      )}
    </section>
  );
}

const BELEG_KNOPF = {
  gesellschafterdarlehen: {
    knopf: "Beleg damit bezahlt",
    title: "Gleich an den Lieferanten ausgezahlt",
    erklaerung: "Der Gesellschafter hat den Beleg direkt bezahlt. Der Beleg ist damit beglichen, das Darlehen wächst um den Betrag.",
  },
  anzahlung: {
    knopf: "Mit Beleg verrechnen",
    title: "Anzahlung mit dem Beleg verrechnen",
    erklaerung: "Die Rechnung zur Anzahlung ist da und gebucht. Die Anzahlung begleicht sie bis zu diesem Betrag.",
  },
} as const;

/** Knöpfe für alles, was nicht über die Bank läuft */
export function Buchen({ d }: { d: PostenDaten }) {
  const [offen, setOffen] = useState<"einbehalt" | "zinsen" | "bar" | "beleg" | null>(null);
  const [buchhaltung, kasse, buchen] = [useRecht("buchhaltung"), useRecht("kasse"), useRecht("buchen")];
  const { art, id } = d.posten;
  const beleg = art === "gesellschafterdarlehen" || art === "anzahlung" ? BELEG_KNOPF[art] : null;
  const zu = () => setOffen(null);
  return (
    <section className="card stack" aria-labelledby="buchen-heading">
      <h2 id="buchen-heading">Buchen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Zahlungen über das Konto ordnest du in der <Link to="/bank">Bank</Link> diesem Posten zu, auch in Teilen.
      </p>
      {buchhaltung && (
        <div className="actions posten-knoepfe">
          {d.vorgaenge.includes("einbehalt") && d.bestand !== 0 && (
            <button type="button" className="btn" onClick={() => setOffen("einbehalt")}>
              Teil einbehalten
            </button>
          )}
          {d.vorgaenge.includes("zinsen") && (
            <button type="button" className="btn" onClick={() => setOffen("zinsen")}>
              {art === "stilleBeteiligung" ? "Gewinnanteil gutschreiben" : "Zinsen zuschreiben"}
            </button>
          )}
          {beleg && buchen && d.belege && d.belege.length > 0 && (art !== "anzahlung" || d.bestand < 0) && (
            <button type="button" className="btn" onClick={() => setOffen("beleg")}>
              {beleg.knopf}
            </button>
          )}
          {kasse && (
            <button type="button" className="btn" onClick={() => setOffen("bar")}>
              Bar buchen
            </button>
          )}
        </div>
      )}
      {offen === "einbehalt" && <EinbehaltDialog d={d} onClose={zu} />}
      {offen === "zinsen" && (art === "stilleBeteiligung" ? <GewinnanteilDialog d={d} onClose={zu} /> : <ZinsenDialog d={d} onClose={zu} />)}
      {offen === "bar" && <BarDialog d={d} onClose={zu} />}
      {offen === "beleg" && beleg && (
        <BelegUeberDialog
          title={beleg.title}
          erklaerung={beleg.erklaerung}
          ziel={{ postenId: id }}
          belege={belegeZuerst(d.belege ?? [], d.posten.partner)}
          heute={d.today}
          hoechstens={art === "anzahlung" ? -d.bestand : null}
          onClose={zu}
        />
      )}
    </section>
  );
}

type Bewegung = PostenDaten["bewegungen"][number];

/** Der Text führt dorthin, wo die Bewegung entstand und wieder aufgehoben wird */
function Woher({ b }: { b: Bewegung }) {
  const [bank, kasse, belege, verkauf] = [useRecht("bank", "lesen"), useRecht("kasse", "lesen"), useRecht("belege", "lesen"), useRecht("verkauf", "lesen")];
  const text = b.text || "Ohne Text";
  if (b.quelle === "bank" && b.verweis && bank)
    return (
      <Link to="/bank" search={{ umsatz: b.verweis, konto: "alle", filter: "alle" }}>
        {text}
      </Link>
    );
  if (b.quelle === "kasse" && kasse) return <Link to="/kasse">{text}</Link>;
  if (b.quelle === "beleg" && b.verweis && belege)
    return (
      <Link to="/belege/$id" params={{ id: b.verweis }}>
        {text}
      </Link>
    );
  if (b.quelle === "rechnung" && b.verweis && verkauf)
    return (
      <Link to="/rechnungen/$id" params={{ id: b.verweis }}>
        {text}
      </Link>
    );
  return text;
}

const QUELLE = { bank: "Bank", kasse: "Kasse", beleg: "Beleg", buchung: "Buchung", rechnung: "Rechnung", uebernahme: "Übernommen" } as const;

export function Bewegungen({ d }: { d: PostenDaten }) {
  const router = useRouter();
  const stornieren = useServerFn(postenVorgangStornierenFn);
  const { busy, notice, run } = useAction();
  const [wahl, setWahl] = useState<Bewegung | null>(null);
  const darf = useRecht("buchhaltung");
  const onStorno = (b: Bewegung) =>
    void run(async () => {
      await stornieren({ data: b.id });
      await router.invalidate();
    }, "Buchung storniert.");
  return (
    <section className="card stack" aria-labelledby="bewegungen-heading">
      <h2 id="bewegungen-heading">Bewegungen</h2>
      <NoticeBanner notice={notice} />
      {d.bewegungen.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Noch nichts gebucht. Sobald du eine Zahlung zuordnest, steht sie hier.
        </p>
      ) : (
        <table className="report-table stack-table">
          <thead>
            <tr>
              <th scope="col">Datum</th>
              <th scope="col">Was</th>
              <th scope="col" className="num">
                Betrag
              </th>
              {darf && (
                <th scope="col">
                  <span className="visually-hidden">Aktion</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {d.bewegungen.map((b) => (
              <tr key={`${b.quelle}-${b.id}-${b.gegen}`}>
                <th scope="row" data-label="Datum">
                  {formatDate(b.datum)}
                </th>
                <td data-label="Was">
                  <Woher b={b} />
                  <span className="small muted posten-info">
                    {[QUELLE[b.quelle], b.teil === "zins" && entgeltName(d.posten.art), b.gegen && "aufgehoben"].filter(Boolean).join(" · ")}
                  </span>
                </td>
                <td className="num" data-label="Betrag">
                  {formatEuro(b.betrag)}
                </td>
                {darf && (
                  <td className="posten-aktion">
                    {b.stornierbar && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        aria-label={`${b.text} vom ${formatDate(b.datum)} stornieren`}
                        onClick={() => setWahl(b)}
                      >
                        Stornieren
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ConfirmDialog
        open={wahl !== null}
        title="Buchung stornieren?"
        confirmLabel="Stornieren"
        danger
        onConfirm={() => wahl && onStorno(wahl)}
        onClose={() => setWahl(null)}
      >
        <p>OpenBuch bucht {wahl ? formatEuro(Math.abs(wahl.betrag)) : ""} am selben Tag zurück. Beide Buchungen bleiben sichtbar.</p>
      </ConfirmDialog>
    </section>
  );
}

export function Unterlagen({ d }: { d: PostenDaten }) {
  const [upload, save, remove] = [useServerFn(uploadPostenDatei), useServerFn(savePostenDatei), useServerFn(deletePostenDatei)];
  return (
    <UnterlagenCard
      files={d.dateien}
      today={d.today}
      einleitung="Vertrag, Übergabeprotokoll und was sonst dazugehört. Wer das Recht „Buchhaltung“ hat, sieht sie."
      beispiele="Etwa „Mietvertrag“ oder „Darlehensvertrag“."
      adresse="/api/posten-unterlage"
      upload={(form) => {
        form.set("postenId", d.posten.id);
        return upload({ data: form });
      }}
      save={(id, input) => save({ data: { id, input } })}
      remove={(id) => remove({ data: { id } })}
    />
  );
}

export function Rechtliches({ hinweise }: { hinweise: readonly string[] }) {
  if (hinweise.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="recht-heading">
      <h2 id="recht-heading">Was dabei gilt</h2>
      <ul className="posten-recht small">
        {hinweise.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </section>
  );
}
