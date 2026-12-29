import { EU_ZIELLAENDER, landName, type OssBehandlung, ossLand, type OutgoingTaxDetails, ossZielland } from "@haben/core";
import type { OssAngaben } from "../lib/oss-editor.ts";
import { Field } from "./Field.tsx";
import { Select } from "./Select.tsx";

export const OSS_LAENDER = EU_ZIELLAENDER.map((land) => ({ value: land, label: landName(land) })).toSorted((a, b) => a.label.localeCompare(b.label, "de"));

/** Land, dessen Umsatzsteuer die Rechnung ausweist; vorbelegt aus Lieferanschrift oder Anschrift des Kunden */
export function OssLandField({
  treatment,
  values,
  disabled,
  oss,
  update,
}: {
  treatment: OssBehandlung;
  values: OutgoingTaxDetails;
  disabled: boolean;
  oss: OssAngaben;
  update: (patch: Partial<OutgoingTaxDetails>) => void;
}) {
  const land = ossLand(treatment, values);
  const ziel = ossZielland(treatment, oss.kunde, oss.lieferung);
  const waehle = (country: string) => update({ foreignPlace: { country, noForeignVat: false } });
  return (
    <Field
      label="Land der Umsatzsteuer"
      hint={
        treatment === "oss_dienst"
          ? "Wo die Leistung erbracht wird, etwa am Grundstück, bei der Veranstaltung oder beim Kunden (§ 3a Abs. 3 UStG)."
          : treatment === "oss_ware"
            ? "Wohin die Ware geht (§ 3c Abs. 1 UStG). Die Sätze dieses Landes stehen in den Positionen."
            : "Wo der Kunde wohnt (§ 3a Abs. 5 UStG). Die Sätze dieses Landes stehen in den Positionen."
      }
    >
      {(control) => (
        <div className="stack" style={{ gap: 6 }}>
          <Select {...control} name="ossLand" value={land ?? ""} options={OSS_LAENDER} placeholder="Land wählen" disabled={disabled} onChange={waehle} />
          {!disabled && ziel && land && ziel !== land && treatment !== "oss_dienst" && (
            <button type="button" className="btn secondary" style={{ justifySelf: "start" }} onClick={() => waehle(ziel)}>
              {landName(ziel)} übernehmen
            </button>
          )}
        </div>
      )}
    </Field>
  );
}
