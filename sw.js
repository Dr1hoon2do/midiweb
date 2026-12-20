'use strict';
// Offline support: network first (so a deploy shows up on the next load, bypassing the browser's 10-minute HTTP cache), cached copy when offline.
// Bump CACHE when the file list changes.
const CACHE = 'midiweb-v12';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  ...['free', 'draw', 'erase', 'select', 'pan', 'selectAll', 'copy', 'cut', 'paste', 'trash', 'up', 'down', 'loop', 'brush', 'panel-open', 'panel-close'].map(n => `icons/ui/${n}.png`),
  ...['config', 'pitch-shift', 'knob', 'audio-engine', 'scheduler', 'project', 'synth-panel', 'sample-panel', 'channel-rack', 'pattern-list', 'piano-roll', 'note-dialog', 'playlist', 'window-manager', 'midi-file', 'wav-file', 'midi-input', 'project-store', 'undo-stack', 'app'].map(f => `js/${f}.js`)];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
    .catch(() => caches.match(e.request)));
});
