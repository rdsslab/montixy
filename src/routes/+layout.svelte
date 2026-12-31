<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import { lang, t, initLang } from '$lib/i18n';
  import type { Snippet } from 'svelte';

  let { children, data }: { children: Snippet; data: { user?: { username: string; role: string } | null } } = $props();
  let offline = $state(false);

  onMount(() => {
    initLang();
    offline = !navigator.onLine;
    const on = () => (offline = false);
    const off = () => (offline = true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    if ('serviceWorker' in navigator) {
      // ¿Ya había un SW controlando? (si es así, un controllerchange = actualización)
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
        // Forzar comprobación de actualización en red (ignora la caché HTTP del script).
        reg.update().catch(() => {});
        // Cuando un service worker nuevo toma el control, recargar una vez para que la
        // página use la versión nueva (evita quedarse con un SW viejo "pegado").
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (hadController) window.location.reload();
        });
      }).catch(() => {});
    }
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  });

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    // Purga la caché del service worker: evita que queden contenidos autenticados
    // (HTML de '/' o datos de /api/projects) servidos tras cerrar sesión.
    if (typeof caches !== 'undefined') {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch { /* sin caché */ }
    }
    location.href = '/login';
  }
</script>

<svelte:head>
  <title>{t('appName', $lang)}</title>
  <link rel="manifest" href="/manifest.webmanifest" />
  <meta name="theme-color" content="#0d0f14" />
</svelte:head>

{#if offline}
  <div class="offline-banner">⚠ {t('offline', $lang)} — {t('projects', $lang)} / {t('metadata', $lang)} (caché)</div>
{/if}

<header>
  <a class="brand" href="/">🎬 {t('appName', $lang)}</a>
  <nav>
    <a href="/">{t('projects', $lang)}</a>
    {#if data?.user?.role === 'superadmin'}
      <a href="/settings">{t('users', $lang)} / {t('services', $lang)}</a>
    {/if}
  </nav>
  <div class="right">
    <select bind:value={$lang} aria-label={t('language', $lang)} onchange={() => initLang()}>
      <option value="es">ES</option>
      <option value="en">EN</option>
    </select>
    {#if data?.user}
      <span class="user">{data.user.username}</span>
      <button onclick={logout}>{t('logout', $lang)}</button>
    {/if}
  </div>
</header>

<main>{@render children()}</main>

<style>
  :global(body) { margin: 0; background: #0d0f14; color: #e5e7eb; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
  header { display: flex; align-items: center; gap: 20px; padding: 10px 20px; background: #141822; border-bottom: 1px solid #273043; }
  .brand { font-weight: 700; color: #fff; text-decoration: none; font-size: 16px; }
  nav { display: flex; gap: 14px; flex: 1; }
  nav a { color: #aab4c8; text-decoration: none; font-size: 14px; }
  nav a:hover { color: #fff; }
  .right { display: flex; align-items: center; gap: 10px; }
  .user { color: #93c5fd; font-size: 13px; }
  select, button { background: #1e2535; color: #e5e7eb; border: 1px solid #334155; border-radius: 5px; padding: 5px 8px; font-size: 13px; cursor: pointer; }
  button:hover { background: #273247; }
  main { padding: 20px; max-width: 1600px; margin: 0 auto; }
  .offline-banner { background: #92400e; color: #fef3c7; text-align: center; padding: 6px; font-size: 13px; }
</style>
