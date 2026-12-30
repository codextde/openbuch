// Atelier, Fuß rechts (#113): wie Atelier, aber Angaben zum Beleg und Fuß in einer Randspalte rechts, getrennt durch eine
// Haarlinie in der Akzentfarbe ab Höhe der Absenderzeile. Display-Serif Cormorant Garamond. Nach DIN 5008 Form B.
#import "layout-basis.typ": *

#let serif = "Cormorant Garamond"
#let gesperrt(body, farbe: muted) = text(size: 6.6pt, fill: farbe, tracking: 0.14em, upper(body))
#let haar = 0.35pt + accent
#let spalte-x = 158mm
#let spalte-breite = 42mm
// Linie mittig zwischen Brief und Randspalte, je 4 mm Luft
#let linie-x = spalte-x - 4mm
#let rechts-rand = 210mm - (linie-x - 4mm)

#let fuss-spalte(gestapelt) = {
  set text(size: 7.2pt, fill: muted)
  set par(leading: 0.5em)
  // Bündige Werte (footerRows): die Beschriftung über dem Wert, gesetzt wie die Angaben zum Beleg darüber; ohne Platz in einer Zeile
  let spalten = footer-sidebar-cols(spalte-breite, l => gesperrt(l), gestapelt: gestapelt)
  stack(spacing: 4.5mm, ..spalten, ..if legal != none { (text(size: 6.6pt, legal.split(" · ").map(z => einpassen(z, spalte-breite)).join(linebreak())),) })
}

#let randdaten = box(width: spalte-breite, stack(spacing: 3.6mm, ..d.meta.map(m => stack(spacing: 1.3mm, gesperrt(m.label), text(font: serif, size: 10.5pt, context umbrechbar(zusammen(m.value), spalte-breite))))))

#set document(title: d.docTitle, author: d.author)
#set text(font: font.regular, size: 9pt, fill: ink, lang: "de", region: "de", number-type: "lining", number-width: "tabular")
#set par(leading: 0.62em, spacing: 1em)
#set page(
  paper: "a4",
  margin: (top: oben, bottom: 22mm, left: links, right: rechts-rand),
  foreground: entwurf-vermerk(d.at("draft", default: none)),
  background: context {
    let bild = briefbogen(d, look)
    if bild != none {
      place(top + left, image(bild, width: 100%, height: 100%, fit: "cover"))
    }
    if look.foldMarks {
      place(top + left, dx: 4mm, dy: 105mm, line(length: 4mm, stroke: 0.4pt + rule))
      place(top + left, dx: 4mm, dy: 148.5mm, line(length: 6mm, stroke: 0.4pt + rule))
      place(top + left, dx: 4mm, dy: 210mm, line(length: 4mm, stroke: 0.4pt + rule))
    }
    place(top + left, dx: linie-x, dy: 58mm, line(angle: 90deg, length: 297mm - 58mm - 16mm, stroke: haar))
    place(bottom + left, dx: spalte-x, dy: -16mm, sidebar-footer(spalte-breite, fuss-spalte, randdaten, 45mm + 17.7mm - 3.9mm))
  },
  header-ascent: 3mm,
  header: folgekopf(d, muted),
  footer: { uebertrag-unten(d, muted, dy: -5mm); seitenzahl() },
)

