// Eine Auswertung als Tabelle: Kopf, je Tabelle Überschrift und Zeilen, am Ende die Hinweise. Alle Texte und Beträge kommen
// fertig formatiert als JSON über sys.inputs.data, hier wird nichts berechnet.

#let d = json(bytes(sys.inputs.data))
// Lange Auswertungen setzt openbuch/bericht-teile.ts in Teilen: Titel und Kopf stehen nur im ersten, Seitenzahlen kommen mit
#let erster = d.at("erster", default: true)
#let seiten = d.at("seiten", default: none)
#import "barrierefreiheit.typ": titel-h1

#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)

#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 8pt, fill: ink, lang: "de", region: "de", number-type: "lining", number-width: "tabular")
#set par(leading: 0.5em, spacing: 0.8em)
#set page(
  paper: "a4",
  flipped: d.quer,
  margin: (top: 15mm, bottom: 15mm, left: 15mm, right: 15mm),
  footer: context {
    set text(size: 0.85em, fill: muted)
    grid(
      columns: (1fr, auto),
      [#d.erstellt · #d.title],
      if seiten == none [Seite #counter(page).display() von #counter(page).final().first()] else [Seite #(seiten.davor + here().page()) von #seiten.gesamt],
    )
  },
)

#show heading.where(level: 2): it => block(above: 1.8em, below: 0.8em, semibold(text(size: 1.3em, it.body)))

#if erster [
  #titel-h1[#semibold(text(size: 1.75em, d.title))]

  #v(1mm)
  #table(
    columns: (auto, 1fr, auto, 1fr),
    stroke: (x, y) => (bottom: 0.4pt + rule),
    inset: (x: 0.6em, y: 0.5em),
    ..d.kopf.map(k => (text(fill: muted, k.label), k.wert)).flatten(),
    ..if calc.odd(d.kopf.len()) { ([], []) } else { () },
  )
]

// Zeilen mit einer Nummer melden, auf welcher Seite sie stehen
#let marke(z) = if "marke" in z { context [#metadata((z.marke, here().page()))<marke>] }

// Gruppen und Summen halbfett, Unterzeilen eingerückt und blass; nur ungewöhnlich lange Texte brechen über die Seite um.
// Die Linie steht an der Zelle: Eine Funktion an der Tabelle, die in den Zeilen nachsieht, braucht bei 20.000 Zeilen Minuten.
// Eine Zeile bricht nur um, wenn es alle ihre Zellen dürfen.
#let zellen(z) = {
  let umbruch = z.zellen.any(t => t.clusters().len() > 300)
  z.zellen.enumerate().map(((i, t)) => {
    let inhalt = if z.art == "gruppe" or z.art == "summe" { semibold(t) } else if z.art == "unter" { text(fill: muted, if i == 0 { h(1em) + t } else { t }) } else { t }
    let linie = if z.art == "summe" { (top: 0.6pt + ink, bottom: 0.4pt + rule) } else { (bottom: 0.4pt + rule) }
    table.cell(breakable: umbruch, stroke: linie, if i == 0 { marke(z) + inhalt } else { inhalt })
  })
}

#for t in d.tabellen [
  #if t.titel != none { heading(level: 2, outlined: false, t.titel) } else if "fortsetzung" not in t { v(2mm) }
  #if t.leer != none { marke(t) + text(fill: muted, t.leer) } else {
    table(
      // Feste Breiten: Bei tausenden Zeilen müsste Typst sonst jede Zelle für die Spaltenbreite vermessen
      columns: t.spalten.map(s => if s.breite == none { 1fr } else { s.breite * 1em }),
      align: t.spalten.map(s => if s.rechts { right + top } else { left + top }),
      stroke: none,
      inset: (x: 0.5em, y: 0.45em),
      table.header(..t.spalten.map(s => table.cell(stroke: (bottom: 0.6pt + ink), text(fill: muted, s.titel)))),
      ..t.zeilen.map(zellen).flatten(),
    )
  }
]

#if d.hinweise.len() > 0 {
  v(2mm)
  for h in d.hinweise { block(text(fill: muted, h)) }
}

#if d.unterschriften.len() > 0 {
  v(18mm)
  block(breakable: false, width: 100%, grid(
    columns: (1fr,) * d.unterschriften.len(),
    gutter: 8mm,
    ..d.unterschriften.map(s => block(width: 100%, stroke: (top: 0.6pt + ink), inset: (top: 2mm), text(fill: muted, s))),
  ))
}
