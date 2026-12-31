import { Op } from 'sequelize';
import { getModels } from './db';
import { enqueueExport } from './exportQueue';
import { enqueueProxy } from './proxyQueue';

/** Re-hidrata las colas de exportación y proxies al arrancar.
 *
 *  Las colas son en memoria (para no saturar el equipo), pero el ESTADO vive en la BD
 *  (`Export.status`, `Media.proxyStatus`). Si el servidor se reinicia con trabajos pendiente
 *  (`queued`) o a medio lanzar (`running`), aquí se reencolan: los `running` se vuelven
 *  `queued` (el proceso que los renderizaba murió) y se vuelven a encolar. Así ningún trabajo
 *  queda colgado para siempre tras un reinicio. Se ejecuta una sola vez (guardado por flag). */
let resumed = false;

export async function resumeQueues(): Promise<void> {
  if (resumed) return;
  resumed = true;
  try {
    const { Export, Media } = getModels();

    // Exportaciones pendientes o interrumpidas → reencolar
    const pendingExports = await Export.findAll({ where: { status: { [Op.in]: ['queued', 'running'] } } });
    for (const e of pendingExports) {
      if (e.status === 'running') await e.update({ status: 'queued', progress: 0, error: null });
      enqueueExport(e.id);
    }

    // Proxies pendientes o interrumpidos → reencolar (force: ya se había decidido que requerían proxy)
    const pendingProxies = await Media.findAll({ where: { proxyStatus: { [Op.in]: ['queued', 'running'] } }, attributes: ['id'] });
    for (const m of pendingProxies) {
      await Media.update({ proxyStatus: 'queued' }, { where: { id: m.id } });
      enqueueProxy(m.id, true);
    }

    if (pendingExports.length || pendingProxies.length) {
      console.log(`[resume] reencoladas ${pendingExports.length} exportación/es y ${pendingProxies.length} proxy/proxies tras el arranque`);
    }
  } catch (err) {
    console.warn('[resume] error reencolando trabajos', err);
  }
}