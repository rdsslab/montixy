<script lang="ts">
  import { lang, t } from '$lib/i18n';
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
</div>

<style>
  .login-wrap { display: flex; justify-content: center; align-items: center; min-height: 70vh; }
  form { width: 340px; display: grid; gap: 14px; }
  label { display: grid; gap: 5px; }
</style>
