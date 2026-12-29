import { tabTitel } from "../../../lib/tab-titel.ts";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod/mini";
import { ActionBar } from "../../../components/ActionBar.tsx";
import { DAUERBELEG_FORM_ID, DauerbelegForm } from "../../../components/DauerbelegForm.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { dauerbelegFormData } from "../../../lib/dauerbeleg.ts";
import { type DauerbelegValues, leererDauerbeleg } from "../../../lib/dauerbeleg-werte.ts";
import { formatDate } from "../../../lib/format.ts";
import { textInAdresse } from "../../../lib/text-in-adresse.ts";
import { useAction } from "../../../lib/use-action.ts";
import { DokumentWahl, GleichBuchenKarte, ohneUploadText, useNeuerDauerbeleg } from "../../../openbuch/belege/DauerbelegZusatz.tsx";
import { getDauerbelegForm, pruefeVorlagegrundlagen, saveDauerbeleg } from "../../../server/functions/dauerbelege.ts";
import { createDauerbelegOhneUpload, saveGleichBuchen } from "../../../server/functions/openbuch-dauerbelege.ts";

export const Route = createFileRoute("/_app/dauerbelege/neu")({
  /**
   * beleg: Dauerbeleg aus diesem Beleg vorbelegen (#3298); ungültige oder unpassende id → leeres Formular. Kein Längenrand:
   * Eine zu lange Kennung scheitert nicht an der Suche, sondern an derselben Prüfung wie jeder Unsinn
   */
  validateSearch: z.object({
    beleg: z.optional(textInAdresse(z.string())),
    /** umsatz: aus der regelmäßigen Abbuchung vorbelegen, zu der dieser Umsatz gehört (#4063); sonst wie `beleg` */
    umsatz: z.optional(textInAdresse(z.string())),
  }),
  loaderDeps: ({ search }) => ({ beleg: search.beleg ?? null, umsatz: search.umsatz ?? null }),
  loader: ({ deps }) => getDauerbelegForm({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Neuer Dauerbeleg") }] }),
  component: NewDauerbelegPage,
});

function NewDauerbelegPage() {
  const { suppliers, categories, ownAccounts, kostenstellen, kleinunternehmer, today, vorlage, ausUmsatz, ausBeleg } = Route.useLoaderData();
  const { rechtsform } = Route.useRouteContext();
  const navigate = useNavigate();
  const save = useServerFn(saveDauerbeleg);
  const pruefeVorlage = useServerFn(pruefeVorlagegrundlagen);
  const ohneUpload = useServerFn(createDauerbelegOhneUpload);
  const gleich = useServerFn(saveGleichBuchen);
  const { busy, notice, run } = useAction();
  const { dokument, setDokument, gleichBuchen, setGleichBuchen } = useNeuerDauerbeleg();
  // Anfangswerte aus dem Beleg (#3298), sonst das leere Formular; die Datei des Belegs wird nicht hochgeladen
  const initial: DauerbelegValues = vorlage?.initial ?? ausUmsatz?.initial ?? ausBeleg?.initial ?? leererDauerbeleg(today);
  // Oben und am Handy in der Leiste unten (DESIGN.md, Beleg-Editoren)
  const anlegen = (
    <button type="submit" form={DAUERBELEG_FORM_ID} className="btn btn-primary" disabled={busy}>
      {dokument === "spaeter" ? "Als Entwurf speichern" : "Dauerbeleg anlegen"}
    </button>
  );
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/dauerbelege">Dauerbelege</Link> › Neu
          </div>
          <h1>Neuer Dauerbeleg</h1>
        </div>
        <div className="actions editor-actions">{anlegen}</div>
      </div>
      <NoticeBanner notice={notice} />
      {vorlage && (
        <p className="small" style={{ margin: 0 }}>
          Vorbelegt aus dem{" "}
          <Link to="/belege/$id" params={{ id: vorlage.belegId }}>
            Beleg
          </Link>
          . Nach dem Speichern trägt er den Zustand „In Vorlage übernommen“.
        </p>
      )}
      {vorlage?.hinweis && (
        <div className="banner" role="status">
          <Icon name="alert" />
          <span>{vorlage.hinweis}</span>
        </div>
      )}
      {!vorlage && ausUmsatz && <AusAbbuchung beleg={ausUmsatz.beleg} liegtZurueck={ausUmsatz.initial.nextDate < today} />}
      {ausBeleg && <AusBeleg {...ausBeleg} />}
      <DauerbelegForm
        key={vorlage?.belegId ?? ausUmsatz?.transactionId ?? ausBeleg?.belegId ?? "neu"}
        initial={initial}
        stammdaten={{ suppliers, categories, ownAccounts, kostenstellen, kleinunternehmer, rechtsform }}
        vorlage={{
          isNew: true,
          laeuft: dokument !== "spaeter",
          ...(vorlage
            ? { datei: vorlage.datei, satzOffen: vorlage.hinweis !== null }
            : {
                dokumentWahl: {
                  auswahl: <DokumentWahl wert={dokument} onChange={setDokument} mitBeleg={Boolean(ausBeleg)} />,
                  statt: ohneUploadText(dokument, ausBeleg?.datei ?? null),
                },
              }),
        }}
        seite={<GleichBuchenKarte an={gleichBuchen} busy={busy} onChange={setGleichBuchen} />}
        busy={busy}
        run={run}
        // Sichtcheck vor dem Sperren (#3386): aus dem Beleg oder aus der gewählten Datei, gespeichert wird dabei nichts
        sichtcheck={async (file) => {
          const daten = new FormData();
          if (vorlage?.belegId) daten.set("beleg", vorlage.belegId);
          else if (file) daten.set("datei", file);
          else return [];
          return (await pruefeVorlage({ data: daten })).treffer;
        }}
        onSubmit={async (values, file) => {
          const herkunft = dokument === "beleg" ? { art: dokument, belegId: ausBeleg!.belegId } : dokument === "datei" ? null : { art: dokument };
          const result = herkunft
            ? await ohneUpload({ data: { vorlage: values, herkunft, gleichBuchen } })
            : await save({ data: dauerbelegFormData(null, values, file, vorlage?.belegId ?? null) });
          if (!herkunft && gleichBuchen) await gleich({ data: { id: result.id, an: true } });
          await navigate({ to: "/dauerbelege/$id", params: { id: result.id } });
        }}
      />
      <ActionBar>{anlegen}</ActionBar>
    </>
  );
}

/** Vorbelegt aus einem Beleg, der selbst bleibt, wie er ist */
function AusBeleg({ belegId, ausBelegen, initial }: { belegId: string; ausBelegen: number | null; initial: DauerbelegValues }) {
  return (
    <p className="small" style={{ margin: 0 }}>
      Vorbelegt aus dem{" "}
      <Link to="/belege/$id" params={{ id: belegId }}>
        Beleg
      </Link>
      , der bleibt, wie er ist.{" "}
      {ausBelegen === null
        ? "Das Intervall ließ sich nicht erkennen und steht auf monatlich."
        : `${ausBelegen} Belege kamen in diesem Abstand; der nächste ist am ${formatDate(initial.nextDate)}.`}
    </p>
  );
}

/** Woher die Angaben kommen, wenn das Formular aus einer regelmäßigen Abbuchung vorbelegt ist (#4063) */
function AusAbbuchung({ beleg, liegtZurueck }: { beleg: { id: string; datum: string | null } | null; liegtZurueck: boolean }) {
  return (
    <p className="small" style={{ margin: 0 }}>
      Vorbelegt aus der regelmäßigen Abbuchung
      {beleg && (
        <>
          {" "}
          und ihrem letzten{" "}
          <Link to="/belege/$id" params={{ id: beleg.id }}>
            Beleg
          </Link>
          {beleg.datum && ` vom ${formatDate(beleg.datum)}`}
        </>
      )}
      . Lade den Vertrag oder die Dauerrechnung hoch und prüfe, ob dieses Dokument die Umsatzsteuer ausweist.
      {liegtZurueck && " Der nächste Termin liegt schon zurück: Nach dem Speichern legt Haben innerhalb einer Stunde auch die Belege seitdem an."}
    </p>
  );
}
