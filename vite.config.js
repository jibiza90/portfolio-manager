import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Lista de sitios de los que la web puede cargar cosas. Si alguien colara codigo de otro sitio,
// el navegador no lo ejecutaria. Solo se pone en la web publicada (no en la de pruebas).
const CONTENT_SECURITY_POLICY = [
    "default-src 'self'",
    "script-src 'self' https://apis.google.com https://www.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://*.googleapis.com https://*.cloudfunctions.net https://*.firebaseio.com wss://*.firebaseio.com https://www.google.com",
    "frame-src 'self' blob: https://portfolio-manager-b40b8.firebaseapp.com https://www.google.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'"
].join('; ');
const securityHeadersPlugin = () => ({
    name: 'security-meta',
    apply: 'build',
    // Justo despues del charset y antes de cualquier script.
    transformIndexHtml: (html) => {
        const charset = '<meta charset="UTF-8" />';
        if (!html.includes(charset))
            throw new Error('index.html sin <meta charset="UTF-8" />');
        return html.replace(charset, `${charset}\n    <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`);
    }
});
export default defineConfig({
    plugins: [react(), securityHeadersPlugin()],
    build: {
        rollupOptions: {
            // La demostracion /invitado es una pagina aparte: no carga el area de clientes ni la base de datos.
            input: {
                main: 'index.html',
                invitado: 'invitado/index.html'
            }
        }
    },
    server: {
        port: 5173,
        host: true
    }
});
