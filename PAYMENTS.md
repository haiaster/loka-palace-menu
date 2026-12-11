# Loka Palace: checkout, QRIS, dan kasir

Checkout QRIS manual aktif di https://haiaster.github.io/loka-palace-menu/ dan kasir dapat masuk melalui https://haiaster.github.io/loka-palace-menu/pos.html. Proyek Supabase `ijwfxaogsfecimfvwhbl`, akun kasir, migrasi database, fungsi `payments`, dan `POS_ADMIN_USER_ID` sudah disiapkan. Uji transaksi nyata, cetak fisik, dan tampilan ponsel masih diperlukan sebelum dipakai penuh di kafe.

## Alur yang sudah dibuat

1. Pelanggan memilih minuman dan membuka receipt. Harga dihitung ulang oleh server dari katalog, bukan dipercaya dari browser.
2. Tanpa akses API GoBiz, pesanan masuk ke POS sebagai **QRIS manual**. Receipt menampilkan QRIS statis GoPay Merchant **LOKA PALACE** dari gambar asli yang diberikan pemilik kafe. Pelanggan memasukkan nominal persis sesuai total. Kasir memeriksa nama merchant, nominal, waktu, dan transaksi di aplikasi GoPay Merchant sebelum menekan **Konfirmasi QRIS**. Receipt baru menampilkan “Lunas” setelah konfirmasi kasir. QRIS statis tidak memberi status otomatis ke website dan tidak mengikat satu pembayaran ke satu nomor pesanan; kasir harus mencocokkan dengan hati-hati, terutama bila beberapa pesanan bernominal sama.
3. Pelanggan juga dapat memilih **Bayar tunai di kasir** di bawah QRIS. Kasir menerima uangnya lalu mengonfirmasi tunai di POS.
4. POS dapat mencetak tiket pesanan yang sudah lunas melalui dialog cetak browser dengan lebar kertas 80 mm. Printer VSC tertentu belum diuji; pilih printer dan ukuran kertas pada tablet saat mencetak.
5. Dashboard POS menampilkan omzet hari ini, bulan berjalan, total omzet semua pesanan lunas, grafik yang dapat dipilih untuk 7 hari, 12 bulan, atau 5 tahun terakhir, dan lima menu terlaris bulan berjalan. Klik batang grafik untuk melihat omzet dan jumlah pesanan pada periode tersebut. Batas hari/bulan mengikuti WIB. Pesanan belum lunas dan pembayaran ganda yang perlu diperiksa tidak dihitung. **Omzet bukan laba bersih**; biaya bahan dan operasional belum tercatat.
6. Bila kelak akses GoBiz Payment API tersedia, fungsi yang sama dapat membuat QRIS dinamis dan membaca status resmi GoBiz. Dalam mode ini kasir tidak bisa menandai QRIS lunas secara manual. Mode otomatis belum bisa diuji tanpa kredensial sandbox.

**Penting:** GoPay Merchant biasa bisa membuat QRIS nominal di aplikasinya, tetapi tidak memberikan status pembayaran otomatis ke website ini. Jangan konfirmasi dari tangkapan layar pelanggan saja; periksa riwayat transaksi merchant.

## Mengaktifkan mode manual

1. **Selesai:** Proyek Supabase dibuat dan migrasi `supabase/migrations/202612080001_orders.sql` dijalankan. Tabel memakai RLS tertutup dan bucket QRIS bersifat privat.
2. **Selesai:** Akun kasir `lokapalace1@gmail.com` dibuat oleh pemilik akun. `POS_ADMIN_USER_ID` sudah diisi dengan User ID akun tersebut. Pemilik akun menyimpan kata sandinya sendiri. Bila kasir berganti, kelola akses di dashboard Supabase.
3. **Selesai:** Edge Function `payments` sudah dideploy dengan `verify_jwt=false`; fungsi sendiri memeriksa JWT akun kasir pada semua rute POS. `SITE_ORIGIN=https://haiaster.github.io` sudah dikembalikan setelah uji UI lokal, dan origin localhost kembali ditolak. Supabase otomatis menyediakan `SUPABASE_URL` dan secret server untuk fungsi. **Jangan taruh secret server atau kata sandi di repository.**
4. **Selesai:** URL fungsi, URL Supabase, dan publishable key sudah diisi di `assets/payment-config.js`. Key ini memang boleh berada di frontend; secret server tidak boleh.
5. **Sebagian selesai:** Pesanan Batas Senja Cold Rp25.000 berhasil dibuat melalui API dan receipt lokal; endpoint kasir menolak akses tanpa login. Setelah pemilik akun masuk, POS `pos.html` menampilkan dua pesanan percobaan dengan item dan jumlah yang sama. Satu pesanan percobaan berhasil dipindah ke status menunggu tunai; keduanya tetap belum dibayar. QRIS statis dari pemilik kafe telah ditambahkan tanpa mengubah gambar aslinya. Sebelum digunakan untuk transaksi kafe, uji pemindaian QR dari receipt, transaksi nyata, pencocokan di riwayat merchant, konfirmasi kasir, cetak fisik, dan tampilan ponsel.

