import { formatDecimal, formatEuro } from "@haben/core";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { ibanAnzeige } from "../../components/IbanInput.tsx";
import { FilterLeiste, FilterSuche, grenzeText, useTextInAdresse, zaehlerText } from "../../components/ListenFilter.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { groupedIban } from "../../components/SepaDatei.tsx";
import { Status } from "../../components/Status.tsx";
import { ZeitraumPicker } from "../../components/ZeitraumPicker.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { type getErzeugt, vermerkeAusfuehrungFn } from "../../server/functions/zahlungen.ts";
import type { UeberweisungPosten } from "../../server/modules/zahlungen/index.ts";
import { ART_TEXT, ARTEN, nochmalUeber, standText, type Vermerk, vermerke } from "./art.ts";
import { BelegLink } from "./BelegLink.tsx";
import { UeberweisungenKopf } from "./Kopf.tsx";
import { UeberweisungDialog, type UeberweisungEingabe } from "./UeberweisungDialog.tsx";
import { UmbuchungDialog, type UmbuchungEingabe } from "./UmbuchungDialog.tsx";
import { VorlageDialog, type VorlageEingabe, vorlageAus } from "./VorlageDialog.tsx";

type Data = Awaited<ReturnType<typeof getErzeugt>>;

export interface ErzeugtSuche {
  suche?: string | undefined;
  konto?: string | undefined;
  art?: UeberweisungPosten["art"] | undefined;
  von?: string | undefined;
  bis?: string | undefined;
}

const nochmal = (p: UeberweisungPosten): UeberweisungEingabe => ({
  id: null,
  empfaenger: p.empfaenger,
  contactId: p.contactId ?? "",
  iban: ibanAnzeige(p.iban),
  bic: p.bic,
  betrag: formatDecimal(p.betrag),
  faellig: "",
  zweck: p.zweck,
  notiz: p.notiz,
  lohn: p.lohn,
});

const nochmalUmbuchen = (p: UeberweisungPosten): UmbuchungEingabe => ({
  id: null,
  vonKontoId: p.kontoId,
  nachKontoId: p.nachKontoId,
  betrag: formatDecimal(p.betrag),
  faellig: "",
  zweck: p.zweck,
});

const VERMERK: Record<Vermerk, { label: string; hinweis: string; meldung: string }> = {
  offen: { label: "Vermerk zurücknehmen", hinweis: "Zählt wieder als unterwegs", meldung: "Vermerk zurückgenommen." },
  ausgefuehrt: { label: "Ausgeführt", hinweis: "Etwa weil der Kontoauszug die Referenz nicht nennt", meldung: "Als ausgeführt vermerkt." },
  nicht_ausgefuehrt: {
    label: "Nicht ausgeführt",
    hinweis: "Etwa weil du die Datei nie hochgeladen hast",
    meldung: "Als nicht ausgeführt vermerkt. Der Betrag ist wieder zu überweisen.",
  },
};

