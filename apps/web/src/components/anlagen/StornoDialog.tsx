import { type ReactNode, useState } from "react";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { Field } from "../Field.tsx";

/** Rückfrage mit Pflichtgrund, für eine Anlage und für die AfA eines Jahres. Der Grund steht danach am Storno. */
export function StornoDialog({
  title,
  confirmLabel,
  zweite,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirmLabel: string;
  /** Eine zweite Form derselben Aktion, etwa „Nur stornieren“ */
  zweite?: { label: string; onConfirm: (reason: string) => void };
  onConfirm: (reason: string) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const grund = reason.trim();
  return (
    <ConfirmDialog
      open
      danger
      title={title}
      confirmLabel={confirmLabel}
      gesperrt={!grund}
      onConfirm={() => onConfirm(grund)}
      onClose={onClose}
      {...(zweite ? { zweite: { label: zweite.label, onConfirm: () => zweite.onConfirm(grund) } } : {})}
    >
      {children}
      <Field label="Grund" hint="Zum Beispiel „Nutzungsdauer vertippt“. Er steht später an der Anlage.">
        {(control) => <input {...control} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />}
      </Field>
    </ConfirmDialog>
  );
}
