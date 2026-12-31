import { getRouteApi, Link } from "@tanstack/react-router";

const app = getRouteApi("/_app");

/** Verweis auf „Mein Zugang“, in den Einstellungen und auf der Startseite der Steuerberatung */
export function MeinZugangKarte() {
  const { email } = app.useRouteContext().user;
  return (
    <section className="card" aria-labelledby="mein-zugang-heading">
      <h2 id="mein-zugang-heading">Mein Zugang</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Du meldest dich mit <strong style={{ overflowWrap: "anywhere" }}>{email}</strong> an.
      </p>
      <div className="actions">
        <Link to="/zugang" className="btn">
          Adresse und Sitzungen verwalten
        </Link>
        <Link to="/handy" className="btn">
          Am Handy
        </Link>
      </div>
    </section>
  );
}
