/**
 * Dateien, die an einer Rechnung hängen und in die E-Rechnung eingebettet werden dürfen. Die Norm zählt die Typen abschließend auf
 * (EN 16931-1, BT-125; Codeliste MIMEMediaType, Prüfregel BR-CL-24), XRechnung übernimmt sie.
 */
export const ANHANGTYPEN = {
  pdf: { mimeType: "application/pdf", endung: ".pdf", muster: /\.pdf$/i },
  png: { mimeType: "image/png", endung: ".png", muster: /\.png$/i },
  jpeg: { mimeType: "image/jpeg", endung: ".jpg", muster: /\.jpe?g$/i },
  csv: { mimeType: "text/csv", endung: ".csv", muster: /\.csv$/i },
  xlsx: { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", endung: ".xlsx", muster: /\.xlsx$/i },
  ods: { mimeType: "application/vnd.oasis.opendocument.spreadsheet", endung: ".ods", muster: /\.ods$/i },
} as const;

export type Anhangtyp = keyof typeof ANHANGTYPEN;
export type AnhangMime = (typeof ANHANGTYPEN)[Anhangtyp]["mimeType"];

/** Für Sätze der Oberfläche und Meldungen */
export const ANHANGTYPEN_TEXT = "PDF, Bilder (PNG, JPEG), CSV und Tabellen (.xlsx, .ods)";

/** Für die Dateiauswahl: Typen und Endungen, weil Browser CSV je nach System anders nennen */
export const ANHANG_ACCEPT = [...Object.values(ANHANGTYPEN).flatMap(({ mimeType, endung }) => [mimeType, endung]), ".jpeg"].join(",");

export const istAnhangMime = (mime: string): mime is AnhangMime => Object.values(ANHANGTYPEN).some(({ mimeType }) => mimeType === mime);

/** Endung zu einem gespeicherten Typ; unbekannte gelten als PDF, dem einzigen Typ älterer Anhänge */
export const anhangEndung = (mime: string): string => Object.values(ANHANGTYPEN).find(({ mimeType }) => mimeType === mime)?.endung ?? ".pdf";

/** Name ohne die Endung eines der Typen, etwa für die Beschreibung in der E-Rechnung */
export const ohneAnhangEndung = (filename: string): string => filename.replace(/\.(pdf|png|jpe?g|csv|xlsx|ods)$/i, "");
