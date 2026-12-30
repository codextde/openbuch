import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { UploadButton } from "../../components/UploadButton.tsx";
import { errorMessage, formatSize } from "../../lib/format.ts";
import type { getMailDraft } from "../../server/functions/invoice-mail.ts";
import { getVersandDateien, uploadMailDateien } from "../../server/functions/openbuch-mail.ts";
import type { VersandDateien } from "../../server/modules/rechnungen/index.ts";
import { anfang, type Dateizeile, dateiwahl, dazu, nachVorlagenwechsel, umgeschaltet } from "./auswahl.ts";

type Ziel = Parameters<typeof getMailDraft>[0]["data"];

const NICHT_GELADEN =
  "Die Liste der Dateien ließ sich nicht laden. Senden geht trotzdem, mit den Anhängen der Vorlage oder denen, die schon geplant sind. Zum Auswählen öffne das Formular neu.";

/** Dateien, die nur mit dieser E-Mail mitgehen: Anhänge der Vorlage, hochgeladene und Unterlagen des Kunden */
export function useVersandDateien(kind: Ziel["kind"], id: string) {
  const laden = useServerFn(getVersandDateien);
  const [angebot, setAngebot] = useState<VersandDateien | null>(null);
  const [zeilen, setZeilen] = useState<Dateizeile[]>([]);
  const [anPdf, setAnPdf] = useState(false);
  /** Gewählte benannte Vorlage, null die Vorgabe */
  const [vorlage, setVorlage] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    // let: Das Formular kann schließen, bevor die Antwort da ist
    let aktiv = true;
    laden({ data: { kind, id } })
      .then((neu) => {
        if (!aktiv) return;
        setAngebot(neu);
        setZeilen(anfang(neu));
        setAnPdf(neu.geplant?.anPdf ?? false);
      })
      .catch(() => aktiv && setFehler(NICHT_GELADEN));
    return () => {
      aktiv = false;
    };
  }, [laden, kind, id]);

  return {
    ...{ angebot, zeilen, setZeilen, anPdf, setAnPdf, fehler, setFehler, vorlage },
    vorlageGewaehlt: (templateId: string | null) => {
      setVorlage(templateId);
      if (angebot) setZeilen((z) => nachVorlagenwechsel(z, angebot, templateId));
    },
    /** Ohne die Liste keine Wahl: Dann gehen die geplanten oder die der Vorlage mit (geplante-dateien.ts) */
    wahl: () => (angebot ? { dateien: dateiwahl(zeilen), anPdf: anPdf && angebot.anPdfMoeglich } : {}),
  };
}

type Zustand = ReturnType<typeof useVersandDateien>;

function Zeile({ zeile, onChange }: { zeile: Dateizeile; onChange: (gewaehlt: boolean) => void }) {
  return (
    <label className="checkbox" style={{ overflowWrap: "anywhere" }}>
      <input type="checkbox" checked={zeile.gewaehlt} disabled={zeile.fest} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {zeile.filename} <span className="small muted">({formatSize(zeile.size)})</span>
      </span>
    </label>
  );
}

export function VersandDateienFelder({ state, busy }: { state: Zustand; busy: boolean }) {
  const upload = useServerFn(uploadMailDateien);
  const [laedt, setLaedt] = useState(false);
  const [unterlagen, setUnterlagen] = useState(false);
  const { angebot, zeilen, setZeilen, anPdf, setAnPdf, fehler, setFehler } = state;

  async function hochladen(files: File[]) {
    const daten = new FormData();
    for (const file of files) daten.append("files", file);
    setLaedt(true);
    setFehler(null);
    try {
      const ergebnis = await upload({ data: daten });
      for (const { id, filename, size = 0 } of ergebnis) if (id) setZeilen((z) => dazu(z, { art: "datei", id, filename, size }));
      setFehler(ergebnis.flatMap((d) => d.error ?? []).join(" ") || null);
    } catch (error) {
      setFehler(errorMessage(error));
    } finally {
      setLaedt(false);
    }
  }

  const gesperrt = busy || laedt || !angebot;
  const waehlbar = angebot?.unterlagen ?? [];
  // Was in der offenen Liste der Unterlagen steht, steht nicht noch einmal darüber
  const oben = unterlagen ? zeilen.filter((z) => !waehlbar.some((u) => u.id === z.id)) : zeilen;
  return (
    <fieldset className="stack" style={{ gap: 8, border: 0, margin: 0, padding: 0 }}>
      <legend className="small" style={{ padding: 0, marginBottom: 4 }}>
        Dateien nur für diese E-Mail
      </legend>
      {oben.length > 0 && (
        <div>
          {oben.map((zeile) => (
            <Zeile key={zeile.id} zeile={zeile} onChange={(an) => setZeilen((z) => umgeschaltet(z, zeile.id, an))} />
          ))}
        </div>
      )}
      <div className="actions" style={{ flexWrap: "wrap" }}>
        <UploadButton
          multiple
          accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
          disabled={gesperrt}
          inputLabel="Dateien für diese E-Mail"
          onFiles={hochladen}
        >
          {laedt ? "Lädt hoch …" : "Datei hinzufügen"}
        </UploadButton>
        {waehlbar.length > 0 && (
          <button type="button" className="btn" disabled={gesperrt} aria-expanded={unterlagen} onClick={() => setUnterlagen((offen) => !offen)}>
            {unterlagen ? "Fertig" : "Aus den Unterlagen"}
          </button>
        )}
      </div>
      {unterlagen && <Unterlagen liste={waehlbar} zeilen={zeilen} setZeilen={setZeilen} />}
      {angebot?.anPdfMoeglich && (
        <label className="checkbox">
          <input type="checkbox" checked={anPdf} onChange={(e) => setAnPdf(e.target.checked)} />
          Alle Anhänge hinter das PDF setzen, statt sie einzeln mitzuschicken
        </label>
      )}
      {fehler && (
        <div className="banner banner-danger" role="alert" style={{ overflowWrap: "anywhere" }}>
          {fehler}
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        PDF, JPEG oder PNG, mit dem Beleg zusammen bis 20 MB. Am Beleg stehen sie danach bei der gesendeten E-Mail.
      </p>
    </fieldset>
  );
}

/** Unterlagen am Kontakt; ein Haken nimmt eine mit */
function Unterlagen({ liste, zeilen, setZeilen }: { liste: VersandDateien["unterlagen"]; zeilen: Dateizeile[]; setZeilen: Zustand["setZeilen"] }) {
  const gewaehlt = new Set(zeilen.filter((z) => z.gewaehlt).map((z) => z.id));
  return (
    <fieldset aria-label="Unterlagen des Kunden" style={{ border: 0, margin: 0, padding: "0 0 0 12px" }}>
      {liste.map(({ id, label, filename, size }) => (
        <label key={id} className="checkbox" style={{ overflowWrap: "anywhere" }}>
          <input
            type="checkbox"
            checked={gewaehlt.has(id)}
            onChange={(e) => setZeilen((z) => (e.target.checked ? dazu(z, { art: "unterlage", id, filename, size }) : z.filter((zeile) => zeile.id !== id)))}
          />
          <span>
            {label} <span className="small muted">({filename})</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
