/** Dateien nach Ordner gruppiert: zuerst die ohne Ordner, dann die Ordner nach Name; die Reihenfolge darin bleibt */
export function nachOrdnern<T extends { ordner: string }>(dateien: readonly T[]): { ordner: string; dateien: T[] }[] {
  const namen = [...new Set(dateien.map((datei) => datei.ordner))].sort((a, b) => a.localeCompare(b, "de", { numeric: true }));
  return namen.map((ordner) => ({ ordner, dateien: dateien.filter((datei) => datei.ordner === ordner) }));
}
