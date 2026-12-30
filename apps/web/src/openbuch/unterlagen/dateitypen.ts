/** Was eine Unterlage sein darf; den Inhalt prüft server/office-dateien.ts */
export const UNTERLAGE_DATEITYPEN = "application/pdf,image/jpeg,image/png,image/webp,image/heic,.docx,.xlsx,.pptx,.doc,.xls,.ppt";
export const UNTERLAGE_HINWEIS = "PDF, Bild (JPEG, PNG, WebP, HEIC), Word, Excel oder PowerPoint, höchstens 20\u00a0MB.";

/** Bezeichnung einer Unterlage, die ohne Formular abgelegt wird: der Dateiname ohne Endung, höchstens so lang wie im Formular */
export const bezeichnungAus = (dateiname: string) => (dateiname.replace(/\.[a-z0-9]{1,5}$/i, "").trim() || dateiname).slice(0, 200);
