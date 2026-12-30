import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { DateienAblegen } from "../openbuch/unterlagen/DateienAblegen.tsx";
import { useAblage } from "../openbuch/unterlagen/use-ablage.ts";
import { deleteContactFileFn, saveContactFile, uploadContactFile } from "../server/functions/contact-files.ts";
import type { Unterlage } from "../server/modules/unterlagen/index.ts";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { UnterlagenCard } from "./UnterlagenCard.tsx";

/** Unterlagen am Kontakt (#4066), etwa Vertrag, AVV oder Vollmacht */
export function ContactFilesCard({ contactId, files, today }: { contactId: string; files: Unterlage[]; today: string }) {
  const upload = useServerFn(uploadContactFile);
  const save = useServerFn(saveContactFile);
  const remove = useServerFn(deleteContactFileFn);
  const router = useRouter();
  const ablage = useAblage(contactId, today, () => router.invalidate({ sync: true }));
  return (
    <UnterlagenCard
      files={files}
      today={today}
      einleitung="Was zu keinem Beleg gehört, etwa Vertrag, Vollmacht oder Vertrag zur Auftragsverarbeitung (AVV). In Haben sehen sie nur Inhaber und wer das Recht dafür hat. Mit einer E-Mail gehen sie nur hinaus, wenn du sie dort auswählst."
      beispiele="Etwa „Wartungsvertrag“ oder „AVV“."
      adresse="/api/unterlage"
      upload={(form) => {
        form.set("contactId", contactId);
        return upload({ data: form });
      }}
      save={(id, input) => save({ data: { id, input } })}
      remove={(id) => remove({ data: { id } })}
      mehrere={{ knopf: <DateienAblegen ablage={ablage}>Mehrere ablegen</DateienAblegen>, meldung: <NoticeBanner notice={ablage.notice} /> }}
    />
  );
}
