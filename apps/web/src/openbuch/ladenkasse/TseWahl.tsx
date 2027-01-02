import { useState } from "react";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { EpsonEinrichten } from "./EpsonEinrichten.tsx";
import { FiskalyEinrichten } from "./TseEinrichten.tsx";

/** Zwei Wege zu einer TSE: in der Cloud mit Vertrag oder im eigenen Drucker */
export function TseWahl({ onFertig }: { onFertig?: () => void }) {
  const [art, setArt] = useState<"fiskaly" | "epson">("fiskaly");
  const fertig = onFertig ? { onFertig } : {};
  return (
    <div className="stack">
      <Optionsfelder
        label="Wo ist deine TSE?"
        value={art}
        onChange={setArt}
        options={[
          { value: "fiskaly", label: "In der Cloud (fiskaly)" },
          { value: "epson", label: "Im Drucker (Epson)" },
        ]}
      />
      {art === "fiskaly" ? <FiskalyEinrichten {...fertig} /> : <EpsonEinrichten {...fertig} />}
    </div>
  );
}