export function Erzeugt({ data, filter }: { data: Data; filter: ErzeugtSuche }) {
  const router = useRouter();
  const vermerken = useServerFn(vermerkeAusfuehrungFn);
  const { notice, setNotice, run } = useAction();
  const navigate = useNavigate();
  const [frage, setFrage] = useState<UeberweisungPosten | null>(null);
  const [wiederholen, setWiederholen] = useState<UeberweisungEingabe | null>(null);
  const [umbuchen, setUmbuchen] = useState<UmbuchungEingabe | null>(null);
  const [vorlage, setVorlage] = useState<VorlageEingabe | null>(null);
  const gefiltert = Object.values(filter).some(Boolean);

  async function fertig(meldung: string) {
    await router.invalidate({ sync: true });
    setWiederholen(null);
    setUmbuchen(null);
    setVorlage(null);
    setNotice({ tone: "ok", text: meldung });
  }

  const wiederholt = (p: UeberweisungPosten) => (p.art === "eigen" ? setUmbuchen(nochmalUmbuchen(p)) : setWiederholen(nochmal(p)));

  function nochmalAktion(p: UeberweisungPosten): ActionMenuItem[] {
    const weg = nochmalUeber(p);
    if (weg === null) return [];
    if (weg === "vorbereitet") {
      const search = { suche: p.empfaenger.slice(0, 100), art: p.art };
      return [
        {
          key: "nochmal",
          label: "Unter „Vorbereitet“ ansehen",
          hinweis: "Dort steht, was davon noch offen ist",
          onSelect: () => void navigate({ to: "/ueberweisungen", search }),
        },
      ];
    }
    if (weg === "reise") {
      const zurReise = () => void navigate({ to: "/reisekosten/$id", params: { id: p.reiseId! } });
      return [{ key: "nochmal", label: "Zur Reise", hinweis: "Dort steht, was noch offen ist", onSelect: zurReise }];
    }
    return [
      {
        key: "nochmal",
        label: "Noch einmal überweisen …",
        onSelect: () => (p.stand === "nicht_ausgefuehrt" || p.stand === "zurueck" ? wiederholt(p) : setFrage(p)),
      },
    ];
  }

  const aktionen = (p: UeberweisungPosten): ActionMenuItem[] => [
    ...nochmalAktion(p),
    // Eine Vorlage sieht jeder, der überweisen darf
    ...(p.lohn ? [] : [{ key: "vorlage", label: "Als Vorlage speichern …", onSelect: () => setVorlage(vorlageAus(p)) }]),
    ...(p.auftrag ? [] : [{ key: "datei", label: "Datei herunterladen", href: `/api/ueberweisung/${p.transferId}` }]),
    ...vermerke(p).map((vermerk, stelle) => ({
      key: vermerk,
      label: VERMERK[vermerk].label,
      hinweis: VERMERK[vermerk].hinweis,
      trenner: stelle === 0,
      onSelect: () =>
        void run(async () => {
          await vermerken({ data: { endToEndId: p.endToEndId, vermerk } });
          await fertig(VERMERK[vermerk].meldung);
        }),
    })),
  ];

  return (
    <>
      <UeberweisungenKopf />
      <NoticeBanner notice={notice} />
      <Filter filter={filter} accounts={data.accounts} zaehler={zaehlerText(data.posten.length, data.posten.length, ["Überweisung", "Überweisungen"])} />
      <section className="card" aria-label="Erzeugte Überweisungen">
        {data.posten.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {gefiltert ? (
              <>
                Keine passende Überweisung. <Link to="/ueberweisungen/erzeugt">Filter zurücksetzen</Link>
              </>
            ) : (
              <>
                Hier steht jede Überweisung, die du unter <Link to="/ueberweisungen">Vorbereitet</Link> in eine Datei gepackt hast.
              </>
            )}
          </p>
        ) : (
          <div className="table">
            <div className="table-row head zahlung-erzeugt-cols">
              <div>Ausführung</div>
              <div>Empfänger</div>
              <div>Konto</div>
              <div>Status</div>
              <div className="num">Betrag</div>
              <div />
            </div>
            {data.posten.map((p) => (
              <PostenZeile key={p.endToEndId} posten={p} aktionen={aktionen(p)} />
            ))}
          </div>
        )}
        {data.posten.length >= data.limit && <p className="small muted">{grenzeText(data.limit, null, ["Überweisung", "Überweisungen"])}</p>}
      </section>
      <p className="small muted" style={{ maxWidth: 760 }}>
        „Im Kontoauszug“ heißt: Die Referenz der Überweisung steht in einem Umsatz des Kontos, die Bank hat sie also ausgeführt. „Erzeugt“ heißt nur, dass sie
        in einer Datei steht. Nennt der Auszug keine Referenz, etwa weil die Bank eine Datei als eine Summe bucht, zählt eine Überweisung als ausgeführt, sobald
        du im Bankabgleich denselben Betrag dem Beleg zuordnest.
      </p>
      <ConfirmDialog
        open={frage !== null}
        title="Noch einmal überweisen?"
        confirmLabel="Weiter"
        danger
        facts={frage ? [{ label: frage.empfaenger, value: formatEuro(frage.betrag), strong: true }] : []}
        onConfirm={() => wiederholt(frage!)}
        onClose={() => setFrage(null)}
      >
        <p>
          Diese Überweisung ist vom {frage && formatDate(frage.ausfuehrung)}, Stand: {frage && standText(frage).text}. Du bereitest eine zweite vor. Führt die
          Bank beide aus, geht das Geld doppelt raus.
        </p>
      </ConfirmDialog>
      {umbuchen && <UmbuchungDialog vorgabe={umbuchen} konten={data.accounts} onClose={() => setUmbuchen(null)} onDone={fertig} />}
      {wiederholen && (
        <UeberweisungDialog titel="Noch einmal überweisen" vorgabe={wiederholen} heute={data.today} onClose={() => setWiederholen(null)} onDone={fertig} />
      )}
      {vorlage && <VorlageDialog vorlage={vorlage} heute={data.today} onClose={() => setVorlage(null)} onDone={fertig} />}
    </>
  );
}

