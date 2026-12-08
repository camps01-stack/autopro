const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
if (process.env.VERCEL !== '1') {
    try {
        process.loadEnvFile(path.join(__dirname, '.env'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
}
const { promisify } = require('node:util');
const {
    createHash,
    randomBytes,
    randomUUID,
    scrypt: scryptCallback,
    timingSafeEqual
} = require('node:crypto');
const AdmZip = require('adm-zip');
const seedData = require('./data.seed.json');

const dataDirectory = path.resolve(process.env.AUTOPRO_DATA_DIR || __dirname);
const dataFile = path.join(dataDirectory, 'data.json');
const uploadDirectory = path.join(dataDirectory, 'uploads');
const seedDataFile = path.join(__dirname, 'data.seed.json');
const supabaseUrl = process.env.SUPABASE_URL ? process.env.SUPABASE_URL.replace(/\/+$/, '') : '';
const supabaseServiceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabaseEnabled = Boolean(supabaseUrl && supabaseServiceKey);
const vercelDeployment = process.env.VERCEL === '1';
const vercelRequestLimit = 4 * 1024 * 1024;
const imageUploadLimit = vercelDeployment ? vercelRequestLimit : 5 * 1024 * 1024;
const backupImportLimit = vercelDeployment ? vercelRequestLimit : 50 * 1024 * 1024;
const port = Number(process.env.PORT) || 3000;
const scrypt = promisify(scryptCallback);
const sessions = new Map();
const sessionDurationMs = 8 * 60 * 60 * 1000;
const publicFiles = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
    ['/index.html', ['index.html', 'text/html; charset=utf-8']],
    ['/admin.html', ['admin.html', 'text/html; charset=utf-8']],
    ['/acceso.html', ['acceso.html', 'text/html; charset=utf-8']],
    ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
    ['/admin.js', ['admin.js', 'text/javascript; charset=utf-8']],
    ['/acceso.js', ['acceso.js', 'text/javascript; charset=utf-8']],
    ['/style.css', ['style.css', 'text/css; charset=utf-8']],
    ['/brand-logos/ford.png', ['brand-logos/ford.png', 'image/png']],
    ['/brand-logos/honda.png', ['brand-logos/honda.png', 'image/png']],
    ['/brand-logos/chevrolet.png', ['brand-logos/chevrolet.png', 'image/png']],
    ['/brand-logos/toyota.png', ['brand-logos/toyota.png', 'image/png']],
    ['/brand-logos/hyundai.png', ['brand-logos/hyundai.png', 'image/png']]
]);
let writeQueue = Promise.resolve();

function validateSupabaseConfiguration() {
    if (Boolean(supabaseUrl) !== Boolean(supabaseServiceKey)) {
        throw new Error('Configura SUPABASE_URL y SUPABASE_SECRET_KEY (o SUPABASE_SERVICE_ROLE_KEY), o elimina ambas para usar almacenamiento local.');
    }
}

async function supabaseRequest(endpoint, options = {}) {
    const response = await fetch(`${supabaseUrl}${endpoint}`, {
        ...options,
        headers: {
            apikey: supabaseServiceKey,
            Authorization: `Bearer ${supabaseServiceKey}`,
            ...(options.headers || {})
        }
    });
    if (!response.ok) {
        const detail = await response.text();
        throw new Error(`Supabase respondió ${response.status}: ${detail}`);
    }
    return response.status === 204 ? null : response.json();
}

function isAllowedImageUrl(imageUrl) {
    if (typeof imageUrl !== 'string') return false;
    if (/^\/uploads\/[a-f0-9-]+\.(png|jpg|webp|gif)$/.test(imageUrl)) return true;
    if (!supabaseEnabled) return false;
    try {
        const url = new URL(imageUrl);
        return url.origin === supabaseUrl
            && /^\/storage\/v1\/object\/public\/autopro-media\/[a-f0-9-]+\.(png|jpg|webp|gif)$/.test(url.pathname);
    } catch {
        return false;
    }
}

function imageFileName(imageUrl) {
    if (typeof imageUrl !== 'string') throw new Error('La referencia de imagen no es válida.');
    return imageUrl.slice(imageUrl.lastIndexOf('/') + 1);
}

function protectedImageUrl(imageUrl) {
    return isAllowedImageUrl(imageUrl)
        ? `/api/medios/${imageFileName(imageUrl)}`
        : null;
}

async function downloadSupabaseImage(fileName) {
    const response = await fetch(`${supabaseUrl}/storage/v1/object/autopro-media/${encodeURIComponent(fileName)}`, {
        headers: {
            apikey: supabaseServiceKey,
            Authorization: `Bearer ${supabaseServiceKey}`
        }
    });
    if (!response.ok) {
        const error = new Error('No se pudo leer el diagrama almacenado.');
        error.statusCode = response.status === 404 ? 404 : 502;
        throw error;
    }
    const image = Buffer.from(await response.arrayBuffer());
    if (image.length > 5 * 1024 * 1024) {
        const error = new Error('El diagrama almacenado excede el tamaño permitido.');
        error.statusCode = 413;
        throw error;
    }
    return image;
}

async function createSupabaseSignedImageUrl(fileName) {
    const response = await fetch(
        `${supabaseUrl}/storage/v1/object/sign/autopro-media/${encodeURIComponent(fileName)}`,
        {
            method: 'POST',
            headers: {
                apikey: supabaseServiceKey,
                Authorization: `Bearer ${supabaseServiceKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ expiresIn: 60 })
        }
    );
    if (!response.ok) {
        throw new Error('No se pudo generar el enlace temporal del diagrama.');
    }
    const result = await response.json();
    if (typeof result.signedURL !== 'string') {
        throw new Error('Supabase devolvió un enlace de diagrama inválido.');
    }
    const signedPath = result.signedURL.startsWith('/storage/v1/')
        ? result.signedURL
        : result.signedURL.startsWith('/object/')
            ? `/storage/v1${result.signedURL}`
            : result.signedURL;
    const signedUrl = new URL(signedPath, supabaseUrl);
    if (signedUrl.origin !== new URL(supabaseUrl).origin) {
        throw new Error('Supabase devolvió un origen de diagrama inválido.');
    }
    return signedUrl.toString();
}

async function persistData(data) {
    if (supabaseEnabled) {
        await supabaseRequest('/rest/v1/rpc/save_autopro_state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ p_state: data })
        });
        return;
    }
    await writeDataFile(data);
}

function sendJson(response, statusCode, payload) {
    response.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    });
    response.end(JSON.stringify(payload));
}

async function readRequestBody(request) {
    const chunks = [];
    let size = 0;

    for await (const chunk of request) {
        size += chunk.length;
        if (size > 10_000) {
            const error = new Error('El cuerpo excede el tamaño permitido.');
            error.statusCode = 413;
            throw error;
        }
        chunks.push(chunk);
    }

    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function readData() {
    return writeQueue.then(async () => {
        if (supabaseEnabled) return readDataFromSupabase();
        const data = JSON.parse(await fs.readFile(dataFile, 'utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new Error('La estructura de data.json no es válida.');
        }
        return data;
    });
}

function updateData(update) {
    const operation = writeQueue.then(async () => {
        const data = supabaseEnabled
            ? await readDataFromSupabase()
            : JSON.parse(await fs.readFile(dataFile, 'utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new Error('La estructura de data.json no es válida.');
        }
        const result = await update(data);
        await persistData(data);
        return result;
    });

    writeQueue = operation.catch(() => {});
    return operation;
}

function replaceData(data) {
    const operation = writeQueue.then(() => persistData(data));
    writeQueue = operation.catch(() => {});
    return operation;
}

async function readDataFromSupabase() {
    const [stateRows, publications, users] = await Promise.all([
        supabaseRequest('/rest/v1/autopro_app_state?id=eq.main&select=payload'),
        supabaseRequest('/rest/v1/autopro_publicaciones?select=*&order=created_at.desc'),
        supabaseRequest('/rest/v1/autopro_usuarios?select=id,nombre,email,rol,activo,password_salt,password_hash,created_at')
    ]);
    let statePayload;
    if (stateRows.length) {
        statePayload = stateRows[0].payload;
    } else if (vercelDeployment && publications.length === 0 && users.length === 0) {
        statePayload = JSON.parse(JSON.stringify(seedData));
        await persistData(statePayload);
    } else {
        throw new Error('No existe el estado inicial de Autopro en Supabase.');
    }
    return {
        ...statePayload,
        usuarios: users.map(user => ({
            id: user.id,
            nombre: user.nombre,
            email: user.email,
            rol: user.rol,
            activo: user.activo !== false,
            passwordSalt: user.password_salt,
            passwordHash: user.password_hash,
            fechaRegistro: user.created_at
        })),
        publicaciones: publications.map(item => ({
            id: item.id,
            titulo: item.titulo,
            contenido: item.contenido,
            marca: item.marca,
            categoria: item.categoria,
            modelo: item.modelo || '',
            anio: item.anio ?? null,
            motor: item.motor || '',
            modulo: item.modulo || '',
            conectores: item.conectores || '',
            imagen: item.imagen_url,
            fechaPublicacion: item.created_at
        }))
    };
}

async function writeDataFile(data) {
    const temporaryFile = `${dataFile}.${randomUUID()}.tmp`;
    try {
        await fs.writeFile(temporaryFile, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' });
        await fs.rename(temporaryFile, dataFile);
    } catch (error) {
        await fs.unlink(temporaryFile).catch(() => {});
        throw error;
    }
}

function saveRegistration(registration) {
    return updateData(data => {
        if (!Array.isArray(data.registros)) data.registros = [];
        const savedRegistration = {
            id: randomUUID(),
            nombre: registration.nombre.trim(),
            telefono: registration.telefono.trim(),
            servicio: registration.servicio.trim(),
            fechaAgendamiento: new Date().toISOString()
        };
        data.registros.push(savedRegistration);
        return savedRegistration;
    });
}

function publicUser(user) {
    return {
        id: user.id,
        nombre: user.nombre,
        email: user.email,
        rol: user.rol,
        activo: user.activo !== false,
        fechaRegistro: user.fechaRegistro
    };
}

async function getSession(request) {
    const cookieHeader = request.headers.cookie || '';
    const token = cookieHeader.split(';')
        .map(cookie => cookie.trim())
        .find(cookie => cookie.startsWith('autopro_session='))
        ?.slice('autopro_session='.length);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;

    if (vercelDeployment) {
        const tokenHash = createHash('sha256').update(token).digest('hex');
        const query = new URLSearchParams({
            token_hash: `eq.${tokenHash}`,
            expires_at: `gt.${new Date().toISOString()}`,
            select: 'token_hash,user_id,user_data,expires_at'
        });
        const rows = await supabaseRequest(`/rest/v1/autopro_sesiones?${query}`);
        if (!rows.length) return null;
        return {
            token,
            tokenHash,
            user: rows[0].user_data,
            expiresAt: Date.parse(rows[0].expires_at)
        };
    }

    const session = sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
        sessions.delete(token);
        return null;
    }
    return { token, ...session };
}

function setSessionCookie(response, token, maxAge) {
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    response.setHeader(
        'Set-Cookie',
        `autopro_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`
    );
}

function adminResetTokenConfigured() {
    const token = process.env.AUTOPRO_ADMIN_RESET_TOKEN;
    if (typeof token !== 'string' || Buffer.byteLength(token, 'utf8') < 32) return false;
    const expiresAt = process.env.AUTOPRO_ADMIN_RESET_TOKEN_EXPIRES_AT;
    if (!expiresAt) return true;
    const expirationTime = Date.parse(expiresAt);
    return Number.isFinite(expirationTime) && expirationTime > Date.now();
}

function validAdminResetToken(request) {
    const expectedToken = process.env.AUTOPRO_ADMIN_RESET_TOKEN;
    const providedToken = request.headers['x-autopro-reset-token'];
    if (!adminResetTokenConfigured() || typeof providedToken !== 'string') return false;
    const expected = Buffer.from(expectedToken);
    const provided = Buffer.from(providedToken);
    return expected.length === provided.length && timingSafeEqual(expected, provided);
}

async function passwordCredentials(password) {
    const salt = randomBytes(16);
    const passwordHash = await scrypt(password, salt, 64);
    return {
        passwordSalt: salt.toString('hex'),
        passwordHash: passwordHash.toString('hex')
    };
}

async function createUser(userInput, firstAdmin = false) {
    const credentials = await passwordCredentials(userInput.password);
    return updateData(data => {
        if (!Array.isArray(data.usuarios)) data.usuarios = [];
        if (firstAdmin && data.usuarios.some(user => user.rol === 'Administrador')) {
            const error = new Error('Ya se configuró la cuenta administradora.');
            error.statusCode = 409;
            throw error;
        }
        if (data.usuarios.some(user => user.email === userInput.email)) {
            const error = new Error('Ya existe una cuenta con ese correo electrónico.');
            error.statusCode = 409;
            throw error;
        }

        const user = {
            id: randomUUID(),
            nombre: userInput.nombre,
            email: userInput.email,
            rol: userInput.rol,
            activo: true,
            ...credentials,
            fechaRegistro: new Date().toISOString()
        };
        data.usuarios.push(user);
        return publicUser(user);
    });
}

async function startSession(response, user) {
    const token = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + sessionDurationMs;
    if (vercelDeployment) {
        const tokenHash = createHash('sha256').update(token).digest('hex');
        await supabaseRequest('/rest/v1/autopro_sesiones', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
            body: JSON.stringify({
                token_hash: tokenHash,
                user_id: user.id,
                user_data: publicUser(user),
                expires_at: new Date(expiresAt).toISOString()
            })
        });
    } else {
        sessions.set(token, { user, expiresAt });
    }
    setSessionCookie(response, token, sessionDurationMs / 1000);
}

async function deleteSession(session) {
    if (!session) return;
    if (vercelDeployment) {
        const query = new URLSearchParams({ token_hash: `eq.${session.tokenHash}` });
        await supabaseRequest(`/rest/v1/autopro_sesiones?${query}`, {
            method: 'DELETE',
            headers: { Prefer: 'return=representation' }
        });
    } else {
        sessions.delete(session.token);
    }
}

async function revokeUserSessions(user) {
    if (vercelDeployment) {
        const query = new URLSearchParams({ user_id: `eq.${user.id}` });
        await supabaseRequest(`/rest/v1/autopro_sesiones?${query}`, {
            method: 'DELETE',
            headers: { Prefer: 'return=representation' }
        });
        return;
    }
    for (const [token, session] of sessions) {
        if (session.user.id === user.id
            || session.user.email.toLowerCase() === user.email.toLowerCase()) {
            sessions.delete(token);
        }
    }
}

async function isAdminRequest(request) {
    const session = await getSession(request);
    return session && session.user.rol === 'Administrador';
}

async function readBinaryBody(request, maxSize, overflowMessage) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > maxSize) {
            const error = new Error(overflowMessage);
            error.statusCode = 413;
            throw error;
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

function validImageSignature(contentType, image) {
    if (contentType === 'image/png') {
        return image.length >= 8 && image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    }
    if (contentType === 'image/jpeg') {
        return image.length >= 3 && image[0] === 255 && image[1] === 216 && image[2] === 255;
    }
    if (contentType === 'image/gif') {
        const signature = image.subarray(0, 6).toString('ascii');
        return signature === 'GIF87a' || signature === 'GIF89a';
    }
    if (contentType === 'image/webp') {
        return image.length >= 12
            && image.subarray(0, 4).toString('ascii') === 'RIFF'
            && image.subarray(8, 12).toString('ascii') === 'WEBP';
    }
    return false;
}

function imageTypeFromExtension(extension) {
    return {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif'
    }[extension];
}

function validateBackupData(data, archiveEntries) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || !Array.isArray(data.temasRecientes)
        || !Array.isArray(data.modulosTecnicos)
        || !data.informacionContacto || typeof data.informacionContacto !== 'object'
        || !Array.isArray(data.registros)
        || !Array.isArray(data.usuarios)
        || !Array.isArray(data.publicaciones)) {
        throw new Error('El respaldo no tiene la estructura esperada de Autopro.');
    }

    const emails = new Set();
    for (const user of data.usuarios) {
        if (!user || typeof user.email !== 'string' || typeof user.nombre !== 'string'
            || typeof user.rol !== 'string'
            || !/^(?:[a-f0-9]{2}){4,64}$/i.test(user.passwordSalt || '')
            || !/^[a-f0-9]{128}$/i.test(user.passwordHash || '')) {
            throw new Error('El respaldo contiene una cuenta de usuario inválida.');
        }
        const normalizedEmail = user.email.toLowerCase();
        if (emails.has(normalizedEmail)) throw new Error('El respaldo contiene correos duplicados.');
        emails.add(normalizedEmail);
    }
    if (!data.usuarios.some(user => user.rol === 'Administrador')) {
        throw new Error('El respaldo debe conservar al menos una cuenta administradora.');
    }

    const imageEntries = new Map();
    for (const entry of archiveEntries) {
        if (entry.entryName === 'data.json') continue;
        const match = entry.entryName.match(/^uploads\/([a-f0-9-]+\.(png|jpg|webp|gif))$/);
        if (!match || entry.isDirectory || entry.header.size > 5 * 1024 * 1024) {
            throw new Error('El ZIP contiene archivos no permitidos.');
        }
        if (imageEntries.has(entry.entryName)) throw new Error('El ZIP contiene imágenes duplicadas.');
        imageEntries.set(entry.entryName, entry);
    }

    for (const publication of data.publicaciones) {
        if (!publication || typeof publication.titulo !== 'string'
            || typeof publication.contenido !== 'string') {
            throw new Error('El respaldo contiene una publicación inválida.');
        }
        if (publication.imagen) {
            if (!isAllowedImageUrl(publication.imagen)
                || !imageEntries.has(`uploads/${imageFileName(publication.imagen)}`)) {
                throw new Error('Falta una imagen de una publicación en el ZIP.');
            }
        }
    }

    return imageEntries;
}

async function createBackupArchive(data) {
    const archive = new AdmZip();
    archive.addFile('data.json', Buffer.from(`${JSON.stringify(data, null, 2)}\n`, 'utf8'));
    const imagePaths = new Set(
        data.publicaciones
            .map(publication => publication.imagen)
            .filter(Boolean)
    );

    for (const imagePath of imagePaths) {
        if (!isAllowedImageUrl(imagePath)) {
            throw new Error('Una publicación contiene una referencia de imagen inválida.');
        }
        const fileName = imageFileName(imagePath);
        let image;
        if (imagePath.startsWith('/uploads/') && !supabaseEnabled) {
            image = await fs.readFile(path.join(uploadDirectory, fileName));
        } else if (supabaseEnabled) {
            image = await downloadSupabaseImage(fileName);
        } else {
            const response = await fetch(imagePath);
            if (!response.ok) throw new Error(`No se pudo descargar la imagen ${fileName} para el respaldo.`);
            image = Buffer.from(await response.arrayBuffer());
        }
        if (!validImageSignature(imageTypeFromExtension(path.extname(fileName)), image)) {
            throw new Error(`La imagen ${fileName} está dañada o tiene un formato inesperado.`);
        }
        archive.addFile(`uploads/${fileName}`, image);
    }

    return archive.toBuffer();
}

async function revokeAllSessions() {
    if (vercelDeployment) {
        await supabaseRequest('/rest/v1/autopro_sesiones?user_id=not.is.null', {
            method: 'DELETE',
            headers: { Prefer: 'return=representation' }
        });
        return;
    }
    sessions.clear();
}

async function adminOnly(request, response) {
    if (await isAdminRequest(request)) return true;
    sendJson(response, 403, { error: 'Se requiere una sesión de administrador.' });
    return false;
}

async function verifyCredentials(email, password) {
    const data = await readData();
    const user = Array.isArray(data.usuarios)
        ? data.usuarios.find(item => item.email === email)
        : null;
    const salt = user ? Buffer.from(user.passwordSalt, 'hex') : Buffer.alloc(16);
    const expectedHash = user ? Buffer.from(user.passwordHash, 'hex') : Buffer.alloc(64);
    const passwordHash = await scrypt(password, salt, 64);
    const validHash = expectedHash.length === passwordHash.length
        && timingSafeEqual(passwordHash, expectedHash);
    return user && validHash ? user : null;
}

function validEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validSetupToken(request) {
    const expectedToken = process.env.AUTOPRO_ADMIN_SETUP_TOKEN;
    const providedToken = request.headers['x-autopro-setup-token'];
    if (!expectedToken || typeof providedToken !== 'string') return false;
    const expected = Buffer.from(expectedToken);
    const provided = Buffer.from(providedToken);
    return expected.length === provided.length && timingSafeEqual(expected, provided);
}

async function handleRequest(request, response) {
    const pathname = new URL(request.url, 'http://localhost').pathname;

    if (vercelDeployment && !supabaseEnabled) {
        sendJson(response, 503, {
            error: 'El despliegue en Vercel requiere SUPABASE_URL y SUPABASE_SECRET_KEY.'
        });
        return;
    }

    if (request.method === 'GET' && pathname === '/api/health') {
        sendJson(response, 200, { status: 'ok' });
        return;
    }

    if (request.method === 'GET' && pathname === '/api/data') {
        try {
            const data = await readData();
            sendJson(response, 200, {
                temasRecientes: data.temasRecientes || [],
                modulosTecnicos: data.modulosTecnicos || [],
                informacionContacto: data.informacionContacto || {}
            });
        } catch (error) {
            console.error('No se pudo leer data.json:', error);
            sendJson(response, 500, { error: 'No se pudo leer data.json.' });
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/sesion') {
        const session = await getSession(request);
        sendJson(response, 200, { usuario: session ? publicUser(session.user) : null });
        return;
    }

    if (request.method === 'GET' && pathname === '/api/usuario/contenido') {
        const session = await getSession(request);
        if (!session) {
            sendJson(response, 401, { error: 'Inicia sesión para consultar la biblioteca.' });
            return;
        }
        try {
            const data = await readData();
            const publicaciones = Array.isArray(data.publicaciones)
                ? data.publicaciones.map(item => ({
                    id: item.id,
                    titulo: item.titulo,
                    contenido: item.contenido,
                    marca: item.marca || '',
                    categoria: item.categoria || '',
                    modelo: item.modelo || '',
                    anio: item.anio ?? null,
                    motor: item.motor || '',
                    modulo: item.modulo || '',
                    conectores: item.conectores || '',
                    imagen: protectedImageUrl(item.imagen),
                    fechaPublicacion: item.fechaPublicacion
                }))
                : [];
            const aperturasMarcas = Array.isArray(data.aperturasMarcas)
                ? data.aperturasMarcas
                    .filter(item => item && typeof item.marca === 'string'
                        && Number.isSafeInteger(item.total) && item.total >= 0)
                    .map(item => ({ marca: item.marca, total: item.total }))
                : [];
            sendJson(response, 200, {
                usuario: publicUser(session.user),
                publicaciones,
                aperturasMarcas
            });
        } catch (error) {
            console.error('No se pudo cargar la biblioteca del usuario:', error);
            sendJson(response, 500, { error: 'No se pudo cargar la información publicada.' });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/usuario/aperturas-marca') {
        if (!await getSession(request)) {
            sendJson(response, 401, { error: 'Inicia sesión para consultar la biblioteca.' });
            return;
        }

        let input;
        try {
            input = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413
                    ? error.message
                    : 'El cuerpo JSON está vacío o no es válido.'
            });
            return;
        }

        const marcaSolicitada = input && typeof input.marca === 'string'
            ? input.marca.trim()
            : '';
        if (!marcaSolicitada || marcaSolicitada.length > 100) {
            sendJson(response, 400, { error: 'La marca no es válida.' });
            return;
        }

        try {
            const aperturasMarcas = await updateData(data => {
                const claveSolicitada = marcaSolicitada.toLocaleLowerCase('es');
                const marca = (Array.isArray(data.publicaciones) ? data.publicaciones : [])
                    .map(item => typeof item.marca === 'string' ? item.marca.trim() : '')
                    .find(nombre => nombre && nombre.toLocaleLowerCase('es') === claveSolicitada);
                if (!marca) {
                    const error = new Error('No se encontró esa marca en la biblioteca.');
                    error.statusCode = 404;
                    throw error;
                }

                const metricas = new Map();
                (Array.isArray(data.aperturasMarcas) ? data.aperturasMarcas : [])
                    .forEach(item => {
                        if (!item || typeof item.marca !== 'string'
                            || !Number.isSafeInteger(item.total) || item.total < 0) return;
                        const nombre = item.marca.trim();
                        const clave = nombre.toLocaleLowerCase('es');
                        if (!nombre) return;
                        const actual = metricas.get(clave);
                        const total = Math.min(
                            Number.MAX_SAFE_INTEGER,
                            (actual ? actual.total : 0) + item.total
                        );
                        metricas.set(clave, { marca: actual ? actual.marca : nombre, total });
                    });

                const claveMarca = marca.toLocaleLowerCase('es');
                const metrica = metricas.get(claveMarca) || { marca, total: 0 };
                if (metrica.total === Number.MAX_SAFE_INTEGER) {
                    const error = new Error('El contador de aperturas alcanzó su límite.');
                    error.statusCode = 409;
                    throw error;
                }
                metrica.total += 1;
                metricas.set(claveMarca, metrica);
                data.aperturasMarcas = Array.from(metricas.values());
                return data.aperturasMarcas;
            });
            sendJson(response, 200, { aperturasMarcas });
        } catch (error) {
            console.error('No se pudo registrar la apertura de una carpeta:', error);
            sendJson(response, error.statusCode || 500, {
                error: error.statusCode
                    ? error.message
                    : 'No se pudo actualizar el orden de las marcas.'
            });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/usuarios') {
        let userInput;
        try {
            userInput = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413
                    ? error.message
                    : 'El cuerpo JSON está vacío o no es válido.'
            });
            return;
        }

        if (!userInput || typeof userInput !== 'object' || Array.isArray(userInput)) {
            sendJson(response, 400, { error: 'Los datos de la cuenta no son válidos.' });
            return;
        }
        const nombre = typeof userInput.nombre === 'string' ? userInput.nombre.trim() : '';
        const email = typeof userInput.email === 'string' ? userInput.email.trim().toLowerCase() : '';
        const password = typeof userInput.password === 'string' ? userInput.password : '';
        const rol = userInput.rol;
        if (!nombre || nombre.length > 100 || !validEmail(email)
            || password.length < 6 || password.length > 128
            || !['Técnico', 'Dueño de taller', 'Aprendiz'].includes(rol)) {
            sendJson(response, 400, {
                error: 'Revisa el nombre, el correo, el rol y la contraseña (6 a 128 caracteres).'
            });
            return;
        }

        try {
            const user = await createUser({ nombre, email, password, rol });
            sendJson(response, 201, { usuario: user });
        } catch (error) {
            if (error.statusCode === 409) {
                sendJson(response, 409, { error: error.message });
            } else {
                console.error('No se pudo guardar la cuenta:', error);
                sendJson(response, 500, { error: 'No se pudo guardar la cuenta.' });
            }
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/admin/status') {
        try {
            const data = await readData();
            const users = Array.isArray(data.usuarios) ? data.usuarios : [];
            sendJson(response, 200, {
                setupRequired: !users.some(user => user.rol === 'Administrador'),
                setupTokenRequired: process.env.NODE_ENV === 'production',
                resetAvailable: adminResetTokenConfigured(),
                limits: {
                    maxImageBytes: imageUploadLimit,
                    maxBackupImportBytes: backupImportLimit,
                    maxBackupExportBytes: vercelDeployment ? vercelRequestLimit : null
                }
            });
        } catch (error) {
            console.error('No se pudo consultar el estado del administrador:', error);
            sendJson(response, 500, { error: 'No se pudo consultar la configuración administrativa.' });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/admin/setup') {
        if (process.env.NODE_ENV === 'production' && !validSetupToken(request)) {
            const statusCode = process.env.AUTOPRO_ADMIN_SETUP_TOKEN ? 403 : 503;
            sendJson(response, statusCode, {
                error: statusCode === 503
                    ? 'La configuración inicial está deshabilitada hasta definir el token de seguridad.'
                    : 'El token de configuración no es válido.'
            });
            return;
        }
        let adminInput;
        try {
            adminInput = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
            });
            return;
        }
        if (!adminInput || typeof adminInput !== 'object' || Array.isArray(adminInput)) {
            sendJson(response, 400, { error: 'Los datos del administrador no son válidos.' });
            return;
        }
        const nombre = typeof adminInput.nombre === 'string' ? adminInput.nombre.trim() : '';
        const email = typeof adminInput.email === 'string' ? adminInput.email.trim().toLowerCase() : '';
        const password = typeof adminInput.password === 'string' ? adminInput.password : '';
        if (!nombre || nombre.length > 100 || !validEmail(email)
            || password.length < 6 || password.length > 128) {
            sendJson(response, 400, {
                error: 'Ingresa nombre, correo válido y una contraseña de 6 a 128 caracteres.'
            });
            return;
        }
        try {
            const admin = await createUser({ nombre, email, password, rol: 'Administrador' }, true);
            await startSession(response, admin);
            sendJson(response, 201, { usuario: admin });
        } catch (error) {
            if (error.statusCode === 409) {
                sendJson(response, 409, { error: error.message });
            } else {
                console.error('No se pudo configurar el administrador:', error);
                sendJson(response, 500, { error: 'No se pudo crear la cuenta administradora.' });
            }
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/admin/usuarios') {
        if (!await adminOnly(request, response)) return;
        try {
            const data = await readData();
            const users = Array.isArray(data.usuarios) ? data.usuarios.map(publicUser) : [];
            sendJson(response, 200, users);
        } catch (error) {
            console.error('No se pudieron leer las cuentas:', error);
            sendJson(response, 500, { error: 'No se pudieron leer las cuentas.' });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/admin/usuarios') {
        if (!await adminOnly(request, response)) return;
        let userInput;
        try {
            userInput = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
            });
            return;
        }
        if (!userInput || typeof userInput !== 'object' || Array.isArray(userInput)) {
            sendJson(response, 400, { error: 'Los datos de la cuenta no son válidos.' });
            return;
        }
        const nombre = typeof userInput.nombre === 'string' ? userInput.nombre.trim() : '';
        const email = typeof userInput.email === 'string' ? userInput.email.trim().toLowerCase() : '';
        const password = typeof userInput.password === 'string' ? userInput.password : '';
        const rol = userInput.rol;
        if (!nombre || nombre.length > 100 || !validEmail(email)
            || password.length < 6 || password.length > 128
            || !['Administrador', 'Técnico', 'Dueño de taller', 'Aprendiz'].includes(rol)) {
            sendJson(response, 400, {
                error: 'Revisa el nombre, el correo, el tipo de cuenta y la contraseña (6 a 128 caracteres).'
            });
            return;
        }
        try {
            const user = await createUser({ nombre, email, password, rol });
            sendJson(response, 201, { usuario: user });
        } catch (error) {
            if (error.statusCode === 409) {
                sendJson(response, 409, { error: error.message });
            } else {
                console.error('No se pudo crear la cuenta:', error);
                sendJson(response, 500, { error: 'No se pudo crear la cuenta.' });
            }
        }
        return;
    }

    const adminUserMatch = pathname.match(/^\/api\/admin\/usuarios\/([a-f0-9-]+)$/i);
    if (adminUserMatch && ['PUT', 'PATCH', 'DELETE'].includes(request.method)) {
        const session = await getSession(request);
        if (!session || session.user.rol !== 'Administrador') {
            sendJson(response, 403, { error: 'Se requiere una sesión de administrador.' });
            return;
        }
        const userId = adminUserMatch[1];
        if (userId === session.user.id) {
            sendJson(response, 409, { error: 'No puedes modificar ni eliminar tu propia cuenta administradora.' });
            return;
        }

        let input = {};
        if (request.method !== 'DELETE') {
            try {
                input = await readRequestBody(request);
            } catch (error) {
                sendJson(response, error.statusCode || 400, {
                    error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
                });
                return;
            }
            if (!input || typeof input !== 'object' || Array.isArray(input)) {
                sendJson(response, 400, { error: 'Los datos de la cuenta no son válidos.' });
                return;
            }
        }

        let updatedUser;
        try {
            updatedUser = await updateData(async data => {
                const users = Array.isArray(data.usuarios) ? data.usuarios : [];
                const user = users.find(item => item.id === userId);
                if (!user) {
                    const error = new Error('No se encontró la cuenta solicitada.');
                    error.statusCode = 404;
                    throw error;
                }

                if (request.method === 'PUT') {
                    const nombre = typeof input.nombre === 'string' ? input.nombre.trim() : '';
                    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
                    const rol = input.rol;
                    const password = typeof input.password === 'string' ? input.password : '';
                    if (!nombre || nombre.length > 100 || !validEmail(email)
                        || !['Administrador', 'Técnico', 'Dueño de taller', 'Aprendiz'].includes(rol)
                        || (password && (password.length < 6 || password.length > 128))) {
                        const error = new Error('Revisa el nombre, el correo, el tipo de cuenta y la contraseña (si la cambias, debe tener de 6 a 128 caracteres).');
                        error.statusCode = 400;
                        throw error;
                    }
                    if (users.some(item => item.id !== userId && item.email.toLowerCase() === email)) {
                        const error = new Error('Ya existe una cuenta con ese correo electrónico.');
                        error.statusCode = 409;
                        throw error;
                    }
                    user.nombre = nombre;
                    user.email = email;
                    user.rol = rol;
                    if (password) Object.assign(user, await passwordCredentials(password));
                } else if (request.method === 'PATCH') {
                    if (typeof input.activo !== 'boolean') {
                        const error = new Error('El estado de la cuenta no es válido.');
                        error.statusCode = 400;
                        throw error;
                    }
                    user.activo = input.activo;
                } else {
                    data.usuarios = users.filter(item => item.id !== userId);
                }

                const activeAdminRemains = (data.usuarios || []).some(item =>
                    item.rol === 'Administrador' && item.activo !== false
                );
                if (!activeAdminRemains) {
                    const error = new Error('Debe permanecer al menos una cuenta administradora activa.');
                    error.statusCode = 409;
                    throw error;
                }
                return user;
            });
            await revokeUserSessions(updatedUser);
            sendJson(response, 200, {
                ok: true,
                ...(request.method === 'DELETE' ? {} : { usuario: publicUser(updatedUser) })
            });
        } catch (error) {
            if ([400, 404, 409].includes(error.statusCode)) {
                sendJson(response, error.statusCode, { error: error.message });
            } else {
                console.error('No se pudo administrar la cuenta:', error);
                sendJson(response, 500, { error: 'No se pudo completar la operación sobre la cuenta.' });
            }
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/admin/restablecer-contrasena') {
        if (!adminResetTokenConfigured()) {
            sendJson(response, 503, {
                error: 'El servidor debe configurar AUTOPRO_ADMIN_RESET_TOKEN con al menos 32 caracteres.'
            });
            return;
        }
        if (!validAdminResetToken(request)) {
            sendJson(response, 403, { error: 'El token de restablecimiento no es válido.' });
            return;
        }

        let resetInput;
        try {
            resetInput = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
            });
            return;
        }

        if (!resetInput || typeof resetInput !== 'object' || Array.isArray(resetInput)) {
            sendJson(response, 400, { error: 'Los datos de restablecimiento no son válidos.' });
            return;
        }
        const email = typeof resetInput.email === 'string' ? resetInput.email.trim().toLowerCase() : '';
        const password = typeof resetInput.password === 'string' ? resetInput.password : '';
        if (!validEmail(email) || password.length < 6 || password.length > 128) {
            sendJson(response, 400, {
                error: 'Ingresa un correo válido y una contraseña de 6 a 128 caracteres.'
            });
            return;
        }

        try {
            const credentials = await passwordCredentials(password);
            const user = await updateData(data => {
                const admin = Array.isArray(data.usuarios)
                    ? data.usuarios.find(item => item.rol === 'Administrador'
                        && typeof item.email === 'string'
                        && item.email.toLowerCase() === email)
                    : null;
                if (!admin) {
                    const error = new Error('No se encontró una cuenta administradora con ese correo.');
                    error.statusCode = 404;
                    throw error;
                }
                Object.assign(admin, credentials);
                return publicUser(admin);
            });

            await revokeUserSessions(user);
            sendJson(response, 200, { ok: true });
        } catch (error) {
            if (error.statusCode === 404) {
                sendJson(response, 404, { error: error.message });
            } else {
                console.error('No se pudo restablecer la contraseña administradora:', error);
                sendJson(response, 500, { error: 'No se pudo restablecer la contraseña.' });
            }
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/admin/publicaciones') {
        if (!await adminOnly(request, response)) return;
        try {
            const data = await readData();
            const publications = Array.isArray(data.publicaciones)
                ? data.publicaciones.map(item => ({
                    ...item,
                    imagenProtegida: protectedImageUrl(item.imagen)
                }))
                : [];
            sendJson(response, 200, publications);
        } catch (error) {
            console.error('No se pudieron leer las publicaciones:', error);
            sendJson(response, 500, { error: 'No se pudieron leer las publicaciones.' });
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/admin/exportar') {
        if (!await adminOnly(request, response)) return;
        try {
            const data = await readData();
            const archive = await createBackupArchive(data);
            if (vercelDeployment && archive.length > vercelRequestLimit) {
                sendJson(response, 413, {
                    error: 'El respaldo supera el límite de descarga de Vercel (4 MB). Usa el panel de Supabase para respaldar los datos.'
                });
                return;
            }
            response.writeHead(200, {
                'Content-Type': 'application/zip',
                'Content-Disposition': `attachment; filename="autopro-respaldo-${new Date().toISOString().slice(0, 10)}.zip"`,
                'Cache-Control': 'no-store'
            });
            response.end(archive);
        } catch (error) {
            console.error('No se pudo exportar la base de datos:', error);
            sendJson(response, 500, { error: 'No se pudo crear el respaldo. Verifica que las imágenes referenciadas existan.' });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/admin/importar') {
        if (!await adminOnly(request, response)) return;
        const contentType = (request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (contentType !== 'application/zip' && contentType !== 'application/x-zip-compressed') {
            sendJson(response, 415, { error: 'Selecciona un archivo ZIP de respaldo de Autopro.' });
            return;
        }

        let archive;
        let importedData;
        let imageEntries;
        try {
            const archiveBuffer = await readBinaryBody(
                request,
                backupImportLimit,
                `El ZIP supera el límite de ${Math.floor(backupImportLimit / (1024 * 1024))} MB.`
            );
            archive = new AdmZip(archiveBuffer);
            const entries = archive.getEntries();
            if (entries.length > 1001) throw new Error('El ZIP contiene demasiados archivos.');

            const dataEntries = entries.filter(entry => entry.entryName === 'data.json' && !entry.isDirectory);
            if (dataEntries.length !== 1) throw new Error('El ZIP debe incluir un único data.json.');

            let totalUncompressedSize = 0;
            for (const entry of entries) {
                if (!Number.isSafeInteger(entry.header.size) || entry.header.size < 0) {
                    throw new Error('El ZIP contiene un tamaño de archivo inválido.');
                }
                totalUncompressedSize += entry.header.size;
                if (totalUncompressedSize > 100 * 1024 * 1024) {
                    throw new Error('El contenido descomprimido del ZIP supera 100 MB.');
                }
            }
            if (dataEntries[0].header.size > 40 * 1024 * 1024) {
                throw new Error('El data.json del respaldo supera 40 MB.');
            }

            const dataBuffer = dataEntries[0].getData();
            if (!Buffer.isBuffer(dataBuffer) || dataBuffer.length !== dataEntries[0].header.size) {
                throw new Error('No se pudo leer el data.json del respaldo.');
            }
            importedData = JSON.parse(dataBuffer.toString('utf8'));
            imageEntries = validateBackupData(importedData, entries);

            const session = await getSession(request);
            if (!session || !importedData.usuarios.some(user => user.rol === 'Administrador'
                && user.email.toLowerCase() === session.user.email.toLowerCase())) {
                throw new Error('El respaldo debe incluir la cuenta administradora con la que iniciaste sesión.');
            }
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : (error.message || 'El ZIP no es un respaldo válido.')
            });
            return;
        }

        const newImageFiles = [];
        try {
            if (!supabaseEnabled) await fs.mkdir(uploadDirectory, { recursive: true });
            for (const [archivePath, entry] of imageEntries) {
                const image = entry.getData();
                const extension = path.extname(archivePath.slice('uploads/'.length));
                if (!Buffer.isBuffer(image) || image.length !== entry.header.size
                    || !validImageSignature(imageTypeFromExtension(extension), image)) {
                    throw new Error('Una imagen del respaldo está dañada o no coincide con su extensión.');
                }
                const fileName = `${randomUUID()}${extension}`;
                let restoredUrl;
                if (supabaseEnabled) {
                    const contentType = imageTypeFromExtension(extension);
                    await supabaseRequest(`/storage/v1/object/autopro-media/${fileName}`, {
                        method: 'POST',
                        headers: { 'Content-Type': contentType, 'x-upsert': 'false' },
                        body: image
                    });
                    restoredUrl = `${supabaseUrl}/storage/v1/object/public/autopro-media/${fileName}`;
                } else {
                    await fs.writeFile(path.join(uploadDirectory, fileName), image, { flag: 'wx' });
                    newImageFiles.push(fileName);
                    restoredUrl = `/uploads/${fileName}`;
                }
                importedData.publicaciones.forEach(publication => {
                    if (publication.imagen && imageFileName(publication.imagen) === archivePath.slice('uploads/'.length)) {
                        publication.imagen = restoredUrl;
                    }
                });
            }
            await replaceData(importedData);
            await revokeAllSessions();
            sendJson(response, 200, {
                ok: true,
                publicaciones: importedData.publicaciones.length,
                imagenes: imageEntries.length
            });
        } catch (error) {
            await Promise.all(newImageFiles.map(fileName => fs.unlink(path.join(uploadDirectory, fileName)).catch(() => {})));
            console.error('No se pudo importar el respaldo:', error);
            sendJson(response, 500, { error: error.message || 'No se pudo importar el respaldo.' });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/admin/imagenes') {
        if (!await adminOnly(request, response)) return;
        const contentType = (request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const extensions = {
            'image/png': '.png',
            'image/jpeg': '.jpg',
            'image/webp': '.webp',
            'image/gif': '.gif'
        };
        if (!extensions[contentType]) {
            sendJson(response, 415, { error: 'Formato no permitido. Usa PNG, JPG, WEBP o GIF.' });
            return;
        }
        try {
            const image = await readBinaryBody(
                request,
                imageUploadLimit,
                `La imagen excede el tamaño máximo de ${Math.floor(imageUploadLimit / (1024 * 1024))} MB.`
            );
            if (!validImageSignature(contentType, image)) {
                sendJson(response, 400, { error: 'El archivo no coincide con el formato de imagen indicado.' });
                return;
            }
            if (!supabaseEnabled) await fs.mkdir(uploadDirectory, { recursive: true });
            const fileName = `${randomUUID()}${extensions[contentType]}`;
            let imageUrl;
            if (supabaseEnabled) {
                await supabaseRequest(`/storage/v1/object/autopro-media/${fileName}`, {
                    method: 'POST',
                    headers: { 'Content-Type': contentType, 'x-upsert': 'false' },
                    body: image
                });
                imageUrl = `${supabaseUrl}/storage/v1/object/public/autopro-media/${fileName}`;
            } else {
                await fs.writeFile(path.join(uploadDirectory, fileName), image, { flag: 'wx' });
                imageUrl = `/uploads/${fileName}`;
            }
            sendJson(response, 201, { imagen: imageUrl });
        } catch (error) {
            console.error('No se pudo guardar la imagen:', error);
            sendJson(response, error.statusCode || 500, {
                error: error.statusCode === 413 ? error.message : 'No se pudo guardar la imagen.'
            });
        }
        return;
    }

    if ((request.method === 'POST' || request.method === 'PUT')
        && (pathname === '/api/admin/publicaciones' || /^\/api\/admin\/publicaciones\/[a-f0-9-]+$/.test(pathname))) {
        if (!await adminOnly(request, response)) return;
        const publicationId = request.method === 'PUT'
            ? pathname.match(/^\/api\/admin\/publicaciones\/([a-f0-9-]+)$/)?.[1]
            : null;
        let publicationInput;
        try {
            publicationInput = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
            });
            return;
        }
        if (!publicationInput || typeof publicationInput !== 'object' || Array.isArray(publicationInput)) {
            sendJson(response, 400, { error: 'Los datos de la publicación no son válidos.' });
            return;
        }
        const titulo = typeof publicationInput.titulo === 'string' ? publicationInput.titulo.trim() : '';
        const contenido = typeof publicationInput.contenido === 'string' ? publicationInput.contenido.trim() : '';
        const marca = typeof publicationInput.marca === 'string' ? publicationInput.marca.trim() : '';
        const modelo = typeof publicationInput.modelo === 'string' ? publicationInput.modelo.trim() : '';
        const anio = Number(publicationInput.anio);
        const motor = typeof publicationInput.motor === 'string' ? publicationInput.motor.trim() : '';
        const modulo = typeof publicationInput.modulo === 'string'
            ? [...new Set(publicationInput.modulo
                .split(/[\n,;|]/)
                .map(value => value.trim())
                .filter(Boolean))]
                .join(', ')
            : '';
        const conectores = typeof publicationInput.conectores === 'string' ? publicationInput.conectores.trim() : '';
        const categoria = typeof publicationInput.categoria === 'string' ? publicationInput.categoria.trim() : '';
        const imagen = publicationInput.imagen === '' ? null : publicationInput.imagen;
        if (!titulo || titulo.length > 150 || !contenido || contenido.length > 10_000
            || !marca || marca.length > 100 || !modelo || modelo.length > 100
            || !Number.isInteger(anio) || anio < 1886 || anio > 2100
            || !motor || motor.length > 100 || !modulo || modulo.length > 500
            || !conectores || conectores.length > 2000
            || !categoria || categoria.length > 100
            || (imagen !== null && !isAllowedImageUrl(imagen))) {
            sendJson(response, 400, {
                error: 'Revisa el título, la marca, el modelo, el año, el motor, el módulo, los conectores, la categoría y el diagrama.'
            });
            return;
        }

        try {
            const publication = await updateData(data => {
                if (!Array.isArray(data.publicaciones)) data.publicaciones = [];
                const existing = publicationId
                    ? data.publicaciones.find(item => item.id === publicationId)
                    : null;
                if (publicationId && !existing) {
                    const error = new Error('No se encontró la publicación.');
                    error.statusCode = 404;
                    throw error;
                }
                const item = {
                    id: existing ? existing.id : randomUUID(),
                    titulo,
                    contenido,
                    marca,
                    categoria,
                    modelo,
                    anio,
                    motor,
                    modulo,
                    conectores,
                    imagen,
                    fechaPublicacion: existing ? existing.fechaPublicacion : new Date().toISOString()
                };
                if (existing) {
                    data.publicaciones[data.publicaciones.indexOf(existing)] = item;
                } else {
                    data.publicaciones.unshift(item);
                }
                return item;
            });
            sendJson(response, publicationId ? 200 : 201, { publicacion: publication });
        } catch (error) {
            if (error.statusCode === 404) {
                sendJson(response, 404, { error: error.message });
                return;
            }
            console.error('No se pudo guardar la publicación:', error);
            sendJson(response, 500, { error: 'No se pudo guardar la publicación.' });
        }
        return;
    }

    const deletePublicationMatch = request.method === 'DELETE'
        ? pathname.match(/^\/api\/admin\/publicaciones\/([a-f0-9-]+)$/)
        : null;
    if (deletePublicationMatch) {
        if (!await adminOnly(request, response)) return;
        try {
            const deleted = await updateData(data => {
                if (!Array.isArray(data.publicaciones)) data.publicaciones = [];
                const index = data.publicaciones.findIndex(item => item.id === deletePublicationMatch[1]);
                if (index === -1) return false;
                data.publicaciones.splice(index, 1);
                return true;
            });
            if (!deleted) {
                sendJson(response, 404, { error: 'No se encontró la publicación.' });
                return;
            }
            sendJson(response, 200, { ok: true });
        } catch (error) {
            console.error('No se pudo eliminar la publicación:', error);
            sendJson(response, 500, { error: 'No se pudo eliminar la publicación.' });
        }
        return;
    }

    const mediaMatch = request.method === 'GET'
        ? pathname.match(/^\/api\/medios\/([a-f0-9-]+\.(png|jpg|webp|gif))$/)
        : null;
    if (mediaMatch) {
        if (!await getSession(request)) {
            sendJson(response, 401, { error: 'Inicia sesión para ver este diagrama.' });
            return;
        }
        try {
            const fileName = mediaMatch[1];
            if (vercelDeployment && supabaseEnabled) {
                const signedUrl = await createSupabaseSignedImageUrl(fileName);
                response.writeHead(302, {
                    Location: signedUrl,
                    'Cache-Control': 'private, no-store'
                });
                response.end();
                return;
            }
            const image = supabaseEnabled
                ? await downloadSupabaseImage(fileName)
                : await fs.readFile(path.join(uploadDirectory, fileName));
            if (image.length > 5 * 1024 * 1024) {
                sendJson(response, 413, { error: 'El diagrama almacenado excede el tamaño permitido.' });
                return;
            }
            const contentType = imageTypeFromExtension(path.extname(fileName));
            if (!validImageSignature(contentType, image)) {
                throw new Error('El diagrama almacenado no es una imagen válida.');
            }
            response.writeHead(200, {
                'Content-Type': contentType,
                'X-Content-Type-Options': 'nosniff',
                'Content-Disposition': `inline; filename="${fileName}"`,
                'Cache-Control': 'private, no-store'
            });
            response.end(image);
        } catch (error) {
            if (error.code === 'ENOENT' || error.statusCode === 404) {
                sendJson(response, 404, { error: 'Imagen no encontrada.' });
            } else {
                console.error('No se pudo leer la imagen:', error);
                sendJson(response, error.statusCode || 500, { error: 'No se pudo leer la imagen.' });
            }
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/login') {
        let credentials;
        try {
            credentials = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413
                    ? error.message
                    : 'El cuerpo JSON está vacío o no es válido.'
            });
            return;
        }

        const email = credentials && typeof credentials.email === 'string'
            ? credentials.email.trim().toLowerCase()
            : '';
        const password = credentials && typeof credentials.password === 'string'
            ? credentials.password
            : '';
        if (!email || !password || password.length > 128) {
            sendJson(response, 400, { error: 'Ingresa un correo y una contraseña válidos.' });
            return;
        }

        try {
            const user = await verifyCredentials(email, password);
            if (!user) {
                sendJson(response, 401, { error: 'Correo o contraseña incorrectos.' });
                return;
            }
            if (user.activo === false) {
                sendJson(response, 403, {
                    error: 'Tu cuenta se encuentra suspendida. Comunícate con tu administrador para solicitar que te habilite nuevamente.'
                });
                return;
            }
            await startSession(response, user);
            sendJson(response, 200, { usuario: publicUser(user) });
        } catch (error) {
            console.error('No se pudo validar el inicio de sesión:', error);
            sendJson(response, 500, { error: 'No se pudo completar el inicio de sesión.' });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/logout') {
        const session = await getSession(request);
        await deleteSession(session);
        setSessionCookie(response, '', 0);
        sendJson(response, 200, { ok: true });
        return;
    }

    if (request.method === 'POST' && pathname === '/api/registros') {
        let registration;
        try {
            registration = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413
                    ? error.message
                    : 'El cuerpo JSON está vacío o no es válido.'
            });
            return;
        }

        if (!registration || typeof registration !== 'object' || Array.isArray(registration)) {
            sendJson(response, 400, { error: 'El registro debe ser un objeto JSON.' });
            return;
        }

        const { nombre, telefono, servicio } = registration;
        if (![nombre, telefono, servicio].every(value => typeof value === 'string' && value.trim())) {
            sendJson(response, 400, { error: 'Nombre, teléfono y servicio son obligatorios.' });
            return;
        }

        try {
            const savedRegistration = await saveRegistration(registration);
            sendJson(response, 201, { registro: savedRegistration });
        } catch (error) {
            console.error('No se pudo actualizar data.json:', error);
            sendJson(response, 500, { error: 'No se pudo guardar el registro en data.json.' });
        }
        return;
    }

    if (request.method === 'GET' && publicFiles.has(pathname)) {
        const [fileName, contentType] = publicFiles.get(pathname);
        try {
            const content = await fs.readFile(path.join(__dirname, fileName));
            response.writeHead(200, { 'Content-Type': contentType });
            response.end(content);
        } catch (error) {
            console.error(`No se pudo leer ${fileName}:`, error);
            response.writeHead(500);
            response.end('Internal server error');
        }
        return;
    }

    sendJson(response, 404, { error: 'Ruta no encontrada.' });
}

async function startServer() {
    validateSupabaseConfiguration();
    await fs.mkdir(dataDirectory, { recursive: true });
    if (!supabaseEnabled) await fs.mkdir(uploadDirectory, { recursive: true });
    if (supabaseEnabled) {
        const rows = await supabaseRequest('/rest/v1/autopro_app_state?id=eq.main&select=payload');
        if (!rows.length) {
            let initialData;
            try {
                initialData = JSON.parse(await fs.readFile(dataFile, 'utf8'));
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
                initialData = JSON.parse(await fs.readFile(seedDataFile, 'utf8'));
            }
            await persistData(initialData);
            console.log('Datos iniciales de Autopro copiados a Supabase.');
        }
    } else {
        try {
            await fs.access(dataFile);
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
            await fs.copyFile(seedDataFile, dataFile);
        }
    }

    const host = process.env.HOST || '127.0.0.1';
    http.createServer((request, response) => {
        handleRequest(request, response).catch(error => {
            console.error('Error en la solicitud:', error);
            if (!response.headersSent) {
                sendJson(response, 500, { error: 'Error interno del servidor.' });
            }
        });
    }).listen(port, host, () => {
        console.log(`Autopro disponible en http://${host}:${port}`);
    });
}

if (require.main === module) {
    startServer().catch(error => {
        console.error('No se pudo iniciar Autopro:', error);
        process.exitCode = 1;
    });
}

module.exports = { handleRequest };
