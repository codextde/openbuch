import { AuswertungenReiter } from "../../openbuch/auswertungen/Reiter.tsx";
import { formatTaxRate, planMonate, planZeileSchluessel, VON_HAND_AUSGENOMMEN, wirtschaftsjahr, type PlanZeile, type TaxRate } from "@haben/core";
import { Link, createFileRoute, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { PlanAusgenommen } from "../../components/PlanAusgenommen.tsx";
import { PlanTabelle } from "../../components/PlanTabelle.tsx";
import { PlanVeraenderung } from "../../components/PlanVeraenderung.tsx";
import { PlanVorgaben, prozentText, useReglerEingabe } from "../../components/PlanVorgaben.tsx";
import { PlanWahl, PlanWerkzeug } from "../../components/PlanWahl.tsx";
import { PlanWerteDialog, type PlanWerteZiel } from "../../components/PlanWerteDialog.tsx";
import { JahrAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { formatDate } from "../../lib/format.ts";
import { jahrText, KALENDERJAHR, zeitraumSchritt } from "../../lib/jahre.ts";
import { MAX_UEBERNOMMEN, planungSuche } from "../../lib/planung-suche.ts";
import { PLAN_NAME_MAX, postenName } from "../../lib/plan-posten.ts";
import { darf } from "../../lib/rollen.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction, type Notice } from "../../lib/use-action.ts";
import { useFokusInListe } from "../../lib/use-fokus-in-liste.ts";
import { useFokusNachSperre } from "../../lib/use-fokus-nach-sperre.ts";
import { createBwaPlan, deleteBwaPlan, getBwaPlanSeite, updateBwaPlan } from "../../server/functions/bwa-plan.ts";
import type { Plan, PlanEingabe, PlanSeite, PlanVorschlag } from "../../server/modules/auswertungen/index.ts";
import styles from "../../styles/auswertungen.css?url";
import planStyles from "../../styles/plan.css?url";

/*
 * Planung (#1611): ein oder mehrere Pläne je Wirtschaftsjahr, einer davon aktiv. Ohne Plan zeigt die Seite den Vorschlag und legt ihn an, wie er dasteht. Jahr,
 * Vorgaben, Übernommenes und geöffnete Zeile stehen in der Adresse.
 */

export const Route = createFileRoute("/_app/auswertungen_/planung")({
  validateSearch: planungSuche,
  loaderDeps: ({ search: { zeile: _, uebernommen: _u, leer: _l, ...deps } }) => deps,
  loader: ({ deps: { jahr, regler = 0, verteilung = "saisonal", raten = {}, plan, neu } }) =>
    getBwaPlanSeite({ data: { jahr, vorgaben: { regler, verteilung, reglerJeKostenart: raten, plan, neu: neu === 1 } } }),
  head: () => ({ meta: [{ title: tabTitel("Planung") }], links: [styles, planStyles].map((href) => ({ rel: "stylesheet", href })) }),
  component: PlanungPage,
});

function PlanungPage() {
  const seite = Route.useLoaderData();
  const { user, wirtschaftsjahr: wj } = Route.useRouteContext();
  const navigate = useNavigate({ from: Route.fullPath });
  const { jahr, jahre, plan, vorschlag } = seite;
  const schreiben = darf(user.role, "inhaber");
  const ziel = (schritt: 1 | -1) => {
    const s = zeitraumSchritt({ jahr, code: KALENDERJAHR }, schritt, wj);
    return s && jahre.includes(s.ziel.jahr) ? { label: s.label, link: { to: "/auswertungen/planung" as const, search: { jahr: s.ziel.jahr } } } : null;
  };
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/auswertungen">Auswertungen</Link> › Planung
          </div>
          <h1>Planung {jahrText(jahr, wj)}</h1>
        </div>
        <div className="actions">
          <Zeitraumwahl label="Jahr wählen" zurueck={ziel(-1)} vor={ziel(1)}>
            <JahrAuswahl
              jahr={jahr}
              jahre={[...new Set([...jahre, jahr])].sort((a, b) => b - a)}
              wj={wj}
              onWahl={(j) => void navigate({ search: { jahr: j } })}
            />
          </Zeitraumwahl>
          <Link className="btn" to="/auswertungen/bwa" search={{ jahr }}>
            BWA
          </Link>
          <PlanWahl key={`${jahr}-${plan?.id ?? "neu"}`} seite={seite} schreiben={schreiben} jahrName={(j) => jahrText(j, wj)} />
        </div>
      </div>
      <AuswertungenReiter aktiv="planung" jahr={jahr} />
      <PlanInhalt key={jahr} seite={seite} schreiben={schreiben} />
      {!plan && !vorschlag && (
        <section className="card">
          <p className="muted">
            Für {jahrText(jahr, wj)} gibt es keinen Plan.{schreiben && " Anlegen lässt er sich für das letzte, das laufende und das nächste Jahr."}
          </p>
        </section>
      )}
    </>
  );
}

interface Aktion {
  busy: boolean;
  setNotice: (notice: Notice) => void;
  /**
   * Speichert, lädt neu und meldet den Erfolg, ohne `art` mit Fokus: Der Knopf dazu ist danach weg. `ruhig` bleibt die Seite an
   * ihrer Stelle
   */
  speichern: (arbeit: () => Promise<unknown>, erfolg: string, art?: { ruhig: true }) => Promise<void>;
}

/** Hält die Meldung über den Wechsel zwischen Vorschlag und gespeichertem Plan */
function PlanInhalt({ seite, schreiben }: { seite: PlanSeite; schreiben: boolean }) {
  const router = useRouter();
  const { busy, notice, setNotice, run } = useAction();
  const { plan, vorschlag } = seite;
  useFokusNachSperre(busy);
  const speichern: Aktion["speichern"] = async (arbeit, erfolg, art) => {
    const ok = await run(async () => {
      await arbeit();
      await router.invalidate({ sync: true });
    });
    if (ok) setNotice({ tone: "ok", text: erfolg, ...(art ?? { fokus: true }) });
  };
  const aktion = { busy, setNotice, speichern };
  return (
    <>
      <NoticeBanner notice={notice} />
      {plan && <GespeicherterPlan key={plan.id} seite={seite} plan={plan} schreiben={schreiben} aktion={aktion} />}
      {vorschlag && <NeuerPlan seite={seite} vorschlag={vorschlag} aktion={aktion} />}
    </>
  );
}

const hinweis = (text: ReactNode) => (
  <div className="banner banner-info" role="note">
    {text}
  </div>
);

interface PlanProps {
  seite: PlanSeite;
  schreiben: boolean;
  aktion: Aktion;
}

/** Die Zeilen des Vorschlags mit dem, was laut Adresse übernommen ist; der Schlüssel hängt nicht am Betrag und gilt nach neuen Vorgaben weiter */
function useUebernommen(vorschlag: readonly PlanZeile[], setNotice: Aktion["setNotice"]) {
  const { uebernommen = [] } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const merken = useFokusInListe(false);
  const zeilen = vorschlag.map((z) => (uebernommen.includes(planZeileSchluessel(z)) ? { ...z, ausgenommen: null } : z));
  const planen = (zeile: PlanZeile, ja: boolean, knopf: HTMLElement) => {
    if (ja && uebernommen.length >= MAX_UEBERNOMMEN) {
      const text = `Mehr als ${MAX_UEBERNOMMEN} Posten nimmt der Vorschlag nicht auf. Leg den Plan an und übernimm die übrigen danach.`;
      return setNotice({ tone: "info", text });
    }
    const schluessel = planZeileSchluessel(zeile);
    const mit = (bisher: readonly string[] = []) => [...bisher.filter((k) => k !== schluessel), ...(ja ? [schluessel] : [])];
    merken(knopf);
    void navigate({
      search: ({ uebernommen: bisher, ...s }) => {
        const neu = mit(bisher);
        return neu.length > 0 ? { ...s, uebernommen: neu } : s;
      },
      resetScroll: false,
    });
    setNotice({ tone: "ok", text: planText(zeile, ja, "Vorschlag"), ruhig: true });
  };
  return { zeilen, planen };
}

function NeuerPlan({
  seite: { jahr, form, plaene },
  vorschlag,
  aktion: { busy, setNotice, speichern },
}: Omit<PlanProps, "schreiben"> & { vorschlag: PlanVorschlag }) {
  const { wirtschaftsjahr: wj } = Route.useRouteContext();
  const { regler = 0, verteilung = "saisonal", raten = {}, zeile } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const adresse = useRouterState({
    select: ({ location: { pathname, search } }) => (pathname === Route.fullPath ? ((search as { regler?: number }).regler ?? 0) : regler),
  });
  const anlegen = useServerFn(createBwaPlan);
  const waehlen = (wahl: { regler?: number; verteilung?: typeof verteilung; raten?: typeof raten }) =>
    void navigate({ search: (s) => ({ ...s, ...wahl }), resetScroll: false });
  // Eine alte Meldung geht beim Tippen, nicht beim Verlassen des Felds: Das löst schon das Drücken auf einen Knopf aus, er rückte
  // vor dem Loslassen weg und bekäme keinen Klick
  const eingabe = useReglerEingabe(
    { regler, adresse },
    (neu) => waehlen({ regler: neu }),
    () => setNotice(null),
  );
  const verteilen = (neu: typeof verteilung) => {
    setNotice(null);
    waehlen({ verteilung: neu });
  };
  const { zeilen, planen } = useUebernommen(vorschlag.zeilen, setNotice);
  const { basis } = vorschlag;
  const [ratenOffen, setRatenOffen] = useState(false);
  const [name, setName] = useState(`Plan ${plaene.length + 1}`);
  const erfolg = `Plan ${jahrText(jahr, wj)} angelegt.`;
  /** Ein weiterer Plan braucht einen Namen und öffnet sich danach selbst; der erste ist der des Jahres */
  const speichernAls = async (plan: PlanEingabe) => {
    if (plaene.length === 0) return anlegen({ data: { jahr, plan } });
    const { id } = await anlegen({ data: { jahr, plan, name } });
    await navigate({ search: { jahr, plan: id }, replace: true });
  };
  const leerBeginnen = () => {
    const { von, bis } = wirtschaftsjahr(jahr, wj)!;
    void speichern(() => speichernAls({ basis: { von, bis }, verteilung: "gleichmaessig", regler: 0, reglerJeKostenart: {}, zeilen: [] }), erfolg);
  };
  const leererPlan = (
    <button type="button" className="btn" disabled={busy} onClick={leerBeginnen}>
      Leer beginnen
    </button>
  );
  if (!basis) {
    return (
      <section className="card">
        <p className="muted">
          Ein Vorschlag braucht mindestens einen vollen gebuchten Monat. Buche zuerst <Link to="/belege">Belege</Link> und{" "}
          <Link to="/rechnungen">Rechnungen</Link>, oder trag die Beträge von Hand ein.
        </p>
        <div className="actions">{leererPlan}</div>
      </section>
    );
  }
  const monateDerBasis = planMonate(basis).length;
  const planAnlegen = () => {
    setNotice(null);
    if (!eingabe.pruefen()) return;
    // Gespeichert wird nur, was die Tabelle zeigt: Eine Eingabe direkt vor dem Klick muss erst gerechnet sein
    if (!eingabe.gilt || ratenOffen || router.state.isLoading) {
      eingabe.uebernehmen();
      // Verlässt das Feld einer Kostenart und übernimmt es damit
      if (ratenOffen && document.activeElement instanceof HTMLElement) document.activeElement.blur();
      return setNotice({ tone: "info", text: "Noch nicht angelegt: Die Vorgaben haben sich gerade geändert. Prüf den Vorschlag und leg ihn dann an." });
    }
    const plan = { basis: { von: basis.von, bis: basis.bis }, verteilung, regler, reglerJeKostenart: raten, zeilen };
    void speichern(() => speichernAls(plan), erfolg);
  };
  return (
    <>
      <section className="card" aria-labelledby="plan-neu-titel">
        <h2 id="plan-neu-titel">Plan anlegen</h2>
        <p className="intro-absatz">
          Vorschlag aus deinen Buchungen vom {formatDate(basis.von)} bis {formatDate(basis.bis)}, dazu Dauerbelege, wiederkehrende Rechnungen, Abschreibungen
          und Darlehenszinsen. Der Plan bucht nichts.
        </p>
        {monateDerBasis < 12 &&
          hinweis(
            `Gebucht ${monateDerBasis === 1 ? "ist erst ein voller Monat" : `sind erst ${monateDerBasis} volle Monate`}. Geschätztes hat in den fehlenden Monaten den Durchschnitt der vorhandenen.`,
          )}
        {vorschlag.andereGewinnermittlung &&
          hinweis("Im Zeitraum der Buchungen galt eine andere Gewinnermittlung. Beträge können in einem anderen Monat stehen.")}
        <PlanVorgaben eingabe={eingabe} verteilung={verteilung} onVerteilung={verteilen} />
        {regler !== 0 &&
          !zeilen.some((z) => z.basis !== null && z.ausgenommen === null) &&
          hinweis("Nichts in diesem Vorschlag ist geschätzt, die Veränderung wirkt hier nicht.")}
        <PlanVeraenderung
          zeilen={zeilen}
          entwicklung={vorschlag.veraenderung}
          regler={regler}
          raten={raten}
          onRaten={(neu) => {
            setNotice(null);
            waehlen({ raten: neu });
          }}
          onOffen={setRatenOffen}
        />
        {plaene.length > 0 && (
          <Field label="Name des Plans">
            {(control) => <input {...control} required maxLength={PLAN_NAME_MAX} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
        )}
        <div className="actions">
          {/* Drücken verlässt das Feld nicht: Sonst könnte der neue Vorschlag schon vor dem Loslassen da sein, und der Klick speicherte ihn
              ungesehen. Was im Feld steht, übernimmt planAnlegen */}
          <button type="button" className="btn btn-primary" disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={planAnlegen}>
            Plan anlegen
          </button>
          {leererPlan}
        </div>
      </section>
      <PlanAusgenommen form={form} zeilen={zeilen} busy={busy} onUebernehmen={(z, knopf) => planen(z, true, knopf)} />
      <PlanTabelle
        form={form}
        zeilen={zeilen}
        monate={planMonate(wirtschaftsjahr(jahr, wj)!)}
        titel={`Vorschlag ${jahrText(jahr, wj)}`}
        jahr={jahrText(jahr, wj)}
        offen={zeile}
        busy={busy}
        onAusnehmen={(z, knopf) => planen(z, false, knopf)}
      />
    </>
  );
}

const planText = (z: PlanZeile, ja: boolean, wo: "Plan" | "Vorschlag") => `${postenName(z)} zählt im ${wo} ${ja ? "jetzt mit" : "nicht mehr"}.`;

function GespeicherterPlan({
  seite: { jahr, form, planbar, plaene, konten, steuerregeln },
  plan,
  schreiben,
  aktion: { busy, speichern, setNotice },
}: PlanProps & { plan: Plan }) {
  const { wirtschaftsjahr: wj } = Route.useRouteContext();
  const { zeile, leer } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [aendern, loeschen] = [useServerFn(updateBwaPlan), useServerFn(deleteBwaPlan)];
  const [fragt, setFragt] = useState(false);
  const { id, version, basis, verteilung, regler, reglerJeKostenart } = plan;
  const [ziel, setZiel] = useState<PlanWerteZiel | null>(null);
  const merken = useFokusInListe(busy);
  const zeilenSpeichern = (zeilen: PlanZeile[]) => aendern({ data: { id, version, plan: { basis, verteilung, regler, reglerJeKostenart, zeilen } } });
  const setzen = (z: PlanZeile, neu: Partial<PlanZeile>, erfolg: string) =>
    speichern(() => zeilenSpeichern(plan.zeilen.map((p) => (planZeileSchluessel(p) === planZeileSchluessel(z) ? { ...p, ...neu } : p))), erfolg, {
      ruhig: true,
    });
  const verwerfen = (z: PlanZeile) =>
    void speichern(() => zeilenSpeichern(plan.zeilen.filter((p) => p !== z)), `${postenName(z)}: Es gilt wieder der Vorschlag.`, { ruhig: true });
  const vonHandSpeichern = async (zeilen: PlanZeile[], meldung: string) => {
    await zeilenSpeichern(zeilen);
    await router.invalidate({ sync: true });
    setZiel(null);
    setNotice({ tone: "ok", text: meldung, ruhig: true });
  };
  const planen = (z: PlanZeile, ausgenommen: string | null, knopf: HTMLElement) => {
    merken(knopf);
    void setzen(z, { ausgenommen }, planText(z, ausgenommen === null, "Plan"));
  };
  const satzWaehlen = (z: PlanZeile, steuersatz: TaxRate) => {
    if (!busy) void setzen(z, { steuersatz }, `${postenName(z)}: Steuersatz ${formatTaxRate(steuersatz)} gespeichert.`);
  };
  return (
    <>
      {plan.zeitraumGeaendert && (
        <div className="banner banner-warn" role="note">
          Dein Wirtschaftsjahr hat sich seit dem Anlegen geändert, die Monate passen nicht mehr.
          {schreiben && (planbar ? " Lösche den Plan und leg ihn neu an." : " Neu anlegen lässt er sich für dieses Jahr nicht mehr.")}
        </div>
      )}
      <PlanTabelle
        form={form}
        zeilen={plan.zeilen}
        monate={plan.monate}
        titel={plaene.length > 1 ? `${plan.name} ${jahrText(jahr, wj)}` : `Plan ${jahrText(jahr, wj)}`}
        herkunft={
          plan.vorlage
            ? `${plan.vorlage}.`
            : `Angelegt aus Buchungen vom ${formatDate(basis.von)} bis ${formatDate(basis.bis)}${regler === 0 ? "" : `, Veränderung ${prozentText(regler)} %`}, ${verteilung === "saisonal" ? "verteilt wie bisher gebucht" : "gleichmäßig verteilt"}.`
        }
        jahr={jahrText(jahr, wj)}
        offen={zeile}
        busy={busy}
        mitLeeren={leer === 1 || plan.zeilen.length === 0}
        werkzeug={
          <PlanWerkzeug
            leere={plan.zeilen.length === 0 ? null : leer === 1}
            onLeere={(an) => void navigate({ search: (alt) => ({ ...alt, leer: an ? 1 : undefined }), resetScroll: false })}
            onPosition={schreiben ? () => setZiel({ art: "position", kostenart: "erloese" }) : undefined}
          />
        }
        onAendern={schreiben ? setZiel : undefined}
        onVerwerfen={schreiben ? verwerfen : undefined}
        steuer={plan.zeitraumGeaendert ? undefined : { regeln: steuerregeln, ab: plan.monate[0]!, onWahl: schreiben ? satzWaehlen : undefined }}
        onAusnehmen={schreiben ? (z, knopf) => planen(z, VON_HAND_AUSGENOMMEN, knopf) : undefined}
      />
      <PlanAusgenommen form={form} zeilen={plan.zeilen} busy={busy} onUebernehmen={schreiben ? (z, knopf) => planen(z, null, knopf) : undefined} />
      {ziel && (
        <PlanWerteDialog ziel={ziel} zeilen={plan.zeilen} monate={plan.monate} konten={konten} onClose={() => setZiel(null)} onSpeichern={vonHandSpeichern} />
      )}
      {/* Den aktiven Plan löscht man erst, wenn ein anderer aktiv ist: Sonst fehlte er in BWA und Vorschau, ohne dass es jemand merkt */}
      {schreiben && (!plan.aktiv || plaene.length === 1) && (
        <div className="actions">
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setFragt(true)}>
            Plan löschen
          </button>
        </div>
      )}
      <ConfirmDialog
        open={fragt}
        title={`Plan ${jahrText(jahr, wj)} löschen?`}
        confirmLabel="Plan löschen"
        danger
        onClose={() => setFragt(false)}
        onConfirm={() =>
          void speichern(
            async () => {
              await loeschen({ data: { id, version } });
              if (!plan.aktiv) await navigate({ search: { jahr }, replace: true });
            },
            `Plan ${jahrText(jahr, wj)} gelöscht.`,
          )
        }
      >
        {plaene.length > 1
          ? "Buchungen sind nicht betroffen, der aktive Plan bleibt."
          : planbar
            ? "Buchungen sind nicht betroffen. Danach zeigt die Seite wieder den Vorschlag."
            : `Der Plan ist danach endgültig weg: Für ${jahrText(jahr, wj)} lässt sich keiner mehr anlegen, und einen neuen Vorschlag gibt es nicht. Buchungen sind nicht betroffen.`}
      </ConfirmDialog>
    </>
  );
}
