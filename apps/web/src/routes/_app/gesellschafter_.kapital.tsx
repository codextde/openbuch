import { formatEuro, isKommanditgesellschaft, stellenName } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { type KapitalDaten, KontenKarte, type KapitalZeile } from "../../openbuch/gesellschafter/KontenKarte.tsx";
import { GesellschafterKopf } from "../../openbuch/gesellschafter/Kopf.tsx";
import { OhneBilanz } from "../../openbuch/gesellschafter/OhneBilanz.tsx";
import { UmbuchenDialog } from "../../openbuch/gesellschafter/UmbuchenDialog.tsx";
import { VerteilenDialog } from "../../openbuch/gesellschafter/VerteilenDialog.tsx";
import { bucheEinlageFn, getKapitalkonten } from "../../server/functions/gesellschafter-kapital.ts";
import styles from "../../styles/auswertungen.css?url";

/* Kapitalkonten je Gesellschafter mit ihrer Entwicklung im Jahr (§ 120 Abs. 2 HGB) */

export const Route = createFileRoute("/_app/gesellschafter_/kapital")({
  validateSearch: z.object({ jahr: z.number().int().min(2000).max(2100).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr }),
  loader: ({ deps }) => getKapitalkonten({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Kapitalkonten") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: KapitalPage,
});

function KapitalPage() {
  const data = Route.useLoaderData();
  const kopf = <GesellschafterKopf jahr={{ seite: "/gesellschafter/kapital", year: data.year }} />;
  if (!data.kapital)
    return (
      <>
        {kopf}
        <OhneBilanz rechtsform={data.rechtsform} gesellschaft={data.gesellschaft} year={data.year} was="Kapitalkonten" />
      </>
    );
  return (
    <>
      {kopf}
      <Konten key={data.year} data={data} kapital={data.kapital} />
    </>
  );
}

type Data = Awaited<ReturnType<typeof getKapitalkonten>>;

function Konten({ data, kapital }: { data: Data; kapital: KapitalDaten }) {
  const router = useRouter();
  const buche = useServerFn(bucheEinlageFn);
  const { busy, notice, run } = useAction();
  const [dialog, setDialog] = useState<{ art: "umbuchen"; zeile: KapitalZeile } | { art: "verteilen" } | null>(null);
  const neuLaden = () => router.invalidate({ sync: true });
  const kg = isKommanditgesellschaft(data.rechtsform);
  // Buchungstag im gezeigten Jahr: heute, sonst sein letzter Tag
  const vorbei = data.heute > kapital.jahr.bis;
  const tag = vorbei ? kapital.jahr.bis : data.heute;
  const einlageBuchen = (zeile: KapitalZeile) => {
    const ab = zeile.gesellschafter.einlagen.at(-1)?.validFrom ?? kapital.jahr.von;
    const date = ab > kapital.jahr.von && ab <= tag ? ab : kapital.jahr.von;
    void run(
      async () => {
        await buche({ data: { partnerNumber: zeile.gesellschafter.number, date } });
        await neuLaden();
      },
      `Einlage von ${zeile.gesellschafter.name} zum ${formatDate(date)} gebucht.`,
    );
  };

  if (kapital.rows.length === 0)
    return (
      <section className="card stack">
        <h2>Noch keine Gesellschafter</h2>
        <p>Trag zuerst ein, wer beteiligt ist. Danach stehen hier Einlagen, Entnahmen und Gewinnanteile je Person.</p>
        <div className="actions">
          <Link className="btn btn-primary" to="/gesellschafter">
            Gesellschafter eintragen
          </Link>
        </div>
      </section>
    );
  return (
    <div className="stack" style={{ gap: 24 }}>
      <NoticeBanner notice={notice} />
      {data.offen.length > 0 && !data.abgeschlossen && (
        <div className="banner banner-warn">
          <span>
            Zu Beginn des Jahres gehören {formatEuro(data.offen.reduce((s, o) => s + o.betrag, 0))} Kapital noch keinem Gesellschafter. Verteile sie, sonst
            fehlen sie in den Kapitalkonten.
          </span>
          <button type="button" className="btn" onClick={() => setDialog({ art: "verteilen" })}>
            Verteilen
          </button>
        </div>
      )}
      {kapital.rows.map((zeile) => (
        <KontenKarte key={zeile.gesellschafter.number} zeile={zeile} zeigeRolle={kg}>
          {!data.abgeschlossen && (
            <>
              {zeile.vereinbart > (zeile.konten.fest?.ende ?? 0) && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => einlageBuchen(zeile)}>
                  Vereinbarte Einlage buchen
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                aria-label={`Kapital von ${zeile.gesellschafter.name} umbuchen`}
                onClick={() => setDialog({ art: "umbuchen", zeile })}
              >
                Umbuchen
              </button>
            </>
          )}
        </KontenKarte>
      ))}
      <OhneZuordnung data={data} kapital={kapital} />
      {dialog?.art === "umbuchen" && <UmbuchenDialog zeile={dialog.zeile} tag={tag} onClose={() => setDialog(null)} onDone={neuLaden} />}
      {dialog?.art === "verteilen" && (
        <VerteilenDialog year={data.year} rows={kapital.rows} offen={data.offen} onClose={() => setDialog(null)} onDone={neuLaden} />
      )}
    </div>
  );
}

/** Bewegungen des Jahres auf Kapitalkonten, an denen keine Person steht */
function OhneZuordnung({ data, kapital }: { data: Data; kapital: KapitalDaten }) {
  const zeilen = kapital.ohneZuordnung.flatMap(({ rolle, konten }) =>
    Object.entries(konten).flatMap(([stelle, k]) => {
      const bewegung = k.ende - k.anfang;
      return bewegung === 0 ? [] : [{ name: stellenName(stelle as keyof typeof konten, rolle), bewegung }];
    }),
  );
  if (zeilen.length === 0) return null;
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>Ohne Gesellschafter</h2>
      <p style={{ margin: 0 }}>
        {zeilen.map((z) => `${z.name} ${formatEuro(z.bewegung)}`).join(", ")}. An diesen Buchungen steht keine Person.{" "}
        <Link to="/jahreserklaerung/$jahr" params={{ jahr: String(data.year) }} hash="zuordnung">
          Einlagen und Entnahmen zuordnen
        </Link>
      </p>
    </section>
  );
}
