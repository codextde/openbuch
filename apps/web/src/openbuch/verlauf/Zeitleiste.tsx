import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { type TagChoice, TagCombobox } from "../../components/TagCombobox.tsx";
import { useAction } from "../../lib/use-action.ts";
import { hakeAufgabeAb } from "../../server/functions/kontaktpflege.ts";
import type { VerlaufEintrag } from "../../server/modules/kontaktpflege/index.ts";
import { VERLAUF_GRUPPEN, VERLAUF_GRUPPEN_LISTE } from "./arten.ts";
import { EintragDialoge, useTextLoeschen } from "./EintragDialoge.tsx";
import type { Auswahl, useVerlauf } from "./use-verlauf.ts";
import { type EintragAktion, VerlaufZeile } from "./VerlaufZeile.tsx";

const monat = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });

/** Die Reihenfolge kommt vom Server; hier entstehen nur die Überschriften je Monat */
export function nachMonat<T extends { tag: string }>(eintraege: readonly T[]): { monat: string; eintraege: T[] }[] {
  const gruppen = new Map<string, T[]>();
  for (const eintrag of eintraege) {
    const schluessel = eintrag.tag.slice(0, 7);
    gruppen.set(schluessel, [...(gruppen.get(schluessel) ?? []), eintrag]);
  }
  return [...gruppen].map(([schluessel, liste]) => ({ monat: monat.format(new Date(`${schluessel}-01T00:00:00Z`)), eintraege: liste }));
}

interface ZeitleisteProps {
  kontakt: { id: string; name: string };
  /** Zugang, der hinsieht */
  ich: string;
  tags: readonly (TagChoice & { eintraege: number })[];
  stand: ReturnType<typeof useVerlauf>;
  onGeaendert: () => Promise<unknown>;
}

/** Filter und Einträge der Zeitleiste mit ihren Aktionen */
export function Zeitleiste({ kontakt, ich, tags, stand, onGeaendert }: ZeitleisteProps) {
  const { verlauf, laedt, notice: ladefehler, mehr, gefiltert } = stand;
  const { busy, notice, setNotice, run } = useAction();
  const hakeAb = useServerFn(hakeAufgabeAb);
  const loesche = useTextLoeschen();
  const [offen, setOffen] = useState<{ aktion: EintragAktion; eintrag: VerlaufEintrag } | null>(null);
  const monate = useMemo(() => nachMonat(verlauf?.eintraege ?? []), [verlauf]);

  function ausfuehren(arbeit: () => Promise<unknown>, text: string) {
    void run(async () => {
      await arbeit();
      await onGeaendert();
    }).then((ok) => ok && setNotice({ tone: "ok", text, fokus: true }));
  }
  function aktion(eintrag: VerlaufEintrag, gewaehlt: EintragAktion) {
    setNotice(null);
    if (gewaehlt === "oeffnen") ausfuehren(() => hakeAb({ data: { id: eintrag.id, erledigt: false } }), "Aufgabe wieder geöffnet.");
    else setOffen({ aktion: gewaehlt, eintrag });
  }

  return (
    <div className="stack">
      <Filter stand={stand} tags={tags} />
      <NoticeBanner notice={notice ?? ladefehler} />
      <div className="zeitleiste" aria-busy={laedt || busy}>
        {monate.map((gruppe) => (
          <section key={gruppe.monat} aria-label={gruppe.monat}>
            <h3>{gruppe.monat}</h3>
            <ul>
              {gruppe.eintraege.map((eintrag) => (
                <VerlaufZeile key={eintrag.key} eintrag={eintrag} ich={ich} onAktion={(gewaehlt) => aktion(eintrag, gewaehlt)} />
              ))}
            </ul>
          </section>
        ))}
        {verlauf?.eintraege.length === 0 && (
          <p className="muted">
            {gefiltert ? "Nichts passt zu diesem Filter." : "Noch nichts da. Belege, Zahlungen, E-Mails und was du dir notierst, sammeln sich hier von selbst."}
          </p>
        )}
        {!verlauf && laedt && <p className="muted">Verlauf lädt …</p>}
      </div>
      {verlauf?.weiter && (
        <div className="actions">
          <button type="button" className="btn" disabled={laedt} onClick={() => void mehr()}>
            {laedt ? "Lädt …" : "Mehr anzeigen"}
          </button>
        </div>
      )}
      <EintragDialoge
        kontakt={kontakt}
        offen={offen}
        tags={tags}
        onClose={() => setOffen(null)}
        onGeaendert={onGeaendert}
        onLoeschen={(eintrag) => ausfuehren(() => loesche(eintrag), eintrag.art === "notiz" ? "Notiz gelöscht." : "Kommentar gelöscht.")}
      />
    </div>
  );
}

function Filter({ stand, tags }: Pick<ZeitleisteProps, "stand" | "tags">) {
  const { verlauf, auswahl, waehle } = stand;
  // Mit Filter kommt keine Zählung mit: Die Zahlen der ersten Ansicht bleiben stehen
  const [anzahl, setAnzahl] = useState(verlauf?.anzahl ?? null);
  if (verlauf?.anzahl && verlauf.anzahl !== anzahl) setAnzahl(verlauf.anzahl);
  const gruppen = VERLAUF_GRUPPEN_LISTE.filter((gruppe) => anzahl?.[gruppe] || auswahl.gruppe === gruppe);
  const vergeben = tags.filter((tag) => tag.eintraege > 0).map(({ eintraege, ...tag }) => ({ ...tag, uses: eintraege }));
  if (gruppen.length < 2 && vergeben.length === 0) return null;
  const chip = (gruppe: Auswahl["gruppe"], label: string, zahl?: number) => (
    <button
      key={gruppe ?? "alles"}
      type="button"
      className={auswahl.gruppe === gruppe ? "chip active" : "chip"}
      aria-pressed={auswahl.gruppe === gruppe}
      onClick={() => waehle({ ...auswahl, gruppe })}
    >
      {label}
      {zahl !== undefined && <span className="zeitleiste-zahl">{zahl}</span>}
    </button>
  );
  return (
    <div className="zeitleiste-filter" role="search" aria-label="Verlauf filtern">
      <div className="chip-row">
        {chip(null, "Alles")}
        {gruppen.map((gruppe) => chip(gruppe, VERLAUF_GRUPPEN[gruppe], anzahl?.[gruppe] ?? 0))}
      </div>
      {vergeben.length > 0 && (
        <Field label="Tags" hideLabel>
          {(control) => (
            <TagCombobox
              {...control}
              filter
              tags={vergeben}
              value={vergeben.filter((tag) => auswahl.tags.includes(tag.id)).map((tag) => tag.name)}
              onChange={(namen) => waehle({ ...auswahl, tags: vergeben.filter((tag) => namen.includes(tag.name)).map((tag) => tag.id) })}
            />
          )}
        </Field>
      )}
    </div>
  );
}
