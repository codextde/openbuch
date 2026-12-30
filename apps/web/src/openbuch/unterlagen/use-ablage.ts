import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { errorMessage } from "../../lib/format.ts";
import type { Notice } from "../../lib/use-action.ts";
import { uploadContactFile } from "../../server/functions/contact-files.ts";
import { bezeichnungAus } from "./dateitypen.ts";

/** Legt Dateien als Unterlagen am Kontakt ab, eine nach der anderen, mit dem Dateinamen als Bezeichnung und dem Datum von heute */
export function useAblage(contactId: string, heute: string, nachher: () => Promise<unknown>) {
  const lade = useServerFn(uploadContactFile);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  async function ablegen(dateien: File[]) {
    if (dateien.length === 0 || laeuft) return;
    setNotice(null);
    const fehler: string[] = [];
    for (const [index, datei] of dateien.entries()) {
      setLaeuft(dateien.length === 1 ? "Wird abgelegt …" : `Lege ${index + 1} von ${dateien.length} ab …`);
      const form = new FormData();
      form.set("contactId", contactId);
      form.set("file", datei);
      form.set("label", bezeichnungAus(datei.name));
      form.set("date", heute);
      await lade({ data: form }).catch((error: unknown) => fehler.push(errorMessage(error)));
    }
    await nachher();
    setLaeuft(null);
    const abgelegt = dateien.length - fehler.length;
    const erfolg = abgelegt === 1 ? "1 Unterlage abgelegt." : `${abgelegt} Unterlagen abgelegt.`;
    setNotice({ tone: fehler.length > 0 ? "danger" : "ok", text: [abgelegt > 0 && erfolg, ...fehler].filter(Boolean).join("\n") });
  }

  return { ablegen, notice, laeuft };
}
