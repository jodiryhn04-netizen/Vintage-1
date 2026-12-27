@echo off
title SnapBooth Pro - Kiosk Launcher
:: Ganti URL di bawah dengan link GitHub Pages / Vercel / Cloudflare Pages Anda,
:: atau gunakan http://localhost:3000 jika menjalankan server lokal.
set BOOTH_URL=http://localhost:3000

echo Membuka SnapBooth Pro dalam mode Kiosk + Silent Print...
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk --kiosk-printing --autoplay-policy=no-user-gesture-required "%BOOTH_URL%"
exit