function PostenZeile({ posten: p, aktionen }: { posten: UeberweisungPosten; aktionen: ActionMenuItem[] }) {
  const stand = standText(p);
  return (
    <div className="table-row zahlung-erzeugt-cols">
      <div className="small">{formatDate(p.ausfuehrung)}</div>
      <div className="zahlung-wer">
        <BelegLink id={p.documentId ?? undefined}>{p.empfaenger}</BelegLink>
        <span className="small muted ellipsis">{p.zweck || ART_TEXT[p.art]}</span>
        <span className="small mono">{groupedIban(p.iban)}</span>
        {p.notiz && <span className="small muted">Notiz: {p.notiz}</span>}
      </div>
      <div className="small">
        {p.kontoName}
        <span className="muted" style={{ display: "block" }}>
          erzeugt {formatDateTime(p.erzeugtAm)}
        </span>
      </div>
      <div>
        <Status tone={stand.tone} detail={p.gebuchtAm ? `am ${formatDate(p.gebuchtAm)}` : undefined}>
          {stand.text}
        </Status>
      </div>
      <div className="num">{formatEuro(p.betrag)}</div>
      <div className="zahlung-menue">
        <MoreActionsMenu label={`Aktionen für ${p.empfaenger}, ${formatEuro(p.betrag)}`} ghost schwebend items={aktionen} />
      </div>
    </div>
  );
}

function Filter({ filter, accounts, zaehler }: { filter: ErzeugtSuche; accounts: Data["accounts"]; zaehler: string }) {
  const navigate = useNavigate({ from: "/ueberweisungen/erzeugt" });
  const setze = (teil: ErzeugtSuche) => void navigate({ search: (prev) => ({ ...prev, ...teil }), replace: true, resetScroll: false });
  const [suche, setSuche] = useTextInAdresse(filter.suche, (wert) => setze({ suche: wert }));
  return (
    <FilterLeiste label="Erzeugte filtern" zaehler={zaehler}>
      <FilterSuche label="Erzeugte durchsuchen" placeholder="Suchen: Empfänger, Zweck, IBAN" value={suche} onChange={setSuche} maxLength={100} />
      <ZeitraumPicker zeitraum={{ von: filter.von, bis: filter.bis }} onChange={({ von, bis }) => setze({ von, bis })} />
      <Field label="Quelle" hideLabel>
        {(control) => (
          <select {...control} value={filter.art ?? ""} onChange={(e) => setze({ art: (e.target.value || undefined) as ErzeugtSuche["art"] })}>
            <option value="">Alle Quellen</option>
            {ARTEN.map((art) => (
              <option key={art} value={art}>
                {ART_TEXT[art]}
              </option>
            ))}
          </select>
        )}
      </Field>
      {accounts.length > 1 && (
        <Field label="Konto" hideLabel>
          {(control) => (
            <select {...control} value={filter.konto ?? ""} onChange={(e) => setze({ konto: e.target.value || undefined })}>
              <option value="">Alle Konten</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </FilterLeiste>
  );
}
