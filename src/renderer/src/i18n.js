// i18n ringan: kunci = teks Inggeris; kamus Melayu. Teks tanpa terjemahan kekal Inggeris.
// Skop: cangkerang app (tab, toolbar, jadual, tajuk Pustaka/Alat, pintasan). Mesej status/toast & panel dalam
// (EQ, Device, Tools) belum diterjemah — sengaja tak separuh-separuh dalam satu skrin.
const MS = {
  // tab
  Database: 'Pangkalan data', Device: 'Peranti', Tools: 'Alat', Library: 'Pustaka', 'Sidebar sections': 'Bahagian bar sisi',
  // toolbar
  Target: 'Sasaran', Smoothing: 'Pelicinan', Normalize: 'Normalisasi', at: 'pada', to: 'kepada', Labels: 'Label', Inspector: 'Pemeriksa',
  Bands: 'Jalur', 'Pref bounds': 'Had pilihan', 'Unit variance': 'Varians unit', 'A−B diff': 'Beza A−B', Full: 'Penuh', Mids: 'Pertengahan',
  'Reset view': 'Set semula paparan', Recolor: 'Warna semula', Sidebar: 'Bar sisi', None: 'Tiada', off: 'mati', Off: 'Mati',
  // paparan kosong
  'Compare frequency responses': 'Bandingkan sambutan frekuensi',
  'Add an IEM or headphone from the database, or drop a CSV / JSON measurement anywhere on this window.': 'Tambah IEM atau fon kepala dari pangkalan data, atau seret fail ukuran CSV / JSON ke mana-mana bahagian tetingkap ini.',
  'Browse database': 'Layari pangkalan data', 'Import file…': 'Import fail…', 'Loading database…': 'Memuatkan pangkalan data…', 'press': 'tekan', 'for shortcuts': 'untuk pintasan',
  // jadual
  Name: 'Nama', Channel: 'Saluran', Line: 'Garisan', Weight: 'Ketebalan', Colour: 'Warna', Actions: 'Tindakan', Curve: 'Lengkung',
  // pintasan
  'Keyboard shortcuts': 'Pintasan papan kekunci', Close: 'Tutup',
  'Export graph as PNG': 'Eksport graf sebagai PNG', 'Toggle A−B diff': 'Togol beza A−B', 'Toggle curve labels': 'Togol label lengkung',
  'Toggle inspector': 'Togol pemeriksa', 'Toggle unit variance band': 'Togol jalur varians unit', 'Hide the last visible curve': 'Sembunyi lengkung terakhir yang kelihatan',
  'Undo / redo EQ changes': 'Buat asal / buat semula perubahan EQ', 'Zoom frequency range': 'Zum julat frekuensi', 'Close menu / dialog': 'Tutup menu / dialog',
  'Show this help': 'Papar bantuan ini', 'Zoom / pan on graph': 'Zum / alih pada graf', 'Add EQ node, set target, pin curve': 'Tambah nod EQ, tetapkan sasaran, pin lengkung',
  'Remove EQ filter': 'Buang penapis EQ', 'Move the focused EQ node (Shift = bigger steps)': 'Gerak nod EQ yang difokus (Shift = langkah besar)',
  // Pustaka
  Appearance: 'Paparan', Import: 'Import', 'Share / Preset': 'Kongsi / Pratetap', 'EQ applies to': 'EQ digunakan pada', 'Share & Export': 'Kongsi & Eksport',
  'Custom Target': 'Sasaran Tersuai', 'My Collection': 'Koleksi Saya', Workspaces: 'Ruang Kerja', 'App Update': 'Kemas Kini Aplikasi',
  'Database cache': 'Cache pangkalan data', 'Favorites & Recents': 'Kegemaran & Terkini', 'EQ Presets': 'Pratetap EQ', Language: 'Bahasa',
  Backup: 'Sandaran', Report: 'Laporan',
  // Alat
  'Export for your player': 'Eksport untuk pemain anda', 'Find Similar IEMs': 'Cari IEM Serupa', 'Blind A/B Test': 'Ujian Buta A/B',
  'Rank the database by target': 'Susun pangkalan data ikut sasaran', 'Equalizer APO — PC-wide EQ': 'Equalizer APO — EQ seluruh PC'
}
const DICT = { ms: MS }
export const LANGS = [['en', 'English'], ['ms', 'Bahasa Melayu']]
export function makeT(lang) {
  const d = DICT[lang]
  return (s) => (d && d[s]) || s
}
