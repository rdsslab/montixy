<script lang="ts">
  import { onMount } from 'svelte';
  import { lang, t } from '$lib/i18n';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  interface Project { id: string; name: string; title: string; description: string; duration: number; thumbnailUrl: string | null; tracks: number; subtitles: number; updatedAt: string }
  let projects = $state<Project[]>([]);
  let newName = $state('');
  let editingId = $state<string | null>(null);
  let editName = $state('');
  let loading = $state(true);
  let error = $state('');

  async function loadProjects() {
    loading = true;
    try {
      const res = await fetch('/api/projects');
      if (res.ok) projects = await res.json();
      else error = 'Error cargando proyectos';
    } catch {
      // offline: intentar caché del service worker fetch
      try { const r = await fetch('/api/projects'); if (r.ok) projects = await r.json(); } catch { /* sin caché */ }
    } finally { loading = false; }
  }

  onMount(loadProjects);

  async function createProject() {
    const res = await fetch('/api/projects', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() || 'Nuevo proyecto' })
    });
    if (res.ok) { newName = ''; const p = await res.json(); location.href = `/projects/${p.id}`; }
    else error = (await res.json().catch(() => ({}))).error || 'Error';
  }

  function startRename(p: Project) { editingId = p.id; editName = p.name; }

  async function saveRename(id: string) {
    if (!editName.trim()) return;
    const res = await fetch(`/api/projects/${id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: editName.trim() })
    });
    if (res.ok) {
      const updated = await res.json();
      projects = projects.map((p) => p.id === id ? { ...p, name: updated.name, title: updated.title } : p);
      editingId = null;
    } else error = (await res.json().catch(() => ({}))).error || 'Error';
  }

  async function remove(id: string) {
    if (!confirm('¿Eliminar proyecto?')) return;
    await fetch(`/api/projects/${id}`, { method: 'DELETE' });
    projects = projects.filter((p) => p.id !== id);
  }

  function fmt(sec: number) {
    const s = Math.round(sec || 0);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
</script>

<svelte:head><title>{t('projects', $lang)} · {t('appName', $lang)}</title></svelte:head>

<div class="row" style="justify-content:space-between;margin-bottom:16px">
  <h1>{t('projects', $lang)}</h1>
  <div class="row">
    <input placeholder={t('newProject', $lang)} bind:value={newName} onkeydown={(e) => e.key === 'Enter' && createProject()} />
    <button class="btn" onclick={createProject}>＋ {t('newProject', $lang)}</button>
  </div>
</div>
{#if error}<p class="error">{error}</p>{/if}
{#if loading}<p class="muted">…</p>{/if}

<div class="grid cards">
  {#each projects as p (p.id)}
    <div class="card project">
      <a class="thumb" href={`/projects/${p.id}`}>
        {#if p.thumbnailUrl}<img src={p.thumbnailUrl} alt={p.title || p.name} />{:else}<div class="placeholder">🎬</div>{/if}
        <span class="dur">{fmt(p.duration)}</span>
      </a>
      {#if editingId === p.id}
        <div class="row" style="margin:4px 0">
          <input bind:value={editName} onkeydown={(e) => e.key === 'Enter' && saveRename(p.id)} />
          <button class="btn" onclick={() => saveRename(p.id)}>{t('save', $lang)}</button>
          <button class="btn secondary" onclick={() => (editingId = null)}>✕</button>
        </div>
      {:else}
        <h3>{p.title || p.name}</h3>
      {/if}
      <p class="muted desc">{p.description || '—'}</p>
      <div class="muted">{p.tracks} pistas · {p.subtitles} subtítulos</div>
      <div class="row" style="margin-top:10px">
        <a class="btn" href={`/projects/${p.id}`}>{t('open', $lang)}</a>
        <button class="btn secondary" onclick={() => startRename(p)}>{t('rename', $lang)}</button>
        <button class="btn danger" onclick={() => remove(p.id)}>{t('delete', $lang)}</button>
      </div>
    </div>
  {/each}
  {#if !loading && !projects.length}
    <p class="muted">{t('newProject', $lang)}</p>
  {/if}
</div>

<style>
  .cards { grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
  .project { display: flex; flex-direction: column; }
  .thumb { position: relative; display: block; aspect-ratio: 16/9; background: #0b0e14; border-radius: 6px; overflow: hidden; margin-bottom: 10px; }
  .thumb img { width: 100%; height: 100%; object-fit: cover; }
  .placeholder { display: flex; align-items: center; justify-content: center; height: 100%; font-size: 36px; color: #334155; }
  .dur { position: absolute; right: 6px; bottom: 6px; background: rgba(0,0,0,0.75); padding: 2px 5px; border-radius: 3px; font-size: 11px; }
  .project h3 { margin: 0 0 4px; font-size: 15px; }
  .desc { margin: 0 0 8px; min-height: 18px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; }
</style>
