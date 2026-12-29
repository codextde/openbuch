import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import type { TagChoice } from "../../lib/tag-combobox.ts";
import { tagIds } from "../../lib/tag-combobox.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { TrimmedList } from "../TrimmedList.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MoreActionsMenu } from "../MoreActionsMenu.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { AlleWaehlen } from "../ServiceEntryList.tsx";
import { TagCombobox } from "../TagCombobox.tsx";
import type { Ausgelassen, KontaktAuswahl } from "./use-kontakt-auswahl.ts";

type Frage = "tagsHinzufuegen" | "tagsEntfernen" | "zahlungsziel" | "loeschen";
type Zeile = { id: string; archivedAt: Date | null; tags: readonly { id: string; name: string }[] };

const anzahlText = (anzahl: number) => (anzahl === 1 ? "1 Kontakt" : `${anzahl} Kontakte`);

/** Über der Liste, solange man Kontakte wählt: wie viele, was mit ihnen geschieht und was dabei nicht ging */
export function KontaktAuswahlLeiste({ auswahl, sichtbar, tags }: { auswahl: KontaktAuswahl; sichtbar: readonly Zeile[]; tags: readonly TagChoice[] }) {
  const navigate = useNavigate();
  const [frage, setFrage] = useState<Frage | null>(null);
  const { ids, busy, notice, ausgelassen, ausfuehren, exportieren } = auswahl;
  const gewaehlt = sichtbar.filter(({ id }) => ids.includes(id));
  const leer = ids.length === 0;
  const gesperrt = leer || busy;
  const zu = () => setFrage(null);
  const vergebene = tags.filter((tag) => gewaehlt.some((k) => k.tags.some(({ id }) => id === tag.id)));
  return (
    <div className="stack kontakt-auswahl">
      <div className="kontakt-auswahl-leiste">
        <AlleWaehlen gewaehlt={ids.length} gesamt={sichtbar.length} onChange={auswahl.alle} was={["Kontakt", "Kontakte", "Kontakten"]} />
        <div className="actions">
          <MoreActionsMenu
            label="Mit der Auswahl"
            text="Aktion"
            items={[
              { key: "tag-dazu", label: "Tag hinzufügen", icon: "bookmark", disabled: gesperrt, onSelect: () => setFrage("tagsHinzufuegen") },
              {
                key: "tag-weg",
                label: "Tag entfernen",
                icon: "close",
                disabled: gesperrt || vergebene.length === 0,
                onSelect: () => setFrage("tagsEntfernen"),
              },
              { key: "ziel", label: "Zahlungsziel setzen", icon: "calendar", disabled: gesperrt, onSelect: () => setFrage("zahlungsziel") },
              {
                key: "zusammen",
                label: "Zusammenführen",
                icon: "contacts",
                disabled: busy || ids.length !== 2,
                hinweis: ids.length === 2 ? undefined : "Wähle dafür genau zwei",
                onSelect: () => void navigate({ to: "/kontakte/zusammenfuehren", search: { a: ids[0]!, b: ids[1]! } }),
              },
              { key: "csv", label: "Als CSV speichern", icon: "download", trenner: true, disabled: gesperrt, onSelect: () => exportieren("csv", ids) },
              { key: "vcf", label: "Als vCard speichern", icon: "download", disabled: gesperrt, onSelect: () => exportieren("vcf", ids) },
              {
                key: "archiv",
                label: "Archivieren",
                icon: "archive",
                trenner: true,
                disabled: gesperrt || gewaehlt.every((k) => k.archivedAt),
                onSelect: () => void ausfuehren({ art: "archivieren" }),
              },
              {
                key: "zurueck",
                label: "Wiederherstellen",
                icon: "rotate",
                disabled: gesperrt || gewaehlt.every((k) => !k.archivedAt),
                onSelect: () => void ausfuehren({ art: "wiederherstellen" }),
              },
              { key: "loeschen", label: "Löschen", icon: "trash", danger: true, disabled: gesperrt, onSelect: () => setFrage("loeschen") },
            ]}
          />
          <button type="button" className="btn" onClick={() => auswahl.schalten(false)}>
            Fertig
          </button>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      <NichtGeaendert zeilen={ausgelassen} />
      {frage === "zahlungsziel" && (
        <ZahlungszielDialog busy={busy} anzahl={ids.length} onClose={zu} onSave={(tage) => void ausfuehren({ art: "zahlungsziel", tage }).then(zu)} />
      )}
      {frage === "tagsHinzufuegen" && (
        <TagDialog
          titel="Tag hinzufügen"
          knopf="Hinzufügen"
          tags={tags}
          busy={busy}
          anzahl={ids.length}
          onClose={zu}
          onSave={(namen) => void ausfuehren({ art: "tagsHinzufuegen", tags: namen }).then(zu)}
        />
      )}
      {frage === "tagsEntfernen" && (
        <TagDialog
          titel="Tag entfernen"
          knopf="Entfernen"
          tags={vergebene}
          nurVorhandene
          busy={busy}
          anzahl={ids.length}
          onClose={zu}
          onSave={(namen) => void ausfuehren({ art: "tagsEntfernen", tagIds: tagIds(tags, namen) }).then(zu)}
        />
      )}
      <ConfirmDialog
        open={frage === "loeschen"}
        title={`${anzahlText(ids.length)} löschen?`}
        confirmLabel="Löschen"
        danger
        onConfirm={() => {
          zu();
          void ausfuehren({ art: "loeschen" });
        }}
        onClose={zu}
      >
        <p>Gelöscht wird nur, worauf nichts verweist, mit Ansprechpartnern und Notizen. Kontakte mit Belegen bleiben stehen und lassen sich archivieren.</p>
      </ConfirmDialog>
    </div>
  );
}

