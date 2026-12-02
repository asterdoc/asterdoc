/**
 * The page plan the preview produces for the overflow sample, in one place.
 *
 * A plan is a browser measurement and neither adapter test has a browser, so
 * both are held to the plan the lab measured and the README records: four
 * pages, breaking at these rows, with the table header copied onto each
 * continued page. Two copies of it could drift apart and then each adapter
 * would be checked against a different document.
 *
 * The lab measured it with the document set in Geist, and the plan carries
 * that face the way a captured plan does: the same file, named by its SHA-256.
 * A plan without its face would be laid out in whatever font the computer
 * running the test has, and break somewhere else.
 */

import { fileURLToPath } from 'node:url'
import type { PageBreakPlan } from '../src'

const GEIST_LATIN = fileURLToPath(new URL('../fonts/geist-latin-wght-normal.woff2', import.meta.url))

/** The plan itself, plus the page count it describes. */
export const PREVIEW_PLAN: PageBreakPlan & { pages: number } = {
  pages: 4,
  breaks: ['line-items:13', 'line-items:39', 'line-items:65'],
  repeats: [[], ['line-items:header'], ['line-items:header'], ['line-items:header']],
  fonts: {
    identity: 'lab-measured-geist-latin',
    css: '',
    resources: [
      {
        family: 'Geist Variable',
        source: GEIST_LATIN,
        weight: '100 900',
        style: 'normal',
        unicodeRange:
          'U+0-FF, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+304, U+308, U+329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
        integrity: '19f9c92546aa300c312235e3125af1b81394d8db9a4bc4a425cd5b641d2d54e1',
      },
    ],
  },
}
