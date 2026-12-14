# Red BG Converter

Situs statis untuk mengubah latar foto wisuda menjadi merah, tanpa AI dan tanpa server.

Hasil unduhan:
- Dimensi 472 × 709 px (dipotong otomatis, rasio dijaga)
- Resolusi 150 DPI (ditulis ke header JFIF)
- Format JPG

## Cara pakai

Buka `index.html` di browser, atau hosting folder ini di GitHub Pages / Netlify. Tidak perlu build.

1. Pilih atau seret foto (JPG, PNG, WebP).
2. Latar diganti merah secara otomatis.
3. Bila perlu, atur toleransi, kikis tepi, haluskan tepi, zoom, dan posisi.
4. Klik **Unduh JPG**.

Foto diproses sepenuhnya di browser dan tidak dikirim ke mana pun.

## Cara kerja

1. Warna latar diperkirakan dari median piksel tepi atas dan sisi foto.
2. Flood fill dari tepi foto menandai piksel yang mirip warna latar (jarak warna YCbCr, kecerahan diberi bobot lebih rendah agar bayangan tetap terdeteksi). Warna serupa di dalam badan, misalnya baju putih, tidak ikut berubah karena tidak tersambung ke tepi.
3. Masker dikikis dan dihaluskan, lalu warna merah dicampurkan.

Keterbatasan: metode ini mengandalkan latar polos yang kontras dengan subjek. Latar ramai, atau rambut/baju yang warnanya sama dengan latar, butuh penyesuaian manual (klik latar pada foto asli untuk memilih warna, atau ubah toleransi).

## File

- `index.html`: tampilan dan gaya
- `core.js`: deteksi latar, masker, komposit, penulisan DPI JPEG (juga bisa di-`require` dari Node)
- `app.js`: logika UI, potong, unduh
