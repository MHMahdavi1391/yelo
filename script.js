(function () {
  'use strict';
  let songs = [];
  let current = null;
  let audio = new Audio();
  let favorites = JSON.parse(localStorage.getItem('yelo_fav') || '[]');
  let recent = JSON.parse(localStorage.getItem('yelo_recent') || '[]');
  let isPlaying = false;

  const $ = id => document.getElementById(id);
  const tabs = document.querySelectorAll('.tab');
  const indicator = $('tabIndicator');

  function initTabs() {
    tabs.forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));
    updateIndicator();
  }
  function switchTab(name) {
    tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    $('view-' + name).classList.add('active');
    updateIndicator();
    if (name === 'all') renderList($('songList'), songs);
    if (name === 'favorites') renderList($('favList'), songs.filter(s => favorites.includes(s.id)));
    if (name === 'recent') renderList($('recentList'), recent.map(id => songs.find(s => s.id === id)).filter(Boolean));
    if (name === 'artists') renderArtists();
    if (name === 'home') renderHome();
  }
  function updateIndicator() {
    const active = document.querySelector('.tab.active');
    if (!active) return;
    indicator.style.left = active.offsetLeft + 'px';
    indicator.style.width = active.offsetWidth + 'px';
  }

  function loadLibrary() {
    // For static hosting we expect library.json; if missing, show empty
    fetch('library.json').then(r => r.ok ? r.json() : []).then(data => {
      songs = Array.isArray(data) ? data : [];
      songs.forEach(s => { if (!s.cover) s.cover = 'logo.jpg'; });
      hydrateCovers();
      renderHome();
      renderList($('songList'), songs);
    }).catch(() => {
      songs = [];
      renderHome();
    });
  }

  function hydrateCovers() {
    songs.forEach(song => {
      if (song.music) extractCover(song.music).then(url => {
        if (url) { song.cover = url; updateCoverUI(song); }
      });
    });
  }
  function extractCover(url) {
    return fetch(url, { headers: { Range: 'bytes=0-9' } }).then(r => r.ok || r.status === 206 ? r.arrayBuffer() : null).then(buf => {
      if (!buf) return null;
      const h = new Uint8Array(buf);
      if (h.length < 10 || h[0] !== 73 || h[1] !== 68 || h[2] !== 51) return null;
      const size = ((h[6] & 127) << 21) | ((h[7] & 127) << 14) | ((h[8] & 127) << 7) | (h[9] & 127);
      const total = Math.min(10 + size, 2000000);
      return fetch(url, { headers: { Range: 'bytes=0-' + (total - 1) } }).then(r => r.ok || r.status === 206 ? r.arrayBuffer() : null).then(full => {
        if (!full) return null;
        const b = new Uint8Array(full);
        let pos = 10;
        const end = Math.min(b.length, 10 + size);
        while (pos + 10 < end) {
          const id = String.fromCharCode(b[pos], b[pos+1], b[pos+2], b[pos+3]);
          if (!/^[A-Z0-9]{4}$/.test(id)) break;
          const fs = (b[pos+4] << 24) | (b[pos+5] << 16) | (b[pos+6] << 8) | b[pos+7];
          if (fs <= 0 || pos + 10 + fs > end) break;
          if (id === 'APIC') {
            let i = pos + 11;
            while (i < b.length && b[i] !== 0) i++;
            i++;
            if (i < b.length && b[i] === 0) i++;
            const img = b.subarray(i, pos + 10 + fs);
            if (img.length > 100) return URL.createObjectURL(new Blob([img], { type: 'image/jpeg' }));
          }
          pos += 10 + fs;
        }
        return null;
      });
    }).catch(() => null);
  }
  function updateCoverUI(song) {
    document.querySelectorAll('[data-id="' + song.id + '"] img').forEach(img => img.src = song.cover);
    if (current && current.id === song.id) {
      $('miniCover').src = song.cover;
      $('fullCover').src = song.cover;
      $('displayCover').src = song.cover;
      updateMediaSession();
    }
  }

  function renderHome() {
    const feed = $('homeFeed');
    feed.innerHTML = '';
    const picks = songs.slice(0, 6);
    picks.forEach(s => {
      const card = document.createElement('div');
      card.className = 'feed-card';
      card.innerHTML = '<img src="' + (s.cover || 'logo.jpg') + '"><div class="info"><div class="title">' + s.title + '</div><div class="artist">' + s.artist + '</div></div>';
      card.onclick = () => play(s);
      feed.appendChild(card);
    });
  }
  function renderList(container, list) {
    container.innerHTML = '';
    if (!list.length) { container.innerHTML = '<p style="color:#666;text-align:center;padding:40px">No songs yet</p>'; return; }
    list.forEach(s => {
      const row = document.createElement('div');
      row.className = 'song-row';
      row.dataset.id = s.id;
      row.innerHTML = '<img src="' + (s.cover || 'logo.jpg') + '"><div class="meta"><div class="title">' + s.title + '</div><div class="artist">' + s.artist + '</div></div>';
      row.onclick = () => play(s);
      container.appendChild(row);
    });
  }
  function renderArtists() {
    const grid = $('artistGrid');
    const map = {};
    songs.forEach(s => { (map[s.artist] = map[s.artist] || []).push(s); });
    grid.innerHTML = '';
    Object.keys(map).sort().forEach(name => {
      const card = document.createElement('div');
      card.className = 'artist-card';
      card.innerHTML = '<img src="' + (map[name][0].cover || 'logo.jpg') + '"><div class="info"><div class="title">' + name + '</div><div class="artist">' + map[name].length + ' songs</div></div>';
      card.onclick = () => { switchTab('all'); renderList($('songList'), map[name]); };
      grid.appendChild(card);
    });
  }

  function play(song) {
    current = song;
    audio.src = song.music;
    audio.play().catch(() => {});
    isPlaying = true;
    updateUI();
    addRecent(song);
    updateMediaSession();
    $('miniPlayer').classList.remove('empty');
  }
  function togglePlay() {
    if (!current) return;
    if (audio.paused) audio.play(); else audio.pause();
    isPlaying = !audio.paused;
    updateUI();
  }
  function next() { if (!songs.length) return; const i = songs.indexOf(current); play(songs[(i + 1) % songs.length]); }
  function prev() { if (!songs.length) return; const i = songs.indexOf(current); play(songs[(i - 1 + songs.length) % songs.length]); }
  function addRecent(s) {
    recent = recent.filter(id => id !== s.id);
    recent.unshift(s.id);
    if (recent.length > 20) recent.pop();
    localStorage.setItem('yelo_recent', JSON.stringify(recent));
  }
  function updateUI() {
    if (!current) {
      $('miniTitle').textContent = 'Nothing is playing';
      $('miniArtist').textContent = 'Select a song to start';
      $('miniCover').src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="%23ffe14d"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>';
      $('miniPlay').disabled = true;
      $('openFull').disabled = true;
      $('miniPlayer').classList.add('empty');
      return;
    }
    $('miniTitle').textContent = current.title;
    $('miniArtist').textContent = current.artist;
    $('miniCover').src = current.cover || 'logo.jpg';
    $('fullTitle').textContent = current.title;
    $('fullArtist').textContent = current.artist;
    $('fullCover').src = current.cover || 'logo.jpg';
    $('displayTitle').textContent = current.title;
    $('displayArtist').textContent = current.artist;
    $('displayCover').src = current.cover || 'logo.jpg';
    const icon = isPlaying ? 'fa-pause' : 'fa-play';
    $('miniPlay').innerHTML = '<i class="fas ' + icon + '"></i>';
    $('fullPlay').innerHTML = '<i class="fas ' + icon + '"></i>';
    $('displayPlay').innerHTML = '<i class="fas ' + icon + '"></i>';
    $('miniPlay').disabled = false;
    $('openFull').disabled = false;
    $('miniPlayer').classList.remove('empty');
  }
  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !current) return;
    const art = current.cover ? [{ src: current.cover, sizes: '512x512', type: 'image/jpeg' }] : [];
    navigator.mediaSession.metadata = new MediaMetadata({ title: current.title, artist: current.artist, artwork: art });
    navigator.mediaSession.setActionHandler('play', () => audio.play());
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('previoustrack', prev);
    navigator.mediaSession.setActionHandler('nexttrack', next);
    navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  }

  audio.addEventListener('timeupdate', () => {
    if (!audio.duration) return;
    const p = (audio.currentTime / audio.duration) * 100;
    $('progressFill').style.width = p + '%';
    $('curTime').textContent = fmt(audio.currentTime);
    $('totTime').textContent = fmt(audio.duration);
  });
  audio.addEventListener('ended', next);
  audio.addEventListener('play', () => { isPlaying = true; updateUI(); updateMediaSession(); });
  audio.addEventListener('pause', () => { isPlaying = false; updateUI(); updateMediaSession(); });

  function fmt(s) { s = Math.floor(s || 0); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

  // Controls
  $('miniPlay').onclick = togglePlay;
  $('miniPrev').onclick = prev;
  $('miniNext').onclick = next;
  $('fullPlay').onclick = togglePlay;
  $('fullPrev').onclick = prev;
  $('fullNext').onclick = next;
  $('miniInfo').onclick = () => $('fullPlayer').classList.add('active');
  $('openFull').onclick = () => $('fullPlayer').classList.add('active');
  $('closeFull').onclick = () => $('fullPlayer').classList.remove('active');
  $('displayBtn').onclick = () => { $('displayMode').classList.add('active'); $('fullPlayer').classList.remove('active'); };
  $('displayExit').onclick = () => $('displayMode').classList.remove('active');
  $('displayPlay').onclick = togglePlay;
  $('displayPrev').onclick = prev;
  $('displayNext').onclick = next;
  $('likeBtn').onclick = () => {
    if (!current) return;
    const i = favorites.indexOf(current.id);
    if (i > -1) favorites.splice(i, 1); else favorites.push(current.id);
    localStorage.setItem('yelo_fav', JSON.stringify(favorites));
  };

  // Floating window
  let floatEl = null;
  $('floatBtn').onclick = () => {
    if (!floatEl) {
      floatEl = document.createElement('div');
      floatEl.id = 'yeloFloat';
      floatEl.innerHTML = '<img class="float-cover" id="floatCover"><div class="float-controls"><button id="fPrev"><i class="fas fa-backward-step"></i></button><button id="fPlay" class="play"><i class="fas fa-play"></i></button><button id="fNext"><i class="fas fa-forward-step"></i></button><button id="fClose"><i class="fas fa-times"></i></button></div>';
      document.body.appendChild(floatEl);
      $('fPrev').onclick = prev;
      $('fNext').onclick = next;
      $('fPlay').onclick = togglePlay;
      $('fClose').onclick = () => floatEl.classList.remove('active');
    }
    floatEl.classList.add('active');
    if (current) $('floatCover').src = current.cover || 'logo.jpg';
  };

  $('progressBar').onclick = e => {
    const r = $('progressBar').getBoundingClientRect();
    audio.currentTime = ((e.clientX - r.left) / r.width) * audio.duration;
  };

  window.addEventListener('resize', updateIndicator);
  initTabs();
  updateUI();
  loadLibrary();
})();
