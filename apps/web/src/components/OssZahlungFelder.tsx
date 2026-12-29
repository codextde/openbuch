import { euRegelsatz, euSatzArt, kategorieFehler, ossLeistungstagFehler } from "@haben/core";
import { ossSatzOptionen } from "../lib/oss-editor.ts";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import type { KategorieWahl } from "./KategorieFelder.tsx";
import { OSS_LAENDER } from "./OssFelder.tsx";
import { Select } from "./Select.tsx";

/** Was der Buchung fehlt; Land und Satz am Tag der Leistung */
export const ossZahlungFehler = (wahl: KategorieWahl, buchungstag?: string): string | null =>
  kategorieFehler(wahl, false) ?? (buchungstag && wahl.oss ? ossLeistungstagFehler(wahl.oss.leistungstag, buchungstag) : null);

/** Land, Satz und Tag der Leistung einer direkt gebuchten Zahlung mit der Steuer des Ziellands (One-Stop-Shop) */
export function OssZahlungFelder({
  value,
  buchungstag = "",
  jeUmsatz = false,
  fehler,
  onChange,
}: {
  value: KategorieWahl;
  buchungstag?: string | undefined;
  /** Mehrere Umsätze auf einmal, ohne eigenes Feld für das Leistungsdatum */
  jeUmsatz?: boolean | undefined;
  fehler?: string | undefined;
  onChange: (wahl: KategorieWahl) => void;
}) {
  const { land = "", leistungstag = buchungstag } = value.oss ?? {};
  const saetze = land && leistungstag ? ossSatzOptionen({ land, tag: leistungstag }) : [];
  const setze = (oss: { land: string; leistungstag: string }) => {
    const passt = euSatzArt(oss.land, value.steuersatz, oss.leistungstag) !== null && oss.land === land;
    onChange({ ...value, oss, steuersatz: passt ? value.steuersatz : (euRegelsatz(oss.land, oss.leistungstag) ?? value.steuersatz) });
  };
  const fehlerAn = !land ? "land" : !leistungstag ? "tag" : "satz";
  const zu = (feld: typeof fehlerAn) => (feld === fehlerAn ? fehler : undefined);
  return (
    <div className={`form-row ${jeUmsatz ? "cols-2" : "cols-3"}`}>
      <Field label="Land der Umsatzsteuer" error={zu("land")}>
        {(control) => (
          <Select {...control} value={land} options={OSS_LAENDER} placeholder="Land wählen" onChange={(neu) => setze({ land: neu, leistungstag })} />
        )}
      </Field>
      <Field label="Steuersatz" error={zu("satz")}>
        {(control) => (
          <Select
            {...control}
            value={saetze.some((s) => s.value === String(value.steuersatz)) ? String(value.steuersatz) : null}
            options={saetze}
            placeholder={land ? "Satz wählen" : "–"}
            disabled={saetze.length === 0}
            onChange={(satz) => onChange({ ...value, steuersatz: Number(satz) })}
          />
        )}
      </Field>
      {jeUmsatz ? (
        <span className="small muted" style={{ gridColumn: "1 / -1" }}>
          Als Leistungsdatum gilt je Umsatz der Tag der Zahlung. Hast du in einem anderen Quartal geliefert, buche den Umsatz einzeln.
        </span>
      ) : (
        <Field label="Leistungsdatum" error={zu("tag")}>
          {(control) => <DatumFeld {...control} value={leistungstag} required onChange={(tag) => setze({ land, leistungstag: tag || "" })} />}
        </Field>
      )}
    </div>
  );
}
