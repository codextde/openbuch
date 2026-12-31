/* Ein Auftrag je Prozess: pdf-lib liest fremde PDFs außerhalb des App-Prozesses. */
import { briefpapierUnterlegen, pruefeBriefpapierPdf } from "@haben/dokumente";
import type { BriefpapierPruefung, BriefpapierSeiten } from "@haben/dokumente";

process.once(
  "message",
  async (message: { aktion: "pruefen"; bytes: string } | { aktion: "einbetten"; pdf: string; briefpapier: string; optionen?: BriefpapierSeiten }) => {
    const result = await (async () => {
      if (message.aktion === "pruefen") {
        return await pruefeBriefpapierPdf(Buffer.from(message.bytes, "base64")).catch(
          () => ({ geeignet: false, gruende: ["Die PDF-Prüfung wurde abgebrochen."] }) satisfies BriefpapierPruefung,
        );
      }
      try {
        const pdf = await briefpapierUnterlegen(Buffer.from(message.pdf, "base64"), Buffer.from(message.briefpapier, "base64"), message.optionen);
        return { pdf: Buffer.from(pdf).toString("base64") };
      } catch (error) {
        return { fehler: error instanceof Error ? error.message : "Das PDF-Briefpapier ließ sich nicht einbetten." };
      }
    })();
    await new Promise<void>((resolve) => process.send?.(result, undefined, {}, () => resolve()));
    process.disconnect?.();
    process.exit(0);
  },
);
