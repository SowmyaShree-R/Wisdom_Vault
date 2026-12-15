import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({ plugins: [react()], server: {proxy: {'/api/analyze':'http://127.0.0.1:8012','/api/transcribe':'http://127.0.0.1:8011','/api':'http://127.0.0.1:8010'}} });


