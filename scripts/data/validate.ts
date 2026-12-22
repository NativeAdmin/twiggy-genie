import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { dishSchema, restaurantSchema, intentSchema } from './schemas.js'
import { csvRows, compare, structure } from './checks.js'
import { statistics } from './report.js'

const root = resolve('data/official')
const source = process.env.DATASET_SOURCE_DIR ? resolve(process.env.DATASET_SOURCE_DIR) : undefined
const files = ['README.md', 'restaurants.json', 'restaurants.csv', 'dishes.json', 'dishes.csv', 'intents.json']
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const errors: string[] = []
const before = new Map<string, string>()
const inputs = new Map<string, string>()

// Collect independent failures without printing parser messages containing source data.
function attempt<T>(file: string, read: () => T) {
  try {
    return read()
  } catch (error) {
    const kind = error instanceof Error ? error.name : 'unknown'
    errors.push(file + ' read or parse failure (' + kind + ')')
  }
}

function readInputs() {
  for (const file of files) attempt(file, () => {
    const data = readFileSync(join(root, file))
    const hash = digest(data)
    before.set(file, hash)
    console.log(file, hash)
    if (source) {
      const original = join(source, file)
      if (!existsSync(original)) errors.push(file + ' configured reference unavailable')
      else if (digest(readFileSync(original)) !== hash) errors.push(file + ' source mismatch')
      else console.log(file, 'extracted source: match')
    }
    inputs.set(file, new TextDecoder('utf-8', { fatal: true }).decode(data))
  })
}

function records(file: string) {
  const rows: unknown = JSON.parse(inputs.get(file)!)
  return z.array(z.record(z.string(), z.unknown())).parse(rows)
}

function validate<T extends z.ZodType>(label: string, rows: unknown[], schema: T) {
  const parsed = z.array(schema).safeParse(rows)
  if (parsed.success) return parsed.data
  for (const issue of parsed.error.issues) {
    const [index, ...path] = issue.path
    errors.push([label, 'row', Number(index) + 1, path.join('.'), issue.code].join(' '))
  }
}

function catalog<T extends z.ZodObject>(name: string, schema: T) {
  const fields = Object.keys(schema.shape)
  const json = attempt(name + '.json', () => records(name + '.json'))
  const csv = attempt(name + '.csv', () => csvRows(inputs.get(name + '.csv')!, fields))
  if (json && csv) {
    const differences = compare(json, csv, fields)
    errors.push(...differences.map(detail => name + ': ' + detail))
    console.log(name, 'CSV/JSON differences:', differences.length, 'fields per record:', fields.length)
  }
  if (csv) validate(name + '.csv', csv, schema)
  if (json) return validate(name + '.json', json, schema)
}

try {
  if (!source) console.warn('DATASET_SOURCE_DIR unset. Skipping extracted source comparison.')
  if (source === root) errors.push('Use a separate reference directory')
  readInputs()
  const restaurants = catalog('restaurants', restaurantSchema)
  const dishes = catalog('dishes', dishSchema)
  const intents = attempt('intents.json', () => validate('intents.json', records('intents.json'), intentSchema))
  if (restaurants && dishes && intents) {
    errors.push(...structure(restaurants, dishes, intents))
    if (!errors.length) console.log(JSON.stringify(statistics(restaurants, dishes, intents), null, 2))
  }
} finally {
  let unchanged = 0
  for (const [file, hash] of before) {
    const path = join(root, file)
    if (attempt(file, () => digest(readFileSync(path))) === hash) unchanged++
    else errors.push(file + ' changed during validation')
  }
  console.log('Unchanged files:', unchanged, '/', files.length)
}
for (const error of errors) console.error(error)
if (errors.length) process.exitCode = 1
else console.log('Dataset checks passed. Review warnings separately.')
