import {defaultBio} from './bio-default.js';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// 1) Crie um projeto em https://supabase.com e preencha estes dois valores.
const SUPABASE_URL = 'https://hhomfrvryenqkciuncwj.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_eu3HHEprHisob5iueMFgUA_e__IT4AA';
const ADMIN_EMAIL = 'jorge.espadadias@gmail.com';
const BUCKET = 'pacha-audio';

const $ = (id) => document.getElementById(id);
const state = { supabase: null, user: null, profile: null, playlists: [], tracks: [], currentTrack: null, queue: [], queueIndex: -1, currentView: 'home' };
const audio = $('audioPlayer');
let toastTimer;

function notify(message) {
  const el = $('toast'); el.textContent = message; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}
function safeText(value = '') { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function formatDate(value) { if (!value) return '—'; return new Date(value).toLocaleDateString('pt-BR', { day:'2-digit', month:'short', year:'numeric' }); }
function formatTime(seconds) { if (!Number.isFinite(seconds)) return '0:00'; const m = Math.floor(seconds / 60); const s = Math.floor(seconds % 60); return `${m}:${String(s).padStart(2,'0')}`; }
function isAdmin() { return state.profile?.role === 'admin' || state.user?.email?.toLowerCase() === ADMIN_EMAIL; }
function setMessage(id, message, good = false) { const el = $(id); if (!el) return; el.textContent = message; el.style.color = good ? '#90d4a5' : '#d8787e'; }
function coverMarkup(playlist, compact = false) { const custom = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(playlist.cover_data || "") ? `<img class="custom-cover" src="${playlist.cover_data}" alt="">` : ""; const categories = {'Lançamentos':'01 / NEW MUSIC','Ensaios':'02 / REHEARSAL','Repertório':'03 / SETLIST','Projetos':'04 / PROJECTS','Composições':'05 / WRITING','Outros':'06 / ARCHIVE'}; return `<div class="playlist-cover">${custom}<span class="cover-code">${safeText(categories[playlist.category] || 'PCH / COLLECTION')}</span>${compact ? '' : '<span class="cover-play">▶</span>'}</div>`; }

async function init() {
  if (SUPABASE_URL.startsWith('COLE_') || SUPABASE_ANON_KEY.startsWith('COLE_')) {
    $('loginError').textContent = 'O site está pronto. Falta conectar o projeto Supabase — veja o arquivo LEIA-ME.';
    $('loginButton').disabled = true; $('loginButton').style.opacity = '.5'; return;
  }
  state.supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  $('loginButton').addEventListener('click', login);
  $('logoutButton').addEventListener('click', logout);
  $('mobileMenuButton').addEventListener('click', () => $('sidebar').classList.toggle('open'));
  document.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => navigate(btn.dataset.view)));
  $('exploreButton').addEventListener('click', () => navigate('library'));
  $('backToLibrary').addEventListener('click', () => navigate('library'));
  $('topAvatar').addEventListener('click', () => navigate(isAdmin() ? 'admin' : 'library'));
  $('searchInput').addEventListener('input', renderLibrary);
  $('playlistForm').addEventListener('submit', createPlaylist);
  $('editForm').addEventListener('submit', saveEdit); $('cancelEdit').addEventListener('click', () => $('editDialog').close());
  $('uploadForm').addEventListener('submit', uploadTrack);
  $('audioFile').addEventListener('change', () => $('fileName').textContent = $('audioFile').files[0]?.name || 'Nenhum arquivo selecionado');
  document.querySelectorAll('[data-admin-tab]').forEach(btn => btn.addEventListener('click', () => switchAdminTab(btn.dataset.adminTab)));
  $('playButton').addEventListener('click', togglePlayback);
  $('prevButton').addEventListener('click', () => playQueueIndex(state.queueIndex - 1));
  $('nextButton').addEventListener('click', () => playQueueIndex(state.queueIndex + 1));
  $('seekBar').addEventListener('input', () => { if (audio.duration) audio.currentTime = Number($('seekBar').value) / 100 * audio.duration; });
  $('volumeBar').addEventListener('input', () => audio.volume = Number($('volumeBar').value));
  $('downloadButton').addEventListener('click', downloadCurrent);
  audio.volume = .8;
  const { data: { session } } = await state.supabase.auth.getSession();
  state.supabase.auth.onAuthStateChange((event, sessionNow) => {
    if (event === 'INITIAL_SESSION') return;
    if (!sessionNow?.user) {
      state.user = null; state.profile = null; showLogin(); return;
    }
    // Returning from the file picker can emit SIGNED_IN again.
    // Do not rebuild the interface for the same active user.
    if (state.user?.id === sessionNow.user.id) {
      state.user = sessionNow.user;
      return;
    }
    setTimeout(() => {
      if (state.user?.id !== sessionNow.user.id) loadUser(sessionNow.user);
    }, 0);
  });
  if (session?.user) await loadUser(session.user); else showLogin();
}

async function login() {
  $('loginError').textContent = '';
  const { error } = await state.supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.href.split('#')[0] } });
  if (error) $('loginError').textContent = error.message;
}
async function logout() { await state.supabase.auth.signOut(); state.user = null; state.profile = null; showLogin(); }
function showLogin() { $('loginScreen').classList.remove('hidden'); $('appShell').classList.add('hidden'); $('playerBar').classList.add('hidden'); }
function showApp() { $('loginScreen').classList.add('hidden'); $('appShell').classList.remove('hidden'); $('playerBar').classList.remove('hidden'); }

