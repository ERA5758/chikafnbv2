// Konten bantuan terpusat Chika POS F&B (pola UI bersih).
// Tulisan panjang di layar dipindah ke sini dan dibuka lewat
// tombol tanda tanya (HelpTip) sebagai bottom sheet.
// Bahasa Indonesia sederhana, poin ringkas. Tidak ada informasi
// yang dihapus: penjelasan yang dulu tampil di layar tetap ada
// di sini. Peringatan uang/keamanan tetap singkat di layar.

export interface HelpTopic {
  title: string;
  points: string[];
}

export const HELP_CONTENT = {
  dashboard: {
    title: 'Dashboard',
    points: [
      'Ringkasan performa toko Anda secara keseluruhan.',
      'Pertumbuhan pendapatan: total pendapatan 6 bulan terakhir.',
      'Produk terlaris, kurang laris, dan belum laku dihitung bulan ini dari unit terjual.',
      'Papan peringkat karyawan berdasarkan total penjualan bulan ini.',
      'Rekomendasi Chika AI: saran strategis mingguan dan bulanan untuk mendorong pertumbuhan.',
      'Strategi yang sedang berjalan: lacak efektivitas strategi yang Anda terapkan.',
      'Export data: unduh data transaksi toko untuk analisis lebih lanjut.',
    ],
  },
  katalogPromo: {
    title: 'Katalog Publik',
    points: [
      'Aktifkan Katalog Publik digital dengan harga percobaan yang sangat terjangkau.',
      'Menu digital modern yang dilengkapi asisten AI untuk meningkatkan pengalaman pelanggan.',
      'Harga percobaan dan durasinya tampil di kartu penawaran.',
    ],
  },
  kasir: {
    title: 'Kasir POS',
    points: [
      'Pilih meja dulu, lalu tambah menu ke pesanan.',
      'Pesanan yang dikirim masuk ke monitor dapur.',
      'Pastikan detail pesanan benar sebelum dikirim ke dapur.',
      'QRIS: minta pelanggan scan dan bayar persis nominalnya, lalu tekan Proses Pembayaran setelah dana masuk.',
      'Scan barcode: arahkan kamera ke barcode produk untuk menambahkannya ke keranjang.',
    ],
  },
  dapur: {
    title: 'Monitor Dapur',
    points: [
      'Pesanan baru tampil otomatis, halaman diperbarui sendiri saat pesanan masuk.',
      'Selesaikan pesanan setelah makanan siap diserahkan.',
      'Pesanan belum dibayar: proses pembayaran dulu dari tombol di kartu pesanan.',
      'Cetak stiker dan Follow Up pesanan siap tersedia di tiap kartu.',
    ],
  },
  meja: {
    title: 'Manajemen Meja',
    points: [
      'Lihat status meja, buat pesanan, dan kelola tata letak meja Anda.',
      'Buat satu meja baru dengan nama dan kapasitas spesifik.',
      'Buat beberapa meja sekaligus dengan nama dan kapasitas yang sama.',
      'Ketuk meja untuk membuka pesanan meja itu di kasir.',
    ],
  },
  produk: {
    title: 'Produk (Menu)',
    points: [
      'Kelola inventaris produk/menu di toko Anda.',
      'Tambah, ubah, dan hapus produk dari daftar ini.',
      'Stok yang habis tampil sebagai Stok Habis di kasir.',
    ],
  },
  transaksi: {
    title: 'Riwayat Transaksi',
    points: [
      'Lihat semua penjualan yang lalu, status pesanan, dan detailnya.',
      'Saring berdasarkan status pesanan.',
      'Membatalkan transaksi mengembalikan stok, poin, dan biaya token, dan tidak dapat diurungkan.',
    ],
  },
  pelanggan: {
    title: 'Pelanggan',
    points: [
      'Kelola data pelanggan dan lihat status loyalitas mereka.',
      'Tambahkan pelanggan baru untuk membuka fitur Chika AI, misalnya pesan ulang tahun.',
      'Analisis pelanggan: pelanggan dengan total belanja tertinggi dan frekuensi transaksi terbanyak.',
    ],
  },
  karyawan: {
    title: 'Karyawan',
    points: [
      'Kelola akun dan peran karyawan untuk toko Anda.',
      'Peran menentukan menu yang bisa dibuka: admin, kasir, atau dapur.',
    ],
  },
  promosi: {
    title: 'Promosi',
    points: [
      'Rekomendasi Promo Chika AI: ide promo loyalitas baru berdasarkan data penjualan terkini.',
      'Promo penukaran poin: kelola promo penukaran poin loyalitas yang aktif.',
      'Atur berapa total belanja (dalam Rupiah) yang diperlukan untuk mendapatkan 1 poin loyalitas.',
    ],
  },
  tantangan: {
    title: 'Tantangan Karyawan',
    points: [
      'Tetapkan anggaran hadiah dan rentang tanggal.',
      'Chika AI membuat tantangan penjualan yang memotivasi berdasarkan total pendapatan (omset) periode tersebut.',
      'Draf tantangan disimpan untuk mengaktifkannya.',
      'Daftar periode: kelola semua periode tantangan yang telah Anda buat.',
    ],
  },
  aiBusinessPlan: {
    title: 'AI Business Plan',
    points: [
      'Buka potensi penuh bisnis Anda dengan peta jalan strategis yang dibuat oleh AI.',
      'Analisis mendalam, proyeksi pertumbuhan, dan rekomendasi yang dipersonalisasi.',
      'Fitur eksklusif untuk toko yang aktif; penuhi persyaratan di layar untuk mendapatkan akses.',
    ],
  },
  aiChika: {
    title: 'Chika AI',
    points: [
      'Chika AI membantu rekomendasi bisnis, promo, tantangan, dan pesan pelanggan.',
      'Sebagian aksi AI memakai saldo token; biayanya tampil sebelum Anda menyetujui.',
      'Hasil AI adalah saran — keputusan akhir tetap di tangan Anda.',
    ],
  },
  katalog: {
    title: 'Katalog Digital Publik',
    points: [
      'Menu digital modern, interaktif, dan cerdas yang didukung Chika AI.',
      'Pelanggan membuka katalog dari QR code meja dan memesan sendiri.',
      'Aktifkan langganan untuk memakai fitur ini.',
      'QR code meja: unduh gambarnya dan letakkan di meja agar pelanggan mudah mengakses katalog.',
      'Tampilan menu modern & profesional yang bisa diakses dari mana saja.',
      'Integrasi QR Code untuk akses cepat dari meja pelanggan.',
      'Asisten AI untuk menjawab pertanyaan dan memberikan rekomendasi menu.',
      'Update menu dan harga secara real-time, tanpa perlu cetak ulang.',
      'Meningkatkan pengalaman pelanggan dan citra modern bisnis Anda.',
    ],
  },
  qrisToko: {
    title: 'QRIS Toko',
    points: [
      'Toko terhubung MiraHub dan merchant QRIS-nya siap: QRIS katalog otomatis dari MiraHub merchant QRIS toko Anda, pembayaran terdeteksi otomatis (webhook + cek status), staf juga bisa menekan tombol Cek pembayaran di Manajemen Meja.',
      'Pembayaran QRIS katalog selalu masuk ke merchant toko Anda sendiri, bukan merchant pusat.',
      'Minta pelanggan membayar persis nominal yang tampil, termasuk kode unik 1-999 yang ditanggung pembeli.',
      'Gambar/payload QRIS di kartu ini hanya cadangan manual bila MiraHub belum terhubung atau merchant belum diatur; pembayaran manual dikonfirmasi kasir.',
    ],
  },
  paket: {
    title: 'Paket Langganan',
    points: [
      'Harga per outlet. Tahunan bayar 10 bulan saja.',
      'Bayar sekali klik memakai QRIS, atau memakai saldo token lama Anda (tidak hangus).',
      'Bayar persis nominal termasuk kode unik agar terdeteksi otomatis.',
      'QRIS berlaku 1x24 jam sejak dibuat; paket aktif otomatis sesudah lunas, tanpa unggah bukti.',
      'Kuota habis? Kelebihan memakai saldo token bersama: WhatsApp Rp20/pesan, balasan AI Rp150/balasan. Top up mulai Rp25.000.',
      'Kuitansi PDF tersedia di riwayat order langganan.',
    ],
  },
  topUp: {
    title: 'Top Up Token',
    points: [
      'Ajukan penambahan saldo token untuk toko Anda.',
      'Saldo otomatis bertambah setelah pembayaran diverifikasi.',
      'Top up min Rp25.000. Bayar persis nominal termasuk kode unik.',
      'Saldo token bersama untuk kelebihan kuota: WhatsApp Rp20/pesan, balasan AI Rp150/balasan.',
      'Token lama terkonversi Rp1.000/token dan tidak hangus.',
      'QRIS: nominal unik dikunci dulu, lalu QR ditampilkan; pembayaran terdeteksi otomatis, tanpa unggah bukti.',
      'QRIS dinamis belum aktif? Diatur admin platform — sementara pakai transfer bank dan unggah bukti.',
      'Riwayat: daftar 5 pengajuan top up terakhir Anda.',
    ],
  },
  pengaturanUmum: {
    title: 'Pengaturan Umum',
    points: [
      'Pengaturan ini memengaruhi cara kerja fitur AI di toko Anda.',
      'Deskripsi bisnis memberi AI konteks jenis bisnis Anda untuk rekomendasi yang lebih relevan.',
      'Pajak dan biaya layanan dalam persen, diterapkan pada transaksi.',
      'Suara panggilan dan gaya pesan notifikasi untuk pesanan siap.',
      'Ringkasan harian: pengiriman ringkasan penjualan harian via WhatsApp.',
    ],
  },
  profil: {
    title: 'Profil Anda',
    points: [
      'Informasi akun Anda yang sedang login: nama, jabatan, dan toko utama.',
    ],
  },
  followUp: {
    title: 'Follow Up Cerdas',
    points: [
      'Persetujuan owner/admin untuk teks AI pantun/fakta dan Panggil Suara pesanan siap.',
      'Tarif gabungan 0,25 Pradana Token: teks AI 0,1 + Panggil Suara 0,15 per aksi yang benar-benar dibuat.',
      'Cache dan putar ulang gratis. Kirim WhatsApp terhitung kuota WhatsApp MiraHub.',
      'Selama mati, aksi berbayar tidak jalan dan tidak ada potongan.',
      'wa.me manual, teks standar, dan suara perangkat tetap gratis.',
      'Tarif berubah: persetujuan tarif lama tidak berlaku lagi — nyalakan lagi untuk menyetujui tarif baru.',
      'Selama belum disetujui ulang, teks AI dan Panggil Suara server tidak jalan dan tidak ada potongan.',
    ],
  },
  mirahub: {
    title: 'Koneksi MiraHub',
    points: [
      'MiraQRIS + WhatsApp AI CS berjalan lewat MiraHub.',
      'Satu langganan Chika POS sudah termasuk MiraHub beserta kuotanya, tanpa langganan MiraHub terpisah.',
      'Kuota: Trial 1.500 pesan WhatsApp + 1.000 AI, Starter 300/bln tanpa AI, Growth 1.500 + AI 1.000/bln, Bisnis 4.500 + AI 3.000/bln.',
      'Koneksi dibuat dan kuotanya disinkronkan otomatis mengikuti paket toko.',
      'Tinggal dua langkah di dashboard MiraHub: pairing WhatsApp dan atur QRIS toko.',
      'Masuk dengan email owner yang sama (terverifikasi) dengan akun Chika POS ini.',
      'Di MiraHub hanya terlihat kuota + top-up, tanpa harga paket MiraHub terpisah.',
      'Koneksi manual: pindah ke otomatis agar kuota mengikuti paket tanpa tempel API key lagi.',
      'Tombol Hubungkan ulang MiraHub menyambung/menyinkronkan lagi koneksi toko yang sama (tidak membuat tenant dobel), kuota mengikuti paket, kredensial baru tersimpan aman di server tanpa tempel API key manual.',
      'Nomor WhatsApp keluar/logout (belum pairing): pairing ulang di hub.era5758.biz.id — Hubungkan ulang MiraHub tidak memperbaiki pairing.',
      'Koneksi MiraHub hilang, kredensial ditolak, atau sinkron tertunda: tekan Hubungkan ulang MiraHub di kartu ini.',
      'Koneksi otomatis dikelola mengikuti paket (termasuk kuota 0 saat masa paket habis), jadi tidak ada tombol putuskan di sini.',
      'API key tersimpan terenkripsi dan tidak ditampilkan lagi. Jangan bagikan API key/webhook secret ke siapa pun.',
    ],
  },
  mirahubManual: {
    title: 'Cara Manual (Cadangan)',
    points: [
      'Buka dashboard MiraHub, masuk/daftar dengan akun toko.',
      'Hubungkan aplikasi baru tipe Chika POS F&B.',
      'Di aplikasi itu, pasang Webhook URL yang tampil di layar.',
      'Salin API key + webhook secret aplikasi tersebut, tempel di form, lalu simpan.',
      'Pastikan merchant QRIS + device WhatsApp di MiraHub sudah terhubung agar QRIS bisa dibayar dan pesan terkirim.',
      'API key + webhook secret disimpan terenkripsi dan tidak pernah ditampilkan lagi. Jangan kirim keduanya lewat chat ke siapa pun.',
      'Menyimpan cara manual akan mengganti koneksi otomatis yang sedang dipakai.',
    ],
  },
  keamanan: {
    title: 'Keamanan & Password',
    points: [
      'Metode masuk saat ini tampil di kartu: Google, email + password, atau keduanya.',
      'Akun Google tanpa password: verifikasi Google dulu (langkah 1), lalu buat password baru minimal 8 karakter (langkah 2).',
      'Email akun tidak diganti — password dibuat untuk email yang sama, sesudahnya bisa masuk dengan keduanya.',
      'Akun email + password: ubah password dengan verifikasi password lama.',
      'Akun Google + password: verifikasi boleh salah satu yang sah.',
      'Jangan bagikan password Anda ke siapa pun.',
      'Tidak ada pengguna login atau akun tanpa email: password tidak bisa ditambah/diubah di sini, login ulang atau hubungi dukungan.',
    ],
  },
  struk: {
    title: 'Pengaturan Struk',
    points: [
      'Sesuaikan konten yang muncul pada struk belanja pelanggan untuk toko ini.',
      'Header struk: nama toko, alamat, dan info kontak; gunakan baris baru untuk setiap informasi.',
      'Teks promo: Chika AI membuat teks promo singkat berdasarkan promo aktif Anda.',
      'Pesan penutup atau ucapan terima kasih untuk pelanggan.',
      'Pilih toko dari halaman login untuk mengelola pengaturan struk.',
    ],
  },
  pesananSiap: {
    title: 'Pesanan Siap',
    points: [
      'Panggil pelanggan atau kirim notifikasi WhatsApp dengan bantuan AI.',
      'Tarif gabungan 0,25 Pradana Token: teks AI 0,1 + Panggil Suara 0,15 per aksi baru (cache/putar ulang gratis).',
      'Kirim WhatsApp terhitung kuota WhatsApp MiraHub, dari nomor toko yang terhubung.',
      'Klik Follow Up AI untuk membuat teks notifikasi unik untuk pelanggan ini.',
      'Buka WhatsApp Manual (wa.me) memakai nomor di perangkat ini.',
      'Nomor pelanggan tidak ada/tidak valid: tombol WhatsApp mati; gunakan Panggil Suara atau lengkapi nomor pelanggan dulu.',
    ],
  },
  landingPaket: {
    title: 'Paket & Kuota',
    points: [
      'Harga per outlet per bulan; tahunan bayar 10 bulan.',
      'Coba gratis 14 hari, tanpa kartu kredit.',
      'Kuota habis? Kelebihan memakai saldo token bersama: WhatsApp Rp20/pesan, balasan AI Rp150/balasan.',
      'Top up mulai Rp25.000.',
      'Kasir, dapur, katalog digital & QRIS untuk usaha kuliner.',
    ],
  },
} as const satisfies Record<string, HelpTopic>;

export type HelpTopicKey = keyof typeof HELP_CONTENT;
