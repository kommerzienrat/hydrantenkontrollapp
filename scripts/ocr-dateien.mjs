// Copies the OCR runtime (tesseract.js worker, WebAssembly core, German
// language data) from node_modules to public/ocr/, so the app serves them
// itself and loads nothing from a CDN. Runs before "dev" and "build".
// public/ocr/ is generated and ignored by git.
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..')
const ziel = join(wurzel, 'public', 'ocr')
const nm = join(wurzel, 'node_modules')

const dateien = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  // LSTM-only builds: the worker picks one depending on browser SIMD support.
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'],
  // "best_int": integer LSTM model, 1.3 MB instead of 7 MB; read the Wasserwerk scan well in tests.
  ['@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz', 'deu.traineddata.gz'],
]

mkdirSync(ziel, { recursive: true })
for (const [von, nach] of dateien) copyFileSync(join(nm, von), join(ziel, nach))
console.log(`OCR-Dateien nach ${ziel} kopiert (${dateien.length}).`)
