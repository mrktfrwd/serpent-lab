import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'serpent-lab',
    compatibilityDate: '2026-12-02',
    workersDev: true,
    previewUrls: true,
    assets: {
      notFoundHandling: 'single-page-application',
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
  },
});
