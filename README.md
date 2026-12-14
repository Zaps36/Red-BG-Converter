# Red BG Converter

Situs statis untuk mengubah latar foto wisuda menjadi merah, tanpa AI dan tanpa server.

Hasil unduhan:
- Dimensi 472 × 709 px (dipotong otomatis, rasio dijaga)
- Resolusi 150 DPI (ditulis ke header JFIF)
- Format JPG

## Cara pakai

Buka `index.html` di browser, atau hosting folder ini di GitHub Pages / Netlify. Tidak perlu build.

1. Pilih atau seret foto (JPG, PNG, WebP), atau klik **Coba di editor** pada salah satu contoh.
2. Latar diganti merah secara otomatis.
3. Bila perlu, pilih warna merah lain, atur toleransi, atau buka **Pengaturan lanjutan** (kikis tepi, haluskan tepi, zoom, posisi).
4. Klik **Unduh JPG**. Hasilnya otomatis tersimpan di **Riwayat**.

Foto diproses sepenuhnya di browser dan tidak dikirim ke mana pun.

## Fitur tampilan

- **Demo sebelum/sesudah** di halaman utama dengan slider geser (mouse, sentuh, atau tombol panah).
- **Contoh foto**: tiga potret ilustrasi (latar biru, abu-abu dengan kemeja putih, kuning dengan rambut pirang) yang digambar di `examples.js` dan dikonversi langsung oleh algoritma yang sama. Tidak ada gambar dari luar.
- **Riwayat konversi**: setiap unduhan atau klik **Simpan ke riwayat** menyimpan foto asli dan hasilnya di IndexedDB browser (maksimal 30, yang terlama dihapus otomatis). Riwayat bisa diunduh ulang, dihapus satu per satu, atau dihapus semua.

## Cara kerja

Pilihan **Metode**:
- **Otomatis** (bawaan): memakai metode Kontras, lalu melengkapinya dengan metode garis tepi:
  - Jika metode Kontras memerahkan area badan (tengah bawah foto), toleransinya diturunkan otomatis sampai area badan aman. Jika tetap tidak aman, situs memakai metode Latar mirip baju.
  - Latar yang tidak terjangkau metode Kontras (misalnya pojok bawah yang lebih gelap) ikut dimerahkan, asalkan warnanya sewarna dengan latar.
  - Bagian tebal yang warnanya jelas berbeda dari latar (rambut, wajah) dilindungi agar tidak ikut merah, walaupun toleransi dinaikkan.
- **Kontras**: metode awal, isian warna dari keempat tepi foto. Terbaik bila orang terlihat jelas berbeda dari latar.
- **Latar mirip baju**: untuk latar putih/abu-abu yang mirip baju atau kulit (langkah di bawah).

Metode Latar mirip baju:

1. Model latar dibuat dari piksel tepi atas dan sisi foto: warna dasar plus gradasi/vignette (permukaan kuadratik per kanal YCbCr), sehingga latar abu-abu yang lebih gelap di pojok tetap dikenali.
2. Flood fill dimulai dari tepi atas dan sisi (bukan bawah, karena badan menyentuh tepi bawah). Piksel hanya ditandai latar jika warnanya dekat dengan warna latar setempat dan bukan bagian dari garis tepi (peta tepi Sobel). Garis tepi inilah yang menghentikan isian di batas baju putih atau kulit cerah pada latar putih/abu-abu.
3. Masker dikikis dan dihaluskan, lalu warna merah dicampurkan.

Keterbatasan: metode ini mengandalkan latar polos yang kontras dengan subjek. Latar ramai, atau rambut/baju yang warnanya sama dengan latar, butuh penyesuaian manual (klik latar pada foto asli untuk memilih warna, atau ubah toleransi).

## File

- `index.html`: tampilan dan gaya
- `core.js`: deteksi latar, masker, komposit, penulisan DPI JPEG (juga bisa di-`require` dari Node)
- `examples.js`: potret contoh yang digambar di canvas
- `app.js`: logika UI, potong, unduh, slider sebelum/sesudah, riwayat (IndexedDB)