// Kopf: Logo rechts in der Randspalte und Name in der Serif links; Logo links und Name rechts bündig mit der Randspalte;
// in der Mitte steht nur das Logo
#if d.at("logo", default: none) != none and logo-stelle != "rechts" {
  logo(rand: rechts-rand)
  if logo-stelle == "links" {
    let breite = spalte-x + spalte-breite - links
    let name = text(font: serif, size: 21pt, tracking: 0.02em, d.author)
    place(top + left, dy: 2mm, box(width: breite, align(right, kopf-name(name, breite: breite - look.logoWidth * 1mm - 6mm))))
  }
} else {
  if d.at("logo", default: none) != none {
    place(top + left, dx: spalte-x - links, box(width: spalte-breite, logo-bild(d.logo, d.author, look.logoHeight * 1mm, spalte-breite)))
  }
  place(top + left, dy: 2mm, kopf-name(text(font: serif, size: 21pt, tracking: 0.02em, d.author)))
}
#anschrift()
// Angaben zum Beleg in der Randspalte, ab Höhe der Anschrift, jede Länge
#place(top + left, dx: spalte-x - links, dy: 45mm - oben + 17.7mm - 3.9mm, randdaten)
#bis-betreff()
#bereich("heading", titel-h1(groesse: 36pt, text(font: serif, d.title)))
#if d.reference != none { v(-1mm); text(fill: muted, d.reference) }
#v(7mm)
#let kopf(body) = gesperrt(body)
#let linien(x, y) = if y == 0 { (bottom: haar) } else { (bottom: 0.3pt + rule) }
#einleitung()
#context bereich("table", {
  set text(size: 8.6pt)
  let spalten = tabellen-spalten(d, ohne: ("pos", "itemNumber", "gtin"))
  let n = spalten.len()
  table(
    columns: spalten-breiten(spalten),
    align: spalten-ausrichtung(spalten),
    stroke: linien,
    inset: (x, y) => (left: if x == 0 { 0pt } else { 1.6mm }, right: if x == n - 1 { 0pt } else { 1.6mm }, top: 2.6mm, bottom: 2.6mm),
    table.header(..spalten.map(s => kopf(s.label))),
    ..d.lines.map(l => {
      let parts = ()
      let tag = l.at("kindLabel", default: none)
      if tag != none { parts.push(gesperrt(zellentext(tag), farbe: muted)) }
      parts += nummern-zeilen(d, l).map(nummer => gesperrt(zellentext(nummer)))
      parts.push(zellentext(l.description))
      parts = mit-bild(l, parts, 1.2mm)
      let detail = l.at("detail", default: none)
      if detail != none { parts.push(text(size: 8pt, fill: muted, zellenbloecke(l.detailBlocks, footer-wrap, run-style))) }
      let discount = if mit-rabatt-spalte(d) { none } else { l.at("discount", default: none) }
      if discount != none { parts.push(text(size: 8pt, fill: muted, zellentext(discount))) }
      let desc = stack(spacing: 1.2mm, ..parts)
      let zeile = angebots-zeile(l, positions-zellen(l, spalten, desc), muted, d.labels.at("notInTotal", default: none), beschreibung: spalten-stelle(spalten, "description"), betrag: if noPrices { none } else { auto })
      zeile.at(0) = mit-marke(l, zeile.at(0))
      gegliedert(l, ungeteilt(look, desc, zeile), n, ueber: body => medium(text(fill: accent, body)), summe: medium)
    }).flatten()
  )
  v(3mm)
})
#if d.totals != none { bereich("totals", context {
  align(right, block(width: 78mm, breakable: false, {
    set block(spacing: 0pt)
    zeilen-grid(d.totals.rows, row-gutter: 2.4mm)
    v(3.5mm)
    block(width: 100%, inset: (y: 3.2mm), stroke: (top: haar, bottom: haar), grid(
      columns: (1fr, auto),
      align: (left + horizon, right + horizon),
      gesperrt(d.totals.gross.label, farbe: ink),
      text(font: serif, size: 20pt, d.totals.gross.value),
    ))
    for extra in (d.totals.at("included", default: none), d.totals.at("euroTax", default: none)) {
      if extra != none and extra.rows.len() > 0 {
        v(2.6mm)
        set text(size: 0.9em)
        grid(columns: (1fr, auto), align: (left, right), row-gutter: 1.8mm,
          grid.cell(colspan: 2, text(fill: muted, extra.label + ":")),
          ..extra.rows.map(r => (text(fill: muted, r.label), text(fill: muted, r.value))).flatten())
      }
    }
  }))
  v(10mm)
}) }
#abschluss(kopf: kopf, stroke: linien)
