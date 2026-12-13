import basicSsl from '@vitejs/plugin-basic-ssl';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import { isSupabasePublicKey } from './src/lib/supabasePublicKey';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_SUPABASE_');
  for (const key of [env.VITE_SUPABASE_PUBLISHABLE_KEY, env.VITE_SUPABASE_ANON_KEY]) {
    if (key && !isSupabasePublicKey(key)) throw new Error('Frontend Supabase configuration requires a publishable or legacy anon key.');
  }
  const useHttps = process.env.HTTPS === 'true';
  return {
    plugins: [react(), tailwindcss(), ...(useHttps ? [basicSsl()] : [])],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'lucide-react',
        'motion/react',
        'clsx',
        'tailwind-merge',
        'class-variance-authority',
        '@base-ui/react/button',
        '@base-ui/react/dialog',
        '@base-ui/react/merge-props',
        '@base-ui/react/separator',
        '@base-ui/react/tabs',
        '@base-ui/react/use-render',
        'recharts',
        'xlsx',
        'papaparse',
        'jspdf',
        'jspdf-autotable',
        'jsbarcode',
        'jszip',
        'qrcode',
      ],
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('/react-dom/') || id.includes('/react/') || id.includes('/scheduler/')) {
              return 'vendor-react';
            }
            if (id.includes('/motion/') || id.includes('/framer-motion/')) {
              return 'vendor-motion';
            }
            if (id.includes('/recharts/') || id.includes('/d3-') || id.includes('/victory-vendor/')) {
              return 'vendor-charts';
            }
            if (id.includes('/xlsx/') || id.includes('/papaparse/')) {
              return 'vendor-spreadsheets';
            }
            if (id.includes('/@zxing/')) {
              return 'vendor-zxing';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