async function loadUser(user) {
  state.user = user;
  let { data: profile, error } = await state.supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) { $('loginError').textContent = `Não foi possível carregar o perfil: ${error.message}`; showLogin(); return; }
  if (!profile) {
    const { data, error: insertError } = await state.supabase.from('profiles').insert({ id:user.id, email:user.email, display_name:user.user_metadata?.full_name || user.email, avatar_url:user.user_metadata?.avatar_url || null }).select().single();
    if (insertError) { $('loginError').textContent = 'Não foi possível criar seu perfil. Confira se executou o SQL de configuração.'; showLogin(); return; }
    profile = data;
  }
  state.profile = profile;
  if (user.email?.toLowerCase() === ADMIN_EMAIL && profile.role !== 'admin') {
    const { data: promoted, error: promoteError } = await state.supabase.from('profiles').update({ role:'admin', status:'approved' }).eq('id',user.id).select().single();
    if (!promoteError && promoted) state.profile = promoted;
  }
  if (state.profile.status !== 'approved') {
    showLogin(); $('loginError').textContent = state.profile.status === 'blocked' ? 'Seu acesso está bloqueado. Fale com o administrador da banda.' : 'Sua solicitação foi recebida. Aguarde a aprovação do administrador.';
    return;
  }
  showApp();
  const displayName = state.profile.display_name || user.user_metadata?.full_name || user.email;
  $('userName').textContent = displayName; $('userRole').textContent = isAdmin() ? 'ADMINISTRADOR' : 'INTEGRANTE';
  const initial = displayName?.trim()?.[0]?.toUpperCase() || 'P'; $('userAvatar').textContent = initial; $('topAvatar').textContent = initial;
  if (isAdmin()) addAdminNav(); else removeAdminNav();
  await refreshData(); await loadEvents(); navigate('home');
}
function addAdminNav() {
  if ($('adminNav')) return;
  const btn = document.createElement('button'); btn.id = 'adminNav'; btn.className = 'nav-item'; btn.dataset.view = 'admin'; btn.innerHTML = '<span>⚙</span> Painel administrativo';
  btn.addEventListener('click', () => navigate('admin')); document.querySelector('.main-nav').append(btn);
}
function removeAdminNav() { $('adminNav')?.remove(); }

