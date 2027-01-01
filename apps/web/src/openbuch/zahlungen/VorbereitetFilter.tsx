import { addDays } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../components/ListenFilter.tsx";
import { Field } from "../../components/Field.tsx";
import type { Zahlungszeile } from "../../server/modules/zahlungen/index.ts";
import { ART_TEXT, ARTEN } from "./art.ts";

export interface VorbereitetSuche {
  suche?: string | undefined;
  art?: Zahlungszeile["art"] | undefined;
  faellig?: "7" | "30" | "ueberfaellig" | undefined;
  /** Schlüssel der einen Überweisung, die gerade dran ist */
  zahlung?: string | undefined;
  skonto?: boolean | undefined;
}

const FAELLIG = [
  { value: "", label: "Jede Fälligkeit" },
  { value: "ueberfaellig", label: "Überfällig" },
  { value: "7", label: "In 7 Tagen fällig" },
  { value: "30", label: "In 30 Tagen fällig" },
] as const;

/** Zeilen, die zu Suche, Quelle und Fälligkeit passen */
export function gefiltert(zeilen: readonly Zahlungszeile[], { suche, art, faellig, zahlung }: VorbereitetSuche, heute: string): Zahlungszeile[] {
  const nadel = suche?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
  const bis = faellig === "ueberfaellig" ? addDays(heute, -1) : faellig ? addDays(heute, Number(faellig)) : null;
  return zeilen.filter(
    (z) =>
      (!zahlung || z.key === zahlung) &&
      (!art || z.art === art) &&
      (bis === null || (z.faellig !== null && z.faellig <= bis)) &&
      (nadel === "" ||
        [z.titel, z.untertitel, z.empfaenger, z.zweck, z.notiz].some((text) => text.toLowerCase().includes(nadel)) ||
        (z.iban?.toLowerCase().includes(nadel.replace(/ /g, "")) ?? false)),
  );
}

export function VorbereitetFilter({ filter, zeilen, gezeigt }: { filter: VorbereitetSuche; zeilen: readonly Zahlungszeile[]; gezeigt: number }) {
  const navigate = useNavigate({ from: "/ueberweisungen" });
  const [suche, setSuche] = useTextInAdresse(
    filter.suche,
    (wert) => void navigate({ search: (prev) => ({ ...prev, suche: wert }), replace: true, resetScroll: false }),
  );
  const arten = ARTEN.filter((art) => zeilen.some((z) => z.art === art));
  return (
    <FilterLeiste label="Vorbereitete filtern" zaehler={zaehlerText(gezeigt, zeilen.length, ["Überweisung", "Überweisungen"])}>
      <FilterSuche label="Vorbereitete durchsuchen" placeholder="Suchen: Empfänger, Zweck, IBAN" value={suche} onChange={setSuche} maxLength={100} />
      {arten.length > 1 && (
        <nav className="chip-row" aria-label="Quelle">
          {[undefined, ...arten].map((art) => (
            <Link
              key={art ?? "alle"}
              to="/ueberweisungen"
              search={(prev) => ({ ...prev, art })}
              resetScroll={false}
              className={filter.art === art ? "chip active" : "chip"}
              aria-current={filter.art === art ? "page" : undefined}
            >
              {art ? ART_TEXT[art] : "Alle"}
            </Link>
          ))}
        </nav>
      )}
      <Field label="Fälligkeit" hideLabel>
        {(control) => (
          <select
            {...control}
            value={filter.faellig ?? ""}
            onChange={(e) =>
              void navigate({
                search: (prev) => ({ ...prev, faellig: (e.target.value || undefined) as VorbereitetSuche["faellig"] }),
                replace: true,
                resetScroll: false,
              })
            }
          >
            {FAELLIG.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        )}
      </Field>
    </FilterLeiste>
  );
}
