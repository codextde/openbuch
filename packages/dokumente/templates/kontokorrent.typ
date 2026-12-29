// Konto eines Kunden oder Lieferanten: Auszug mit laufendem Saldo oder Saldenbestätigung mit Abschnitt für die Antwort. Alle
// Texte und Beträge kommen fertig formatiert als JSON über sys.inputs.data (src/kontokorrent.ts); hier wird nichts berechnet.
#import "layout-basis.typ": *

#show: seite.with(groesse: 9.5pt)
#set text(lang: d.lang, region: if d.lang == "en" { "gb" } else { "de" })

#logo()
#anschrift()
#infoblock(rahmen: inhalt => block(inset: (left: 3mm), stroke: (left: 0.6pt + accent), inhalt))
#bis-betreff()
#info-ueberlauf(spalte: inhalt => block(width: 100%, inset: (left: 3mm), stroke: (left: 0.6pt + accent), inhalt))
#titel(groesse: 17pt)

#if d.salutation != none { d.salutation; parbreak() }
#if d.intro != none { zellentext(d.intro); v(3mm) }
#if d.betrag != none { block(breakable: false, betrag-gross(d.betrag)); v(4mm) }
#if d.tabellentext != none { block(breakable: false, sticky: true, zellentext(d.tabellentext)) }

#let kopf(body) = medium(text(size: 8pt, fill: accent, body))
#if d.rows.len() > 0 {
  satz-tabelle(
    columns: d.columns.map(spalte => if spalte.art == "breit" { 1fr } else { auto }),
    align: d.columns.map(spalte => if spalte.art == "zahl" { right } else { left }),
    stroke: (x, y) => if y == 0 { (bottom: 0.6pt + accent) } else { (bottom: 0.4pt + rule) },
    table.header(..d.columns.map(spalte => kopf(spalte.label))),
    ..d.rows.map(zeile => zeile.zellen.map(zelle => if zeile.stark { semibold(zelle) } else { zellentext(zelle) })).flatten(),
  )
}
#v(5mm)

#for absatz in d.notes { block(breakable: false, zellentext(absatz)) }
#if d.greeting != none { block(breakable: false, above: 5mm, d.greeting.split("\n").join(linebreak())) }

// Der Geschäftspartner füllt ihn aus, deshalb nie über zwei Seiten
#if d.antwort != none {
  let kaestchen = box(width: 3.2mm, height: 3.2mm, stroke: 0.6pt + ink, baseline: 0.4mm)
  let linie(breite) = box(width: breite, baseline: 0.6mm, line(length: 100%, stroke: 0.4pt + ink))
  let ankreuzen(inhalt) = grid(columns: (auto, 1fr), column-gutter: 3mm, kaestchen, inhalt)
  block(breakable: false, width: 100%, above: 9mm, stroke: 0.6pt + rule, inset: 5mm, {
    set block(spacing: 4mm)
    block(semibold(d.antwort.titel))
    block(ankreuzen(zellentext(d.antwort.stimmt)))
    block(ankreuzen({ zellentext(d.antwort.andere); h(2mm); linie(38mm) }))
    block(pad(left: 6.2mm, grid(columns: (auto, 1fr), column-gutter: 2mm, zellentext(d.antwort.grund), align(bottom, line(length: 100%, stroke: 0.4pt + ink)))))
    v(8mm)
    grid(
      columns: (1fr, 1.6fr),
      column-gutter: 8mm,
      row-gutter: 1.5mm,
      line(length: 100%, stroke: 0.4pt + ink), line(length: 100%, stroke: 0.4pt + ink),
      text(size: 8pt, fill: muted, d.antwort.ort), text(size: 8pt, fill: muted, zellentext(d.antwort.unterschrift)),
    )
  })
}
