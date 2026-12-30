import { Link } from "@tanstack/react-router";
import { Icon } from "../../components/Icon.tsx";

/** Weg zum Scanner, sichtbar auf Geräten mit Kamera zum Anfassen (`camera-only`) */
export function ScanKnopf({ haupt = false }: { haupt?: boolean }) {
  return (
    <Link to="/belege/scannen" className={`btn${haupt ? " btn-primary" : ""} camera-only`}>
      <Icon name="camera" />
      Beleg scannen
    </Link>
  );
}