async function refreshData() {
  const [{ data: playlists, error: pErr }, { data: tracks, error: tErr }] = await Promise.all([
    state.supabase.from('playlists').select('*').order('created_at', { ascending:false }),
    state.supabase.from('tracks').select('*').order('created_at', { ascending:false })
  ]);
  if (pErr || tErr) { notify('Erro ao carregar a biblioteca. Confira as políticas SQL.'); console.error(pErr || tErr); return; }
  state.playlists = playlists || []; state.tracks = tracks || [];
  renderAll();
}
function renderAll() { syncDownloadButton(); if (state.currentTrack) updatePlayerArtwork(state.tracks.find(t => t.id === state.currentTrack.id) || state.currentTrack); renderSidebar(); renderHome(); renderLibrary(); renderUploadPlaylistOptions(); if (isAdmin()) { renderAdminPlaylists(); renderAdminTracks(); loadMembers(); } }
function renderSidebar() {
  $('sidebarPlaylists').innerHTML = state.playlists.length ? state.playlists.map(p => `<button class="sidebar-playlist" data-playlist="${p.id}">${safeText(p.name)}</button>`).join('') : '<p class="sidebar-empty">Nenhuma playlist criada ainda.</p>';
  $('sidebarPlaylists').querySelectorAll('[data-playlist]').forEach(b => b.addEventListener('click', () => openPlaylist(b.dataset.playlist)));
}
function renderHome() {
  const featured = state.playlists.slice(0,4);
  $('featuredPlaylists').innerHTML = featured.length ? featured.map(p => `<article class="playlist-card" data-open-playlist="${p.id}">${coverMarkup(p)}<h3>${safeText(p.name)}</h3><p>${safeText(p.category || 'Playlist')} · ${state.tracks.filter(t=>t.playlist_id===p.id).length} faixas</p></article>`).join('') : '<p class="empty-state">Ainda não há playlists. O administrador pode criar a primeira pelo painel.</p>';
  $('featuredPlaylists').querySelectorAll('[data-open-playlist]').forEach(c => c.addEventListener('click', () => openPlaylist(c.dataset.openPlaylist)));
  const recent = state.tracks.slice(0,5); $('recentTracks').innerHTML = recent.length ? recent.map((t,i) => trackRow(t,i,false)).join('') : '<p class="empty-state">As músicas adicionadas pela banda aparecerão aqui.</p>';
  bindTrackRows($('recentTracks'), recent);
}
function renderLibrary() {
  const term = ($('searchInput')?.value || '').trim().toLowerCase();
  const filtered = state.playlists.filter(p => `${p.name} ${p.description||''} ${p.category||''}`.toLowerCase().includes(term) || state.tracks.some(t=>t.playlist_id===p.id && `${t.title} ${t.artist||''}`.toLowerCase().includes(term)));
  $('libraryCount').textContent = `${filtered.length} PLAYLISTS`;
  $('libraryPlaylists').innerHTML = filtered.length ? filtered.map(p => `<article class="playlist-card" data-open-playlist="${p.id}">${coverMarkup(p)}<h3>${safeText(p.name)}</h3><p>${safeText(p.category || 'Playlist')} · ${state.tracks.filter(t=>t.playlist_id===p.id).length} faixas</p></article>`).join('') : '<p class="empty-state">Nenhum resultado encontrado.</p>';
  $('libraryPlaylists').querySelectorAll('[data-open-playlist]').forEach(c => c.addEventListener('click', () => openPlaylist(c.dataset.openPlaylist)));
}
function canDownload(track) {
  if (!track) return false;
  if (isAdmin()) return true;
  const p = state.playlists.find(x => x.id === track.playlist_id);
  return state.profile?.status === 'approved' && !!p && (p.download_level === 'general' || (p.download_level === 'restricted' && (p.download_users || []).includes(state.user?.id)));
}
function syncDownloadButton(){ $('downloadButton').hidden = !canDownload(state.currentTrack); $('downloadButton').style.display = canDownload(state.currentTrack) ? '' : 'none'; }
function trackRow(track, index, withDate = true) {
  return `<div class="track-row"><span class="track-number">${String(index+1).padStart(2,'0')}</span><div class="track-title"><strong>${safeText(track.title)}</strong><small>${safeText(track.artist || 'PACHA')}</small></div><span class="track-date">${withDate ? formatDate(track.created_at) : ''}</span><span class="track-duration">${track.duration_seconds ? formatTime(track.duration_seconds) : 'MP3'}</span>${canDownload(track) ? `<button class="download-track" data-download="${track.id}" title="Baixar">↓</button>` : `<span class="download-track" title="Somente reprodução">🔒</span>`}</div>`;
}
function bindTrackRows(container, tracks) {
  container.querySelectorAll('.track-row').forEach((row,i) => { row.querySelector('.track-title').addEventListener('click', () => playTrack(tracks,i,container)); row.querySelector('button.download-track')?.addEventListener('click', e => { e.stopPropagation(); downloadTrack(tracks[i]); }); row.style.cursor = 'pointer'; });
}
async function openPlaylist(id) {
  const playlist = state.playlists.find(p=>p.id===id); if (!playlist) return;
  const tracks = orderedTracks(id);
  $('playlistHeader').innerHTML = `${coverMarkup(playlist,true)}<div><p class="eyebrow">${safeText(playlist.category || 'PACHA COLLECTION')}</p><h1>${safeText(playlist.name)}</h1><p>${safeText(playlist.description || 'Uma coleção musical da PACHA')} · ${tracks.length} faixas</p></div>`;
  $('playlistTracks').innerHTML = tracks.length ? tracks.map((t,i)=>trackRow(t,i,true)).join('') : '<p class="empty-state">Esta playlist ainda não tem músicas.</p>';
  bindTrackRows($('playlistTracks'),tracks); renderReorder(playlist,tracks); navigate('playlist');
}

function renderReorder(playlist, tracks) {
  const panel = $('reorderPanel'); panel.replaceChildren(); panel.hidden = !isAdmin() || tracks.length < 2;
  if (panel.hidden) return;
  const start = document.createElement('button'); start.className='small-action'; start.textContent='↕ Reordenar músicas'; panel.append(start);
  start.onclick=()=>{
    const draft=tracks.slice(); let busy=false; let dragged=null;
    const draw=()=>{
      panel.replaceChildren();
      const heading=document.createElement('p'); heading.textContent='Arraste as faixas ou use as setas. Depois, salve a ordem.'; panel.append(heading);
      const move=(from,to)=>{if(busy||from<0||to<0||to>=draft.length||from===to)return; draft.splice(to,0,draft.splice(from,1)[0]); draw();};
      draft.forEach((track,i)=>{
        const row=document.createElement('div'); row.className='admin-track-item'; row.draggable=!busy;
        const label=document.createElement('div'); label.textContent=`${i+1}. ${track.title}`; row.append(label);
        const actions=document.createElement('div'); actions.className='admin-actions';
        for(const [symbol,delta,desc] of [['↑',-1,'Subir'],['↓',1,'Descer']]){const b=document.createElement('button'); b.className='small-action'; b.textContent=symbol; b.setAttribute('aria-label',`${desc} ${track.title}`); b.disabled=busy||i+delta<0||i+delta>=draft.length; b.onclick=()=>move(i,i+delta); actions.append(b);}
        row.append(actions); panel.append(row);
        row.ondragstart=e=>{dragged=track.id;e.dataTransfer.setData('text/plain',track.id);e.dataTransfer.effectAllowed='move';};
        row.ondragover=e=>{if(!busy&&dragged)e.preventDefault();};
        row.ondrop=e=>{e.preventDefault();const from=draft.findIndex(t=>t.id===dragged);dragged=null;move(from,i);}; row.ondragend=()=>{dragged=null;};
      });
      const cancel=document.createElement('button'); cancel.className='small-action';cancel.textContent='Cancelar';cancel.disabled=busy;cancel.onclick=()=>renderReorder(playlist,tracks);
      const save=document.createElement('button');save.className='primary-button';save.textContent=busy?'Salvando…':'Salvar ordem';save.disabled=busy;
      save.onclick=async()=>{if(busy||!isAdmin())return;busy=true;draw();try{
        const {error}=await state.supabase.rpc('reorder_album_tracks',{album_id:playlist.id,track_ids:draft.map(t=>t.id)});if(error)throw error;
        const positions=new Map(draft.map((t,i)=>[t.id,i+1])); state.tracks=state.tracks.map(t=>positions.has(t.id)?{...t,sort_order:positions.get(t.id)}:t);
        if(state.currentTrack?.playlist_id===playlist.id && state.queue.every(t=>t.playlist_id===playlist.id)){state.queue=orderedTracks(playlist.id);state.queueIndex=state.queue.findIndex(t=>t.id===state.currentTrack.id);}
        renderAdminTracks(); if(state.currentView==='playlist'&&panel.isConnected&&panel.dataset.album===playlist.id)openPlaylist(playlist.id); notify('Ordem salva.');
      }catch(e){busy=false;if(panel.dataset.album===playlist.id)draw();notify(e.message);}};
      const footer=document.createElement('div');footer.className='admin-actions';footer.append(cancel,save);panel.append(footer);
    };draw();
  }; panel.dataset.album=playlist.id;
}

