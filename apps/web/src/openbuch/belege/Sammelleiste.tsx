import { BELEGKATEGORIEN, type ExpenseCategory, formatEuro, type Kontenrahmen, kategorieMitKonto } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { CategoryCombobox } from "../../components/CategoryCombobox.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { belegZustand } from "../../lib/belegliste.ts";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import type { getDocuments } from "../../server/functions/documents.ts";
import { legeBelegeZusammen, sammelaktion } from "../../server/functions/openbuch-beleg-dateien.ts";

type Beleg = Awaited<ReturnType<typeof getDocuments>>["documents"][number];
type Auftrag = Parameters<typeof sammelaktion>[0]["data"]["auftrag"];
type Ergebnis = Awaited<ReturnType<typeof sammelaktion>>;

const anzahl = (n: number) => (n === 1 ? "1 Beleg" : `${n} Belege`);
const ERLEDIGT = { loeschen: "gelöscht", ablegen: "abgelegt", kategorie: "zugeordnet", archivieren: "archiviert", zurueckholen: "zurückgeholt" } as const;

/** „2 Belege gelöscht. Nicht geändert: Telekom (Der Beleg ist gebucht …)“ */
export function ergebnisText(aktion: keyof typeof ERLEDIGT, { erledigt, offen }: Ergebnis): string {
  const fertig = `${anzahl(erledigt)} ${ERLEDIGT[aktion]}.`;
  if (offen.length === 0) return fertig;
  const genannt = offen.slice(0, 3).map(({ name, grund }) => `${name} (${grund.replace(/\.$/, "")})`);
  const rest = offen.length - genannt.length;
  return `${fertig} Nicht geändert: ${genannt.join(", ")}${rest > 0 ? ` und ${rest} weitere` : ""}.`;
}

/** Aktionen für die in der Liste markierten Belege; ohne Markierung steht nur die letzte Meldung da */
export function Sammelleiste({
  belege,
  marked,
  leeren,
  alle,
  kontenrahmen,
  neuAuslesen,
}: {
  belege: readonly Beleg[];
  marked: ReadonlySet<string>;
  leeren: () => void;
  alle: () => void;
  kontenrahmen: Kontenrahmen;
  /** null, wenn keiner der markierten Belege von der KI gelesen werden kann */
  neuAuslesen: (() => void) | null;
}) {
  const router = useRouter();
  const ausfuehren = useServerFn(sammelaktion);
  const zusammenlegen = useServerFn(legeBelegeZusammen);
  const { busy, notice, setNotice, run } = useAction();
  const [dialog, setDialog] = useState<"loeschen" | "ablegen" | "kategorie" | "zusammen" | null>(null);
  const gewaehlt = belege.filter((b) => marked.has(b.id));
  const offene = gewaehlt.filter((b) => belegZustand(b) === "neu");
  const gebucht = gewaehlt.filter((b) => b.status === "gebucht");

  const starte = (auftrag: Auftrag) =>
    void run(async () => {
      const ergebnis = await ausfuehren({ data: { ids: gewaehlt.map((b) => b.id), auftrag } });
      leeren();
      await router.invalidate({ sync: true });
      setNotice({ tone: ergebnis.offen.length > 0 ? "info" : "ok", text: ergebnisText(auftrag.aktion, ergebnis) });
    });

  if (gewaehlt.length === 0) return <NoticeBanner notice={notice} />;
  return (
    <section className="card auslesung-leiste sammelleiste" aria-label="Ausgewählte Belege">
      <p className="small" role="status" style={{ margin: 0 }}>
        <strong>{gewaehlt.length} ausgewählt</strong>
        {gewaehlt.length < belege.length && (
          <>
            {" · "}
            <button type="button" className="link-button" disabled={busy} onClick={alle}>
              Alle {belege.length} auswählen
            </button>
          </>
        )}
        {" · "}
        <button type="button" className="link-button" disabled={busy} onClick={leeren}>
          Auswahl aufheben
        </button>
      </p>
      <div className="actions">
        {neuAuslesen && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={neuAuslesen}>
            Neu auslesen
          </button>
        )}
        {offene.length > 0 && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setDialog("kategorie")}>
            Kategorie setzen
          </button>
        )}
        {offene.length > 1 && offene.length === gewaehlt.length && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setDialog("zusammen")}>
            Zusammenlegen
          </button>
        )}
        {offene.length > 0 && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setDialog("ablegen")}>
            Ablegen
          </button>
        )}
        {gebucht.some((b) => !b.archiviert) && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => starte({ aktion: "archivieren" })}>
            Archivieren
          </button>
        )}
        {gebucht.some((b) => b.archiviert) && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => starte({ aktion: "zurueckholen" })}>
            Aus dem Archiv holen
          </button>
        )}
        {gebucht.length < gewaehlt.length && (
          <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => setDialog("loeschen")}>
            Löschen
          </button>
        )}
      </div>
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={dialog === "loeschen"}
        title={`${anzahl(gewaehlt.length)} löschen?`}
        confirmLabel="Löschen"
        danger
        onConfirm={() => starte({ aktion: "loeschen" })}
        onClose={() => setDialog(null)}
      >
        <p>Belege und ihre Dateien sind danach weg, das lässt sich nicht rückgängig machen. Gebuchte Belege bleiben stehen.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "ablegen"}
        title={`${anzahl(gewaehlt.length)} ablegen?`}
        confirmLabel="Ablegen"
        onConfirm={() => starte({ aktion: "ablegen", grund: "" })}
        onClose={() => setDialog(null)}
      >
        <p>Für Dateien, die kein Buchungsbeleg sind. Sie bleiben gespeichert, stehen nicht mehr unter „Zu prüfen“ und lassen sich wieder zurückholen.</p>
      </ConfirmDialog>
      {dialog === "kategorie" && (
        <KategorieDialog
          titel={`Kategorie für ${anzahl(offene.length)}`}
          kontenrahmen={kontenrahmen}
          onClose={() => setDialog(null)}
          onWahl={(category) => {
            setDialog(null);
            starte({ aktion: "kategorie", category });
          }}
        />
      )}
      {dialog === "zusammen" && (
        <ZusammenlegenDialog
          belege={offene}
          onClose={() => setDialog(null)}
          onWahl={(zielId) => {
            setDialog(null);
            void run(async () => {
              await zusammenlegen({ data: { zielId, ids: offene.map((b) => b.id) } });
              leeren();
              await router.navigate({ to: "/belege/$id", params: { id: zielId } });
            });
          }}
        />
      )}
    </section>
  );
}

