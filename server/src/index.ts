import { resolveConfig } from './config.js';
import { createStudioServer } from './app.js';

const config = resolveConfig();
const studio = createStudioServer(config);

studio.server.listen(config.port, config.host, () => {
  console.log(
    `[ffmpeg-studio/server] listening on http://${config.host}:${config.port} (rootDir=${config.rootDir})`,
  );
  if (config.staticDir) {
    console.log(`[ffmpeg-studio/server] serving static UI from ${config.staticDir}`);
  }
});

const shutdown = async () => {
  console.log('[ffmpeg-studio/server] shutting down...');
  await studio.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
