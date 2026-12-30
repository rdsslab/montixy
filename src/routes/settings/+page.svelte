<script lang="ts">
  import { onMount } from 'svelte';
  import { lang, t } from '$lib/i18n';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const isAdmin = $derived(data.user?.role === 'superadmin');

  interface User { id: string; username: string; role: string; createdAt?: string }
  interface Token { id: string; name: string; createdAt?: string; lastUsedAt?: string; revokedAt?: string }
  interface Svc { key: 'whisper' | 'tts' | 'musicgen'; name: string; description: string; url: string; enabled: boolean; source: string; options: Record<string, unknown> }
  let users = $state<User[]>([]);
  let tokens = $state<Token[]>([]);
  let services = $state<Record<string, Svc>>({});
  let newUser = $state({ username: '', password: '' });
  let newTokenName = $state('');
  let freshToken = $state('');
  let copied = $state(false);
  let msg = $state('');
  let err = $state('');
  let tokenErr = $state('');
  let userErr = $state('');

  async function load() {
    const r = await fetch('/api/services');
    if (r.ok) services = await r.json();
    if (isAdmin) {
      const [u, tk] = await Promise.all([fetch('/api/users'), fetch('/api/tokens')]);
      if (u.ok) users = await u.json();
      if (tk.ok) tokens = await tk.json();
    }
  }
  onMount(load);

  async function addUser() {
    err = ''; userErr = '';
    if (!newUser.username.trim() || !newUser.password) { userErr = 'Usuario y contraseña son obligatorios'; return; }
    const r = await fetch('/api/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(newUser) });
    if (r.ok) { newUser = { username: '', password: '' }; msg = 'Usuario creado'; await load(); }
    else { userErr = (await r.json().catch(() => ({}))).error || 'Error'; err = userErr; }
  }

  async function addToken() {
    err = ''; tokenErr = '';
    if (!newTokenName.trim()) { tokenErr = 'Escribe un nombre para el token antes de crearlo'; return; }
    const r = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: newTokenName.trim() }) });
    if (r.ok) { const d = await r.json(); freshToken = d.token; newTokenName = ''; await load(); }
    else { tokenErr = (await r.json().catch(() => ({}))).error || 'Error'; err = tokenErr; }
  }

  async function copyFreshToken() {
    try { await navigator.clipboard.writeText(freshToken); copied = true; setTimeout(() => (copied = false), 1500); }
    catch { err = 'No se pudo copiar al portapapeles'; }
  }

  async function revokeToken(id: string) {
    await fetch(`/api/tokens/${id}`, { method: 'DELETE' });
    await load();
  }

  async function removeUser(id: string) {
    if (!confirm('¿Eliminar usuario?')) return;
    const r = await fetch(`/api/users/${id}`, { method: 'DELETE' });
    if (r.ok) await load(); else err = (await r.json().catch(() => ({}))).error || 'Error';
  }

  async function saveServices() {
    err = '';
    const r = await fetch('/api/services', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(services) });
    if (r.ok) { services = await r.json(); msg = 'Servicios actualizados (los cambios MCP aplican en la siguiente petición)'; }
    else err = (await r.json().catch(() => ({}))).error || 'Error';
  }
</script>

<svelte:head><title>{t('services', $lang)} · {t('appName', $lang)}</title></svelte:head>