function navigate(view) {
  state.currentView = view; if(view==='agenda') loadEvents(); if(view==='bio') loadHubBio();
  document.querySelectorAll('.content-view').forEach(el=>el.classList.add('hidden'));
  const target = view === 'playlist' ? 'playlistView' : `${view}View`; $(target)?.classList.remove('hidden');
  document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.view===view || (view==='playlist' && b.dataset.view==='library')));
  $('breadcrumbTitle').textContent = ({home:'INÍCIO',library:'BIBLIOTECA',playlist:'PLAYLIST',admin:'ADMINISTRAÇÃO',agenda:'AGENDA',bio:'SOBRE O PACHA'})[view] || 'INÍCIO';
  $('sidebar').classList.remove('open'); window.scrollTo({top:0,behavior:'smooth'});
}

async function getSignedUrl(track, download = false) {
  const { data, error } = await state.supabase.storage.from(BUCKET).createSignedUrl(track.storage_path, 300, download ? { download: `${track.title}.mp3` } : undefined);
  if (error) throw error; return data.signedUrl;
}
function updatePlayerArtwork(track) {
  const artwork = $('playerArtwork');
  const playlist = state.playlists.find(p => p.id === track.playlist_id);
  const cover = playlist?.cover_data || '';
  const hasCover = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(cover);
  const img = document.createElement('img');
  img.alt = hasCover ? `Capa de ${playlist.name}` : 'Logo PACHA';
  Object.assign(img.style, {width:'100%', height:'100%', objectFit:hasCover?'cover':'contain', display:'block', minWidth:'0', minHeight:'0'});
  img.addEventListener('error', () => {
    if (hasCover && !img.dataset.fallback) { img.dataset.fallback = '1'; img.style.objectFit = 'contain'; img.alt = 'Logo PACHA'; img.src = './pacha-logo.png'; }
    else if (artwork.contains(img)) artwork.textContent = 'P.';
  });
  artwork.style.overflow = 'hidden';
  artwork.replaceChildren(img);
  img.src = hasCover ? cover : './pacha-logo.png';
}
async function playTrack(tracks, index, container) {
  state.queue = tracks; state.queueIndex = index; const track = tracks[index];
  try {
    const url = await getSignedUrl(track); audio.src = url; await audio.play(); state.currentTrack = track; syncDownloadButton();
    $('playerTitle').textContent = track.title; $('playerArtist').textContent = track.artist || 'PACHA'; $('playButton').textContent = 'Ⅱ'; updatePlayerArtwork(track);
  } catch (error) { notify(`Não foi possível reproduzir: ${error.message}`); }
}
async function playQueueIndex(index) { if (index < 0 || index >= state.queue.length) return; await playTrack(state.queue,index); }
async function togglePlayback() { if (!audio.src) { if (state.tracks.length) await playTrack(state.tracks,0); return; } if (audio.paused) { await audio.play(); $('playButton').textContent='Ⅱ'; } else { audio.pause(); $('playButton').textContent='▶'; } }
async function downloadTrack(track) { try { const {data,error}=await state.supabase.rpc("can_download_album",{album:track.playlist_id}); if(error || data !== true) throw new Error("Download não autorizado."); const url = await getSignedUrl(track,true); const a = document.createElement('a'); a.href=url; a.rel='noopener'; a.click(); } catch(error) { notify(`Falha no download: ${error.message}`); } }
async function downloadCurrent() { if (state.currentTrack) await downloadTrack(state.currentTrack); else notify('Escolha uma música primeiro.'); }
audio.addEventListener('timeupdate',()=>{ $('currentTime').textContent=formatTime(audio.currentTime); $('totalTime').textContent=formatTime(audio.duration); $('seekBar').value=audio.duration ? audio.currentTime/audio.duration*100 : 0; });
audio.addEventListener('ended',()=>playQueueIndex(state.queueIndex+1));
audio.addEventListener('play',()=>$('playButton').textContent='Ⅱ'); audio.addEventListener('pause',()=>$('playButton').textContent='▶');

