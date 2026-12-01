(function () {
  'use strict';
  const REPO = 'MHMahdavi1391/yelo';
  const BRANCH = 'main';
  const MUSIC_DIR = 'music';
  const FALLBACK_COVER = 'logo.jpg';
  const AUDIO_EXTENSIONS = /\.(mp3|m4a|m4b|m4m|mp4|aac|flac|ogg|oga|opus|wav|webm|3gp|wma|aiff|aif)$/i;
  let songs = [], current = null, floatEl = null, isPlaying = false, selectedArtist = null;
  let playbackQueue = [];
  let shuffleEnabled = false;
  let floatingSync = null;
  let paletteSource = null;
  let broadMetadataModule = null;
  let mediaActionsRegistered = false;
  const audio = new Audio();
  let favorites = safeStoredArray('yelo_fav');
  let recent = safeStoredArray('yelo_recent');
  let listenStats = (() => { try { const value = JSON.parse(localStorage.getItem('yelo_listen_stats') || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch (_) { return {}; } })();
  function recordListenSignal(song, signal) {
    if (!song) return;
    const stat = listenStats[song.id] || { plays: 0, completions: 0, skips: 0, lastPlayed: 0 };
    if (signal === 'play') { stat.plays = (stat.plays || 0) + 1; stat.lastPlayed = Date.now(); }
    if (signal === 'complete') stat.completions = (stat.completions || 0) + 1;
    if (signal === 'skip') stat.skips = (stat.skips || 0) + 1;
    listenStats[song.id] = stat;
    try { localStorage.setItem('yelo_listen_stats', JSON.stringify(listenStats)); } catch (_) {}
  }
  const $ = id => document.getElementById(id);
  const tabs = document.querySelectorAll('.tab');
  const indicator = $('tabIndicator');

  function safeStoredArray(key) {
    try { const value = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(value) ? value : []; }
    catch (_) { return []; }
  }
  function initTabs() {
    tabs.forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));
    const homeMoreButton = $('homeMoreButton');
    if (homeMoreButton) homeMoreButton.addEventListener('click', () => switchTab('all'));
    updateIndicator();
  }
  function switchTab(name) {
    tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const view = $('view-' + name);
    if (view) view.classList.add('active');
    updateIndicator();
    if (name === 'all') renderList($('songList'), songs);
    if (name === 'favorites') renderList($('favList'), songs.filter(s => favorites.includes(s.id)));
    if (name === 'recent') renderList($('recentList'), recent.map(id => songs.find(s => s.id === id)).filter(Boolean));
    if (name === 'artists') { selectedArtist = null; renderArtists(); }
    if (name === 'home') renderHome();
  }
  function updateIndicator() {
    const active = document.querySelector('.tab.active');
    if (!active || !indicator) return;
    indicator.style.left = active.offsetLeft + 'px';
    indicator.style.width = active.offsetWidth + 'px';
  }

  // GitHub Pages cannot enumerate a folder itself. The public GitHub Contents API can.
  async function listDirectory(path) {
    const items = [];
    for (let page = 1; page <= 10; page++) {
      const endpoint = 'https://api.github.com/repos/' + REPO + '/contents/' +
        path.split('/').map(encodeURIComponent).join('/') +
        '?ref=' + encodeURIComponent(BRANCH) + '&per_page=100&page=' + page;
      const response = await fetch(endpoint, { headers: { Accept: 'application/vnd.github+json' } });
      if (!response.ok) throw new Error('GitHub API ' + response.status);
      const batch = await response.json();
      if (!Array.isArray(batch)) throw new Error('Unexpected GitHub directory response');
      items.push(...batch);
      if (batch.length < 100) break;
    }
    return items;
  }
  async function discoverSongs(path) {
    const entries = await listDirectory(path);
    const found = [];
    for (const entry of entries) {
      if (entry.type === 'dir') {
        const nested = await discoverSongs(entry.path);
        found.push(...nested);
      } else if (entry.type === 'file' && AUDIO_EXTENSIONS.test(entry.name) && entry.download_url) {
        const base = entry.name.replace(AUDIO_EXTENSIONS, '');
        const parts = base.split(/\s+-\s+/, 2);
        const artist = parts.length > 1 ? parts[0].trim() : 'Unknown artist';
        const title = parts.length > 1 ? parts[1].trim() : base;
        found.push({
          id: entry.path.toLowerCase().replace(/[^a-z0-9]/g, ''),
          title, artist,
          // jsDelivr serves FLAC with an audio MIME type; raw GitHub was rejected as an unsupported media source.
          music: /\.flac$/i.test(entry.name)
            ? 'https://cdn.jsdelivr.net/gh/MHMahdavi1391/yelo@main/' + entry.path.split('/').map(encodeURIComponent).join('/')
            : entry.download_url,
          mime: mimeForFile(entry.name),
          cover: null, path: entry.path
        });
      }
    }
    return found;
  }
  function mimeForFile(name) {
    const ext = (name.match(/\.([^.]+)$/) || [,''])[1].toLowerCase();
    return ({
      mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', m4m: 'audio/mp4', mp4: 'audio/mp4',
      aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg',
      opus: 'audio/ogg; codecs=opus', wav: 'audio/wav', webm: 'audio/webm',
      '3gp': 'audio/3gpp', wma: 'audio/x-ms-wma', aiff: 'audio/aiff', aif: 'audio/aiff'
    })[ext] || '';
  }
  async function loadLibrary() {
    try {
      songs = await discoverSongs(MUSIC_DIR);
      songs.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
      renderHome();
      renderList($('songList'), songs);
      renderArtists();
      hydrateCovers();
    } catch (error) {
      console.error('YELO music discovery failed:', error);
      $('homeFeed').innerHTML = '<p class="load-error">Could not load music. Check the music folder and GitHub API availability.</p>';
      renderList($('songList'), []);
    }
  }

  async function readPrefix(url, maxBytes) {
    const response = await fetch(url, { headers: { Range: 'bytes=0-' + (maxBytes - 1) } });
    if (!response.ok && response.status !== 206) return null;
    const reader = response.body && response.body.getReader ? response.body.getReader() : null;
    if (!reader) return new Uint8Array(await response.arrayBuffer());
    const chunks = [];
    let total = 0;
    while (total < maxBytes) {
      const part = await reader.read();
      if (part.done) break;
      chunks.push(part.value); total += part.value.length;
      if (total >= 10) {
        const head = concatBytes(chunks, total);
        if (head[0] === 73 && head[1] === 68 && head[2] === 51) {
          const tagSize = syncSafe(head, 6);
          if (tagSize > 0 && total >= Math.min(tagSize + 10, maxBytes)) break;
        } else break;
      }
    }
    try { await reader.cancel(); } catch (_) {}
    return concatBytes(chunks, total);
  }
  function concatBytes(chunks, total) {
    const out = new Uint8Array(total); let offset = 0;
    chunks.forEach(chunk => { out.set(chunk, offset); offset += chunk.length; });
    return out;
  }
  function syncSafe(bytes, at) {
    return ((bytes[at] & 127) << 21) | ((bytes[at+1] & 127) << 14) |
      ((bytes[at+2] & 127) << 7) | (bytes[at+3] & 127);
  }
  function frameSize(bytes, at, version) {
    return version === 4 ? syncSafe(bytes, at) :
      ((bytes[at] << 24) | (bytes[at+1] << 16) | (bytes[at+2] << 8) | bytes[at+3]) >>> 0;
  }
  function extractCoverWithTags(song) {
    return new Promise(resolve => {
      if (!window.jsmediatags || !song || !song.music) return resolve(null);
      window.jsmediatags.read(song.music, {
        onSuccess: result => {
          try {
            const picture = result.tags && result.tags.picture;
            if (!picture || !picture.data || !picture.data.length) return resolve(null);
            const bytes = new Uint8Array(picture.data);
            const blob = new Blob([bytes], { type: picture.format || 'image/jpeg' });
            resolve(URL.createObjectURL(blob));
          } catch (_) { resolve(null); }
        },
        onError: () => resolve(null)
      });
    });
  }
  async function extractCover(url) {
    try {
      const bytes = await readPrefix(url, 8 * 1024 * 1024);
      if (!bytes || bytes.length < 10 || bytes[0] !== 73 || bytes[1] !== 68 || bytes[2] !== 51) return null;
      const version = bytes[3], tagEnd = Math.min(bytes.length, 10 + syncSafe(bytes, 6));
      let pos = 10;
      while (pos + 10 <= tagEnd) {
        const frameId = String.fromCharCode(bytes[pos], bytes[pos+1], bytes[pos+2], bytes[pos+3]);
        if (!/^[A-Z0-9]{4}$/.test(frameId) || frameId === '    ') break;
        const size = frameSize(bytes, pos + 4, version);
        if (!size || pos + 10 + size > tagEnd) break;
        if (frameId === 'APIC') {
          const start = pos + 10, end = start + size, encoding = bytes[start];
          let cursor = start + 1;
          while (cursor < end && bytes[cursor] !== 0) cursor++;
          const mime = new TextDecoder().decode(bytes.subarray(start + 1, cursor)) || 'image/jpeg';
          cursor += 2; // MIME terminator and picture type
          if (encoding === 1 || encoding === 2) {
            while (cursor + 1 < end && !(bytes[cursor] === 0 && bytes[cursor+1] === 0)) cursor += 2;
            cursor += 2;
          } else {
            while (cursor < end && bytes[cursor] !== 0) cursor++;
            cursor++;
          }
          if (cursor < end) {
            const imageBytes = bytes.slice(cursor, end);
            if (imageBytes.length > 100) return URL.createObjectURL(new Blob([imageBytes], { type: mime }));
          }
        }
        pos += 10 + size;
      }
    } catch (error) { console.debug('Cover extraction skipped:', error); }
    return null;
  }
  async function extractCoverWithBroadParser(song) {
    if (!song || !song.music) return null;
    let controller;
    try {
      if (!broadMetadataModule) {
        broadMetadataModule = await import('https://cdn.jsdelivr.net/npm/music-metadata-browser@2.5.6/+esm');
      }
      const parseStream = broadMetadataModule.parseReadableStream ||
        (broadMetadataModule.default && broadMetadataModule.default.parseReadableStream);
      if (typeof parseStream !== 'function') return null;
      controller = new AbortController();
      const response = await fetch(song.music, { signal: controller.signal });
      if (!response.ok || !response.body) return null;
      const size = Number(response.headers.get('content-length')) || undefined;
      const metadata = await parseStream(response.body, {
        size, mimeType: song.mime || undefined, path: song.path
      });
      const picture = metadata && metadata.common && metadata.common.picture &&
        metadata.common.picture.find(item => item && item.data && item.data.length);
      if (!picture) return null;
      return URL.createObjectURL(new Blob([picture.data], {
        type: picture.format || picture.mimeType || 'image/jpeg'
      }));
    } catch (error) {
      if (error && error.name !== 'AbortError')
        console.debug('Broad metadata cover extraction skipped:', song.path, error);
      return null;
    } finally {
      if (controller) {
        try { controller.abort(); } catch (_) {}
      }
    }
  }
  async function hydrateCovers() {
    let cursor = 0;
    const worker = async () => {
      while (cursor < songs.length) {
        const song = songs[cursor++];
        // Avoid jsmediatags XMLHttpRequest: raw.githubusercontent.com rejects its CORS preflight.
        // Use simple CORS-readable fetch paths for optional embedded-cover extraction instead.
        let url = null;
        if (/\.mp3$/i.test(song.path)) url = await extractCover(song.music);
        if (!url) url = await extractCoverWithBroadParser(song);
        if (url) {
          song.cover = url;
          updateCoverUI(song);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, songs.length) }, worker));
  }
  function applyCoverPalette(src) {
    const display = $('displayMode');
    const mini = $('miniPlayer');
    if (!display) return;
    const targets = [display, mini].filter(Boolean);
    const defaults = [
      'rgba(100,120,190,.72)',
      'rgba(150,90,170,.62)',
      'rgba(60,150,150,.58)'
    ];
    if (!src) {
      if (paletteSource === null) return;
      paletteSource = null;
      targets.forEach(target => {
        defaults.forEach((color, index) => target.style.setProperty('--cover-color-' + (index + 1), color));
        target.classList.remove('has-cover-palette');
      });
      return;
    }
    if (src === paletteSource) return;
    paletteSource = src;
    const image = new Image();
    image.onload = () => {
      if (paletteSource !== src) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(image, 0, 0, 32, 32);
        const pixels = ctx.getImageData(0, 0, 32, 32).data;
        const buckets = [];
        for (let i = 0; i < pixels.length; i += 16) {
          const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3];
          if (a < 160) continue;
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          if (sat < 18) continue;
          buckets.push({ r, g, b, score: sat + Math.max(r, g, b) * .15 });
        }
        buckets.sort((a, b) => b.score - a.score);
        const chosen = [];
        for (const c of buckets) {
          if (chosen.every(p => Math.hypot(p.r - c.r, p.g - c.g, p.b - c.b) > 55)) chosen.push(c);
          if (chosen.length === 3) break;
        }
        while (chosen.length < 3) chosen.push(chosen[chosen.length - 1] || { r: 90, g: 110, b: 160 });
        chosen.forEach((c, i) => {
          const value = 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',.72)';
          targets.forEach(target => target.style.setProperty('--cover-color-' + (i + 1), value));
        });
        targets.forEach(target => target.classList.add('has-cover-palette'));
      } catch (error) { console.debug('Cover palette sampling unavailable:', error); }
    };
    image.onerror = () => {
      if (paletteSource === src) {
        paletteSource = null;
        targets.forEach(target => target.classList.remove('has-cover-palette'));
      }
    };
    image.src = src;
  }
  function updateCoverUI(song) {
    document.querySelectorAll('[data-id="' + song.id + '"] .cover-art-image').forEach(img => setImage(img, song.cover));
    if (current && current.id === song.id) {
      ['miniCover', 'fullCover', 'displayCover'].forEach(id => setImage($(id), song.cover));
      if ($('floatCover')) setImage($('floatCover'), song.cover);
      updateMediaSession(true);
      applyCoverPalette(song.cover);
      if (floatingSync) floatingSync();
    }
  }
  function setImage(img, src) {
    if (!img) return;
    if (img.tagName !== 'IMG') {
      img.classList.toggle('cover-placeholder', !src);
      img.style.backgroundImage = src ? 'url("' + src.replace(/"/g, '%22') + '")' : 'none';
      img.style.backgroundSize = 'cover';
      img.style.backgroundPosition = 'center';
      return;
    }
    if (!src) {
      img.removeAttribute('src');
      if (img.parentElement && img.parentElement.classList.contains('cover-art'))
        img.parentElement.classList.remove('has-cover');
      return;
    }
    img.onerror = () => {
      img.onerror = null;
      img.removeAttribute('src');
      if (img.parentElement && img.parentElement.classList.contains('cover-art')) img.parentElement.classList.remove('has-cover');
    };
    img.src = src;
    if (img.parentElement && img.parentElement.classList.contains('cover-art')) img.parentElement.classList.add('has-cover');
  }
  function makeImage(src, className, alt) {
    const wrap = document.createElement('div');
    wrap.className = 'cover-art' + (className ? ' ' + className : '');
    const img = document.createElement('img');
    img.className = 'cover-art-image'; img.alt = alt || '';
    const note = document.createElement('i');
    note.className = 'fas fa-music cover-note'; note.setAttribute('aria-hidden', 'true');
    wrap.append(img, note);
    setImage(img, src);
    wrap.classList.toggle('has-cover', !!src);
    return wrap;
  }
  function recommendationHash(value) {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    return hash >>> 0;
  }
  function stableRecommendationShuffle(list, salt) {
    const result = list.slice();
    let seed = recommendationHash(new Date().toISOString().slice(0, 10) + ':' + salt);
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }
  function recommendationTokens(song) {
    const text = ((song.title || '') + ' ' + (song.artist || '')).toLowerCase();
    return new Set(text.split(/[^a-z0-9\u0600-\u06FF]+/i).filter(word =>
      word.length > 2 && !['the','and','with','from','feat','official','audio','video','lyrics','remix'].includes(word)
    ));
  }
  function getRecommendationProfile() {
    const artistScores = new Map();
    const seeds = [];
    favorites.forEach(id => {
      const song = songs.find(item => item.id === id);
      if (!song) return;
      seeds.push(song);
      artistScores.set(song.artist, (artistScores.get(song.artist) || 0) + 10);
    });
    recent.forEach((id, index) => {
      const song = songs.find(item => item.id === id);
      if (!song) return;
      if (!seeds.some(seed => seed.id === song.id)) seeds.push(song);
      artistScores.set(song.artist, (artistScores.get(song.artist) || 0) + Math.max(1, 5 - index * 0.22));
    });
    return { artistScores, seeds, seedTokens: seeds.map(recommendationTokens) };
  }
  function scoreRecommendation(song, profile) {
    const stat = listenStats[song.id] || {};
    const artistAffinity = profile.artistScores.get(song.artist) || 0;
    const favoriteBoost = favorites.includes(song.id) ? 12 : 0;
    const completionBoost = Math.min(8, (stat.completions || 0) * 2.5);
    const playBoost = Math.min(4, Math.log2((stat.plays || 0) + 1) * 1.5);
    const skipPenalty = Math.min(12, (stat.skips || 0) * 3);
    const lastPlayed = stat.lastPlayed || 0;
    const hoursSincePlay = lastPlayed ? (Date.now() - lastPlayed) / 3600000 : 999999;
    const freshness = lastPlayed ? Math.min(3, hoursSincePlay / 48) : 3.5;
    const candidateTokens = recommendationTokens(song);
    let similarity = 0;
    profile.seedTokens.forEach(seed => {
      if (!seed.size || !candidateTokens.size) return;
      let shared = 0;
      candidateTokens.forEach(token => { if (seed.has(token)) shared++; });
      similarity = Math.max(similarity, shared / Math.max(1, new Set([...seed, ...candidateTokens]).size));
    });
    const textSimilarity = similarity * 5;
    return artistAffinity * 1.2 + favoriteBoost + completionBoost + playBoost +
      freshness + textSimilarity - skipPenalty;
  }
  function getPersonalizedHomePicks() {
    if (!songs.length) return { shelves: [], queue: [] };
    const profile = getRecommendationProfile();
    const scored = songs.map(song => ({ song, score: scoreRecommendation(song, profile) }));
    const byScore = (a, b) => b.score - a.score || a.song.title.localeCompare(b.song.title);
    const dayKey = new Date().toISOString().slice(0, 10);
    const ranked = scored.slice().sort((a, b) => byScore(a, b) || recommendationHash(dayKey + a.song.id) - recommendationHash(dayKey + b.song.id)).map(item => item.song);
    const likedArtists = [...profile.artistScores.entries()]
      .sort((a, b) => b[1] - a[1]).map(([artist]) => artist);
    const favoriteSongs = songs.filter(song => favorites.includes(song.id));
    const artistMatches = likedArtists.length
      ? songs.filter(song => likedArtists.includes(song.artist) && !favorites.includes(song.id))
          .sort((a, b) => scoreRecommendation(b, profile) - scoreRecommendation(a, profile))
      : [];
    const recentSongs = recent.map(id => songs.find(song => song.id === id)).filter(Boolean).slice(0, 8);
    const familiarIds = new Set([...favorites, ...recent]);
    const freshPool = songs.filter(song => !familiarIds.has(song.id) &&
      !likedArtists.includes(song.artist));
    const freshPicks = stableRecommendationShuffle(freshPool, 'fresh').slice(0, 8);
    const shelves = [];
    const addShelf = (id, title, subtitle, tracks, tag) => {
      const unique = [];
      const seen = new Set();
      tracks.forEach(song => {
        if (song && !seen.has(song.id)) { unique.push(song); seen.add(song.id); }
      });
      if (unique.length) shelves.push({ id, title, subtitle, tracks: unique.slice(0, 8), tag });
    };
    addShelf('for-you', 'Picked for you', 'A ranked mix based on your listening habits', ranked, 'TOP PICK');
    if (favoriteSongs.length) addShelf('favorites', 'Your favorites', 'The tracks you chose to keep close', favoriteSongs.slice().reverse(), 'SAVED');
    if (artistMatches.length) addShelf('artist-radio', 'More from artists you love',
      'More music from artists in your favorites and listening history', artistMatches, 'ARTIST MATCH');
    if (recentSongs.length) addShelf('recent', 'Back in your rotation',
      'Pick up where your recent listening left off', recentSongs, 'RECENT');
    if (freshPicks.length) addShelf('discover', 'Explore beyond your usual picks',
      'Less familiar artists from your own library', freshPicks, 'DISCOVER');
    if (shelves.length < 3) {
      const represented = new Set(shelves.flatMap(shelf => shelf.tracks.map(song => song.id)));
      const alternatives = stableRecommendationShuffle(songs.filter(song => !represented.has(song.id)), 'alternatives');
      addShelf('library-mix', 'A little more from your library',
        'A rotating selection to keep your mix varied', alternatives, 'MIX');
    }
    const queue = [];
    const queued = new Set();
    shelves.forEach(shelf => shelf.tracks.forEach(song => {
      if (!queued.has(song.id)) { queue.push(song); queued.add(song.id); }
    }));
    return { shelves, queue };
  }
  function renderHome() {
    const feed = $('homeFeed');
    if (!feed) return;
    feed.innerHTML = '';
    const { shelves, queue } = getPersonalizedHomePicks();
    if (!shelves.length) {
      const empty = document.createElement('p');
      empty.className = 'home-empty';
      empty.textContent = songs.length ? 'Your mix is being refreshed. Check back in a moment.' : 'No music was found in the library yet.';
      feed.appendChild(empty);
      return;
    }
    shelves.forEach((shelf, shelfIndex) => {
      const section = document.createElement('section');
      section.className = 'home-shelf';
      section.dataset.shelf = shelf.id;
      const heading = document.createElement('div');
      heading.className = 'home-shelf-heading';
      const copy = document.createElement('div');
      const title = document.createElement('h3');
      title.className = 'home-shelf-title';
      title.textContent = shelf.title;
      const subtitle = document.createElement('p');
      subtitle.className = 'home-shelf-subtitle';
      subtitle.textContent = shelf.subtitle;
      copy.append(title, subtitle);
      heading.appendChild(copy);
      section.appendChild(heading);
      const grid = document.createElement('div');
      grid.className = 'feed-grid';
      shelf.tracks.forEach((song, index) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'feed-card';
        card.dataset.id = song.id;
        card.setAttribute('aria-label', 'Play ' + song.title + ' by ' + song.artist);
        card.appendChild(makeImage(song.cover, '', song.title));
        const info = document.createElement('div');
        info.className = 'info';
        const title = document.createElement('div');
        title.className = 'title';
        title.textContent = song.title;
        const artist = document.createElement('div');
        artist.className = 'artist';
        artist.textContent = song.artist;
        const tag = document.createElement('span');
        tag.className = 'home-pick-tag';
        if (shelfIndex === 0 && index === 0) tag.classList.add('top-pick');
        tag.textContent = shelf.tag;
        info.append(title, artist, tag);
        card.appendChild(info);
        card.onclick = () => play(song, queue);
        grid.appendChild(card);
      });
      section.appendChild(grid);
      feed.appendChild(section);
    });
  }
  function renderList(container, list, queue = list) {
    container.innerHTML = '';
    if (!list.length) { container.innerHTML = '<p style="color:#777;text-align:center;padding:40px">No songs found</p>'; return; }
    list.forEach(song => {
      const row = document.createElement('div'); row.className = 'song-row'; row.dataset.id = song.id;
      row.appendChild(makeImage(song.cover, '', song.title));
      const meta = document.createElement('div'); meta.className = 'meta';
      const title = document.createElement('div'); title.className = 'title'; title.textContent = song.title;
      const artist = document.createElement('div'); artist.className = 'artist'; artist.textContent = song.artist;
      meta.append(title, artist); row.appendChild(meta); row.onclick = () => play(song, queue); container.appendChild(row);
    });
  }
  function renderArtists() {
    const grid = $('artistGrid'), map = {};
    songs.forEach(song => { (map[song.artist] = map[song.artist] || []).push(song); });
    grid.innerHTML = '';
    if (selectedArtist && map[selectedArtist]) {
      const heading = document.createElement('div'); heading.className = 'artist-detail-heading';
      const back = document.createElement('button'); back.className = 'artist-back'; back.innerHTML = '<i class="fas fa-arrow-left"></i> All artists';
      back.onclick = () => { selectedArtist = null; renderArtists(); };
      const title = document.createElement('h2'); title.textContent = selectedArtist;
      const count = document.createElement('p'); count.textContent = map[selectedArtist].length + ' songs';
      heading.append(back, title, count); grid.appendChild(heading);
      const list = document.createElement('div'); list.className = 'song-list artist-song-list';
      grid.appendChild(list); renderList(list, map[selectedArtist], map[selectedArtist]); return;
    }
    Object.keys(map).sort().forEach(name => {
      const card = document.createElement('div'); card.className = 'artist-card';
      card.dataset.id = map[name][0].id;
      card.appendChild(makeImage(map[name][0].cover, '', name));
      const info = document.createElement('div'); info.className = 'info';
      const title = document.createElement('div'); title.className = 'title'; title.textContent = name;
      const count = document.createElement('div'); count.className = 'artist'; count.textContent = map[name].length + ' songs';
      info.append(title, count); card.appendChild(info);
      card.onclick = () => { selectedArtist = name; renderArtists(); }; grid.appendChild(card);
    });
  }

  let playRequestId = 0;
  function play(song, queue) {
    if (!song) return;
    if (Array.isArray(queue)) {
      const validIds = new Set(songs.map(item => item.id));
      playbackQueue = queue.filter(item => item && validIds.has(item.id));
      if (!playbackQueue.some(item => item.id === song.id)) playbackQueue.unshift(song);
    } else if (!playbackQueue.some(item => item.id === song.id)) {
      playbackQueue = songs.slice();
    }
    const requestId = ++playRequestId;
    current = song;
    recordListenSignal(song, 'play');
    audio.pause();
    audio.src = song.music;
    audio.preload = 'metadata';
    isPlaying = false;
    updateUI();
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.then(() => {
        if (requestId !== playRequestId) return;
        isPlaying = true;
        updateUI();
        updateMediaSession(true);
      }).catch(error => {
        // A newer selection or an intentional pause can abort an older play request.
        if (requestId !== playRequestId || error.name === 'AbortError') return;
        isPlaying = false;
        updateUI();
        console.warn('YELO could not play this format in this browser:', song.path, error);
      });
    }
    addRecent(song);
    updateMediaSession(true);
    $('miniPlayer').classList.remove('empty');
  }
  function togglePlay() {
    if (!current) return;
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  }
  function next(source) {
    if (source !== 'ended' && current && audio.duration > 0 && audio.currentTime > 8 && audio.currentTime / audio.duration < 0.65) recordListenSignal(current, 'skip');
    const queue = playbackQueue.length ? playbackQueue : songs;
    if (!queue.length) return;
    if (shuffleEnabled && queue.length > 1) {
      let index;
      do { index = Math.floor(Math.random() * queue.length); }
      while (queue[index].id === (current && current.id));
      play(queue[index]);
      return;
    }
    const index = queue.findIndex(song => song.id === (current && current.id));
    play(queue[(index + 1 + queue.length) % queue.length]);
  }
  function prev() {
    const queue = playbackQueue.length ? playbackQueue : songs;
    if (!queue.length) return;
    const index = queue.findIndex(song => song.id === (current && current.id));
    play(queue[(index - 1 + queue.length) % queue.length]);
  }
  function syncPlaybackModes() {
    const shuffle = $('shuffleBtn'), repeat = $('repeatBtn');
    if (shuffle) {
      shuffle.classList.toggle('active', shuffleEnabled);
      shuffle.setAttribute('aria-pressed', String(shuffleEnabled));
      shuffle.setAttribute('title', shuffleEnabled ? 'Shuffle on' : 'Shuffle off');
    }
    if (repeat) {
      repeat.classList.toggle('active', audio.loop);
      repeat.setAttribute('aria-pressed', String(audio.loop));
      repeat.setAttribute('title', audio.loop ? 'Repeat this track on' : 'Repeat this track off');
    }
  }
  function toggleShuffle() { shuffleEnabled = !shuffleEnabled; syncPlaybackModes(); }
  function toggleRepeatOne() { audio.loop = !audio.loop; syncPlaybackModes(); }
  async function downloadCurrent() {
    if (!current) return;
    const song = current;
    const button = $('downloadBtn');
    if (button) button.disabled = true;
    try {
      const response = await fetch(song.music);
      if (!response.ok) throw new Error('Download request failed: ' + response.status);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = decodeURIComponent(song.path.split('/').pop()) || 'yelo-track';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) {
      console.error('YELO download failed:', error);
      alert('Could not download this track. Check your connection and try again.');
    } finally {
      if (button) button.disabled = !current;
    }
  }
  function addRecent(song) {
    recent = recent.filter(id => id !== song.id); recent.unshift(song.id);
    if (recent.length > 20) recent.pop();
    localStorage.setItem('yelo_recent', JSON.stringify(recent));
    if (document.querySelector('.tab.active')?.dataset.tab === 'home') renderHome();
  }
  function isFavorite(song) { return !!song && favorites.includes(song.id); }
  function syncFavoriteButtons() {
    const ids = ['miniLike', 'likeBtn', 'displayLike', 'floatLike'];
    ids.forEach(id => {
      const button = $(id); if (!button) return;
      const active = isFavorite(current);
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-label', active ? 'Remove from favorites' : 'Add to favorites');
      button.innerHTML = '<i class="' + (active ? 'fas' : 'far') + ' fa-heart"></i>';
    });
  }
  function toggleFavorite() {
    if (!current) return;
    const i = favorites.indexOf(current.id);
    if (i >= 0) favorites.splice(i, 1); else favorites.push(current.id);
    localStorage.setItem('yelo_fav', JSON.stringify(favorites));
    syncFavoriteButtons();
    if (floatingSync) floatingSync();
    if (document.querySelector('.tab.active')?.dataset.tab === 'favorites')
      renderList($('favList'), songs.filter(song => favorites.includes(song.id)));
    if (document.querySelector('.tab.active')?.dataset.tab === 'home') renderHome();
  }
  function updateUI() {
    if (current) applyCoverPalette(current.cover);
    if (!current) {
      $('miniTitle').textContent = 'Nothing is playing';
      $('miniArtist').textContent = 'Select a song to start';
      $('miniPlay').disabled = $('openFull').disabled = $('miniLike').disabled = true;
      ['shuffleBtn','repeatBtn','downloadBtn'].forEach(id => { if ($(id)) $(id).disabled = true; });
      $('miniInfo').setAttribute('aria-disabled', 'true');
      ['miniCover','fullCover','displayCover'].forEach(id => setImage($(id), null));
      $('miniPlayer').classList.add('empty'); syncFavoriteButtons();
      if (floatingSync) floatingSync();
      return;
    }
    $('miniInfo').removeAttribute('aria-disabled');
    $('miniTitle').textContent = current.title; $('miniArtist').textContent = current.artist;
    $('fullTitle').textContent = current.title; $('fullArtist').textContent = current.artist;
    $('displayTitle').textContent = current.title; $('displayArtist').textContent = current.artist;
    setImage($('miniCover'), current.cover); setImage($('fullCover'), current.cover); setImage($('displayCover'), current.cover);
    if ($('floatCover')) { setImage($('floatCover'), current.cover); $('floatTitle').textContent = current.title; $('floatArtist').textContent = current.artist; }
    const icon = isPlaying ? 'fa-pause' : 'fa-play';
    ['miniPlay', 'fullPlay', 'displayPlay'].forEach(id => { $(id).innerHTML = '<i class="fas ' + icon + '"></i>'; });
    if ($('fPlay')) $('fPlay').innerHTML = '<i class="fas ' + icon + '"></i>';
    $('miniPlay').disabled = $('openFull').disabled = $('miniLike').disabled = false;
    $('miniPlayer').classList.remove('empty'); syncFavoriteButtons();
    ['shuffleBtn','repeatBtn','downloadBtn'].forEach(id => { if ($(id)) $(id).disabled = false; });
    syncPlaybackModes();
    if (floatingSync) floatingSync();
  }
  function updateMediaSession(newTrack) {
    if (!('mediaSession' in navigator) || !current) return;
    const session = navigator.mediaSession;
    try {
      const existing = session.metadata;
      const metadataChanged = newTrack || !existing ||
        existing.title !== current.title || existing.artist !== current.artist ||
        existing.album !== 'YELO Music';
      if (metadataChanged) {
        // Supply standard artwork size hints so Android can choose the best
        // resolution for its lock screen, notification shade and media controls.
        const artwork = current.cover ? [96, 128, 192, 256, 384, 512].map(size => ({
          src: current.cover,
          sizes: size + 'x' + size,
          type: 'image/*'
        })) : [];
        session.metadata = new MediaMetadata({
          title: current.title || 'Unknown track',
          artist: current.artist || 'Unknown artist',
          album: 'YELO Music',
          artwork
        });
      }

      // Register each action independently: unsupported actions must not
      // prevent the remaining Android/browser media controls from working.
      if (!mediaActionsRegistered) {
        const handlers = {
          play: () => { if (current) audio.play().catch(error => console.warn('Resume failed:', error)); },
          pause: () => audio.pause(),
          previoustrack: prev,
          nexttrack: next,
          stop: () => audio.pause(),
          seekbackward: details => {
            audio.currentTime = Math.max(0, audio.currentTime - (details.seekOffset || 10));
            updateMediaSessionPosition();
          },
          seekforward: details => {
            audio.currentTime = Math.min(audio.duration || Infinity, audio.currentTime + (details.seekOffset || 10));
            updateMediaSessionPosition();
          },
          seekto: details => {
            if (Number.isFinite(details.seekTime)) {
              audio.currentTime = Math.max(0, Math.min(audio.duration || details.seekTime, details.seekTime));
              updateMediaSessionPosition();
            }
          }
        };
        Object.entries(handlers).forEach(([action, handler]) => {
          try { session.setActionHandler(action, handler); }
          catch (error) { console.debug('Media action unavailable:', action, error); }
        });
        mediaActionsRegistered = true;
      }

      session.playbackState = audio.paused ? 'paused' : 'playing';
      updateMediaSessionPosition();
    } catch (error) {
      console.debug('Media Session update unavailable:', error);
    }
  }
  function syncVolumeControls() {
    const value = String(audio.volume);
    ['miniVolume', 'fullVolume', 'displayVolume'].forEach(id => {
      const input = $(id);
      if (input && input !== document.activeElement) input.value = value;
    });
    const pipInput = window.documentPictureInPicture && window.documentPictureInPicture.window &&
      window.documentPictureInPicture.window.document.getElementById('pipVolume');
    if (pipInput && pipInput !== pipInput.ownerDocument.activeElement) pipInput.value = value;
  }
  function setAudioVolume(value) {
    const volume = Math.max(0, Math.min(1, Number(value)));
    if (Number.isFinite(volume)) audio.volume = volume;
    syncVolumeControls();
  }
  ['miniVolume', 'fullVolume', 'displayVolume'].forEach(id => {
    const input = $(id);
    if (input) input.addEventListener('input', () => setAudioVolume(input.value));
  });
  audio.addEventListener('volumechange', syncVolumeControls);
  function updateMediaSessionPosition() {
    if (!('mediaSession' in navigator) || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.max(0, Math.min(audio.currentTime || 0, audio.duration))
      });
    } catch (_) {}
  }
  function fmt(seconds) {
    const s = Math.floor(seconds || 0);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function updateSeekUI(time) {
    if (!audio.duration) return;
    const percent = Math.max(0, Math.min(100, (time / audio.duration) * 100));
    $('progressFill').style.width = percent + '%';
    $('progressBar').setAttribute('aria-valuenow', String(Math.round(percent)));
    $('curTime').textContent = fmt(time);
    $('totTime').textContent = fmt(audio.duration);
  }
  audio.addEventListener('timeupdate', () => {
    if (!audio.duration) return;
    updateMediaSessionPosition();
    updateSeekUI(audio.currentTime);
  });
  audio.addEventListener('loadedmetadata', () => updateMediaSession());
  audio.addEventListener('durationchange', () => updateMediaSession());
  audio.addEventListener('error', () => {
    isPlaying = false; updateUI();
    console.warn('Audio format/codec may not be supported by this browser:', current && current.path, audio.error);
  });
  audio.addEventListener('ended', () => { recordListenSignal(current, 'complete'); next('ended'); });
  audio.addEventListener('play', () => { isPlaying = true; updateUI(); updateMediaSession(); });
  audio.addEventListener('pause', () => { isPlaying = false; updateUI(); updateMediaSession(); });

  $('miniPlay').onclick = $('fullPlay').onclick = $('displayPlay').onclick = togglePlay;
  $('miniPrev').onclick = $('fullPrev').onclick = $('displayPrev').onclick = prev;
  $('miniNext').onclick = $('fullNext').onclick = $('displayNext').onclick = next;
  ['miniLike', 'likeBtn', 'displayLike'].forEach(id => { if ($(id)) $(id).onclick = toggleFavorite; });
  const showFullPlayer = () => { if (current) $('fullPlayer').classList.add('active'); };
  $('miniInfo').onclick = showFullPlayer;
  $('openFull').onclick = showFullPlayer;
  $('shuffleBtn').onclick = toggleShuffle;
  $('repeatBtn').onclick = toggleRepeatOne;
  $('downloadBtn').onclick = downloadCurrent;
  $('closeFull').onclick = () => $('fullPlayer').classList.remove('active');
  const displayElement = $('displayMode');
  const displayControls = displayElement.querySelector('.display-controls');
  let displayControlsTimer = null;

  function scheduleDisplayControlsHide() {
    window.clearTimeout(displayControlsTimer);
    displayControlsTimer = window.setTimeout(() => {
      if (!displayControls.matches(':hover')) {
        displayElement.classList.remove('controls-visible');
      }
    }, 2800);
  }

  function revealDisplayControls() {
    if (!displayElement.classList.contains('active')) return;
    window.clearTimeout(displayControlsTimer);
    displayElement.classList.add('controls-visible');
    scheduleDisplayControlsHide();
  }

  displayElement.addEventListener('pointermove', revealDisplayControls, { passive: true });
  displayElement.addEventListener('pointerdown', revealDisplayControls);
  displayElement.addEventListener('touchstart', revealDisplayControls, { passive: true });
  document.addEventListener('keydown', () => {
    if (displayElement.classList.contains('active')) revealDisplayControls();
  });
  displayControls.addEventListener('pointerenter', () => window.clearTimeout(displayControlsTimer));
  displayControls.addEventListener('pointerleave', scheduleDisplayControlsHide);
  displayControls.addEventListener('focusin', scheduleDisplayControlsHide);
  displayControls.addEventListener('focusout', scheduleDisplayControlsHide);

  function enterDisplayMode() {
    displayElement.classList.add('active');
    $('fullPlayer').classList.remove('active');
    revealDisplayControls();

    // Start the fullscreen request directly in the click gesture; do not wait
    // for it before rendering the player interface.
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      try {
        const request = document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        if (request && typeof request.catch === 'function') {
          request.catch(error => {
            console.info('YELO display mode is active, but browser fullscreen was not granted:', error);
            syncDisplayFullscreenControl();
          });
        }
      } catch (error) {
        console.info('YELO display mode is active, but browser fullscreen was not granted:', error);
      }
    }
    syncDisplayFullscreenControl();
  }

  function exitDisplayMode() {
    window.clearTimeout(displayControlsTimer);
    displayElement.classList.remove('active', 'controls-visible');
    if (document.fullscreenElement && document.exitFullscreen) {
      try {
        const request = document.exitFullscreen();
        if (request && typeof request.catch === 'function') {
          request.catch(error => console.info('Could not exit browser fullscreen:', error));
        }
      } catch (error) {
        console.info('Could not exit browser fullscreen:', error);
      }
    }
    syncDisplayFullscreenControl();
  }

  $('displayBtn').onclick = enterDisplayMode;
  $('displayExit').onclick = exitDisplayMode;
  $('displayFullscreen').onclick = () => {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      try {
        const request = document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        if (request && typeof request.catch === 'function') {
          request.catch(error => {
            console.info('YELO fullscreen needs a browser gesture:', error);
            syncDisplayFullscreenControl();
          });
        }
      } catch (error) {
        console.info('YELO fullscreen needs a browser gesture:', error);
      }
    }
    syncDisplayFullscreenControl();
  };

  function syncDisplayFullscreenControl() {
    const active = !!document.fullscreenElement;
    document.documentElement.classList.toggle('yelo-browser-fullscreen', active);
    $('displayFullscreen').hidden = active || !displayElement.classList.contains('active');
  }
  document.addEventListener('fullscreenchange', () => {
    syncDisplayFullscreenControl();
    if (displayElement.classList.contains('active')) revealDisplayControls();
  });
  document.addEventListener('visibilitychange', () => {
    // Browsers require a fresh user gesture before fullscreen can be restored.
    if (!document.hidden) {
      syncDisplayFullscreenControl();
      if (displayElement.classList.contains('active')) revealDisplayControls();
    }
  });
  syncDisplayFullscreenControl();

  function isDesktopWithFinePointer() {
    const platform = navigator.userAgentData && navigator.userAgentData.platform || navigator.platform || '';
    const desktopPlatform = /win|mac|linux|cros/i.test(platform);
    const finePointer = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)').matches : desktopPlatform;
    return desktopPlatform && finePointer;
  }
  function isDesktopWithFloatingSupport() {
    return isDesktopWithFinePointer() && !!window.documentPictureInPicture;
  }
  async function openFloatingPlayer() {
    if (!isDesktopWithFinePointer()) return;
    if (!window.documentPictureInPicture) {
      alert('Floating Player requires a browser that supports Document Picture-in-Picture, such as a recent version of Chrome or Edge.');
      return;
    }
    try {
      const pip = await window.documentPictureInPicture.requestWindow({
        width: 430, height: 250, preferInitialWindowPlacement: true
      });
      const style = pip.document.createElement('style');
      style.textContent = `
        *{box-sizing:border-box}
        html,body{width:100%;height:100%;margin:0;overflow:hidden}
        body{background:#101016;color:#fff;font-family:Inter,"Segoe UI",Arial,sans-serif;font-size:14px;font-weight:400;line-height:1.45;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
        .pip-shell{--cover-color-1:rgba(100,120,190,.72);--cover-color-2:rgba(150,90,170,.62);--cover-color-3:rgba(60,150,150,.58);
          position:relative;isolation:isolate;width:100%;height:100%;container-type:size;display:grid;
          grid-template-columns:min(78cqh,42cqw,210px) minmax(0,1fr);gap:clamp(10px,2.4cqw,18px);
          align-items:center;padding:clamp(10px,3cqw,18px);background:#050509}
        .pip-shell::before,.pip-shell::after{content:"";position:absolute;inset:-22%;z-index:0;pointer-events:none;
          background:radial-gradient(ellipse at 18% 28%,var(--cover-color-1),transparent 42%),
          radial-gradient(ellipse at 78% 24%,var(--cover-color-2),transparent 43%),
          radial-gradient(ellipse at 55% 82%,var(--cover-color-3),transparent 48%);
          filter:blur(76px);opacity:.62;animation:pipCoverFlow 19s ease-in-out infinite alternate}
        .pip-shell::after{filter:blur(110px);opacity:.34;animation-duration:27s;animation-direction:alternate-reverse}
        .pip-shell>*{position:relative;z-index:1}
        @keyframes pipCoverFlow{0%{transform:translate3d(-4%,-2%,0) scale(1.05)}50%{transform:translate3d(3%,4%,0) scale(1.18)}100%{transform:translate3d(-2%,3%,0) scale(1.1)}}
        .pip-cover-wrap{width:100%;aspect-ratio:1;min-width:0;position:relative;overflow:hidden;
          border-radius:clamp(10px,3cqw,18px);background:linear-gradient(145deg,rgba(255,225,77,.18),rgba(255,255,255,.04));
          box-shadow:0 12px 35px rgba(0,0,0,.4)}
        .pip-cover{width:100%;height:100%;object-fit:cover;display:block}
        .pip-note{position:absolute;inset:0;display:grid;place-items:center;color:#ffe14d;font-size:clamp(26px,8cqw,48px)}
        .pip-cover-wrap.has-cover .pip-note{display:none}
        .pip-side{min-width:0;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:clamp(5px,1.8cqh,12px)}
        .pip-brand{font-size:10px;letter-spacing:.16em;color:#ffe14d;font-weight:700}
        .pip-title,.pip-artist{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .pip-title{font-family:Inter,"Segoe UI",Arial,sans-serif;font-size:clamp(14px,3.8cqw,20px);font-weight:700;letter-spacing:-.02em;line-height:1.3;color:#f7f8ff}
        .pip-artist{font-family:Inter,"Segoe UI",Arial,sans-serif;font-size:clamp(12px,2.8cqw,14px);font-weight:400;line-height:1.4;letter-spacing:0;color:rgba(235,238,248,.68)}
        .pip-controls{display:flex;align-items:center;gap:clamp(5px,1.5cqw,10px);flex-wrap:wrap}
        button{width:clamp(30px,8cqw,40px);height:clamp(30px,8cqw,40px);border:0;border-radius:50%;
          display:grid;place-items:center;background:rgba(255,255,255,.1);color:#fff;cursor:pointer;font-size:14px}
        button.play{background:#ffe14d;color:#151515;width:clamp(36px,9cqw,46px);height:clamp(36px,9cqw,46px)}
        button.active{color:#ff6685}

        .pip-volume{display:flex;align-items:center;gap:6px;min-width:76px;color:#ddd;font-size:13px}
        .pip-volume input{width:clamp(64px,18cqw,100px);height:22px;accent-color:#ffe14d;cursor:pointer}
        .pip-volume input:focus-visible{outline:2px solid #ffe14d;outline-offset:3px;border-radius:8px}
        .pip-state{font-size:10px;color:#777;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        @container (orientation:portrait){
          .pip-shell{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto;gap:8px;overflow:auto}
          .pip-cover-wrap{height:min(42cqh,48cqw,220px);width:auto;aspect-ratio:1;justify-self:center}
          .pip-side{align-items:center;text-align:center;gap:5px}
          .pip-controls{justify-content:center}
          .pip-title,.pip-artist{max-width:90cqw}
          .pip-brand,.pip-state{display:none}
        }
        @container (max-height:190px) and (min-width:341px){
          .pip-shell{grid-template-columns:min(68cqh,34cqw,150px) minmax(0,1fr);padding:8px;gap:9px}
          .pip-side{gap:5px}.pip-brand,.pip-state{display:none}
        }

        /* Resize-aware floating player: portrait stacks artwork above controls. */
        .pip-shell{transition:grid-template-columns .22s ease,grid-template-rows .22s ease,gap .22s ease}
        @container (orientation:portrait){
          .pip-shell{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto;gap:8px;overflow:hidden}
          .pip-cover-wrap{width:min(84cqw,52cqh,320px);height:auto;max-height:100%;aspect-ratio:1;justify-self:center;align-self:center}
          .pip-side{align-items:center;text-align:center;gap:5px}
          .pip-controls{justify-content:center}
          .pip-title,.pip-artist{max-width:90cqw}
          .pip-brand,.pip-state{display:none}
          .pip-shell:not(:hover):not(:has(:focus-visible)) .pip-cover-wrap{width:min(90cqw,68cqh,380px)}
        }
        @container (orientation:landscape){
          .pip-shell{grid-template-columns:min(78cqh,42cqw,210px) minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:clamp(10px,2.4cqw,18px)}
          .pip-cover-wrap{width:100%;height:auto;aspect-ratio:1;justify-self:stretch}
          .pip-side{align-items:flex-start;text-align:left}
          .pip-controls{justify-content:flex-start}
          .pip-shell:not(:hover):not(:has(:focus-visible)){grid-template-columns:min(88cqh,58cqw,280px) minmax(0,1fr)}
        }
        .pip-shell:not(:hover):not(:has(:focus-visible)) .pip-controls{display:none}
        .pip-shell:has(:focus-visible) .pip-controls{display:flex}
        @media(prefers-reduced-motion:reduce){.pip-shell{transition:none}}
      `;
      pip.document.head.appendChild(style);
      pip.document.body.innerHTML = '<main class="pip-shell" id="pipShell"><div class="pip-cover-wrap" id="pipCoverWrap"><img class="pip-cover" id="pipCover" alt="Album cover"><span class="pip-note" aria-hidden="true">♫</span></div><section class="pip-side"><div class="pip-brand">YELO PLAYER</div><div class="pip-title" id="pipTitle">Nothing playing</div><div class="pip-artist" id="pipArtist">Choose a song in YELO</div><div class="pip-controls"><button id="pipPrev" title="Previous track" aria-label="Previous track">|◀</button><button id="pipPlay" class="play" title="Play or pause" aria-label="Play or pause">▶</button><button id="pipNext" title="Next track" aria-label="Next track">▶|</button><button id="pipLike" title="Favorite" aria-label="Favorite">♡</button><label class="pip-volume" title="Track volume"><span aria-hidden="true">♪</span><input id="pipVolume" type="range" min="0" max="1" step="0.01" value="1" aria-label="Track volume"></label></div><div class="pip-state" id="pipState">Always on top · Drag this window by its title bar</div></section></main>';
      const byId = id => pip.document.getElementById(id);
      const applyPipPalette = () => {
        try {
          const coverImage = byId('pipCover');
          const canvas = pip.document.createElement('canvas');
          canvas.width = canvas.height = 16;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          context.drawImage(coverImage, 0, 0, 16, 16);
          const pixels = context.getImageData(0, 0, 16, 16).data;
          let r = 0, g = 0, b = 0, count = 0;
          for (let i = 0; i < pixels.length; i += 16) {
            if (pixels[i + 3] < 160) continue;
            r += pixels[i]; g += pixels[i + 1]; b += pixels[i + 2]; count++;
          }
          if (!count) return;
          r = Math.round(r / count); g = Math.round(g / count); b = Math.round(b / count);
          const shell = byId('pipShell');
          shell.style.setProperty('--cover-color-1', 'rgba(' + r + ',' + g + ',' + b + ',.76)');
          shell.style.setProperty('--cover-color-2', 'rgba(' + g + ',' + b + ',' + r + ',.62)');
          shell.style.setProperty('--cover-color-3', 'rgba(' + b + ',' + r + ',' + g + ',.56)');
        } catch (error) { console.debug('PiP cover palette unavailable:', error); }
      };
      byId('pipCover').onload = applyPipPalette;
      const sync = () => {
        if (pip.closed) return;
        byId('pipTitle').textContent = current ? current.title : 'Nothing playing';
        byId('pipArtist').textContent = current ? current.artist : 'Choose a song in YELO';
        byId('pipPlay').textContent = isPlaying ? 'Ⅱ' : '▶';
        byId('pipPlay').disabled = !current;
        byId('pipLike').textContent = isFavorite(current) ? '♥' : '♡';
        byId('pipLike').classList.toggle('active', isFavorite(current));
        byId('pipLike').disabled = !current;
        byId('pipVolume').value = String(audio.volume);
        byId('pipPrev').disabled = !current;
        byId('pipNext').disabled = !current;
        const cover = byId('pipCover'), wrap = byId('pipCoverWrap');
        if (current && current.cover) {
          if (cover.src !== current.cover) cover.src = current.cover;
          wrap.classList.add('has-cover');
        } else {
          cover.removeAttribute('src');
          wrap.classList.remove('has-cover');
          const shell = byId('pipShell');
          shell.style.setProperty('--cover-color-1', 'rgba(100,120,190,.72)');
          shell.style.setProperty('--cover-color-2', 'rgba(150,90,170,.62)');
          shell.style.setProperty('--cover-color-3', 'rgba(60,150,150,.58)');
        }
        byId('pipState').textContent = current ? (isPlaying ? 'Now playing · YELO' : 'Paused · YELO') : 'Always on top · YELO';
      };
      byId('pipPrev').onclick = prev;
      byId('pipNext').onclick = next;
      byId('pipPlay').onclick = togglePlay;
      byId('pipLike').onclick = toggleFavorite;
      byId('pipVolume').addEventListener('input', event => setAudioVolume(event.target.value));
      floatingSync = sync;
      pip.addEventListener('pagehide', () => {
        if (floatingSync === sync) floatingSync = null;
      }, { once: true });
      sync();
    } catch (error) {
      console.warn('YELO floating player unavailable:', error);
      alert('Could not open the floating player. This browser may not support Document Picture-in-Picture.');
    }
  }
  const floatButton = $('floatBtn');
  if (floatButton) {
    // Keep the launcher visible on desktop; report unsupported PiP only when clicked.
    floatButton.hidden = !isDesktopWithFinePointer();
    floatButton.onclick = openFloatingPlayer;
  }
  // Song requests use the same EitaaYar iframe endpoint as the supplied working sample.
  // Note: this legacy URL-style API exposes the bot token in the public page source.
  const EITAA_BOT_TOKEN = 'bot425913:7d5eec5b-c6c8-4bd9-9500-95e1d5a3bde4';
  const EITAA_CHAT_ID = '10977332';
  const requestOverlay = $('songRequestOverlay');
  const requestForm = $('songRequestForm');
  const requestSongInput = $('requestedSong');
  const requestArtistInput = $('requestedArtist');
  const requestStatus = $('songRequestStatus');
  const requestSubmit = $('songRequestSubmit');
  const openRequestButton = $('openSongRequest');
  const closeRequestButton = $('closeSongRequest');

  function closeSongRequest() {
    requestOverlay.hidden = true;
    document.body.style.overflow = '';
    openRequestButton.focus();
  }
  function openSongRequest() {
    requestOverlay.hidden = false;
    document.body.style.overflow = 'hidden';
    requestStatus.textContent = '';
    requestStatus.className = 'song-request-status';
    window.setTimeout(() => requestSongInput.focus(), 30);
  }
  openRequestButton.addEventListener('click', openSongRequest);
  closeRequestButton.addEventListener('click', closeSongRequest);
  requestOverlay.addEventListener('click', event => {
    if (event.target === requestOverlay) closeSongRequest();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !requestOverlay.hidden) closeSongRequest();
  });
  requestForm.addEventListener('submit', async event => {
    event.preventDefault();
    const song = requestSongInput.value.trim();
    const artist = requestArtistInput.value.trim();
    const honeypot = $('requestWebsite').value;
    if (honeypot) return;
    if (song.length < 1 || artist.length < 1) {
      requestStatus.textContent = 'Please enter both the song and artist names.';
      requestStatus.className = 'song-request-status';
      return;
    }
    requestSubmit.disabled = true;
    requestSubmit.querySelector('span').textContent = 'Sending...';
    requestStatus.textContent = '';
    requestStatus.className = 'song-request-status';
    const message = 'YELO MUSIC — Song Request\n\nSong: ' + song +
      '\nArtist: ' + artist +
      '\nSource: YELO website' +
      '\nTime: ' + new Date().toISOString();
    const iframe = document.createElement('iframe');
    iframe.name = 'eitaaSongRequestFrame';
    iframe.title = 'Eitaa song request submission';
    iframe.hidden = true;
    document.body.appendChild(iframe);
    const endpoint = 'https://eitaayar.ir/api/' + EITAA_BOT_TOKEN +
      '/sendMessage?chat_id=' + encodeURIComponent(EITAA_CHAT_ID) +
      '&text=' + encodeURIComponent(message);
    iframe.src = endpoint;
    requestStatus.textContent = 'Your request has been submitted to Eitaa. Delivery cannot be verified by the browser.';
    requestStatus.className = 'song-request-status success';
    requestForm.reset();
    window.setTimeout(() => {
      iframe.remove();
      requestSubmit.disabled = false;
      requestSubmit.querySelector('span').textContent = 'Send request';
      closeSongRequest();
    }, 1600);
  });

  const progressBar = $('progressBar');
  let seekingWithPointer = false;
  function seekFromPointer(event) {
    if (!audio.duration) return;
    const rect = progressBar.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * audio.duration;
    updateSeekUI(audio.currentTime);
  }
  progressBar.addEventListener('pointerdown', event => {
    if (!audio.duration || (event.pointerType === 'mouse' && event.button !== 0)) return;
    seekingWithPointer = true;
    progressBar.classList.add('seeking');
    try { progressBar.setPointerCapture(event.pointerId); } catch (_) {}
    seekFromPointer(event);
    event.preventDefault();
  });
  progressBar.addEventListener('pointermove', event => {
    if (seekingWithPointer) seekFromPointer(event);
  });
  const finishSeeking = event => {
    if (!seekingWithPointer) return;
    seekFromPointer(event);
    seekingWithPointer = false;
    progressBar.classList.remove('seeking');
    try { if (progressBar.hasPointerCapture(event.pointerId)) progressBar.releasePointerCapture(event.pointerId); } catch (_) {}
  };
  progressBar.addEventListener('pointerup', finishSeeking);
  progressBar.addEventListener('pointercancel', finishSeeking);
  progressBar.addEventListener('lostpointercapture', () => {
    seekingWithPointer = false;
    progressBar.classList.remove('seeking');
  });
  progressBar.addEventListener('keydown', event => {
    if (!audio.duration) return;
    const step = event.shiftKey ? 10 : 5;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') audio.currentTime = Math.min(audio.duration, audio.currentTime + step);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') audio.currentTime = Math.max(0, audio.currentTime - step);
    else if (event.key === 'Home') audio.currentTime = 0;
    else if (event.key === 'End') audio.currentTime = audio.duration;
    else return;
    event.preventDefault(); updateSeekUI(audio.currentTime);
  });
  $('search').addEventListener('input', event => {
    const query = event.target.value.trim().toLowerCase();
    if (query && document.querySelector('.tab.active')?.dataset.tab !== 'all') switchTab('all');
    renderList($('songList'), query ? songs.filter(song => (song.title + ' ' + song.artist).toLowerCase().includes(query)) : songs, songs);
  });
  window.addEventListener('resize', updateIndicator);
  initTabs(); updateUI(); loadLibrary();
})();