/**
 * YELO Music - Optimized Player
 */
(function () {
    'use strict';

    let allSongs = [];
    let currentTab = 'home';
    let currentPlaylist = [];
    let currentIndex = 0;
    let audio = null;
    let isPlaying = false;
    let loopEnabled = false;
    let shuffleEnabled = false;
    let favorites = JSON.parse(localStorage.getItem('yelo_favorites') || '[]');
    let recent = JSON.parse(localStorage.getItem('yelo_recent') || '[]');
    let currentFilter = '';
    let artistFilter = '';
    let isDragging = false;
    let volume = parseFloat(localStorage.getItem('yelo_volume') || '1');
    let displayIdleTimer = null;
    let isDisplayMode = false;

    function initTheme() {
        const saved = localStorage.getItem('yelo_theme') || 'light';
        document.body.classList.remove('theme-light', 'theme-dark');
        document.body.classList.add('theme-' + saved);
        updateThemeIcon(saved);
    }
    function updateThemeIcon(theme) {
        const btn = document.getElementById('themeToggle');
        if (!btn) return;
        btn.innerHTML = theme === 'dark' ? '<i class="fas fa-sun"></i>' : '<i class="fas fa-moon"></i>';
    }
    function toggleTheme() {
        const isDark = document.body.classList.contains('theme-dark');
        const next = isDark ? 'light' : 'dark';
        document.body.classList.remove('theme-light', 'theme-dark');
        document.body.classList.add('theme-' + next);
        localStorage.setItem('yelo_theme', next);
        updateThemeIcon(next);
    }


    function syncsafe(b0, b1, b2, b3) {
        return ((b0 & 127) << 21) | ((b1 & 127) << 14) | ((b2 & 127) << 7) | (b3 & 127);
    }
    function be32(b0, b1, b2, b3) {
        return ((b0 & 255) << 24) | ((b1 & 255) << 16) | ((b2 & 255) << 8) | (b3 & 255);
    }
    function readCString(bytes, start) {
        var i = start;
        while (i < bytes.length && bytes[i] !== 0) i++;
        return i + 1;
    }
    function pictureFromAPIC(data) {
        if (!data || data.length < 4) return null;
        var enc = data[0];
        var i = 1;
        var mime = '';
        while (i < data.length && data[i] !== 0) { mime += String.fromCharCode(data[i]); i++; }
        i++;
        if (i >= data.length) return null;
        i++;
        if (enc === 1 || enc === 2) {
            while (i + 1 < data.length && !(data[i] === 0 && data[i + 1] === 0)) i += 2;
            i += 2;
        } else {
            i = readCString(data, i);
        }
        if (i >= data.length) return null;
        var img = data.subarray(i);
        if (img.length < 8) return null;
        return new Blob([img], { type: mime || 'image/jpeg' });
    }
    function extractEmbeddedCover(url) {
        return fetch(url, { headers: { Range: 'bytes=0-9' } }).then(function (res) {
            if (!res.ok && res.status !== 206) return null;
            return res.arrayBuffer();
        }).then(function (headBuf) {
            if (!headBuf) return null;
            var head = new Uint8Array(headBuf);
            if (head.length < 10 || head[0] !== 73 || head[1] !== 68 || head[2] !== 51) return null;
            var ver = head[3];
            var tagSize = syncsafe(head[6], head[7], head[8], head[9]);
            var total = Math.min(10 + tagSize, 1572864);
            return fetch(url, { headers: { Range: 'bytes=0-' + (total - 1) } }).then(function (res) {
                if (!res.ok && res.status !== 206) return null;
                return res.arrayBuffer();
            }).then(function (buf) {
                if (!buf) return null;
                var bytes = new Uint8Array(buf);
                var end = Math.min(bytes.length, 10 + tagSize);
                var pos = 10;
                if (bytes[5] & 64) {
                    var ext = ver === 4 ? syncsafe(bytes[10], bytes[11], bytes[12], bytes[13]) : be32(bytes[10], bytes[11], bytes[12], bytes[13]);
                    pos = 10 + ext;
                }
                if (ver === 2) {
                    while (pos + 6 < end) {
                        var id2 = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2]);
                        if (id2 === '\u0000\u0000\u0000') break;
                        var size2 = (bytes[pos + 3] << 16) | (bytes[pos + 4] << 8) | bytes[pos + 5];
                        var start2 = pos + 6;
                        if (size2 <= 0 || start2 + size2 > end) break;
                        if (id2 === 'PIC') {
                            var pic = bytes.subarray(start2, start2 + size2);
                            var j = 1;
                            var fmt = String.fromCharCode(pic[j] || 0, pic[j + 1] || 0, pic[j + 2] || 0);
                            j += 4;
                            j = readCString(pic, j);
                            if (j < pic.length) {
                                var blob2 = new Blob([pic.subarray(j)], { type: fmt === 'PNG' ? 'image/png' : 'image/jpeg' });
                                return URL.createObjectURL(blob2);
                            }
                        }
                        pos = start2 + size2;
                    }
                    return null;
                }
                while (pos + 10 < end) {
                    var id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
                    if (id === '\u0000\u0000\u0000\u0000' || !/^[A-Z0-9]{4}$/.test(id)) break;
                    var frameSize = ver === 4 ? syncsafe(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]) : be32(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
                    var dataStart = pos + 10;
                    if (frameSize <= 0 || dataStart + frameSize > end) break;
                    if (id === 'APIC') {
                        var blob = pictureFromAPIC(bytes.subarray(dataStart, dataStart + frameSize));
                        return blob ? URL.createObjectURL(blob) : null;
                    }
                    pos = dataStart + frameSize;
                }
                return null;
            });
        }).catch(function () { return null; });
    }
    function paintCover(song) {
        var url = song.cover || 'logo.jpg';
        document.querySelectorAll('img[data-cover-for="' + song.id + '"]').forEach(function (img) { img.src = url; });
        var current = currentPlaylist[currentIndex];
        if (!current || current.id !== song.id) return;
        if (miniCover) miniCover.src = url;
        if (fullCover) fullCover.src = url;
        if (displayCover) displayCover.src = url;
        if (displayBlur) displayBlur.style.backgroundImage = 'url("' + url + '")';
        updateMediaSession(song);
        updateFloatUI();
    }
    function hydrateCovers(songs) {
        var queue = (songs || []).filter(function (s) { return s && s.music && !s._coverTried; });
        var active = 0;
        function pump() {
            while (active < 3 && queue.length) {
                (function (song) {
                    song._coverTried = true;
                    active++;
                    extractEmbeddedCover(song.music).then(function (url) {
                        if (url) { song.cover = url; paintCover(song); }
                    }).finally(function () { active--; pump(); });
                })(queue.shift());
            }
        }
        pump();
    }

    function escapeHTML(str) {
        const div = document.createElement('div');
        div.textContent = str || '';
        return div.innerHTML;
    }
    function formatTime(seconds) {
        if (isNaN(seconds) || !isFinite(seconds) || seconds < 0) return '0:00';
        const m = Math.floor(seconds / 60);
        const s = Math.floor(seconds % 60);
        return m + ':' + (s < 10 ? '0' : '') + s;
    }
    function isFavorite(id) { return favorites.includes(String(id)); }
    function toggleFavorite(id) {
        id = String(id);
        const idx = favorites.indexOf(id);
        if (idx > -1) favorites.splice(idx, 1);
        else favorites.push(id);
        localStorage.setItem('yelo_favorites', JSON.stringify(favorites));
        renderCurrentView();
        updateLikeButtons();
    }
    function addToRecent(song) {
        if (!song || !song.id) return;
        recent = recent.filter(id => id !== song.id);
        recent.unshift(song.id);
        if (recent.length > 30) recent = recent.slice(0, 30);
        localStorage.setItem('yelo_recent', JSON.stringify(recent));
    }
    function getArtists() {
        const map = {};
        allSongs.forEach(song => {
            const a = song.artist || 'Unknown';
            if (!map[a]) map[a] = [];
            map[a].push(song);
        });
        return map;
    }

    function extractColors(imgUrl, callback) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = function () {
            try {
                const canvas = document.createElement('canvas');
                const size = 24;
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, size, size);
                const data = ctx.getImageData(0, 0, size, size).data;
                let r = 0, g = 0, b = 0, count = 0;
                for (let i = 0; i < data.length; i += 32) {
                    r += data[i]; g += data[i + 1]; b += data[i + 2]; count++;
                }
                r = Math.round(r / count); g = Math.round(g / count); b = Math.round(b / count);
                callback({
                    dark: 'rgb(' + Math.round(r * 0.25) + ',' + Math.round(g * 0.25) + ',' + Math.round(b * 0.25) + ')',
                    mid: 'rgb(' + Math.round(r * 0.45) + ',' + Math.round(g * 0.45) + ',' + Math.round(b * 0.45) + ')',
                    r: r, g: g, b: b
                });
            } catch (e) {
                callback({ dark: '#1a1510', mid: '#2a2018', r: 40, g: 30, b: 20 });
            }
        };
        img.onerror = function () {
            callback({ dark: '#1a1510', mid: '#2a2018', r: 40, g: 30, b: 20 });
        };
        img.src = imgUrl;
    }

    const songGrid = document.getElementById('songGrid');
    const noResults = document.getElementById('noResults');
    const searchInput = document.getElementById('searchInput');
    const clearBtn = document.getElementById('clearSearch');
    const tabs = document.querySelectorAll('.tab-btn');

    const miniPlayer = document.getElementById('miniPlayer');
    const miniCover = document.getElementById('miniCover');
    const miniTitle = document.getElementById('miniTitle');
    const miniArtist = document.getElementById('miniArtist');
    const miniPlay = document.getElementById('miniPlay');
    const miniPrev = document.getElementById('miniPrev');
    const miniNext = document.getElementById('miniNext');
    const miniLike = document.getElementById('miniLike');
    const miniLoop = document.getElementById('miniLoop');
    const miniShuffle = document.getElementById('miniShuffle');
    const miniDownload = document.getElementById('miniDownload');
    const miniExpand = document.getElementById('miniExpand');
    const miniDisplay = document.getElementById('miniDisplay');
    const miniProgressFill = document.getElementById('miniProgressFill');
    const miniProgressBar = document.getElementById('miniProgressBar');
    const miniCurrentTime = document.getElementById('miniCurrentTime');
    const miniTotalTime = document.getElementById('miniTotalTime');
    const volumeSlider = document.getElementById('volumeSlider');
    const volumeIcon = document.getElementById('volumeIcon');

    const fullPlayer = document.getElementById('fullPlayer');
    const fullCover = document.getElementById('fullCover');
    const fullTitle = document.getElementById('fullTitle');
    const fullArtist = document.getElementById('fullArtist');
    const fullPlay = document.getElementById('fullPlay');
    const fullPrev = document.getElementById('fullPrev');
    const fullNext = document.getElementById('fullNext');
    const fullLike = document.getElementById('fullLike');
    const fullLoop = document.getElementById('fullLoop');
    const fullShuffle = document.getElementById('fullShuffle');
    const fullDownload = document.getElementById('fullDownload');
    const fullDisplay = document.getElementById('fullDisplay');
    const fullProgressFill = document.getElementById('fullProgressFill');
    const fullProgressBar = document.getElementById('fullProgressBar');
    const fullCurrentTime = document.getElementById('fullCurrentTime');
    const fullTotalTime = document.getElementById('fullTotalTime');
    const fullVolumeSlider = document.getElementById('fullVolumeSlider');
    const fullClose = document.getElementById('fullClose');
    const fullBackdrop = document.getElementById('fullPlayerBackdrop');

    const displayMode = document.getElementById('displayMode');
    const displayBg = document.getElementById('displayBg');
    const displayBlur = document.getElementById('displayBlur');
    const displayCover = document.getElementById('displayCover');
    const displayTitle = document.getElementById('displayTitle');
    const displayArtist = document.getElementById('displayArtist');
    const displayPlay = document.getElementById('displayPlay');
    const displayPrev = document.getElementById('displayPrev');
    const displayNext = document.getElementById('displayNext');
    const displayExit = document.getElementById('displayExit');

    function renderSongs(songs) {
        if (!songs.length) { songGrid.innerHTML = ''; noResults.style.display = 'block'; return; }
        noResults.style.display = 'none';
        songGrid.className = 'song-grid';
        songGrid.innerHTML = songs.map(function (song) {
            return '<div class="song-card" data-id="' + song.id + '">' +
                '<button class="favorite-btn ' + (isFavorite(song.id) ? 'active' : '') + '" data-fav="' + song.id + '" type="button"><i class="fas fa-heart"></i></button>' +
                '<img class="song-card-cover" data-cover-for="' + song.id + '" src="' + escapeHTML(song.cover || 'logo.jpg') + '" alt="" loading="lazy" onerror="this.src=\'logo.jpg\'">' +
                '<div class="song-card-info">' +
                '<div class="song-card-title">' + escapeHTML(song.title) + '</div>' +
                '<div class="song-card-artist">' + escapeHTML(song.artist) + '</div>' +
                '<span class="song-card-badge">MUSIC</span></div></div>';
        }).join('');
        songGrid.querySelectorAll('.song-card').forEach(function (card) {
            card.addEventListener('click', function (e) {
                if (e.target.closest('.favorite-btn')) return;
                playSongById(card.dataset.id, songs);
            });
        });
        songGrid.querySelectorAll('.favorite-btn').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                toggleFavorite(btn.dataset.fav);
            });
        });
    }

    function renderArtists() {
        var artists = getArtists();
        var keys = Object.keys(artists).sort();
        if (currentFilter) {
            var q = currentFilter.toLowerCase();
            keys = keys.filter(function (k) { return k.toLowerCase().indexOf(q) !== -1; });
        }
        if (!keys.length) { songGrid.innerHTML = ''; noResults.style.display = 'block'; return; }
        noResults.style.display = 'none';
        songGrid.className = 'artist-grid';
        songGrid.innerHTML = keys.map(function (name) {
            var list = artists[name];
            var first = list[0];
            var cover = first ? (first.cover || 'logo.jpg') : 'logo.jpg';
            return '<div class="artist-card" data-artist="' + escapeHTML(name) + '">' +
                '<img class="artist-card-cover" data-cover-for="' + (first ? first.id : '') + '" src="' + escapeHTML(cover) + '" alt="" loading="lazy" onerror="this.src=\'logo.jpg\'">' +
                '<div class="artist-card-name">' + escapeHTML(name) +
                '<span class="artist-card-count">' + list.length + ' song' + (list.length > 1 ? 's' : '') + '</span></div></div>';
        }).join('');
        songGrid.querySelectorAll('.artist-card').forEach(function (card) {
            card.addEventListener('click', function () {
                artistFilter = card.dataset.artist;
                currentTab = 'home';
                updateTabs();
                renderCurrentView();
            });
        });
    }

    function getFilteredSongs() {
        var list = allSongs.slice();
        if (currentTab === 'favorites') list = list.filter(function (s) { return isFavorite(s.id); });
        else if (currentTab === 'recent') list = recent.map(function (id) { return allSongs.find(function (s) { return String(s.id) === String(id); }); }).filter(Boolean);
        else if (artistFilter) list = list.filter(function (s) { return s.artist === artistFilter; });
        if (currentFilter) {
            var q = currentFilter.toLowerCase();
            list = list.filter(function (s) {
                return (s.title || '').toLowerCase().indexOf(q) !== -1 || (s.artist || '').toLowerCase().indexOf(q) !== -1;
            });
        }
        return list;
    }

    function renderCurrentView() {
        if (currentTab === 'artists' && !artistFilter) renderArtists();
        else renderSongs(getFilteredSongs());
    }

    function updateTabs() {
        tabs.forEach(function (t) { t.classList.toggle('active', t.dataset.tab === currentTab); });
    }

    function ensureAudio() {
        if (!audio) {
            audio = new Audio();
            audio.volume = volume;
            audio.addEventListener('timeupdate', onTimeUpdate);
            audio.addEventListener('ended', onEnded);
            audio.addEventListener('loadedmetadata', onLoadedMeta);
            audio.addEventListener('play', function () { isPlaying = true; updatePlayButtons(); if (navigator.mediaSession) navigator.mediaSession.playbackState = 'playing'; });
            audio.addEventListener('pause', function () { isPlaying = false; updatePlayButtons(); if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused'; });
        }
        return audio;
    }

    function playSongById(id, playlist) {
        var list = playlist && playlist.length ? playlist : allSongs;
        var sid = String(id);
        var idx = list.findIndex(function (s) { return String(s.id) === sid; });
        if (idx < 0) return;
        currentPlaylist = list;
        currentIndex = idx;
        playCurrent();
    }

    function playCurrent() {
        var song = currentPlaylist[currentIndex];
        if (!song) return;
        var a = ensureAudio();
        a.src = song.music;
        a.volume = volume;
        a.play().catch(function () {});
        isPlaying = true;
        addToRecent(song);
        updateUI();
        updateLikeButtons();
        updateLoopButtons();
        updateShuffleButtons();
    }

    function togglePlay() {
        if (!audio || !currentPlaylist.length) return;
        if (isPlaying) audio.pause();
        else audio.play().catch(function () {});
    }

    function playNext() {
        if (!currentPlaylist.length) return;
        if (shuffleEnabled) currentIndex = Math.floor(Math.random() * currentPlaylist.length);
        else currentIndex = (currentIndex + 1) % currentPlaylist.length;
        playCurrent();
    }

    function playPrev() {
        if (!currentPlaylist.length) return;
        if (audio && audio.currentTime > 3) { audio.currentTime = 0; return; }
        currentIndex = (currentIndex - 1 + currentPlaylist.length) % currentPlaylist.length;
        playCurrent();
    }

    function onTimeUpdate() {
        if (!audio || isDragging) return;
        var pct = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
        miniProgressFill.style.width = pct + '%';
        fullProgressFill.style.width = pct + '%';
        miniCurrentTime.textContent = formatTime(audio.currentTime);
        fullCurrentTime.textContent = formatTime(audio.currentTime);
        updateFloatProgress();
    }

    function onLoadedMeta() {
        if (!audio) return;
        miniTotalTime.textContent = formatTime(audio.duration);
        fullTotalTime.textContent = formatTime(audio.duration);
    }

    function onEnded() {
        if (loopEnabled) { audio.currentTime = 0; audio.play().catch(function () {}); }
        else playNext();
    }

    function seekFromEvent(e, bar, fill) {
        if (!audio || !audio.duration) return;
        var rect = bar.getBoundingClientRect();
        var x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
        var pct = Math.max(0, Math.min(1, x / rect.width));
        audio.currentTime = pct * audio.duration;
        fill.style.width = (pct * 100) + '%';
    }

    function setupSeek(bar, fill) {
        var dragging = false;
        var start = function (e) { dragging = true; isDragging = true; seekFromEvent(e, bar, fill); };
        var move = function (e) { if (dragging) seekFromEvent(e, bar, fill); };
        var end = function () { dragging = false; isDragging = false; };
        bar.addEventListener('mousedown', start);
        bar.addEventListener('touchstart', start, { passive: true });
        window.addEventListener('mousemove', move);
        window.addEventListener('touchmove', move, { passive: true });
        window.addEventListener('mouseup', end);
        window.addEventListener('touchend', end);
    }

    function updateUI() {
        var song = currentPlaylist[currentIndex];
        if (!song) return;
        miniTitle.textContent = song.title || 'Unknown';
        miniArtist.textContent = song.artist || 'Unknown';
        fullTitle.textContent = song.title || 'Unknown';
        fullArtist.textContent = song.artist || 'Unknown';
        displayTitle.textContent = song.title || 'Unknown';
        displayArtist.textContent = song.artist || 'Unknown';
        var cover = song.cover || 'logo.jpg';
        miniCover.src = cover;
        fullCover.src = cover;
        displayCover.src = cover;
        if (displayBlur) displayBlur.style.backgroundImage = 'url("' + cover + '")';
        miniPlayer.classList.add('active');
        miniDownload.href = song.music;
        miniDownload.download = (song.title || 'track') + '.mp3';
        fullDownload.href = song.music;
        fullDownload.download = (song.title || 'track') + '.mp3';
        updateMediaSession(song);
        updateFloatUI();
    }

    function openFullPlayer() {
        fullPlayer.classList.add('active');
        document.body.classList.add('no-scroll');
    }
    function closeFullPlayer() {
        fullPlayer.classList.remove('active');
        document.body.classList.remove('no-scroll');
    }

    function enterDisplayMode() {
        if (!currentPlaylist.length) return;
        isDisplayMode = true;
        displayMode.classList.add('active');
        document.body.classList.add('no-scroll');
        updateUI();
    }
    function exitDisplayMode() {
        isDisplayMode = false;
        displayMode.classList.remove('active');
        document.body.classList.remove('no-scroll');
    }

    function updatePlayButtons() {
        var icon = isPlaying ? 'fa-pause' : 'fa-play';
        miniPlay.innerHTML = '<i class="fas ' + icon + '"></i>';
        fullPlay.innerHTML = '<i class="fas ' + icon + '"></i>';
        displayPlay.innerHTML = '<i class="fas ' + icon + '"></i>';
        updateFloatUI();
    }

    function updateLikeButtons() {
        var song = currentPlaylist[currentIndex];
        var active = song && isFavorite(song.id);
        miniLike.classList.toggle('active', !!active);
        fullLike.classList.toggle('active', !!active);
        fullLike.innerHTML = active ? '<i class="fas fa-heart"></i> Liked' : '<i class="fas fa-heart"></i> Like';
    }

    function updateLoopButtons() {
        miniLoop.classList.toggle('active', loopEnabled);
        fullLoop.classList.toggle('active', loopEnabled);
    }

    function updateShuffleButtons() {
        miniShuffle.classList.toggle('active', shuffleEnabled);
        fullShuffle.classList.toggle('active', shuffleEnabled);
    }

    function setVolume(v) {
        volume = Math.max(0, Math.min(1, v));
        if (audio) audio.volume = volume;
        volumeSlider.value = volume;
        fullVolumeSlider.value = volume;
        localStorage.setItem('yelo_volume', String(volume));
        if (volumeIcon) {
            volumeIcon.className = volume === 0 ? 'fas fa-volume-mute' : volume < 0.5 ? 'fas fa-volume-down' : 'fas fa-volume-up';
        }
    }

    function updateMediaSession(song) {
        if (!('mediaSession' in navigator) || !song) return;
        var artwork = [];
        var cover = song.cover || '';
        if (cover) {
            artwork.push({ src: cover, sizes: '512x512', type: 'image/jpeg' });
            artwork.push({ src: cover, sizes: '256x256', type: 'image/jpeg' });
            artwork.push({ src: cover, sizes: '128x128', type: 'image/jpeg' });
        }
        try {
            navigator.mediaSession.metadata = new MediaMetadata({
                title: song.title || 'Unknown',
                artist: song.artist || 'Unknown',
                album: 'YELO Music',
                artwork: artwork
            });
        } catch (e) { console.warn('MediaMetadata error', e); }
        // Set handlers only once
        if (!window._yeloMediaHandlersSet) {
            navigator.mediaSession.setActionHandler('play', function () { if (audio) audio.play().catch(function(){}); });
            navigator.mediaSession.setActionHandler('pause', function () { if (audio) audio.pause(); });
            navigator.mediaSession.setActionHandler('previoustrack', playPrev);
            navigator.mediaSession.setActionHandler('nexttrack', playNext);
            navigator.mediaSession.setActionHandler('seekbackward', function (d) { if (audio) audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)); });
            navigator.mediaSession.setActionHandler('seekforward', function (d) { if (audio) audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (d.seekOffset || 10)); });
            window._yeloMediaHandlersSet = true;
        }
        // Update playback state
        if (audio) {
            navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
        }
    }

    var AUDIO_EXT = /\.(mp3|wav|flac|m4a|ogg|aac|wma|opus)$/i;
    var IMAGE_EXT = /\.(jpg|jpeg|png|webp|gif|bmp|avif)$/i;
    var KNOWN_TRACKS = {
        inhalethethrone: { artist: 'Cho Young-Wuk', title: 'Inhale the Throne' },
        espersomaciato: { artist: 'Tommy', title: 'Esperso Maciyato' },
        edsheeranazizam: { artist: 'Ed Sheeran', title: 'Azizam' }
    };

    function stripMediaExt(name) {
        return (name || '').replace(AUDIO_EXT, '').replace(IMAGE_EXT, '');
    }

    function normalizeKey(name) {
        return stripMediaExt(name).toLowerCase().replace(/[^a-z0-9]/g, '');
    }

    function parseTrackName(filename) {
        var base = stripMediaExt(filename);
        var known = KNOWN_TRACKS[normalizeKey(base)];
        if (known) return known;
        var parts = base.split(/\s*-\s*/);
        if (parts.length >= 2) {
            return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
        }
        return { artist: 'Unknown', title: base.trim() || 'Unknown' };
    }

    function loadSongs() {
        fetch('library.json?t=' + Date.now()).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        }).then(function (data) {
            allSongs = Array.isArray(data) ? data : [];
            console.log('Loaded songs:', allSongs.length);
            hydrateCovers(allSongs); // extract embedded covers from audio files
            renderCurrentView();
        }).catch(function (err) {
            console.warn('loadSongs error:', err);
            allSongs = [];
            renderCurrentView();
        });
    }

    // Event listeners
    miniPlay.addEventListener('click', togglePlay);
    miniPrev.addEventListener('click', playPrev);
    miniNext.addEventListener('click', playNext);
    miniLike.addEventListener('click', function () { var s = currentPlaylist[currentIndex]; if (s) toggleFavorite(s.id); });
    miniLoop.addEventListener('click', function () { loopEnabled = !loopEnabled; updateLoopButtons(); });
    miniShuffle.addEventListener('click', function () { shuffleEnabled = !shuffleEnabled; updateShuffleButtons(); });
    miniExpand.addEventListener('click', openFullPlayer);
    miniDisplay.addEventListener('click', enterDisplayMode);
    miniInfoClick = document.getElementById('miniInfoClick');
    if (miniInfoClick) miniInfoClick.addEventListener('click', openFullPlayer);

    fullPlay.addEventListener('click', togglePlay);
    fullPrev.addEventListener('click', playPrev);
    fullNext.addEventListener('click', playNext);
    fullLike.addEventListener('click', function () { var s = currentPlaylist[currentIndex]; if (s) toggleFavorite(s.id); });
    fullLoop.addEventListener('click', function () { loopEnabled = !loopEnabled; updateLoopButtons(); });
    fullShuffle.addEventListener('click', function () { shuffleEnabled = !shuffleEnabled; updateShuffleButtons(); });
    fullDisplay.addEventListener('click', enterDisplayMode);
    fullClose.addEventListener('click', closeFullPlayer);
    fullBackdrop.addEventListener('click', closeFullPlayer);

    displayPlay.addEventListener('click', togglePlay);
    displayPrev.addEventListener('click', playPrev);
    displayNext.addEventListener('click', playNext);
    displayExit.addEventListener('click', exitDisplayMode);

    var lastDisplayTouch = 0;
    function showDisplayControls() {
        displayMode.classList.add('controls-visible', 'show-cursor');
        clearTimeout(displayIdleTimer);
        displayIdleTimer = setTimeout(function () {
            displayMode.classList.remove('controls-visible', 'show-cursor');
        }, 2500);
    }
    function hideDisplayControls() {
        displayMode.classList.remove('controls-visible', 'show-cursor');
    }
    function toggleDisplayControls(e) {
        if (e.target.closest('.display-controls') || e.target.closest('.display-btn')) return;
        if (displayMode.classList.contains('controls-visible')) hideDisplayControls();
        else showDisplayControls();
    }
    displayMode.addEventListener('touchend', function (e) {
        if (!isDisplayMode) return;
        if (e.target.closest('.display-controls') || e.target.closest('.display-btn')) return;
        e.preventDefault();
        lastDisplayTouch = Date.now();
        toggleDisplayControls(e);
    }, { passive: false });
    displayMode.addEventListener('click', function (e) {
        if (Date.now() - lastDisplayTouch < 600) return;
        toggleDisplayControls(e);
    });
    displayMode.addEventListener('mousemove', function () {
        if (isDisplayMode) showDisplayControls();
    });

    volumeSlider.addEventListener('input', function (e) { setVolume(parseFloat(e.target.value)); });
    fullVolumeSlider.addEventListener('input', function (e) { setVolume(parseFloat(e.target.value)); });

    setupSeek(miniProgressBar, miniProgressFill);
    setupSeek(fullProgressBar, fullProgressFill);

    document.addEventListener('keydown', function (e) {
        if (e.target.tagName === 'INPUT') return;
        if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
        else if (e.code === 'ArrowRight') { e.preventDefault(); playNext(); }
        else if (e.code === 'ArrowLeft') { e.preventDefault(); playPrev(); }
        else if (e.code === 'KeyL') { loopEnabled = !loopEnabled; updateLoopButtons(); }
        else if (e.code === 'KeyS') { shuffleEnabled = !shuffleEnabled; updateShuffleButtons(); }
        else if (e.code === 'Escape') {
            if (isDisplayMode) exitDisplayMode();
            else closeFullPlayer();
        }
        else if (e.code === 'KeyF' && currentPlaylist.length) {
            if (isDisplayMode) exitDisplayMode();
            else enterDisplayMode();
        }
    });


    // Tab switching
    tabs.forEach(function (t) {
        t.addEventListener('click', function () {
            currentTab = t.dataset.tab;
            artistFilter = '';
            currentFilter = '';
            if (searchInput) searchInput.value = '';
            if (clearBtn) clearBtn.style.display = 'none';
            updateTabs();
            renderCurrentView();
        });
    });

    // Search
    if (searchInput) {
        searchInput.addEventListener('input', function () {
            currentFilter = (searchInput.value || '').trim();
            if (clearBtn) clearBtn.style.display = currentFilter ? 'inline-flex' : 'none';
            renderCurrentView();
        });
    }
    if (clearBtn) {
        clearBtn.addEventListener('click', function () {
            if (searchInput) searchInput.value = '';
            currentFilter = '';
            clearBtn.style.display = 'none';
            renderCurrentView();
        });
    }

    try { initTheme(); } catch (e) { console.warn(e); }
    try { setVolume(volume); } catch (e) { console.warn(e); }
    try { loadSongs(); } catch (e) { console.warn(e); }

    // ===== Floating Mini Player (Spotify-like, desktop) =====
    let floatPlayerEl = null;
    let pipWindow = null;
    let floatProgressFill = null;
    let floatCover = null;
    let floatPlayBtn = null;

    function createFloatPlayerHTML() {
        return `
            <div class="float-drag" id="floatDrag"></div>
            <button class="float-close" id="floatClose" title="بستن"><i class="fas fa-times"></i></button>
            <div class="float-cover-wrap">
                <img class="float-cover" id="floatCover" src="logo.jpg" alt="cover">
                <div class="float-controls" id="floatControls">
                    <button class="float-btn" id="floatPrev" type="button"><i class="fas fa-step-backward"></i></button>
                    <button class="float-btn play" id="floatPlay" type="button"><i class="fas fa-play"></i></button>
                    <button class="float-btn" id="floatNext" type="button"><i class="fas fa-step-forward"></i></button>
                </div>
            </div>
            <div class="float-progress" id="floatProgress"><div class="float-progress-fill" id="floatProgressFill"></div></div>
        `;
    }

    function updateFloatUI() {
        if (!floatPlayerEl && !pipWindow) return;
        const song = currentPlaylist[currentIndex];
        const coverUrl = (song && song.cover) || 'logo.jpg';
        const isPlay = isPlaying;
        const icon = isPlay ? 'fa-pause' : 'fa-play';

        if (floatCover) floatCover.src = coverUrl;
        if (floatPlayBtn) floatPlayBtn.innerHTML = '<i class="fas ' + icon + '"></i>';

        if (pipWindow && pipWindow.document) {
            const pCover = pipWindow.document.getElementById('floatCover');
            const pPlay = pipWindow.document.getElementById('floatPlay');
            if (pCover) pCover.src = coverUrl;
            if (pPlay) pPlay.innerHTML = '<i class="fas ' + icon + '"></i>';
        }
    }

    function updateFloatProgress() {
        if (!audio) return;
        const pct = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
        if (floatProgressFill) floatProgressFill.style.width = pct + '%';
        if (pipWindow && pipWindow.document) {
            const pFill = pipWindow.document.getElementById('floatProgressFill');
            if (pFill) pFill.style.width = pct + '%';
        }
    }

    function bindFloatControls(root) {
        const prev = root.querySelector('#floatPrev') || (root.getElementById && root.getElementById('floatPrev'));
        const play = root.querySelector('#floatPlay') || (root.getElementById && root.getElementById('floatPlay'));
        const next = root.querySelector('#floatNext') || (root.getElementById && root.getElementById('floatNext'));
        const prog = root.querySelector('#floatProgress') || (root.getElementById && root.getElementById('floatProgress'));
        const close = root.querySelector('#floatClose') || (root.getElementById && root.getElementById('floatClose'));

        if (prev) prev.addEventListener('click', playPrev);
        if (play) play.addEventListener('click', togglePlay);
        if (next) next.addEventListener('click', playNext);
        if (close) close.addEventListener('click', closeFloatPlayer);
        if (prog) {
            prog.addEventListener('click', function(e) {
                if (!audio || !audio.duration) return;
                const rect = prog.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const pct = Math.max(0, Math.min(1, x / rect.width));
                audio.currentTime = pct * audio.duration;
            });
        }
    }

    function makeDraggable(el, handle) {
        let isDown = false, startX, startY, startLeft, startTop;
        handle.addEventListener('mousedown', function(e) {
            isDown = true;
            startX = e.clientX;
            startY = e.clientY;
            const rect = el.getBoundingClientRect();
            startLeft = rect.left;
            startTop = rect.top;
            e.preventDefault();
        });
        document.addEventListener('mousemove', function(e) {
            if (!isDown) return;
            el.style.left = (startLeft + e.clientX - startX) + 'px';
            el.style.top = (startTop + e.clientY - startY) + 'px';
            el.style.right = 'auto';
        });
        document.addEventListener('mouseup', function() { isDown = false; });
    }

    async function openFloatingPlayer() {
        if (window.innerWidth < 900) return;
        if (pipWindow && !pipWindow.closed) { pipWindow.focus(); return; }
        if (floatPlayerEl && floatPlayerEl.classList.contains('active')) return;

        // Try Document Picture-in-Picture first (always-on-top real window)
        if ('documentPictureInPicture' in window) {
            try {
                pipWindow = await documentPictureInPicture.requestWindow({ width: 300, height: 360 });
                const doc = pipWindow.document;
                doc.body.style.margin = '0';
                doc.body.style.background = '#12100c';
                doc.body.style.overflow = 'hidden';
                doc.body.style.fontFamily = 'system-ui, sans-serif';

                // Inject minimal styles
                const style = doc.createElement('style');
                style.textContent = `
                    * { box-sizing: border-box; margin: 0; padding: 0; }
                    body { height: 100vh; display: flex; flex-direction: column; }
                    .float-cover-wrap { flex: 1; position: relative; background: #111; overflow: hidden; }
                    .float-cover { width: 100%; height: 100%; object-fit: cover; }
                    .float-progress { height: 6px; background: rgba(255,255,255,0.15); cursor: pointer; }
                    .float-progress-fill { height: 100%; background: linear-gradient(90deg,#f5c842,#ff7a3c); width: 0%; }
                    .float-controls { position: absolute; bottom: 0; left: 0; right: 0; display: flex; justify-content: center; gap: 14px; padding: 12px; background: linear-gradient(transparent, rgba(0,0,0,0.7)); opacity: 0; transition: opacity .2s; }
                    body:hover .float-controls, .float-controls:hover { opacity: 1; }
                    .float-btn { width: 42px; height: 42px; border-radius: 50%; border: none; background: rgba(255,255,255,0.2); color: #fff; font-size: 1rem; cursor: pointer; display: flex; align-items: center; justify-content: center; }
                    .float-btn.play { background: #f5c842; color: #1a170f; width: 50px; height: 50px; }
                    .float-close { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; border-radius: 50%; background: rgba(0,0,0,0.6); color: #fff; border: none; cursor: pointer; z-index: 2; }
                `;
                doc.head.appendChild(style);

                // Font Awesome icons
                const fa = doc.createElement('link');
                fa.rel = 'stylesheet';
                fa.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css';
                doc.head.appendChild(fa);

                doc.body.innerHTML = createFloatPlayerHTML();
                bindFloatControls(doc);
                floatCover = doc.getElementById('floatCover');
                floatProgressFill = doc.getElementById('floatProgressFill');
                floatPlayBtn = doc.getElementById('floatPlay');

                pipWindow.addEventListener('pagehide', function() {
                    pipWindow = null;
                    floatCover = null;
                    floatProgressFill = null;
                    floatPlayBtn = null;
                });

                updateFloatUI();
                updateFloatProgress();
                return;
            } catch (err) {
                console.warn('Document PiP failed, falling back to floating div', err);
                pipWindow = null;
            }
        }

        // Fallback: floating div on the page
        if (!floatPlayerEl) {
            floatPlayerEl = document.createElement('div');
            floatPlayerEl.id = 'yeloFloatPlayer';
            floatPlayerEl.innerHTML = createFloatPlayerHTML();
            document.body.appendChild(floatPlayerEl);
            floatCover = floatPlayerEl.querySelector('#floatCover');
            floatProgressFill = floatPlayerEl.querySelector('#floatProgressFill');
            floatPlayBtn = floatPlayerEl.querySelector('#floatPlay');
            bindFloatControls(floatPlayerEl);
            const drag = floatPlayerEl.querySelector('#floatDrag');
            if (drag) makeDraggable(floatPlayerEl, drag);
        }
        floatPlayerEl.classList.add('active');
        updateFloatUI();
        updateFloatProgress();
    }

    function closeFloatPlayer() {
        if (pipWindow && !pipWindow.closed) {
            pipWindow.close();
            pipWindow = null;
        }
        if (floatPlayerEl) floatPlayerEl.classList.remove('active');
        floatCover = null;
        floatProgressFill = null;
        floatPlayBtn = null;
    }

    // Buttons
    const openBtn = document.getElementById('openFloatPlayer');
    const openBtnFull = document.getElementById('openFloatPlayerFull');
    if (openBtn) openBtn.addEventListener('click', openFloatingPlayer);
    if (openBtnFull) openBtnFull.addEventListener('click', openFloatingPlayer);

})();
