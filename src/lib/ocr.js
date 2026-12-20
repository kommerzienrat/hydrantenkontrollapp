// Reads a hydrant list from a scanned PDF or a photo, in the browser and
// without any server: pdf.js renders the pages, tesseract.js (WebAssembly)
// recognises the text, ocrZeilen.js turns the words into rows.
// Both libraries are loaded only when this module is used. The OCR runtime is
// served from <base>/ocr/ (copied there by scripts/ocr-dateien.mjs).

// Only the URL of the pdf.js worker; the file itself is fetched on use.
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { zeilenAusWoertern } from './ocrZeilen.js'

const OCR_PFAD = `${import.meta.env.BASE_URL}ocr`
// Render PDF pages at about 300 dpi: good OCR quality for table text.
const PDF_SKALIERUNG = 300 / 72
// Fewer number rows than this means the page is probably rotated.
const MIN_ZEILEN = 3

/**
 * @typedef {{ nrAnzeige: string, strasse: string, standort: string, gueltig: boolean, bild: string, seite: number }} Zeile
 */

/**
 * Read all rows from a PDF or image file.
 * @param {File} datei
 * @param {(text: string) => void} meldung progress text for the user
 * @returns {Promise<Zeile[]>} rows; "bild" is an object URL of the row's scan
 *   snippet (revoke with URL.revokeObjectURL when no longer needed)
 */
export async function liesListe(datei, meldung = () => {}) {
  meldung('Lade Texterkennung …')
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('deu', 1, {
    workerPath: `${OCR_PFAD}/worker.min.js`,
    corePath: OCR_PFAD,
    langPath: OCR_PFAD,
    gzip: true,
    // The language data is part of the app; no need to cache a second copy.
    cacheMethod: 'none',
  })
  const alle = []
  try {
    const seiten = await seitenAlsCanvas(datei, meldung)
    for (let i = 0; i < seiten.length; i++) {
      const zeilen = await seiteLesen(worker, seiten[i], (r) =>
        meldung(`Seite ${i + 1} von ${seiten.length}: Texterkennung${r ? ` (gedreht um ${r}°)` : ''} …`),
      )
      for (const z of zeilen) alle.push({ ...z, seite: i + 1 })
    }
    return alle
  } catch (err) {
    for (const z of alle) if (z.bild) URL.revokeObjectURL(z.bild)
    throw err
  } finally {
    await worker.terminate()
  }
}

/** Render every page (PDF) or the image itself to a canvas. */
async function seitenAlsCanvas(datei, meldung) {
  const istPdf = datei.type === 'application/pdf' || /\.pdf$/i.test(datei.name)
  if (!istPdf) {
    const bild = await createImageBitmap(datei, { imageOrientation: 'from-image' })
    const c = leinwand(bild.width, bild.height)
    c.getContext('2d').drawImage(bild, 0, 0)
    bild.close()
    return [c]
  }
  meldung('Öffne PDF …')
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
  const aufgabe = pdfjs.getDocument({ data: await datei.arrayBuffer() })
  const pdf = await aufgabe.promise
  try {
    const seiten = []
    for (let n = 1; n <= pdf.numPages; n++) {
      meldung(`Seite ${n} von ${pdf.numPages} wird gerendert …`)
      const seite = await pdf.getPage(n)
      const viewport = seite.getViewport({ scale: PDF_SKALIERUNG })
      const c = leinwand(Math.round(viewport.width), Math.round(viewport.height))
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      await seite.render({ canvas: c, canvasContext: ctx, viewport }).promise
      seiten.push(c)
    }
    return seiten
  } finally {
    await aufgabe.destroy()
  }
}

/**
 * OCR one page. Scans are often stored rotated, so if too few rows are found
 * the page is tried at 90, 270 and 180 degrees; the best result wins.
 */
async function seiteLesen(worker, canvas, meldung) {
  let bestes = { zeilen: [], bild: canvas }
  for (const grad of [0, 90, 270, 180]) {
    meldung(grad)
    const bild = grad ? drehe(canvas, grad) : canvas
    const { data } = await worker.recognize(bild, {}, { blocks: true, text: false })
    const woerter = []
    for (const b of data.blocks ?? [])
      for (const p of b.paragraphs)
        for (const l of p.lines) for (const w of l.words) woerter.push({ text: w.text, ...w.bbox })
    const zeilen = zeilenAusWoertern(woerter)
    if (zeilen.length > bestes.zeilen.length) bestes = { zeilen, bild }
    if (zeilen.length >= MIN_ZEILEN) break
  }
  const ergebnis = []
  for (const z of bestes.zeilen) ergebnis.push({ ...z, bild: await ausschnitt(bestes.bild, z.y0, z.y1) })
  return ergebnis
}

function leinwand(b, h) {
  const c = document.createElement('canvas')
  c.width = b
  c.height = h
  return c
}

function drehe(quelle, grad) {
  const quer = grad === 90 || grad === 270
  const c = leinwand(quer ? quelle.height : quelle.width, quer ? quelle.width : quelle.height)
  const ctx = c.getContext('2d')
  ctx.translate(c.width / 2, c.height / 2)
  ctx.rotate((grad * Math.PI) / 180)
  ctx.drawImage(quelle, -quelle.width / 2, -quelle.height / 2)
  return c
}

/** Snippet of a row (left 70 % of the page: number, street, location) as JPEG object URL. */
async function ausschnitt(canvas, y0, y1) {
  // Some context above and below, so the row is fully visible.
  const rand = Math.round((y1 - y0) * 0.35)
  const top = Math.max(0, Math.floor(y0 - rand))
  const hoehe = Math.min(canvas.height - top, Math.ceil(y1 - y0 + 2 * rand))
  const breite = Math.round(canvas.width * 0.7)
  const faktor = Math.min(1, 900 / breite)
  const c = leinwand(Math.round(breite * faktor), Math.max(1, Math.round(hoehe * faktor)))
  c.getContext('2d').drawImage(canvas, 0, top, breite, hoehe, 0, 0, c.width, c.height)
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.8))
  return blob ? URL.createObjectURL(blob) : ''
}
