import { formatEuro, kalenderjahr, lohnbueroArt, lohnbueroSeite } from "@haben/core";
import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useRef, useState } from "react";
import { Field } from "../../../../components/Field.tsx";
import { FormDialog } from "../../../../components/FormDialog.tsx";
import { monatTitel, QUELLE_TEXT, ZU_ZAHLEN_AN, ZU_ZAHLEN_ARTEN, ZU_ZAHLEN_NAME } from "../../../../components/lohnbuero/posten.ts";
import { NewTabLink } from "../../../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../../../components/NoticeBanner.tsx";
import { Status } from "../../../../components/Status.tsx";
import { UploadButton } from "../../../../components/UploadButton.tsx";
import { formatDate, formatSize } from "../../../../lib/format.ts";
import { tabTitel } from "../../../../lib/tab-titel.ts";
import { useAction } from "../../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../../lib/use-submit-check.ts";
import { getLohnbuchung, lohnbuchungDateienFn, lohnbuchungStornierenFn } from "../../../../server/functions/lohnbuero.ts";
import styles from "../../../../styles/auswertungen.css?url";

/** Eine Lohnbuchung: Zeilen, was davon offen ist, Unterlagen, Storno und Korrektur */
export const Route = createFileRoute("/_app/lohn/buchungen/$id")({
  loader: async ({ params }) => {
    const buchung = await getLohnbuchung({ data: { id: params.id } });
    if (!buchung) throw notFound();
    return buchung;
  },
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(loaderData ? `Lohn ${monatTitel(loaderData.monat)}` : "Lohnbuchung") }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: LohnbuchungPage,
});

type Buchung = NonNullable<Awaited<ReturnType<typeof getLohnbuchung>>>;

function KopfStatus({ b }: { b: Buchung }) {
  if (b.storno) return <Status detail={`am ${formatDate(b.storno.am.slice(0, 10))}`}>Storniert</Status>;
  const offen = Object.values(b.offen).reduce((s, betrag) => s + betrag, 0);
  if (offen === 0) return <Status tone="ok">Bezahlt</Status>;
  return (
    <Status tone="warn" emphasis="notice" detail={formatEuro(offen)}>
      Offen
    </Status>
  );
}

function StornoHinweis({ b }: { b: Buchung }) {
  if (b.storno) {
    return (
      <p className="banner" role="note">
        Storniert: {b.storno.grund}{" "}
        {b.ersetztDurch && (
          <Link to="/lohn/buchungen/$id" params={{ id: b.ersetztDurch }}>
            Zur berichtigten Buchung
          </Link>
        )}
      </p>
    );
  }
  if (!b.ersetztId) return null;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Ersetzt eine{" "}
      <Link to="/lohn/buchungen/$id" params={{ id: b.ersetztId }}>
        stornierte Buchung
      </Link>
      .
    </p>
  );
}