Kasir membuka `pos.html` dari situs yang sama. Halaman itu memakai Supabase Auth email/kata sandi. Database tidak dapat dibaca langsung oleh pengunjung; semua akses pesanan lewat fungsi. QRIS statis berada di aset publik agar pelanggan bisa memindainya; akses POS dan data pesanan tetap memerlukan akun kasir.

## Pengelolaan kasir dan katalog

Menu tiga garis di POS memuat pesanan masuk hari ini (berdasarkan tanggal WIB), arsip struk menurut tanggal/rentang tanggal, omzet menurut tanggal/rentang tanggal, dan tambah barang. Grafik omzet harian, bulanan, dan tahunan hanya menghitung pesanan yang sudah dikonfirmasi lunas; pembayaran ganda yang belum diselesaikan dikecualikan. Daftar terlaris hari ini dan bulan ini diurutkan berdasarkan jumlah gelas terjual. "Pendapatan" di sini berarti omzet kotor, bukan laba bersih.

Barang yang ditambahkan kasir disimpan pada tabel `loka_products` dan fotonya pada bucket publik `loka-products`. Menu pelanggan mengambilnya dari endpoint `/catalog` dan menambahkannya pada kategori terpilih saat halaman dimuat. Harga selalu dihitung ulang di server saat checkout. Agar fitur ini aktif, jalankan `supabase/migrations/202612110001_products.sql` terlebih dahulu, lalu deploy ulang Edge Function dari `supabase/dashboard-bundle.ts`, baru terbitkan `pos.html` dan aset pelanggan yang terkait. Jangan mengubah urutan ini karena fungsi checkout baru membutuhkan tabel produk.

## Mengaktifkan GoBiz otomatis nanti

Mintalah akses integrasi GoBiz Payment API untuk outlet: `GOAUTH_CLIENT_ID`, `GOAUTH_CLIENT_SECRET`, `GOBIZ_OUTLET_ID`, dan `GOBIZ_NOTIFICATION_SECRET`, dengan cakupan `payment:transaction:read` dan `payment:transaction:write`. Set sebagai Supabase secrets, lalu uji sandbox termasuk transaksi berhasil, gagal, jumlah yang cocok, notifikasi bertanda tangan, dan potensi pembayaran ganda. Gunakan `GOBIZ_ENV=production` hanya setelah pengujian. Jika pelanggan beralih ke tunai setelah QRIS dibuat, QR tersebut mungkin masih dapat dibayar; POS akan memeriksa status GoBiz sebelum mengonfirmasi tunai, dan menandai `double_paid` bila pembayaran QRIS menyusul.

GoBiz API: https://app.gobiz.com/files/static/cpp/api-reference/index.html

## Biaya dan batasan

Supabase Free dapat dipakai untuk uji dan volume awal, tetapi proyek gratis bisa berhenti sementara bila jarang aktif. Supabase Pro mulai sekitar US$25/bulan; biaya QRIS GoPay Merchant terpisah. Cek harga terkini sebelum berlangganan: https://supabase.com/pricing

GitHub Pages tetap hanya menyajikan frontend. Fungsi Supabase harus aktif agar pesanan tersimpan, gambar QRIS muncul di receipt, dan POS saling terhubung. Tanpa proyek Supabase, kode sengaja mempertahankan checkout lama via WhatsApp.

Jalankan `node --test supabase/payments.test.js` untuk tes alur pembayaran lokal. Belum ada pengujian transaksi uang sungguhan atau printer VSC fisik.
