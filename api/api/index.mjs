import server from '../../server.js';

const requestBodyLimit = 4 * 1024 * 1024;

export default {
    async fetch(request) {
        if (process.env.VERCEL === '1' && (
            !process.env.SUPABASE_URL
            || !(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)
        )) {
            return Response.json(
                { error: 'El despliegue en Vercel requiere SUPABASE_URL y SUPABASE_SECRET_KEY.' },
                { status: 503, headers: { 'Cache-Control': 'no-store' } }
            );
        }

        const url = new URL(request.url);
        const body = request.body ? Buffer.from(await request.arrayBuffer()) : null;
        if (body && body.length > requestBodyLimit) {
            return Response.json(
                { error: 'La solicitud supera el límite de 4 MB configurado para Vercel.' },
                { status: 413, headers: { 'Cache-Control': 'no-store' } }
            );
        }

        const headers = Object.fromEntries(request.headers.entries());
        const nodeRequest = {
            method: request.method,
            url: `${url.pathname}${url.search}`,
            headers,
            async *[Symbol.asyncIterator]() {
                if (body && body.length) yield body;
            }
        };
        const responseHeaders = new Headers();
        let statusCode = 200;
        let responseBody = null;
        const nodeResponse = {
            writeHead(code, responseHeadersObject = {}) {
                statusCode = code;
                Object.entries(responseHeadersObject).forEach(([name, value]) => {
                    responseHeaders.set(name, value);
                });
                return this;
            },
            setHeader(name, value) {
                responseHeaders.set(name, value);
                return this;
            },
            end(value) {
                responseBody = value === undefined ? null : Buffer.isBuffer(value)
                    ? value
                    : Buffer.from(String(value));
            }
        };

        try {
            await server.handleRequest(nodeRequest, nodeResponse);
        } catch (error) {
            console.error('Error en la función Vercel de Autopro:', error);
            return Response.json(
                { error: 'Error interno del servidor.' },
                { status: 500, headers: { 'Cache-Control': 'no-store' } }
            );
        }

        return new Response(responseBody, { status: statusCode, headers: responseHeaders });
    }
};