function ZuZahlen({ b }: { b: Buchung }) {
  const summe = (art: (typeof ZU_ZAHLEN_ARTEN)[number]) => b.zeilen.filter((z) => z.art === art).reduce((s, z) => s + z.betrag, 0);
  const arten = ZU_ZAHLEN_ARTEN.filter((art) => summe(art) !== 0);
  if (b.storno || arten.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="lohn-zahlen">
      <h2 id="lohn-zahlen" style={{ margin: 0 }}>
        Zu zahlen
      </h2>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Zahlung</th>
            <th scope="col">Fällig</th>
            <th scope="col" className="num">
              Betrag
            </th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {arten.map((art) => {
            const faellig = b.faellig[art];
            return (
              <tr key={art}>
                <th scope="row" data-label="Zahlung">
                  {ZU_ZAHLEN_NAME[art]} <span className="small muted">{ZU_ZAHLEN_AN[art]}</span>
                </th>
                <td data-label="Fällig">{faellig ? formatDate(faellig) : "nach Vereinbarung"}</td>
                <td className="num" data-label="Betrag">
                  {formatEuro(summe(art))}
                </td>
                <td data-label="Status">
                  {b.offen[art] === 0 ? (
                    <Status tone="ok">Bezahlt</Status>
                  ) : (
                    <Status
                      tone="warn"
                      emphasis={faellig && faellig < b.today ? "urgent" : "notice"}
                      detail={b.offen[art] === summe(art) ? undefined : `noch ${formatEuro(b.offen[art])}`}
                    >
                      Offen
                    </Status>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted" style={{ margin: 0 }}>
        Als bezahlt gilt, was du in der <Link to="/bank">Bank</Link> als Lohn, Lohnsteuer oder SV-Beiträge zugeordnet hast; die ältesten Beträge zuerst.
      </p>
    </section>
  );
}

function Zeilen({ b }: { b: Buchung }) {
  return (
    <section className="card stack" aria-labelledby="lohn-zeilen">
      <h2 id="lohn-zeilen" style={{ margin: 0 }}>
        Gebuchte Zeilen
      </h2>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Zeile</th>
            <th scope="col">Konto</th>
            <th scope="col" className="num">
              Soll
            </th>
            <th scope="col" className="num">
              Haben
            </th>
          </tr>
        </thead>
        <tbody>
          {b.zeilen.map((z, i) => {
            const imSoll = (lohnbueroSeite(z.art) === "soll") === z.betrag >= 0;
            const kost = [z.kost1, z.kost2].filter(Boolean).join(", ");
            const info = [z.ust !== 0 && `darin ${formatEuro(z.ust)} Umsatzsteuer`, kost && `Kostenstelle ${kost}`].filter(Boolean).join(" · ");
            return (
              <tr key={i}>
                <th scope="row" data-label="Zeile">
                  {lohnbueroArt(z.art).label}
                  {z.text && ` · ${z.text}`}
                  {info && <span className="small muted lohn-zeile-info">{info}</span>}
                </th>
                <td data-label="Konto">
                  <Link to="/konten/$konto" params={{ konto: z.konto }}>
                    {z.konto}
                  </Link>
                </td>
                <td className="num" data-label="Soll">
                  {imSoll ? formatEuro(Math.abs(z.betrag)) : null}
                </td>
                <td className="num" data-label="Haben">
                  {imSoll ? null : formatEuro(Math.abs(z.betrag))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted" style={{ margin: 0 }}>
        Gebucht am {formatDate(b.buchungsdatum)}, {QUELLE_TEXT[b.quelle]}.{" "}
        <Link to="/buchungen" search={{ jahr: kalenderjahr(b.monat), monat: Number(b.monat.slice(5, 7)), herkunft: "lohnbuero" }}>
          Im Journal ansehen
        </Link>
      </p>
    </section>
  );
}

function Unterlagen({ b }: { b: Buchung }) {
  const router = useRouter();
  const anhaengen = useServerFn(lohnbuchungDateienFn);
  const { busy, notice, run } = useAction();
  const hochladen = (files: File[]) =>
    run(async () => {
      const data = new FormData();
      data.set("id", b.id);
      for (const file of files) data.append("file", file);
      await anhaengen({ data });
      await router.invalidate();
    }, "Angehängt.");
  return (
    <section className="card stack" aria-labelledby="lohn-unterlagen">
      <h2 id="lohn-unterlagen" style={{ margin: 0 }}>
        Unterlagen
      </h2>
      {b.dateien.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Noch keine. Häng das Lohnjournal oder den Buchungsbeleg des Lohnbüros an, er ist der Beleg zu dieser Buchung.
        </p>
      ) : (
        <ul className="lohn-unterlagen">
          {b.dateien.map((d) => (
            <li key={d.id}>
              <NewTabLink href={`/api/lohnbuchung/${b.id}/${d.id}`}>{d.filename}</NewTabLink> <span className="small muted">{formatSize(d.size)}</span>
            </li>
          ))}
        </ul>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions">
        <UploadButton multiple accept="application/pdf,image/jpeg,image/png,image/webp,.csv,.txt" inputLabel="Unterlagen" disabled={busy} onFiles={hochladen}>
          Datei anhängen
        </UploadButton>
      </div>
    </section>
  );
}

type Hinweis = Extract<Awaited<ReturnType<typeof lohnbuchungStornierenFn>>, { ok: false }>["hinweise"][number];

function StornoDialog({ b, onClose }: { b: Buchung; onClose: () => void }) {
  const router = useRouter();
  const stornieren = useServerFn(lohnbuchungStornierenFn);
  const { busy, notice, run } = useAction();
  const [grund, setGrund] = useState("");
  const [hinweise, setHinweise] = useState<Hinweis[]>([]);
  const { form, error, check } = useSubmitCheck({ grund: grund.trim().length < 3 ? "Nenne den Grund des Stornos." : null });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      const ergebnis = await stornieren({ data: { id: b.id, grund: grund.trim(), gesehen: hinweise.map((h) => h.art) } });
      if (!ergebnis.ok) {
        setHinweise(ergebnis.hinweise);
        return;
      }
      await router.invalidate();
      onClose();
    });
  };
  return (
    <FormDialog open title={`Lohnbuchung ${monatTitel(b.monat)} stornieren?`} onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p className="small muted">
          OpenBuch bucht {formatEuro(b.summe)} am {formatDate(b.buchungsdatum)} zurück. Die Buchung bleibt sichtbar. Willst du nur etwas ändern, nimm
          „Korrigieren“.
        </p>
        <Field label="Grund" error={error("grund")}>
          {(control) => <input {...control} value={grund} maxLength={500} onChange={(e) => setGrund(e.target.value)} required />}
        </Field>
        {hinweise.map((h) => (
          <p key={h.art} className="banner" role="alert">
            {h.text}
          </p>
        ))}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-destructive" disabled={busy}>
            {hinweise.length > 0 ? "Trotzdem stornieren" : "Stornieren"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

function LohnbuchungPage() {
  const b = Route.useLoaderData();
  const [storno, setStorno] = useState(false);
  const knopf = useRef<HTMLButtonElement>(null);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › <Link to="/lohn/buchungen">Lohnbuchungen</Link>
          </div>
          <div className="title-with-status">
            <h1>
              Lohn {monatTitel(b.monat)}
              {b.bezeichnung && ` · ${b.bezeichnung}`}
            </h1>
            <KopfStatus b={b} />
          </div>
        </div>
        {!b.storno && (
          <div className="actions">
            <button ref={knopf} type="button" className="btn btn-danger" onClick={() => setStorno(true)}>
              Stornieren
            </button>
            <Link to="/lohn/buchungen/neu" search={{ korrektur: b.id }} className="btn">
              Korrigieren
            </Link>
          </div>
        )}
      </div>
      <StornoHinweis b={b} />
      <div className="stack" style={{ gap: 24 }}>
        <ZuZahlen b={b} />
        <Zeilen b={b} />
        <Unterlagen b={b} />
      </div>
      {storno && <StornoDialog b={b} onClose={() => setStorno(false)} />}
    </>
  );
}
