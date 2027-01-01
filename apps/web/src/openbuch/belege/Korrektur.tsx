import { formatEuro } from "@haben/core";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { ConfirmDialog, type ConfirmFact } from "../../components/ConfirmDialog.tsx";
import { BELEG_DATEITYPEN } from "../../components/DocumentUpload.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { mitVoranmeldungFrage } from "../../lib/voranmeldung-rueckfrage.ts";
import type { getDocumentDetail } from "../../server/functions/documents.ts";
import { ersetzeBelegFn, getErsatzAngaben, uploadKorrektur } from "../../server/functions/openbuch-belege.ts";
import type { ErsatzAngaben } from "../../server/modules/belege/index.ts";
import { KorrekturMail } from "./KorrekturMail.tsx";
import { useRecht } from "../rechte/use-recht.tsx";

type Detail = Awaited<ReturnType<typeof getDocumentDetail>>;

export interface Korrektur {
  busy: boolean;
  anfordern: () => void;
  /** Öffnet die Dateiauswahl für die korrigierte Rechnung; null ohne das Recht „Belege buchen“ */
  ersetzen: (() => void) | null;
  menue: ActionMenuItem[];
  /** Dateifeld und Dialoge, einmal auf der Seite */
  dialoge: ReactNode;
  hinweise: ReactNode;
}

/** Meldung für den neuen Beleg: Seine Seite entsteht neu (router.tsx, defaultRemountDeps) und kennt den Zustand der alten nicht */
const uebergabe: { belegId: string; notice: Notice } = { belegId: "", notice: null };

/**
 * Rechnung beanstanden und ersetzen: „Korrektur anfordern“ schreibt dem Lieferanten, „Durch korrigierte Datei ersetzen“
 * nimmt seine neue Rechnung und storniert die alte. Die Meldung danach gehört zum neuen Beleg, zu dem die Seite wechselt.
 */
export function useKorrektur(data: Detail, { inhaber, dirty }: { inhaber: boolean; dirty: boolean }): Korrektur {
  const { document: doc } = data;
  const navigate = useNavigate();
  const router = useRouter();
  const [upload, laden] = [useServerFn(uploadKorrektur), useServerFn(getErsatzAngaben)];
  const ersetze = mitVoranmeldungFrage(useServerFn(ersetzeBelegFn));
  const { busy, notice, setNotice, run } = useAction();
  const [mitgebracht, setMitgebracht] = useState(() => (uebergabe.belegId === doc.id ? uebergabe.notice : null));
  useEffect(() => {
    uebergabe.notice = null;
  }, []);
  const [mailOffen, setMailOffen] = useState(false);
  const [ersatz, setErsatz] = useState<ErsatzAngaben | null>(null);
  const datei = useRef<HTMLInputElement>(null);
  const ersetzen = useRecht("buchen") ? () => datei.current?.click() : null;

  /** false mit Hinweis, solange Eingaben im Formular stehen: Ersetzt würde der gespeicherte Stand */
  function gespeichert(): boolean {
    setMitgebracht(null);
    if (dirty) setNotice({ tone: "info", text: "Der Beleg hat ungespeicherte Änderungen. Speichere ihn zuerst." });
    return !dirty;
  }
  const onDatei = (file: File) =>
    gespeichert() &&
    void run(async () => {
      const form = new FormData();
      form.append("id", doc.id);
      form.append("file", file);
      setErsatz(await upload({ data: form }));
    });
  const vorgaengerErsetzen = (altId: string) => gespeichert() && void run(async () => setErsatz(await laden({ data: { altId, neuId: doc.id } })));
  const ausfuehren = (e: ErsatzAngaben, buchen: boolean) =>
    void run(async () => {
      const { neuId, gebucht, hinweis } = await ersetze({ data: { altId: e.alt.id, neuId: e.neu.id, buchen, allocationIds: e.zuordnungen.map((z) => z.id) } });
      const meldung: Notice = { tone: hinweis ? "info" : "ok", text: [ersetztText(e, gebucht), hinweis].filter(Boolean).join(" ") };
      if (neuId !== doc.id) {
        Object.assign(uebergabe, { belegId: neuId, notice: meldung });
        return navigate({ to: "/belege/$id", params: { id: neuId }, ignoreBlocker: true });
      }
      await router.invalidate({ sync: true });
      setNotice(meldung);
    });

  // Selbst ausgestellte Gutschriften schreibt man neu, Belege aus einem Dauerbeleg hängen an dessen Vertrag
  const moeglich = inhaber && !data.cancellation && !doc.abgelegtAm && data.selfBillingNumber === null && doc.recurringDocumentId === null;
  const { vorgaenger } = data.openbuch;
  return {
    busy,
    anfordern: () => setMailOffen(true),
    ersetzen,
    menue: moeglich
      ? [
          { key: "korrektur", label: "Korrektur anfordern", disabled: busy, onSelect: () => setMailOffen(true) },
          ...(ersetzen ? [{ key: "ersetzen", label: "Durch korrigierte Datei ersetzen", disabled: busy, onSelect: ersetzen }] : []),
        ]
      : [],
    dialoge: (
      <>
        <DateiFeld feld={datei} onDatei={onDatei} />
        {mailOffen && (
          <KorrekturMail
            belegId={doc.id}
            onClose={() => setMailOffen(false)}
            onGesendet={async (text) => {
              setMailOffen(false);
              await router.invalidate({ sync: true });
              setNotice({ tone: "ok", text });
            }}
          />
        )}
        <ErsatzDialog ersatz={ersatz} onClose={() => setErsatz(null)} onErsetzen={ausfuehren} />
      </>
    ),
    hinweise: (
      <>
        <NoticeBanner notice={notice ?? mitgebracht} />
        {inhaber && ersetzen && vorgaenger && (
          <div className="banner banner-info banner-aktion" role="status">
            <Icon name="info" />
            <span>
              Ersetzt diese Rechnung den Beleg {vorgaenger.invoiceNumber || "ohne Nummer"} vom{" "}
              {vorgaenger.documentDate ? formatDate(vorgaenger.documentDate) : "–"} über {formatEuro(vorgaenger.gross)}?{" "}
              {vorgaenger.genannt ? "Sie bezieht sich auf dessen Nummer." : "Lieferant und Betrag sind gleich, und du hast eine Korrektur angefordert."}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => vorgaengerErsetzen(vorgaenger.id)} disabled={busy}>
              Alten Beleg ersetzen
            </button>
          </div>
        )}
      </>
    ),
  };
}

