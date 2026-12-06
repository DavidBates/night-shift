import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function modelsAssetsPlugin(): Plugin {
  const modelsDir = path.resolve(__dirname, 'models');
  return {
    name: 'models-assets-plugin',
    configureServer(server) {
      server.middlewares.use('/models', (req, res, next) => {
        const reqPath = (req.url || '/').split('?')[0];
        const safeRel = path.normalize(decodeURIComponent(reqPath)).replace(/^(\.\.[/\\])+/, '');
        const filePath = path.join(modelsDir, safeRel);
        if (!filePath.startsWith(modelsDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          return next();
        }
        if (filePath.endsWith('.glb')) {
          res.setHeader('Content-Type', 'model/gltf-binary');
        } else if (filePath.endsWith('.gltf')) {
          res.setHeader('Content-Type', 'model/gltf+json');
        }
        fs.createReadStream(filePath).pipe(res);
      });
    },
    closeBundle() {
      const distModels = path.resolve(__dirname, 'dist', 'models');
      if (fs.existsSync(modelsDir)) {
        fs.cpSync(modelsDir, distModels, { recursive: true });
      }
    },
  };
}

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [react(), modelsAssetsPlugin()],
      define: {
        'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY)
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
