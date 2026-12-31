// Versión de la app, inyectada en build desde package.json (ver vite.config.ts `define`).
// Convención semver: corrección = patch (0.1.X), función nueva = minor (0.X.0),
// cambio rompedor = major (X.0.0). Se muestra en el login y en el MCP.
declare const __APP_VERSION__: string;

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';