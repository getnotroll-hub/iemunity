import { ROWS, PATTERN_ROWS } from './table'

// Bina pek bahasa daripada jadual: col 1 = Melayu, 2 = Indonesia, 3 = Cina.
// Corak diisih mengikut panjang regex (lebih panjang = lebih spesifik) supaya "Imported "X" from Y" menang atas "Imported (.+)".
export function buildPack(col) {
  const exact = {}
  for (const r of ROWS) if (r[col] && r[col] !== r[0]) exact[r[0]] = r[col]
  const patterns = PATTERN_ROWS
    .filter((r) => r[col])
    .map((r) => [new RegExp(r[0]), r[col]])
    .sort((a, b) => b[0].source.length - a[0].source.length)
  return { exact, patterns }
}
