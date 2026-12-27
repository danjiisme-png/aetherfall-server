# Aetherfall room server

Relay kecil untuk co-op Aetherfall. Hanya meneruskan pesan antar pemain dalam satu room; tidak menyimpan data dan tidak memakai akun.

## Memasang di Render (gratis)
1. Buat akun di [github.com](https://github.com) dan [render.com](https://render.com).
2. Di GitHub: **New repository**, beri nama `aetherfall-server`, lalu **uploading an existing file** dan seret semua isi folder ini (`room_server.mjs`, `package.json`, `render.yaml`, `README.md`). Tekan **Commit changes**. Game-nya sendiri tidak perlu diunggah.
3. Di Render: **New → Blueprint**, hubungkan GitHub, pilih repo `aetherfall-server`, lalu **Apply**. Pastikan paketnya *Free*.
4. Setelah statusnya *Live*, buka alamatnya (misalnya `https://aetherfall-rooms-xxxx.onrender.com`). Harus muncul tulisan "Aetherfall room server is running."
5. Di game: **Co-op → Online server**, tempel alamat itu. Semua pemain mengisi alamat yang sama.

## Yang perlu diketahui tentang paket gratis
- Server tidur setelah 15 menit tanpa pemain. Orang pertama yang masuk menunggu sekitar 1 menit.
- Server bisa dimulai ulang kapan saja. Game menyambung dan membuka room yang sama lagi secara otomatis.
- Jatahnya 750 jam per bulan, cukup untuk satu server yang menyala terus.

Tempat lain juga bisa asalkan mendukung Node.js 18+ dan WebSocket: jalankan `node room_server.mjs`, port dari variabel `PORT`.