function KategorieDialog({
  titel,
  kontenrahmen,
  onWahl,
  onClose,
}: {
  titel: string;
  kontenrahmen: Kontenrahmen;
  onWahl: (category: ExpenseCategory) => void;
  onClose: () => void;
}) {
  const [category, setCategory] = useState("");
  const pruefung = useSubmitCheck({ category: category ? null : "Wähl eine Kategorie." });
  // Ein Anlagegut braucht Angaben, die für jeden Beleg andere sind
  const kategorien = BELEGKATEGORIEN.filter((k) => k !== "anlage").map((value) => ({ value, label: kategorieMitKonto(kontenrahmen, value) }));
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (pruefung.check()) onWahl(category as ExpenseCategory);
  }
  return (
    <FormDialog open title={titel} onClose={onClose}>
      <form ref={pruefung.form} className="stack" noValidate onSubmit={onSubmit}>
        <Field label="Kategorie" error={pruefung.error("category")} hint="Belege, die schon auf mehrere Kategorien verteilt sind, bleiben unverändert.">
          {(control) => <CategoryCombobox {...control} categories={kategorien} value={category} onChoose={setCategory} required />}
        </Field>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary">
            Kategorie setzen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

const alsWahl = (b: Beleg) =>
  [b.supplierName || b.filename, b.invoiceNumber, b.documentDate && formatDate(b.documentDate), b.gross !== 0 && formatEuro(b.gross)]
    .filter(Boolean)
    .join(" · ");

function ZusammenlegenDialog({ belege, onWahl, onClose }: { belege: Beleg[]; onWahl: (zielId: string) => void; onClose: () => void }) {
  // Eine E-Rechnung muss der Beleg bleiben, sonst der, der schon Angaben hat
  const vorschlag = belege.find((b) => b.extractedBy === "xrechnung" || b.extractedBy === "zugferd") ?? belege.find((b) => b.gross !== 0) ?? belege[0]!;
  const [zielId, setZielId] = useState(vorschlag.id);
  return (
    <FormDialog open title={`${belege.length} Belege zusammenlegen`} onClose={onClose}>
      <form
        className="stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onWahl(zielId);
        }}
      >
        <Field label="Dieser Beleg bleibt" hint="Er behält seine Angaben und bekommt die Dateien der anderen. Deren Angaben gehen verloren.">
          {(control) => (
            <select {...control} value={zielId} onChange={(e) => setZielId(e.target.value)}>
              {belege.map((b) => (
                <option key={b.id} value={b.id}>
                  {alsWahl(b)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary">
            Zusammenlegen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