async function createPlaylist(event) {
  event.preventDefault(); setMessage('playlistFormMessage','Criando...');
  const payload = { name:$('playlistName').value.trim(), description:$('playlistDescription').value.trim(), category:$('playlistCategory').value, created_by:state.user.id, access_level:'private' };
  const { error } = await state.supabase.from('playlists').insert(payload);
  if (error) { setMessage('playlistFormMessage',error.message); return; }
  $('playlistForm').reset(); setMessage('playlistFormMessage','Playlist criada com sucesso.',true); await refreshData(); notify('Playlist criada.');
}
function renderUploadPlaylistOptions() { const select = $('uploadPlaylist'); const previous = select.value; select.innerHTML = '<option value="">Selecione uma playlist</option>' + state.playlists.map(p=>`<option value="${p.id}">${safeText(p.name)}</option>`).join(''); if (state.playlists.some(p => p.id === previous)) select.value = previous; }
async function uploadTrack(event) {
  event.preventDefault(); const file = $('audioFile').files[0];
  if (!file) return setMessage('uploadMessage','Escolha um arquivo de áudio.');
  if (!file.type.startsWith('audio/') && !file.name.toLowerCase().endsWith('.mp3')) return setMessage('uploadMessage','Envie um arquivo de áudio/MP3.');
  if (file.size > 50*1024*1024) return setMessage('uploadMessage','O arquivo ultrapassa o limite de 50 MB do plano gratuito.');
  const playlistId = $('uploadPlaylist').value; if (!playlistId) return setMessage('uploadMessage','Selecione uma playlist.');
  const title = $('trackTitle').value.trim(); const artist = $('trackArtist').value.trim() || 'PACHA';
  const safeName = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9._-]/g,'_');
  const path = `tracks/${crypto.randomUUID()}/${safeName}`;
  $('uploadProgress').classList.remove('hidden'); $('uploadProgressBar').style.width='15%'; $('uploadProgressText').textContent='Enviando arquivo...'; setMessage('uploadMessage','');
  const { error: uploadError } = await state.supabase.storage.from(BUCKET).upload(path,file,{contentType:file.type || 'audio/mpeg',upsert:false});
  if (uploadError) { $('uploadProgress').classList.add('hidden'); return setMessage('uploadMessage',uploadError.message); }
  $('uploadProgressBar').style.width='80%'; $('uploadProgressText').textContent='Salvando informações...';
  const { error: dbError } = await state.supabase.from('tracks').insert({playlist_id:playlistId,title,artist,storage_path:path,file_size:file.size,created_by:state.user.id});
  if (dbError) { await state.supabase.storage.from(BUCKET).remove([path]); $('uploadProgress').classList.add('hidden'); return setMessage('uploadMessage',dbError.message); }
  $('uploadProgressBar').style.width='100%'; $('uploadProgressText').textContent='Concluído!'; $('uploadForm').reset(); $('fileName').textContent='Nenhum arquivo selecionado'; setMessage('uploadMessage','Música adicionada à biblioteca.',true); await refreshData(); notify('Upload concluído.'); setTimeout(()=>$('uploadProgress').classList.add('hidden'),1800);
}
function renderAdminTracks() {
  $('adminTrackList').innerHTML = state.tracks.length ? state.tracks.map(t=>`<div class="admin-track-item"><div><strong>${safeText(t.title)}</strong><small>${safeText(state.playlists.find(p=>p.id===t.playlist_id)?.name || 'Playlist removida')} · ${safeText(t.artist||'PACHA')} · Ordem: ${t.sort_order ?? 'automática'}</small></div><div class="admin-actions"><button class="small-action" data-edit-track="${t.id}">Editar</button><button class="small-action danger" data-delete-track="${t.id}">Excluir</button></div></div>`).join('') : '<p class="muted">Nenhuma faixa cadastrada.</p>';
  $('adminTrackList').querySelectorAll('[data-delete-track]').forEach(b=>b.addEventListener('click',()=>deleteTrack(b.dataset.deleteTrack)));
  $('adminTrackList').querySelectorAll('[data-edit-track]').forEach(b=>b.addEventListener('click',()=>editTrack(b.dataset.editTrack)));
}
async function deleteTrack(id) {
  const track=state.tracks.find(t=>t.id===id); if(!track || !confirm(`Excluir “${track.title}”? Esta ação não pode ser desfeita.`)) return;
  const {error:storageError}=await state.supabase.storage.from(BUCKET).remove([track.storage_path]); if(storageError) return notify(storageError.message);
  const {error}=await state.supabase.from('tracks').delete().eq('id',id); if(error) return notify(error.message); await refreshData(); notify('Faixa excluída.');
}
function orderedTracks(id) {
  return state.tracks.filter(t=>t.playlist_id===id).sort((a,b)=>(a.sort_order ?? Infinity)-(b.sort_order ?? Infinity) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}
function renderAdminPlaylists() {
  const el=$('adminPlaylistList'); el.innerHTML=state.playlists.map(p=>`<div class="admin-track-item"><div><strong>${safeText(p.name)}</strong><small>${safeText(p.category)} · ${accessName(p.access_level)} · ${orderedTracks(p.id).length} faixas</small></div><div class="admin-actions"><button class="small-action" data-edit="${p.id}">Editar</button><button class="small-action danger" data-remove="${p.id}">Excluir</button></div></div>`).join('') || '<p class="muted">Nenhuma playlist.</p>';
  el.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openEdit('playlist',b.dataset.edit));
  el.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>deletePlaylist(b.dataset.remove,b));
}
async function deletePlaylist(id,button) {
  if(!isAdmin()) return;
  const p=state.playlists.find(p=>p.id===id); if(!p) return;
  if(orderedTracks(id).length) return notify('Mova ou exclua as faixas antes de excluir a playlist.');
  if(!confirm(`Excluir a playlist “${p.name}”?`)) return;
  button.disabled=true;
  try { const {data,error}=await state.supabase.from('playlists').delete().eq('id',id).select('id'); if(error) throw error; if(!data.length) throw new Error('Exclusão não autorizada ou playlist inexistente.'); await refreshData(); notify('Playlist excluída.'); } catch(e){notify(e.message);} finally {button.disabled=false;}
}
let editing=null;
function editTrack(id){openEdit('track',id);}
function openEdit(kind,id){
  if(!isAdmin()) return; const p=(kind==='playlist'?state.playlists:state.tracks).find(x=>x.id===id); if(!p)return;
  editing={kind,id}; const playlist=kind==='playlist'; $('editForm').reset(); $('editHeading').textContent=playlist?'Editar playlist':'Editar música'; $('editName').value=playlist?p.name:p.title; $('editName').maxLength=playlist?70:100;
  for(const k of ['Description','Category','Cover']) $('edit'+k+'Label').classList.toggle('hidden',!playlist);
  $('removeCoverLabel').classList.toggle('hidden',!playlist);
  for(const k of ['Artist','Playlist','Order']) $('edit'+k+'Label').classList.toggle('hidden',playlist);
  $('editCategory').innerHTML=$('playlistCategory').innerHTML; $('editCategory').value=p.category||'Outros'; $('editDescription').value=p.description||'';
  $('editPlaylist').innerHTML=state.playlists.map(x=>`<option value="${x.id}">${safeText(x.name)}</option>`).join(''); $('editPlaylist').value=p.playlist_id||''; $('editArtist').value=p.artist||''; $('editOrder').value=p.sort_order??''; setMessage('editMessage',''); $('albumAccess').classList.toggle('hidden',!playlist); $('downloadAccess').classList.toggle('hidden',!playlist); if(playlist) { accessEditor('albumAccess',p); accessEditor('downloadAccess',{access_level:p.download_level||'private',allowed_users:p.download_users||[]}); } $('editDialog').showModal();
}
async function coverData(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024) throw new Error('Escolha JPG, PNG ou WebP de até 10 MB.');
  const img=await createImageBitmap(file); const c=document.createElement('canvas'); c.width=c.height=320; const side=Math.min(img.width,img.height); c.getContext('2d').drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,320,320); img.close(); return c.toDataURL('image/jpeg',.75);
}
async function saveEdit(e){
  e.preventDefault(); if(!editing||!isAdmin())return; const {kind,id}=editing; const name=$('editName').value.trim(); if(!name)return setMessage('editMessage','Informe um nome.'); $('saveEdit').disabled=true; $('cancelEdit').disabled=true;
  try {let payload; if(kind==='playlist'){payload={name,description:$('editDescription').value.trim(),category:$('editCategory').value,...readAccess('albumAccess'),download_level:readAccess('downloadAccess').access_level,download_users:readAccess('downloadAccess').allowed_users}; const file=$('editCover').files[0]; if(file)payload.cover_data=await coverData(file); else if($('removeCover').checked)payload.cover_data=null;} else {payload={title:name,artist:$('editArtist').value.trim()||'PACHA',playlist_id:$('editPlaylist').value,sort_order:$('editOrder').value===''?null:Number($('editOrder').value)};}
  const {data,error}=await state.supabase.from(kind==='playlist'?'playlists':'tracks').update(payload).eq('id',id).select('id'); if(error)throw error; if(!data.length)throw new Error('Alteração não autorizada.'); $('editDialog').close(); await refreshData(); notify('Alterações salvas.');} catch(err){setMessage('editMessage',err.message);} finally{$('saveEdit').disabled=false;$('cancelEdit').disabled=false;}
}
function switchAdminTab(tab) {
  $('adminBioPanel').classList.toggle('hidden',tab!=='bio'); if(tab==='bio') loadBioEditor();
  document.querySelectorAll('.admin-tab').forEach(b=>b.classList.toggle('active',b.dataset.adminTab===tab));
  $('adminEventsPanel').classList.toggle('hidden',tab!=='events'); if(tab==='events') { loadEvents(); if(!eventEditing) resetEvent(); } $('adminUploadPanel').classList.toggle('hidden',tab!=='upload'); $('adminMembersPanel').classList.toggle('hidden',tab!=='members');
}
async function loadMembers() {
  const {data,error}=await state.supabase.from('profiles').select('*').order('created_at',{ascending:false});
  if(error) { $('membersList').innerHTML='<p class="muted">Não foi possível carregar integrantes.</p>'; return; }
  state.members=data; const pending=data.filter(p=>p.status==='pending').length; $('pendingCount').textContent=pending;
  $('membersList').innerHTML=data.length?data.map(p=>`<div class="member-item"><div><strong>${safeText(p.display_name||p.email)}</strong><small>${safeText(p.email)} · ${safeText(p.role)} · ${safeText(p.status)}</small></div><div class="admin-actions">${p.role==='admin'?'':p.status!=='approved'?`<button class="small-action approve" data-member-action="approve" data-member-id="${p.id}">Aprovar</button>`:''}${p.role!=='admin'?`<button class="small-action danger" data-member-action="${p.status==='blocked'?'approve':'block'}" data-member-id="${p.id}">${p.status==='blocked'?'Liberar':'Bloquear'}</button>`:''}</div></div>`).join(''):'<p class="muted">Nenhum integrante cadastrado.</p>';
  $('membersList').querySelectorAll('[data-member-action]').forEach(b=>b.addEventListener('click',()=>changeMemberStatus(b.dataset.memberId,b.dataset.memberAction)));
}
async function changeMemberStatus(id,action) {
  const status=action==='approve'?'approved':'blocked'; const {error}=await state.supabase.from('profiles').update({status}).eq('id',id);
  if(error) notify(error.message); else {await loadMembers();notify(status==='approved'?'Integrante aprovado.':'Acesso bloqueado.');}
}

