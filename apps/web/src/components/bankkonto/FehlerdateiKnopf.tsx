import { bankFehlerdatei, type BankCsvFile, type MappedRow } from "@haben/import/bank-zuordnung";

/** Lädt die Zeilen, die der Import auslässt, mit dem Grund als CSV herunter */
export function FehlerdateiKnopf({ csv, headerRow, rows, name }: { csv: BankCsvFile; headerRow: number; rows: readonly MappedRow[]; name: string }) {
  if (!rows.some((r) => r.errors.length > 0)) return null;
  const laden = () => {
    const url = URL.createObjectURL(new Blob([bankFehlerdatei(csv.records, headerRow, rows, csv.delimiter)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name.replace(/\.[^.]+$/, "")}-Fehler.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };
  return (
    <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={laden}>
      Fehlerhafte Zeilen als CSV
    </button>
  );
}
