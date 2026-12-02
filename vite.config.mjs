import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import quoteHandler from './api/quote.js';

export default defineConfig({
  plugins: [{
    name: 'supplynaira-local-quotes',
    generateBundle() {
      for (const file of ['receipts.json','agent/registration.json','logo-dark.png','logo-light.png']) {
        this.emitFile({type:'asset',fileName:file,source:readFileSync(new URL(file,import.meta.url))});
      }
    },
    configureServer(server) {
      server.middlewares.use('/api/quote', async (req, res) => {
        const params = new URL(req.url, 'http://localhost').searchParams;
        req.query = Object.fromEntries([...new Set(params.keys())].map(key => [key, params.getAll(key).length === 1 ? params.get(key) : params.getAll(key)]));
        res.status = code => { res.statusCode = code; return res; };
        res.json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); return res; };
        await quoteHandler(req, res);
      });
    },
  }],
});
