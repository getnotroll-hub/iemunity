# Skor keutamaan Harman untuk IEM

## Tujuan
App banyak tertumpu pada IEM, tetapi skor ramalan keutamaan (PPR) hanya ada untuk over-ear.

## Pendekatan
- **A:** skor di panel padanan sahaja. Paling kecil.
- **B (dipilih):** A, ditambah senarai *Rank database by target* dan kad EQ. Lebih berguna, lebih banyak tempat perlu diubah.
- Ganti skor padanan dengan PPR: ditolak, kerana PPR tidak sah untuk kebanyakan sasaran dan rig.

## Formula
Ikut `harman_inear_preference_score` dalam AutoEq (`autoeq/frequency_response.py`):
`100.0795 − 8.5·SD − 6.796·|cerun| − 3.475·ME`
- SD (ddof=1) dan cerun (terhadap `ln f`): ralat 20 Hz–10 kHz.
- ME: purata ralat mutlak 40 Hz–10 kHz selepas ralat pada 500 Hz ditolak.
- Grid frekuensi sama dengan AutoEq (`constants.py`).

## Bila dipaparkan
- Ukuran rig 711 **dan** sasaran dipilih "Harman in-ear 2019". Selain itu disembunyikan.
- Sentiasa dikira terhadap sasaran asal; peluncur *Target adj* tidak mengubah PPR.

## Tempat
1. Panel padanan: "PPR n" di sebelah skor, seperti over-ear sekarang.
2. Ranking: PPR pada setiap baris dan lajur `ppr` dalam CSV. Susunan kekal ikut skor padanan.
3. Kad EQ: "PPR sebelum → selepas" di bawah skor padanan.

## Pembetulan over-ear
Cerun dikira terhadap `ln f` (sekarang `log2`) dan SD guna ddof=1, supaya sama dengan AutoEq. Skor over-ear akan berubah, kebanyakannya turun. Perlu disebut dalam nota keluaran.

## Bukan skop
Laporan PNG/PDF, rig 5128, susunan ranking ikut PPR, dan paparan skor selepas EQ dalam panel padanan (itu untuk kerja nombor 3).

## Selesai apabila
- Ujian unit membandingkan skor in-ear dan over-ear dengan nilai yang dikira oleh AutoEq.
- Ujian meliputi bila PPR disembunyikan.
- `npm test`, `npm run lint`, `npm run build` dan `npm run e2e` lulus.
- README (Features, Limitations) dan terjemahan dikemas kini.
