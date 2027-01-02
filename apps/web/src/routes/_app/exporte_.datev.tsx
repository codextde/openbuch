import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { z } from "zod/mini";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { JahrAuswahl } from "../../components/Zeitraumwahl.tsx";
import { laufendesJahr, naheJahre } from "../../lib/jahre.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { nummern, UMGEBUNG } from "../../openbuch/datev/begriffe.ts";
import { FruehereMandanten } from "../../openbuch/datev/FruehereMandanten.tsx";
import { Monatsliste } from "../../openbuch/datev/Monatsliste.tsx";
import { Monatsprotokoll } from "../../openbuch/datev/Monatsprotokoll.tsx";
import { type Auftrag, SendenDialog, type Sendewunsch } from "../../openbuch/datev/SendenDialog.tsx";
import { Testhinweis } from "../../openbuch/datev/Testhinweis.tsx";
import { useIstInhaber, useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { getDatevMonat, getDatevMonate, getDatevUmgebungen, getDatevUngeklaert, sendDatev } from "../../server/functions/datev-verbindung.ts";
import type { DatevMonat, DatevMonate } from "../../server/modules/kanzleiversand/index.ts";
import reportStyles from "../../styles/auswertungen.css?url";

const suche = z.object({
  jahr: z.catch(z.optional(z.number().check(z.int(), z.gte(2000), z.lte(2100))), undefined),
  umgebung: z.catch(z.optional(z.enum(["produktion", "sandbox"])), undefined),
  /** Geöffnetes Protokoll eines Monats */
  monat: z.catch(z.optional(z.string().check(z.regex(/^m([1-9]|1[0-2])$/))), undefined),
});

export const Route = createFileRoute("/_app/exporte_/datev")({
  validateSearch: suche,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps: { jahr: gewaehlt, umgebung: wunsch, monat }, context }) => {
    const jahr = gewaehlt ?? laufendesJahr(context.wirtschaftsjahrBeginn, context.berichtsTag);
    const [umgebungen, frueher] = await Promise.all([getDatevUmgebungen(), getDatevUngeklaert()]);
    const umgebung = wunsch && umgebungen.includes(wunsch) ? wunsch : umgebungen[0];
    if (!umgebung) return { jahr, umgebungen, frueher, uebersicht: null, protokoll: null };
    const [uebersicht, protokoll] = await Promise.all([
      getDatevMonate({ data: { umgebung, jahr } }),
      monat ? getDatevMonat({ data: { umgebung, jahr, zeitraum: monat } }) : null,
    ]);
    return { jahr, umgebungen, frueher, uebersicht, protokoll };
  },
  head: () => ({ meta: [{ title: tabTitel("DATEV") }], links: [{ rel: "stylesheet", href: reportStyles }] }),
  component: DatevMonateSeite,
});

const NACHSEHEN_MS = 4_000;

function DatevMonateSeite() {
  const { jahr, umgebungen, frueher, uebersicht, protokoll } = Route.useLoaderData();
  const { wirtschaftsjahr, wirtschaftsjahrBeginn } = Route.useRouteContext();
  const navigate = Route.useNavigate();
  const inhaber = useIstInhaber();
  const umgebung = uebersicht?.umgebung;
  const andere = umgebungen.find((u) => u !== umgebung);
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/exporte">‹ Exporte</Link>
          <h1>DATEV</h1>
          {uebersicht && (
            <Status tone={umgebung === "sandbox" ? "warn" : "info"} detail={`${uebersicht.mandantName} (${nummern(uebersicht.mandant)})`} inline>
              {UMGEBUNG[uebersicht.umgebung]}
            </Status>
          )}
        </div>
        <div className="actions">
          {andere && (
            <Link className="btn" to="/exporte/datev" search={{ jahr, ...(andere === "sandbox" ? { umgebung: andere } : {}) }}>
              Zur {UMGEBUNG[andere]}
            </Link>
          )}
          {uebersicht && (
            <JahrAuswahl
              jahr={jahr}
              jahre={naheJahre(jahr, laufendesJahr(wirtschaftsjahrBeginn))}
              wj={wirtschaftsjahr}
              onWahl={(j) => void navigate({ search: { jahr: j, ...(umgebung === "sandbox" ? { umgebung } : {}) } })}
            />
          )}
        </div>
      </div>
      {uebersicht ? (
        <Uebersicht key={`${umgebung}/${jahr}`} jahr={jahr} uebersicht={uebersicht} protokoll={protokoll} />
      ) : (
        <p className="muted" style={{ maxWidth: 640 }}>
          OpenBuch ist nicht mit DATEV verbunden.{" "}
          {inhaber ? <Link to="/einstellungen/datev">Verbindung einrichten</Link> : "Das richtet ein Inhaber unter Einstellungen › Meine Steuerberatung ein."}
        </p>
      )}
      <FruehereMandanten laeufe={frueher} />
    </>
  );
}

function Uebersicht({ jahr, uebersicht, protokoll }: { jahr: number; uebersicht: DatevMonate; protokoll: DatevMonat | null }) {
  const { monat } = Route.useSearch();
  const router = useRouter();
  const senden = useServerFn(sendDatev);
  const { busy, notice, run } = useAction();
  const [wunsch, setWunsch] = useState<Sendewunsch | null>(null);
  const darfSenden = useRecht("exporte");
  const inhaber = useIstInhaber();
  const { umgebung, monate, entzogen } = uebersicht;
  const laeuft = monate.some((m) => m.stand === "laeuft");
  useEffect(() => {
    if (!laeuft) return;
    const takt = setInterval(() => void router.invalidate(), NACHSEHEN_MS);
    return () => clearInterval(takt);
  }, [laeuft, router]);
  const onSenden = (data: Auftrag) =>
    void run(async () => {
      await senden({ data });
      await router.navigate({
        to: "/exporte/datev",
        search: { jahr, monat: data.zeitraum, ...(umgebung === "sandbox" ? { umgebung } : {}) },
        resetScroll: false,
      });
    }, "Beauftragt. Der Stand steht hier, auch wenn du die Seite verlässt.");
  const zeile = monate.find((m) => m.zeitraum === monat);
  return (
    <div className="stack">
      {umgebung === "sandbox" && <Testhinweis />}
      {entzogen && (
        <div className="banner banner-danger banner-aktion" role="alert">
          <span>
            Die Anmeldung bei DATEV ist abgelaufen. Nichts geht hinaus, bis {inhaber ? "du OpenBuch neu verbindest" : "ein Inhaber OpenBuch neu verbindet"}.
          </span>
          {inhaber && (
            <Link className="btn btn-sm" to="/einstellungen/datev" search={umgebung === "sandbox" ? { umgebung } : {}}>
              Neu verbinden
            </Link>
          )}
        </div>
      )}
      <NoticeBanner notice={notice} />
      <section className="card" aria-label="Monate">
        <Monatsliste
          uebersicht={uebersicht}
          jahr={jahr}
          offen={monat}
          onSenden={darfSenden ? ({ zeitraum, titel }) => setWunsch({ art: "monat", zeitraum, titel }) : null}
        />
      </section>
      {zeile && protokoll && (
        <Monatsprotokoll key={zeile.monat} uebersicht={uebersicht} jahr={jahr} zeile={zeile} protokoll={protokoll} busy={busy} onSenden={setWunsch} />
      )}
      {wunsch && <SendenDialog uebersicht={uebersicht} jahr={jahr} wunsch={wunsch} onSenden={onSenden} onClose={() => setWunsch(null)} />}
    </div>
  );
}
