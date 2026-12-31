<script lang="ts">
  import { lang, t } from '$lib/i18n';
  import { APP_VERSION } from '$lib/version';
  let username = $state('');
  let password = $state('');
  let error = $state('');
  let loading = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = '';
    loading = true;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      if (!res.ok) { const j = await res.json().catch(() => ({})); error = j.error || 'Error'; return; }
      location.href = '/';
    } finally { loading = false; }
  }
</script>

<div class="login-wrap">
  <form class="card" onsubmit={submit}>
    <h1>🎬 {t('appName', $lang)}</h1>
    <label>{t('username', $lang)}<input bind:value={username} required autocomplete="username" /></label>
    <label>{t('password', $lang)}<input type="password" bind:value={password} required autocomplete="current-password" /></label>
    {#if error}<p class="error">{error}</p>{/if}
    <button class="btn" disabled={loading}>{t('login', $lang)}</button>
  </form>
  <span class="version" title="Versión de la aplicación">v{APP_VERSION}</span>
</div>

<style>
  .login-wrap { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; min-height: 70vh; }
  form { width: 340px; display: grid; gap: 14px; }
  label { display: grid; gap: 5px; }
  .version { font-size: 11px; color: #64748b; background: #1e2535; border: 1px solid #334155; border-radius: 99px; padding: 2px 10px; }
</style>
