# Aetherfall room server

Relay kecil untuk co-op Aetherfall. Hanya meneruskan pesan antar pemain dalam satu room; tidak menyimpan data dan tidak memakai akun.

Isi folder: `rooms.mjs` (aturan room), `worker.mjs` + `wrangler.toml` (untuk Cloudflare), `room_server.mjs` + `package.json` + `render.yaml` (program Node.js biasa).

## Memasang di Cloudflare Workers (paket gratis)
1. Buat akun di [dash.cloudflare.com](https://dash.cloudflare.com).
2. **Workers & Pages → Create → Import a repository**, pilih repo ini, isi *Root directory* dengan `server`, lalu **Deploy**.
3. Buka alamatnya. Harus muncul tulisan "Aetherfall room server is running."
4. Di game: **Co-op → Online server**, tempel alamat itu. Semua pemain mengisi alamat yang sama.

Bila jatah harian paket gratis habis, server menolak pemain sampai jatahnya diisi ulang (jam 7 pagi WIB).

## Tempat lain
Hosting yang mendukung Node.js 18+ dan WebSocket: jalankan `node room_server.mjs`, port dari variabel `PORT`. `render.yaml` untuk Render, tetapi Render meminta kartu bank walaupun paketnya gratis (dicoba Desember 2026).