$('eventForm').addEventListener('submit',saveEvent); $('eventReset').onclick=resetEvent;


function accessName(v){return ({general:'Geral',restricted:'Restrito',private:'Privado'})[v]||'Geral';}
function accessEditor(id,item={}){
 const el=$(id); el.innerHTML=`<label>${id==='downloadAccess'?'Permissão de download':'Permissão de reprodução / acesso'}<select><option value="general">Geral — integrantes aprovados</option><option value="restricted">Restrito — selecionados</option><option value="private">Privado — administrador</option></select></label><div class="access-members"></div>`;
 const select=el.querySelector('select'), list=el.querySelector('.access-members'); select.value=item.access_level||'general';
 const chosen=new Set(item.allowed_users||[]);
 const draw=members=>{list.innerHTML=members.filter(m=>m.role!=='admin'&&(m.status==='approved'||chosen.has(m.id))).map(m=>`<label><span><input type="checkbox" value="${m.id}" ${chosen.has(m.id)?'checked':''}> ${safeText(m.display_name||m.email)} (${safeText(m.status)})</span></label>`).join('')||'<p>Nenhum integrante aprovado.</p>';};
 draw(state.members||[]); if(!state.members) state.supabase.from('profiles').select('*').then(({data,error})=>{if(!error&&el.contains(select))draw(data||[]);});
 select.onchange=()=>list.classList.toggle('hidden',select.value!=='restricted'); select.onchange();
}
function readAccess(id){const el=$(id);return {access_level:el.querySelector('select').value,allowed_users:[...el.querySelectorAll('input:checked')].map(x=>x.value)};}
let eventEditing=null;
const eventFields={Title:'title',Venue:'venue',Arrival:'arrival',Soundcheck:'soundcheck',Duration:'duration',Description:'description',Links:'links',Status:'status'};
function resetEvent(){eventEditing=null;$('eventForm').reset();$('eventPlaylist').innerHTML='<option value="">Sem repertório</option>'+state.playlists.map(p=>`<option value="${p.id}">${safeText(p.name)}</option>`).join('');accessEditor('eventAccess');$('eventMessage').textContent='';}
function editEvent(e){resetEvent();eventEditing=e.id;for(const [k,v] of Object.entries(eventFields))$('event'+k).value=e[v]||'';$('eventDate').value=new Date(new Date(e.starts_at).getTime()-10800000).toISOString().slice(0,16);$('eventPlaylist').value=e.playlist_id||'';accessEditor('eventAccess',e);$('eventForm').scrollIntoView();}
async function saveEvent(ev){ev.preventDefault();if(!isAdmin())return;const btn=ev.submitter; if(btn)btn.disabled=true;try{const payload={...readAccess('eventAccess'),starts_at:new Date($('eventDate').value+'-03:00').toISOString(),playlist_id:$('eventPlaylist').value||null};for(const [k,v] of Object.entries(eventFields))payload[v]=$('event'+k).value.trim();const file=$('eventFlyer').files[0];if(file)payload.flyer=await coverData(file);else if($('eventRemoveFlyer').checked)payload.flyer=null;const q=state.supabase.from('events');const {error}=await(eventEditing?q.update(payload).eq('id',eventEditing):q.insert(payload));if(error)throw error;resetEvent();await loadEvents();notify('Evento salvo.');}catch(e){$('eventMessage').textContent=e.message;}finally{if(btn)btn.disabled=false;}}
async function loadEvents(){if(!state.user)return;const {data,error}=await state.supabase.from('events').select('*').order('starts_at');if(error){$('upcomingEvents').textContent='Não foi possível carregar a agenda: '+error.message;return;}const events=data||[];const status={pending:'Aguardando confirmação',confirmed:'Confirmado',cancelled:'Cancelado',done:'Realizado'};function card(e){const p=state.playlists.find(p=>p.id===e.playlist_id);const links=(e.links||'').split(/\n/).map(x=>x.trim()).filter(x=>/^https:\/\//i.test(x));return `<article class="admin-card event-card">${/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(e.flyer||'')?`<img class="event-flyer" src="${e.flyer}" alt="Flyer">`:''}<p class="eyebrow">${safeText(status[e.status])}</p><h3>${safeText(e.title)}</h3><p>${safeText(new Date(e.starts_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}))} · Brasília</p>${[['Local',e.venue],['Chegada',e.arrival],['Passagem de som',e.soundcheck],['Duração',e.duration],['Informações',e.description]].filter(x=>x[1]).map(x=>`<p><strong>${x[0]}:</strong> ${safeText(x[1])}</p>`).join('')}${links.map(x=>`<p><a href="${safeText(x)}" target="_blank" rel="noopener noreferrer">${safeText(x)}</a></p>`).join('')}${p?`<button class="small-action" data-event-playlist="${p.id}">Abrir repertório</button>`:''}</article>`;}
 const past=e=>new Date(e.starts_at)<new Date()||['done','cancelled'].includes(e.status);$('upcomingEvents').innerHTML=events.filter(e=>!past(e)).map(card).join('')||'<p class="muted">Nenhuma apresentação prevista.</p>';$('pastEvents').innerHTML=events.filter(past).reverse().map(card).join('')||'<p class="muted">Nenhum evento anterior.</p>';document.querySelectorAll('[data-event-playlist]').forEach(b=>b.onclick=()=>openPlaylist(b.dataset.eventPlaylist));if(isAdmin()){$('adminEvents').innerHTML=events.map(e=>`<div class="admin-track-item"><div><strong>${safeText(e.title)}</strong><small>${safeText(status[e.status])} · ${accessName(e.access_level)}</small></div><div class="admin-actions"><button class="small-action" data-event-edit="${e.id}">Editar</button><button class="small-action danger" data-event-delete="${e.id}">Excluir</button></div></div>`).join('');$('adminEvents').querySelectorAll('[data-event-edit]').forEach(b=>b.onclick=()=>editEvent(events.find(e=>e.id===b.dataset.eventEdit)));$('adminEvents').querySelectorAll('[data-event-delete]').forEach(b=>b.onclick=async()=>{if(!confirm('Excluir apresentação?'))return;const {error}=await state.supabase.from('events').delete().eq('id',b.dataset.eventDelete);if(error)notify(error.message);else{resetEvent();loadEvents();}});}}

let bioDraft=null;
const bioKeys=['headline','bio','awards','timeline','projects','links'];
async function loadBioEditor(){if(!isAdmin())return;bioDraft=null;const {data,error}=await state.supabase.from('artist_bio').select('content').eq('id',1).maybeSingle();if(error){$('bioMessage').textContent=error.message;return;}bioDraft={...defaultBio,...data?.content};for(const k of bioKeys)$('bio_'+k).value=bioDraft[k]||'';$('bioMessage').textContent='';}
$('bioForm').addEventListener('submit',async e=>{e.preventDefault();if(!isAdmin()||!bioDraft)return;const btn=e.submitter;btn.disabled=true;try{const content={...bioDraft};for(const k of bioKeys)content[k]=$('bio_'+k).value.trim();if($('bioClearPhoto').checked)content.photo='';if($('bioPhoto').files[0])content.photo=await coverData($('bioPhoto').files[0]);content.gallery=$('bioClearGallery').checked?[]:[...(content.gallery||[])];for(const f of $('bioGallery').files)content.gallery.push(await coverData(f));if(content.gallery.length>12)throw new Error('Máximo de 12 fotos na galeria.');const {error}=await state.supabase.from('artist_bio').upsert({id:1,content});if(error)throw error;bioDraft=content;for(const k of ['bioPhoto','bioGallery'])$(k).value='';for(const k of ['bioClearPhoto','bioClearGallery'])$(k).checked=false;$('bioMessage').textContent='Biografia publicada.';}catch(err){$('bioMessage').textContent=err.message;}finally{btn.disabled=false;}});
init().catch(error=>{console.error(error);$('loginError').textContent='Erro ao iniciar o site. Confira as configurações.';});

const validBioImage=x=>typeof x==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(x);
function renderHubBio(b){for(const k of ['headline','bio'])$(k).textContent=b[k]||'';$('portrait').src=validBioImage(b.photo)?b.photo:'pacha-banner.webp';for(const k of ['awards','timeline','projects','links']){$(k).replaceChildren();for(const line of String(b[k]||'').split('\n').filter(x=>x.trim())){const el=document.createElement(k==='awards'?'div':'li');const [name,url]=line.split('|').map(x=>x.trim());if(['projects','links'].includes(k)&&url&&/^https:\/\//i.test(url)){const a=document.createElement('a');a.href=url;a.textContent=name;a.target='_blank';a.rel='noopener noreferrer';el.append(a);}else el.textContent=line;$(k).append(el);}}for(const k of ['awards','timeline','projects','links']) $(k).closest('.bio-section').classList.toggle('hidden',!$(k).children.length); $('bio').closest('.bio-section').classList.toggle('hidden',!$('bio').textContent.trim()); $('headline').classList.toggle('hidden',!$('headline').textContent.trim()); $('linksSection').hidden=!$('links').children.length;$('gallery').replaceChildren();for(const src of (Array.isArray(b.gallery)?b.gallery:[]).filter(validBioImage)){const img=document.createElement('img');img.src=src;img.alt='Foto de Pacha';img.loading='lazy';$('gallery').append(img);}$('gallerySection').hidden=!$('gallery').children.length; $('gallerySection').classList.toggle('hidden',!$('gallery').children.length);}
async function loadHubBio(){renderHubBio(defaultBio);try{const {data,error}=await state.supabase.from("artist_bio").select("content").eq("id",1).maybeSingle();if(error)throw error;if(data?.content)renderHubBio({...defaultBio,...data.content});}catch(e){console.warn("Biografia padrão",e);}}