function NichtGeaendert({ zeilen }: { zeilen: Ausgelassen }) {
  if (zeilen.length === 0) return null;
  return (
    <div className="small kontakt-ausgelassen">
      <strong>{anzahlText(zeilen.length)} nicht geändert</strong>
      <TrimmedList
        items={zeilen}
        noun="Kontakte"
        title="Nicht geändert"
        renderItem={({ id, name, grund }) => (
          <div key={id}>
            {name} <span className="muted">· {grund}</span>
          </div>
        )}
      />
    </div>
  );
}

function DialogKnoepfe({ busy, onClose, children }: { busy: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <div className="actions">
      <button type="button" className="btn" onClick={onClose} disabled={busy}>
        Abbrechen
      </button>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {children}
      </button>
    </div>
  );
}

function TagDialog({
  titel,
  knopf,
  tags,
  nurVorhandene = false,
  busy,
  anzahl,
  onClose,
  onSave,
}: {
  titel: string;
  knopf: string;
  tags: readonly TagChoice[];
  nurVorhandene?: boolean;
  busy: boolean;
  anzahl: number;
  onClose: () => void;
  onSave: (namen: string[]) => void;
}) {
  const [namen, setNamen] = useState<string[]>([]);
  const { form, error, check } = useSubmitCheck({ tags: namen.length === 0 ? "Wähle einen Tag." : null });
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form
        ref={form}
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (check()) onSave(namen);
        }}
      >
        <Field label="Tags" error={error("tags")} hint={`Für ${anzahlText(anzahl)}`}>
          {(control) => (
            <TagCombobox id={control.id} aria-describedby={control["aria-describedby"]} filter={nurVorhandene} tags={tags} value={namen} onChange={setNamen} />
          )}
        </Field>
        <DialogKnoepfe busy={busy} onClose={onClose}>
          {knopf}
        </DialogKnoepfe>
      </form>
    </FormDialog>
  );
}

function ZahlungszielDialog({ busy, anzahl, onClose, onSave }: { busy: boolean; anzahl: number; onClose: () => void; onSave: (tage: number | null) => void }) {
  const [tage, setTage] = useState("");
  const zahl = tage.trim() === "" ? null : Number(tage);
  const { form, error, check } = useSubmitCheck({
    tage: zahl === null || (Number.isInteger(zahl) && zahl >= 0 && zahl <= 120) ? null : "Ganze Tage von 0 bis 120",
  });
  return (
    <FormDialog open title="Zahlungsziel setzen" onClose={onClose} gesperrt={busy}>
      <form
        ref={form}
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (check()) onSave(zahl);
        }}
      >
        <Field label="Zahlungsziel in Tagen" error={error("tage")} hint={`Für ${anzahlText(anzahl)}. Leer gilt das Ziel aus den Firmendaten.`}>
          {(control) => <input {...control} value={tage} onChange={(e) => setTage(e.target.value)} inputMode="numeric" autoComplete="off" />}
        </Field>
        <DialogKnoepfe busy={busy} onClose={onClose}>
          Setzen
        </DialogKnoepfe>
      </form>
    </FormDialog>
  );
}