function ersetztText({ alt }: ErsatzAngaben, gebucht: boolean): string {
  const name = alt.invoiceNumber ? `Der Beleg ${alt.invoiceNumber}` : "Der alte Beleg";
  if (!alt.gebucht) return `${name} ist abgelegt, seine Kontierung ist hier übernommen.`;
  return gebucht ? `${name} ist storniert, dieser hier ist gebucht.` : `${name} ist storniert. Prüfe diesen hier und buche ihn.`;
}

/** Verborgen wie bei UploadButton; geöffnet wird es aus dem Menü und aus der Prüfung */
function DateiFeld({ feld, onDatei }: { feld: RefObject<HTMLInputElement | null>; onDatei: (file: File) => void }) {
  return (
    <input
      ref={feld}
      type="file"
      accept={BELEG_DATEITYPEN}
      className="visually-hidden"
      aria-label="Korrigierte Rechnung"
      aria-hidden="true"
      tabIndex={-1}
      onChange={(event) => {
        const [file] = event.currentTarget.files ?? [];
        event.currentTarget.value = "";
        if (file) onDatei(file);
      }}
    />
  );
}

const belegText = (b: { invoiceNumber: string; documentDate: string | null; gross: number }) =>
  [b.invoiceNumber, b.documentDate && formatDate(b.documentDate), formatEuro(b.gross)].filter(Boolean).join(" · ");

function ErsatzDialog({
  ersatz,
  onClose,
  onErsetzen,
}: {
  ersatz: ErsatzAngaben | null;
  onClose: () => void;
  onErsetzen: (ersatz: ErsatzAngaben, buchen: boolean) => void;
}) {
  if (!ersatz) return null;
  const { alt, neu, gelesen, zuordnungen, probleme, nurEntwurf } = ersatz;
  const facts: ConfirmFact[] = [
    ...(alt.supplierName ? [{ label: "Lieferant", value: alt.supplierName }] : []),
    { label: "Bisher", value: belegText(alt) },
    // Bei einem PDF ohne Rechnungsdaten stehen im neuen Beleg noch die Beträge des alten
    { label: "Neu", value: gelesen ? belegText(neu) : "Angaben noch prüfen", strong: true },
    ...zuordnungen.map((z) => ({ label: "Zahlung", value: `${formatDate(z.date)} · ${formatEuro(z.amount)}` })),
  ];
  const gleichBuchen = alt.gebucht && gelesen && !nurEntwurf;
  return (
    <ConfirmDialog
      open
      title="Beleg ersetzen?"
      confirmLabel={gleichBuchen ? "Ersetzen und buchen" : "Ersetzen"}
      gesperrt={probleme.length > 0}
      facts={facts}
      onConfirm={() => onErsetzen(ersatz, gleichBuchen)}
      onClose={onClose}
      {...(gleichBuchen ? { zweite: { label: "Ersetzen, später buchen", onConfirm: () => onErsetzen(ersatz, false) } } : {})}
    >
      {probleme.length > 0 && <p>{probleme.join(" ")}</p>}
      <p>
        {alt.gebucht ? "Der alte Beleg wird mit einer Gegenbuchung storniert und bleibt gespeichert." : "Der alte Beleg wird abgelegt und bleibt gespeichert."}{" "}
        Kategorie, Kostenstellen, Bezahlung und Notiz gehen auf den neuen über.
      </p>
      {nurEntwurf && <p>{nurEntwurf}</p>}
      {zuordnungen.length > 0 && (
        <p>{gleichBuchen ? "Die Zahlung wird dem neuen Beleg zugeordnet." : "Die Zahlung ist danach offen. Ordne sie nach dem Buchen dem neuen Beleg zu."}</p>
      )}
    </ConfirmDialog>
  );
}