<h1>⚙ {t('services', $lang)} {isAdmin ? `· ${t('users', $lang)} · ${t('tokens', $lang)}` : ''}</h1>
{#if msg}<p class="ok">{msg}</p>{/if}
{#if err}<p class="error">{err}</p>{/if}

<div class="grid two">
  <div class="card">
    <h2>🤖 {t('services', $lang)}</h2>
    <p class="muted">Solo se activan si configuras su URL en Ajustes o en <code>.env</code> (<code>WHISPER_URL</code>, <code>TTS_URL</code>, <code>MUSICGEN_URL</code>). Los valores guardados aquí sobrescriben <code>.env</code>. Cuando están desactivados no aparecen en la UI ni entre las herramientas MCP.</p>
    {#each Object.values(services) as s (s.key)}
      <div class="svc">
        <strong>{s.name}</strong>
        <p class="muted">{s.description}</p>
        <label>URL <input placeholder="http://127.0.0.1:puerto" bind:value={services[s.key].url} /></label>
        <label class="row" style="gap:6px">
          <input type="checkbox" bind:checked={services[s.key].enabled} />
          {t('active', $lang)}
          <span class="muted">({s.source === 'db' ? 'BD' : s.source === 'env' ? '.env' : 'sin configurar'})</span>
        </label>
        {#if s.key === 'whisper'}
          <div class="opts">
            <label>Modelo <select bind:value={services[s.key].options.model}>
              <option value="">(por defecto: base)</option><option value="tiny">tiny</option><option value="base">base</option><option value="small">small</option><option value="medium">medium</option>
            </select></label>
            <label>Idioma <select bind:value={services[s.key].options.language}>
              <option value="">(auto)</option><option value="es">es</option><option value="en">en</option><option value="fr">fr</option><option value="pt">pt</option>
            </select></label>
            <label>API key (si X-API-Key) <input type="password" bind:value={services[s.key].options.apiKey} /></label>
          </div>
        {:else if s.key === 'tts'}
          <div class="opts">
            <label>Voz <select bind:value={services[s.key].options.voice}>
              <option value="">M1 (por defecto)</option>
              <option value="M1">M1</option><option value="M2">M2</option><option value="M3">M3</option><option value="M4">M4</option><option value="M5">M5</option>
              <option value="F1">F1</option><option value="F2">F2</option><option value="F3">F3</option><option value="F4">F4</option><option value="F5">F5</option>
            </select></label>
            <label>Idioma <input placeholder="es" bind:value={services[s.key].options.lang} /></label>
            <label>Velocidad (0.7–2.0) <input type="number" min="0.7" max="2" step="0.05" placeholder="1.0" bind:value={services[s.key].options.speed} /></label>
          </div>
        {:else}
          <div class="opts">
            <label>Modelo <select bind:value={services[s.key].options.model}>
              <option value="">sm-music (por defecto)</option><option value="sm-music">sm-music</option><option value="sm-sfx">sm-sfx</option><option value="medium">medium</option>
            </select></label>
            <label>Duración por defecto (s) <input type="number" min="1" max="120" placeholder="30" bind:value={services[s.key].options.seconds} /></label>
            <label>Decoder <select bind:value={services[s.key].options.decoder}>
              <option value="">same-s</option><option value="same-s">same-s</option><option value="same-l">same-l</option>
            </select></label>
            <label>Token Bearer (si SA3_API_TOKEN) <input type="password" bind:value={services[s.key].options.token} /></label>
            <label>Prompt negativo <input placeholder="..." bind:value={services[s.key].options.negative_prompt} /></label>
          </div>
        {/if}
      </div>
    {/each}
    <button class="btn" onclick={saveServices}>{t('save', $lang)}</button>
  </div>

  {#if isAdmin}
    <div class="grid" style="gap:14px">
      <div class="card">
        <h2>👤 {t('users', $lang)}</h2>
        <div class="row">
          <input placeholder={t('username', $lang)} bind:value={newUser.username} />
          <input type="password" placeholder={t('password', $lang)} bind:value={newUser.password} />
          <button class="btn" onclick={addUser}>{t('createUser', $lang)}</button>
        </div>
        {#if userErr}<p class="error" style="margin:6px 0 0;font-size:12px">{userErr}</p>{/if}
        <div class="list">
          {#each users as u (u.id)}
            <div class="item"><strong>{u.username}</strong> <span class="muted">{u.role}</span>
              {#if u.role !== 'superadmin'}<button class="mini danger" onclick={() => removeUser(u.id)}>{t('delete', $lang)}</button>{/if}
            </div>
          {/each}
        </div>
      </div>

      <div class="card">
        <h2>🔑 {t('tokens', $lang)} (MCP / API)</h2>
        <div class="row">
          <input placeholder="Nombre del token" bind:value={newTokenName} />
          <button class="btn" onclick={addToken}>{t('createToken', $lang)}</button>
        </div>
        {#if tokenErr}<p class="error" style="margin:6px 0 0;font-size:12px">{tokenErr}</p>{/if}
        {#if freshToken}
          <div class="fresh">
            <strong>{t('tokenWarning', $lang)}</strong>
            <code>{freshToken}</code>
            <div class="row" style="gap:8px">
              <button class="btn secondary" onclick={copyFreshToken}>{copied ? '✓ Copiado' : '📋 Copiar'}</button>
              <button class="btn secondary" onclick={() => (freshToken = '')}>Ocultar</button>
            </div>
          </div>
        {/if}
        <div class="list">
          {#each tokens as tk (tk.id)}
            <div class="item">
              <strong>{tk.name}</strong>
              <span class="muted">{tk.revokedAt ? 'Revocado' : 'Activo'}</span>
              {#if !tk.revokedAt}<button class="mini danger" onclick={() => revokeToken(tk.id)}>{t('revoke', $lang)}</button>{/if}
            </div>
          {/each}
        </div>
        <p class="muted" style="margin-top:10px">Endpoint MCP remoto: <code>{typeof location !== 'undefined' ? location.origin : ''}/mcp</code> · Authorization: Bearer &lt;token&gt;</p>
      </div>
    </div>
  {/if}
</div>

<style>
  .two { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start; }
  .svc { border-top: 1px solid #273043; margin-top: 12px; padding-top: 12px; display: flex; flex-direction: column; gap: 6px; }
  .svc label { display: grid; gap: 4px; }
  .svc input:not([type='checkbox']), .svc select { width: 100%; }
  .opts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin-top: 4px; }
  .opts label { display: grid; gap: 3px; font-size: 11px; color: #aab4c8; }
  .list { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; }
  .item { display: flex; align-items: center; gap: 10px; padding: 6px 8px; background: #10151f; border-radius: 5px; font-size: 13px; }
  .item .muted { flex: 1; }
  .mini { background: #273247; border: 1px solid #3b4760; color: #e5e7eb; border-radius: 4px; padding: 3px 7px; cursor: pointer; font-size: 11px; }
  .mini.danger:hover { background: #7f1d1d; }
  .fresh { margin-top: 12px; background: #14532d; border: 1px solid #22c55e; padding: 10px; border-radius: 6px; display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
  .fresh code { word-break: break-all; }
  .ok { color: #86efac; font-size: 13px; }
  @media (max-width: 900px) { .two { grid-template-columns: 1fr; } }
</style>
