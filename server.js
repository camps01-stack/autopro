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
const accountRoles = ['Administrador', 'Técnico', 'Colaborador'];
const supportTopics = ['Duda', 'Mejora', 'Búsqueda'];
const supportReplyRole = 'Soporte Técnico';
const sessionIdleTimeoutMs = 5 * 60 * 1000;
const subscriptionPlanMonths = new Map([
    ['1 mes', 1],
    ['3 meses', 3],
    ['6 meses', 6],
    ['1 año', 12]
]);
const trialDurationMs = 24 * 60 * 60 * 1000;
const basicUserSessionLimit = 2;
const onlineSessionWindowMs = 2 * 60 * 1000;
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
    ['/session-activity.js', ['session-activity.js', 'text/javascript; charset=utf-8']],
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

function isSessionIdle(lastSeenAt, now = Date.now()) {
    const timestamp = typeof lastSeenAt === 'number' ? lastSeenAt : Date.parse(lastSeenAt);
    return !Number.isFinite(timestamp) || timestamp <= now - sessionIdleTimeoutMs;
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
        const error = new Error(`Supabase respondió ${response.status}: ${detail}`);
        error.statusCode = response.status;
        throw error;
    }
    return response.status === 204 ? null : response.json();
}

function isAllowedImageUrl(imageUrl) {
    if (typeof imageUrl !== 'string') return false;
    if (/^\/uploads\/[a-f0-9-]+\.(png|jpg|jpeg|webp|gif)$/.test(imageUrl)) return true;
    if (!supabaseEnabled) return false;
    try {
        const url = new URL(imageUrl);
        return url.origin === supabaseUrl
            && /^\/storage\/v1\/object\/public\/autopro-media\/[a-f0-9-]+\.(png|jpg|jpeg|webp|gif)$/.test(url.pathname);
    } catch {
        return false;
    }
}

const mediaTypesByExtension = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

function isAllowedMediaUrl(mediaUrl) {
    if (typeof mediaUrl !== 'string') return false;
    const filePattern = '[a-f0-9-]+\\.(?:png|jpg|jpeg|webp|gif|pdf|doc|docx|xls|xlsx)';
    if (new RegExp(`^/uploads/${filePattern}$`).test(mediaUrl)) return true;
    if (!supabaseEnabled) return false;
    try {
        const url = new URL(mediaUrl);
        return url.origin === supabaseUrl
            && new RegExp(`^/storage/v1/object/public/autopro-media/${filePattern}$`).test(url.pathname);
    } catch {
        return false;
    }
}

function imageFileName(imageUrl) {
    if (typeof imageUrl !== 'string') throw new Error('La referencia de imagen no es válida.');
    return imageUrl.slice(imageUrl.lastIndexOf('/') + 1);
}

function mediaFileName(mediaUrl) {
    if (typeof mediaUrl !== 'string') throw new Error('La referencia del archivo no es válida.');
    return mediaUrl.slice(mediaUrl.lastIndexOf('/') + 1);
}

function protectedImageUrl(imageUrl) {
    return isAllowedImageUrl(imageUrl)
        ? `/api/medios/${imageFileName(imageUrl)}`
        : null;
}

function protectedMediaUrl(mediaUrl) {
    return isAllowedMediaUrl(mediaUrl)
        ? `/api/medios/${mediaFileName(mediaUrl)}`
        : null;
}

function mapModuleAttachments(attachments, includeOriginalUrl = false) {
    if (!Array.isArray(attachments)) return [];
    return attachments.flatMap(entry => {
        if (!entry || typeof entry.modulo !== 'string' || !Array.isArray(entry.archivos)) return [];
        const files = entry.archivos.flatMap(file => {
            if (!file || !isAllowedMediaUrl(file.url)) return [];
            const extension = path.extname(mediaFileName(file.url)).toLowerCase();
            const mapped = {
                nombre: typeof file.nombre === 'string' ? file.nombre : mediaFileName(file.url),
                tipo: mediaTypesByExtension[extension],
                descarga: protectedMediaUrl(file.url)
            };
            if (includeOriginalUrl) mapped.url = file.url;
            else mapped.url = mapped.descarga;
            return [mapped];
        });
        return files.length ? [{ modulo: entry.modulo, archivos: files }] : [];
    });
}

async function downloadSupabaseMedia(fileName) {
    const response = await fetch(`${supabaseUrl}/storage/v1/object/autopro-media/${encodeURIComponent(fileName)}`, {
        headers: {
            apikey: supabaseServiceKey,
            Authorization: `Bearer ${supabaseServiceKey}`
        }
    });
    if (!response.ok) {
        const error = new Error('No se pudo leer el archivo almacenado.');
        error.statusCode = response.status === 404 ? 404 : 502;
        throw error;
    }
    const image = Buffer.from(await response.arrayBuffer());
    if (image.length > 5 * 1024 * 1024) {
        const error = new Error('El archivo almacenado excede el tamaño permitido.');
        error.statusCode = 413;
        throw error;
    }
    return image;
}

async function createSupabaseSignedImageUrl(fileName, downloadName = '') {
    const response = await fetch(
        `${supabaseUrl}/storage/v1/object/sign/autopro-media/${encodeURIComponent(fileName)}`,
        {
            method: 'POST',
            headers: {
                apikey: supabaseServiceKey,
                Authorization: `Bearer ${supabaseServiceKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                expiresIn: 60,
                ...(downloadName ? { download: downloadName } : {})
            })
        }
    );
    if (!response.ok) {
        throw new Error('No se pudo generar el enlace temporal del archivo.');
    }
    const result = await response.json();
    if (typeof result.signedURL !== 'string') {
        throw new Error('Supabase devolvió un enlace temporal inválido.');
    }
    const signedPath = result.signedURL.startsWith('/storage/v1/')
        ? result.signedURL
        : result.signedURL.startsWith('/object/')
            ? `/storage/v1${result.signedURL}`
            : result.signedURL;
    const signedUrl = new URL(signedPath, supabaseUrl);
    if (signedUrl.origin !== new URL(supabaseUrl).origin) {
        throw new Error('Supabase devolvió un origen temporal inválido.');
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
        if (size > 100_000) {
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
        return normalizeStoredRoles(data);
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
        normalizeStoredRoles(data);
        const result = await update(data);
        await persistData(data);
        return result;
    });

    writeQueue = operation.catch(() => {});
    return operation;
}

function replaceData(data) {
    normalizeStoredRoles(data);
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
    const data = normalizeStoredRoles({
        ...statePayload,
        usuarios: users.map(user => ({
            id: user.id,
            nombre: user.nombre,
            email: user.email,
            rol: normalizeAccountRole(user.rol),
            activo: user.activo !== false,
            passwordSalt: user.password_salt,
            passwordHash: user.password_hash,
            fechaRegistro: user.created_at,
            suscripcion: statePayload.suscripcionesUsuarios
                && statePayload.suscripcionesUsuarios[user.id]
                ? statePayload.suscripcionesUsuarios[user.id]
                : null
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
            archivosPorModulo: item.archivos_por_modulo || [],
            fechaPublicacion: item.created_at
        }))
    });
    const contactInfo = data.informacionContacto;
    if (contactInfo
        && contactInfo.telefono === '+58 424 495 9751'
        && contactInfo.email === 'campsalejandro01@gmail.com'
        && contactInfo.direccion === 'Venezuela') {
        contactInfo.telefono = seedData.informacionContacto.telefono;
        contactInfo.email = seedData.informacionContacto.email;
        contactInfo.direccion = seedData.informacionContacto.direccion;
        await persistData(data);
    }
    return data;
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
        rol: normalizeAccountRole(user.rol),
        activo: user.activo !== false,
        fechaRegistro: user.fechaRegistro,
        suscripcion: user.suscripcion || null
    };
}

function validSubscription(subscription) {
    if (!subscription || typeof subscription !== 'object' || Array.isArray(subscription)
        || typeof subscription.plan !== 'string'
        || typeof subscription.inicio !== 'string' || typeof subscription.vence !== 'string'
        || typeof subscription.esPrueba !== 'boolean') {
        return false;
    }
    const startsAt = Date.parse(subscription.inicio);
    const expiresAt = Date.parse(subscription.vence);
    if (!Number.isFinite(startsAt) || !Number.isFinite(expiresAt) || expiresAt <= startsAt) {
        return false;
    }
    if (subscription.suspendida !== undefined && typeof subscription.suspendida !== 'boolean') {
        return false;
    }
    if (subscription.suspendida === true) {
        if (typeof subscription.suspendidaEn !== 'string'
            || !Number.isFinite(Date.parse(subscription.suspendidaEn))
            || !Number.isSafeInteger(subscription.milisegundosRestantes)
            || subscription.milisegundosRestantes <= 0) {
            return false;
        }
    } else if (subscription.suspendidaEn !== undefined
        || subscription.milisegundosRestantes !== undefined) {
        return false;
    }
    if (subscription.plan === 'Prueba') return subscription.esPrueba;
    return !subscription.esPrueba
        && (subscriptionPlanMonths.has(subscription.plan) || subscription.plan === 'Personalizado');
}

function createTrialSubscription(start = new Date()) {
    return {
        plan: 'Prueba',
        inicio: start.toISOString(),
        vence: new Date(start.getTime() + trialDurationMs).toISOString(),
        esPrueba: true
    };
}

function addCalendarMonths(date, months) {
    const result = new Date(date.getTime());
    const originalDay = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth() + months);
    const lastDay = new Date(Date.UTC(
        result.getUTCFullYear(),
        result.getUTCMonth() + 1,
        0
    )).getUTCDate();
    result.setUTCDate(Math.min(originalDay, lastDay));
    return result;
}

function hasActiveSubscription(user) {
    if (!user || normalizeAccountRole(user.rol) !== 'Técnico'
        || user.suscripcion === undefined || user.suscripcion === null) {
        return true;
    }
    return validSubscription(user.suscripcion)
        && user.suscripcion.suspendida !== true
        && Date.parse(user.suscripcion.vence) > Date.now();
}

function requireActiveSubscription(user, response) {
    if (hasActiveSubscription(user)) return true;
    sendJson(response, 403, {
        error: user && user.suscripcion && user.suscripcion.suspendida
            ? 'Tu suscripción está suspendida. Comunícate con el Administrador para reactivarla.'
            : 'Tu período de prueba o suscripción venció. Comunícate con el Administrador para renovar tu plan.'
    });
    return false;
}

function normalizeAccountRole(role) {
    return role === 'Dueño de taller' || role === 'Aprendiz' ? 'Técnico' : role;
}

function normalizeStoredRoles(data) {
    if (data.suscripcionesUsuarios === undefined) data.suscripcionesUsuarios = {};
    if (!data.suscripcionesUsuarios || typeof data.suscripcionesUsuarios !== 'object'
        || Array.isArray(data.suscripcionesUsuarios)) {
        throw new Error('La lista de suscripciones de usuarios no es válida.');
    }
    if (Array.isArray(data.usuarios)) {
        const userIds = new Set();
        data.usuarios.forEach(user => {
            if (user && typeof user.rol === 'string') {
                user.rol = normalizeAccountRole(user.rol);
            }
            if (!user || typeof user.id !== 'string') return;
            userIds.add(user.id);
            const indexedSubscription = data.suscripcionesUsuarios[user.id];
            if (indexedSubscription !== undefined && indexedSubscription !== null) {
                user.suscripcion = indexedSubscription;
            } else if (user.suscripcion !== undefined && user.suscripcion !== null) {
                data.suscripcionesUsuarios[user.id] = user.suscripcion;
            } else {
                user.suscripcion = null;
            }
        });
        Object.keys(data.suscripcionesUsuarios).forEach(userId => {
            if (!userIds.has(userId)) delete data.suscripcionesUsuarios[userId];
        });
    }
    if (!Array.isArray(data.ticketsSoporte)) data.ticketsSoporte = [];
    data.ticketsSoporte.forEach(ticket => {
        if (ticket && typeof ticket === 'object' && !Array.isArray(ticket)) {
            ticket.vistoPorStaff = ticket.vistoPorStaff === true;
            if (typeof ticket.vistoPorTecnico !== 'boolean') {
                const messages = Array.isArray(ticket.mensajes) ? ticket.mensajes : [];
                const lastMessage = messages[messages.length - 1];
                ticket.vistoPorTecnico = !lastMessage
                    || !['Administrador', 'Colaborador', supportReplyRole].includes(lastMessage.rol);
            }
        }
        if (ticket && Array.isArray(ticket.mensajes)) {
            ticket.mensajes.forEach(message => {
                if (message && typeof message.rol === 'string') {
                    message.rol = normalizeAccountRole(message.rol);
                }
            });
        }
    });
    return data;
}

function publicSupportTicket(ticket) {
    return {
        ...ticket,
        mensajes: (Array.isArray(ticket.mensajes) ? ticket.mensajes : []).map(message => {
            if (!message || !['Administrador', 'Colaborador', supportReplyRole].includes(message.rol)) {
                return message;
            }
            return {
                ...message,
                usuarioId: null,
                nombre: supportReplyRole,
                rol: supportReplyRole
            };
        })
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
            select: 'token_hash,user_id,user_data,expires_at,last_seen_at'
        });
        const rows = await supabaseRequest(`/rest/v1/autopro_sesiones?${query}`);
        if (!rows.length) return null;
        const session = {
            token,
            tokenHash,
            user: {
                ...rows[0].user_data,
                rol: normalizeAccountRole(rows[0].user_data.rol)
            },
            expiresAt: Date.parse(rows[0].expires_at),
            lastSeenAt: Date.parse(rows[0].last_seen_at)
        };
        if (isSessionIdle(session.lastSeenAt)) {
            await deleteSession(session);
            return null;
        }
        return session;
    }

    const session = sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now() || isSessionIdle(session.lastSeenAt)) {
        sessions.delete(token);
        return null;
    }
    return {
        token,
        ...session,
        user: { ...session.user, rol: normalizeAccountRole(session.user.rol) }
    };
}

async function updateSessionHeartbeat(session) {
    const now = new Date();
    if (vercelDeployment) {
        const query = new URLSearchParams({
            token_hash: `eq.${session.tokenHash}`,
            expires_at: `gt.${now.toISOString()}`,
            last_seen_at: `gt.${new Date(now.getTime() - sessionIdleTimeoutMs).toISOString()}`
        });
        const rows = await supabaseRequest(`/rest/v1/autopro_sesiones?${query}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Prefer: 'return=representation'
            },
            body: JSON.stringify({ last_seen_at: now.toISOString() })
        });
        return Array.isArray(rows) && rows.length > 0;
    }

    const currentSession = sessions.get(session.token);
    if (!currentSession || currentSession.expiresAt <= now.getTime()) {
        if (currentSession) sessions.delete(session.token);
        return false;
    }
    currentSession.lastSeenAt = now.getTime();
    return true;
}

async function getSessionActivity(userIds = null) {
    const now = Date.now();
    const selectedUserIds = userIds === null ? null : new Set(userIds);
    let activeSessions;
    if (vercelDeployment) {
        const nowIso = new Date(now).toISOString();
        const idleCutoffIso = new Date(now - sessionIdleTimeoutMs).toISOString();
        const inactiveSessionQueryParameters = {
            expires_at: `gt.${nowIso}`,
            last_seen_at: `lte.${idleCutoffIso}`
        };
        if (selectedUserIds && selectedUserIds.size === 0) {
            activeSessions = [];
        } else {
            if (selectedUserIds) {
                inactiveSessionQueryParameters.user_id =
                    `in.(${Array.from(selectedUserIds).join(',')})`;
            }
            const inactiveSessionQuery = new URLSearchParams(inactiveSessionQueryParameters);
            await supabaseRequest(`/rest/v1/autopro_sesiones?${inactiveSessionQuery}`, {
                method: 'DELETE'
            });
        }

        const queryParameters = {
            expires_at: `gt.${nowIso}`,
            last_seen_at: `gt.${idleCutoffIso}`,
            select: 'user_id,expires_at,last_seen_at'
        };
        if (!activeSessions) {
            if (selectedUserIds) {
                queryParameters.user_id = `in.(${Array.from(selectedUserIds).join(',')})`;
            }
            const query = new URLSearchParams(queryParameters);
            activeSessions = await supabaseRequest(`/rest/v1/autopro_sesiones?${query}`);
        }
    } else {
        activeSessions = [];
        for (const [token, session] of sessions) {
            if (session.expiresAt <= now || isSessionIdle(session.lastSeenAt, now)) {
                sessions.delete(token);
            } else if (!selectedUserIds || selectedUserIds.has(session.user.id)) {
                activeSessions.push({
                    user_id: session.user.id,
                    expires_at: new Date(session.expiresAt).toISOString(),
                    last_seen_at: new Date(
                        session.lastSeenAt || session.expiresAt - sessionDurationMs
                    ).toISOString()
                });
            }
        }
    }

    const activityByUser = new Map();
    const onlineUsers = new Set();
    let totalSessions = 0;
    activeSessions.forEach(activeSession => {
        const expiresAt = Date.parse(activeSession.expires_at);
        if ((selectedUserIds && !selectedUserIds.has(activeSession.user_id))
            || !Number.isFinite(expiresAt) || expiresAt <= now) {
            return;
        }
        totalSessions += 1;
        const activity = activityByUser.get(activeSession.user_id) || {
            devices: 0,
            enLinea: false
        };
        activity.devices += 1;
        const lastSeenAt = Date.parse(activeSession.last_seen_at);
        if (Number.isFinite(lastSeenAt) && lastSeenAt >= now - onlineSessionWindowMs) {
            onlineUsers.add(activeSession.user_id);
            activity.enLinea = true;
        }
        activityByUser.set(activeSession.user_id, activity);
    });

    return {
        activityByUser,
        onlineUsers,
        conectadosEnLinea: onlineUsers.size,
        sesionesActivas: totalSessions
    };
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
            fechaRegistro: new Date().toISOString(),
            suscripcion: userInput.rol === 'Técnico'
                ? createTrialSubscription()
                : null
        };
        if (user.suscripcion) data.suscripcionesUsuarios[user.id] = user.suscripcion;
        data.usuarios.push(user);
        return publicUser(user);
    });
}

async function startSession(response, user) {
    const token = randomBytes(32).toString('hex');
    const now = Date.now();
    const expiresAt = now + sessionDurationMs;
    const isBasicUser = normalizeAccountRole(user.rol) === 'Técnico';
    if (vercelDeployment) {
        const tokenHash = createHash('sha256').update(token).digest('hex');
        const sessionData = {
            token_hash: tokenHash,
            user_id: user.id,
            user_data: publicUser(user),
            expires_at: new Date(expiresAt).toISOString(),
            last_seen_at: new Date(now).toISOString()
        };
        if (isBasicUser) {
            const inactiveQuery = new URLSearchParams({
                user_id: `eq.${user.id}`,
                expires_at: `gt.${new Date(now).toISOString()}`,
                last_seen_at: `lte.${new Date(now - sessionIdleTimeoutMs).toISOString()}`
            });
            await supabaseRequest(`/rest/v1/autopro_sesiones?${inactiveQuery}`, {
                method: 'DELETE'
            });
            const created = await supabaseRequest('/rest/v1/rpc/create_autopro_session', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    p_token_hash: sessionData.token_hash,
                    p_user_id: sessionData.user_id,
                    p_user_data: sessionData.user_data,
                    p_expires_at: sessionData.expires_at
                })
            });
            if (created !== true) return false;
        } else {
            await supabaseRequest('/rest/v1/autopro_sesiones', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
                body: JSON.stringify(sessionData)
            });
        }
    } else {
        const now = Date.now();
        let activeUserSessions = 0;
        for (const [sessionToken, session] of sessions) {
            if (session.expiresAt <= now || isSessionIdle(session.lastSeenAt, now)) {
                sessions.delete(sessionToken);
            } else if (isBasicUser && session.user.id === user.id) {
                activeUserSessions += 1;
            }
        }
        if (isBasicUser && activeUserSessions >= basicUserSessionLimit) return false;
        sessions.set(token, { user, expiresAt, lastSeenAt: now });
    }
    setSessionCookie(response, token, sessionDurationMs / 1000);
    return true;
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
        const revokedSessions = await supabaseRequest(`/rest/v1/autopro_sesiones?${query}`, {
            method: 'DELETE',
            headers: { Prefer: 'return=representation' }
        });
        return Array.isArray(revokedSessions) ? revokedSessions.length : 0;
    }
    let revokedCount = 0;
    for (const [token, session] of sessions) {
        if (session.user.id === user.id
            || session.user.email.toLowerCase() === user.email.toLowerCase()) {
            sessions.delete(token);
            revokedCount += 1;
        }
    }
    return revokedCount;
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
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif'
    }[extension];
}

function validMediaSignature(extension, file) {
    const imageType = imageTypeFromExtension(extension);
    if (imageType) return validImageSignature(imageType, file);
    if (extension === '.pdf') return file.subarray(0, 5).toString('ascii') === '%PDF-';
    if (extension === '.doc' || extension === '.xls') {
        return file.length >= 8
            && file.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
    }
    if (extension === '.docx' || extension === '.xlsx') {
        return file.length >= 4
            && file.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    }
    return false;
}

function validateModuleAttachments(input) {
    if (!Array.isArray(input) || input.length > 20) {
        throw new Error('La lista de archivos por módulo no es válida.');
    }
    const seenUrls = new Set();
    let totalFiles = 0;
    return input.map(entry => {
        if (!entry || typeof entry.modulo !== 'string'
            || !entry.modulo.trim() || entry.modulo.length > 100
            || !Array.isArray(entry.archivos) || entry.archivos.length > 10) {
            throw new Error('Cada archivo debe estar asociado a uno de los módulos y no superar 10 archivos por módulo.');
        }
        const files = entry.archivos.map(file => {
            if (!file || !isAllowedMediaUrl(file.url)
                || typeof file.nombre !== 'string' || file.nombre.length < 1 || file.nombre.length > 120) {
                throw new Error('La referencia de uno de los archivos no es válida.');
            }
            const extension = path.extname(mediaFileName(file.url)).toLowerCase();
            if (!mediaTypesByExtension[extension]) {
                throw new Error('El formato de uno de los archivos no está permitido.');
            }
            if (seenUrls.has(file.url)) throw new Error('No se puede adjuntar el mismo archivo más de una vez.');
            seenUrls.add(file.url);
            totalFiles += 1;
            if (totalFiles > 50) throw new Error('Una publicación admite como máximo 50 archivos adjuntos.');
            return {
                url: file.url,
                nombre: path.basename(file.nombre),
                tipo: mediaTypesByExtension[extension]
            };
        });
        return { modulo: entry.modulo.trim(), archivos: files };
    }).filter(entry => entry.archivos.length);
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
    const userIds = new Set();
    for (const user of data.usuarios) {
        if (!user || typeof user.email !== 'string' || typeof user.nombre !== 'string'
            || ![...accountRoles, 'Dueño de taller', 'Aprendiz'].includes(user.rol)
            || !/^(?:[a-f0-9]{2}){4,64}$/i.test(user.passwordSalt || '')
            || !/^[a-f0-9]{128}$/i.test(user.passwordHash || '')
            || (user.suscripcion !== undefined && user.suscripcion !== null
                && !validSubscription(user.suscripcion))) {
            throw new Error('El respaldo contiene una cuenta de usuario inválida.');
        }
        const normalizedEmail = user.email.toLowerCase();
        if (emails.has(normalizedEmail)) throw new Error('El respaldo contiene correos duplicados.');
        emails.add(normalizedEmail);
        if (typeof user.id === 'string') userIds.add(user.id);
    }
    if (data.suscripcionesUsuarios !== undefined) {
        if (!data.suscripcionesUsuarios || typeof data.suscripcionesUsuarios !== 'object'
            || Array.isArray(data.suscripcionesUsuarios)) {
            throw new Error('El respaldo contiene una lista de suscripciones inválida.');
        }
        Object.entries(data.suscripcionesUsuarios).forEach(([userId, subscription]) => {
            if (!userIds.has(userId) || !validSubscription(subscription)) {
                throw new Error('El respaldo contiene una suscripción de usuario inválida.');
            }
        });
    }
    if (data.ticketsSoporte !== undefined && !Array.isArray(data.ticketsSoporte)) {
        throw new Error('El respaldo contiene una lista de consultas de soporte inválida.');
    }
    (Array.isArray(data.ticketsSoporte) ? data.ticketsSoporte : []).forEach(ticket => {
        if (!ticket || typeof ticket.id !== 'string' || typeof ticket.usuarioId !== 'string'
            || typeof ticket.nombreUsuario !== 'string'
            || !supportTopics.includes(ticket.tema)
            || typeof ticket.asunto !== 'string' || !ticket.asunto.trim() || ticket.asunto.length > 120
            || !['Pendiente', 'Respondida'].includes(ticket.estado)
            || (ticket.vistoPorStaff !== undefined && typeof ticket.vistoPorStaff !== 'boolean')
            || (ticket.vistoPorTecnico !== undefined && typeof ticket.vistoPorTecnico !== 'boolean')
            || !Array.isArray(ticket.mensajes) || ticket.mensajes.length < 1) {
            throw new Error('El respaldo contiene una consulta de soporte inválida.');
        }
        ticket.mensajes.forEach(message => {
            if (!message || typeof message.id !== 'string'
                || ![...accountRoles, 'Dueño de taller', 'Aprendiz', supportReplyRole].includes(message.rol)
                || typeof message.nombre !== 'string'
                || typeof message.mensaje !== 'string' || !message.mensaje.trim()
                || message.mensaje.length > 4000) {
                throw new Error('El respaldo contiene un mensaje de soporte inválido.');
            }
        });
    });
    if (!data.usuarios.some(user => user.rol === 'Administrador')) {
        throw new Error('El respaldo debe conservar al menos una cuenta administradora.');
    }

    const mediaEntries = new Map();
    for (const entry of archiveEntries) {
        if (entry.entryName === 'data.json') continue;
        const match = entry.entryName.match(/^uploads\/([a-f0-9-]+\.(png|jpg|jpeg|webp|gif|pdf|doc|docx|xls|xlsx))$/);
        if (!match || entry.isDirectory || entry.header.size > 5 * 1024 * 1024) {
            throw new Error('El ZIP contiene archivos no permitidos.');
        }
        if (mediaEntries.has(entry.entryName)) throw new Error('El ZIP contiene archivos duplicados.');
        mediaEntries.set(entry.entryName, entry);
    }

    for (const publication of data.publicaciones) {
        if (!publication || typeof publication.titulo !== 'string'
            || typeof publication.contenido !== 'string') {
            throw new Error('El respaldo contiene una publicación inválida.');
        }
        if (publication.imagen) {
            if (!isAllowedImageUrl(publication.imagen)
                || !mediaEntries.has(`uploads/${imageFileName(publication.imagen)}`)) {
                throw new Error('Falta una imagen de una publicación en el ZIP.');
            }
        }
        for (const entry of Array.isArray(publication.archivosPorModulo) ? publication.archivosPorModulo : []) {
            if (!entry || !Array.isArray(entry.archivos)) {
                throw new Error('El respaldo contiene archivos de módulo inválidos.');
            }
            for (const file of entry.archivos) {
                if (!file || !isAllowedMediaUrl(file.url)
                    || !mediaEntries.has(`uploads/${mediaFileName(file.url)}`)) {
                    throw new Error('Falta un archivo adjunto de una publicación en el ZIP.');
                }
            }
        }
    }

    return mediaEntries;
}

async function createBackupArchive(data) {
    const archive = new AdmZip();
    archive.addFile('data.json', Buffer.from(`${JSON.stringify(data, null, 2)}\n`, 'utf8'));
    const mediaPaths = new Set();
    data.publicaciones.forEach(publication => {
        if (publication.imagen) mediaPaths.add(publication.imagen);
        (Array.isArray(publication.archivosPorModulo) ? publication.archivosPorModulo : [])
            .forEach(entry => (Array.isArray(entry.archivos) ? entry.archivos : [])
                .forEach(file => mediaPaths.add(file.url)));
    });

    for (const mediaPath of mediaPaths) {
        if (!isAllowedMediaUrl(mediaPath)) {
            throw new Error('Una publicación contiene una referencia de archivo inválida.');
        }
        const fileName = mediaFileName(mediaPath);
        let file;
        if (mediaPath.startsWith('/uploads/') && !supabaseEnabled) {
            file = await fs.readFile(path.join(uploadDirectory, fileName));
        } else if (supabaseEnabled) {
            file = await downloadSupabaseMedia(fileName);
        } else {
            const response = await fetch(mediaPath);
            if (!response.ok) throw new Error(`No se pudo descargar el archivo ${fileName} para el respaldo.`);
            file = Buffer.from(await response.arrayBuffer());
        }
        if (!validMediaSignature(path.extname(fileName).toLowerCase(), file)) {
            throw new Error(`El archivo ${fileName} está dañado o tiene un formato inesperado.`);
        }
        archive.addFile(`uploads/${fileName}`, file);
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

async function staffOnly(request, response) {
    const session = await getSession(request);
    if (session && ['Administrador', 'Colaborador'].includes(session.user.rol)) return session;
    sendJson(response, 403, { error: 'Se requiere una cuenta de administrador o colaborador.' });
    return null;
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
        try {
            let session = await getSession(request);
            if (session && !await updateSessionHeartbeat(session)) session = null;
            sendJson(response, 200, { usuario: session ? publicUser(session.user) : null });
        } catch (error) {
            console.error('No se pudo actualizar la actividad de la sesión:', error);
            sendJson(response, 500, { error: 'No se pudo actualizar la actividad de la sesión.' });
        }
        return;
    }

    if (pathname === '/api/soporte' && ['GET', 'POST'].includes(request.method)) {
        const session = await getSession(request);
        if (!session) {
            sendJson(response, 401, { error: 'Inicia sesión para consultar el soporte técnico.' });
            return;
        }
        if (!requireActiveSubscription(session.user, response)) return;
        if (request.method === 'GET') {
            try {
                const data = await readData();
                const isStaff = ['Administrador', 'Colaborador'].includes(session.user.rol);
                const tickets = (Array.isArray(data.ticketsSoporte) ? data.ticketsSoporte : [])
                    .filter(ticket => isStaff || ticket.usuarioId === session.user.id)
                    .sort((left, right) => Date.parse(right.actualizadoEn) - Date.parse(left.actualizadoEn))
                    .map(publicSupportTicket);
                sendJson(response, 200, tickets);
            } catch (error) {
                console.error('No se pudieron leer las consultas de soporte:', error);
                sendJson(response, 500, { error: 'No se pudieron leer las consultas de soporte.' });
            }
            return;
        }

        if (session.user.rol !== 'Técnico') {
            sendJson(response, 403, { error: 'Solo las cuentas técnicas pueden crear consultas de soporte.' });
            return;
        }
        let input;
        try {
            input = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
            });
            return;
        }
        const tema = input && typeof input.tema === 'string' ? input.tema.trim() : '';
        const asunto = input && typeof input.asunto === 'string' ? input.asunto.trim() : '';
        const mensaje = input && typeof input.mensaje === 'string' ? input.mensaje.trim() : '';
        if (!supportTopics.includes(tema) || !asunto || asunto.length > 120
            || !mensaje || mensaje.length > 4000) {
            sendJson(response, 400, { error: 'Revisa el tipo de consulta, el asunto y el mensaje (máximo 4.000 caracteres).' });
            return;
        }
        try {
            const ticket = await updateData(data => {
                if (!Array.isArray(data.ticketsSoporte)) data.ticketsSoporte = [];
                const fecha = new Date().toISOString();
                const created = {
                    id: randomUUID(),
                    usuarioId: session.user.id,
                    nombreUsuario: session.user.nombre,
                    tema,
                    asunto,
                    estado: 'Pendiente',
                    vistoPorStaff: false,
                    vistoPorTecnico: true,
                    creadoEn: fecha,
                    actualizadoEn: fecha,
                    mensajes: [{
                        id: randomUUID(),
                        usuarioId: session.user.id,
                        nombre: session.user.nombre,
                        rol: 'Técnico',
                        mensaje,
                        fecha
                    }]
                };
                data.ticketsSoporte.unshift(created);
                return created;
            });
            sendJson(response, 201, { ticket: publicSupportTicket(ticket) });
        } catch (error) {
            console.error('No se pudo crear la consulta de soporte:', error);
            sendJson(response, 500, { error: 'No se pudo crear la consulta de soporte.' });
        }
        return;
    }

    const supportInboxStateMatch = request.method === 'PATCH'
        ? pathname.match(/^\/api\/soporte\/([a-f0-9-]+)\/bandeja$/i)
        : null;
    if (supportInboxStateMatch) {
        if (!await staffOnly(request, response)) return;
        let input;
        try {
            input = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
            });
            return;
        }
        if (!input || typeof input.visto !== 'boolean') {
            sendJson(response, 400, { error: 'El estado de lectura debe ser visto o pendiente.' });
            return;
        }
        try {
            const ticket = await updateData(data => {
                const tickets = Array.isArray(data.ticketsSoporte) ? data.ticketsSoporte : [];
                const found = tickets.find(item => item.id === supportInboxStateMatch[1]);
                if (!found) {
                    const error = new Error('No se encontró la consulta de soporte.');
                    error.statusCode = 404;
                    throw error;
                }
                found.vistoPorStaff = input.visto;
                return found;
            });
            sendJson(response, 200, { ticket: publicSupportTicket(ticket) });
        } catch (error) {
            if (error.statusCode === 404) {
                sendJson(response, 404, { error: error.message });
            } else {
                console.error('No se pudo actualizar el estado de lectura del soporte:', error);
                sendJson(response, 500, { error: 'No se pudo actualizar el estado de lectura.' });
            }
        }
        return;
    }

    const supportReceiptMatch = request.method === 'PATCH'
        ? pathname.match(/^\/api\/soporte\/([a-f0-9-]+)\/lectura$/i)
        : null;
    if (supportReceiptMatch) {
        const session = await getSession(request);
        if (!session) {
            sendJson(response, 401, { error: 'Inicia sesión para actualizar el estado de lectura.' });
            return;
        }
        if (session.user.rol !== 'Técnico') {
            sendJson(response, 403, { error: 'Solo las cuentas técnicas pueden marcar sus consultas como leídas.' });
            return;
        }
        if (!requireActiveSubscription(session.user, response)) return;
        let input;
        try {
            input = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
            });
            return;
        }
        if (!input || typeof input.visto !== 'boolean') {
            sendJson(response, 400, { error: 'El estado de lectura debe ser visto o pendiente.' });
            return;
        }
        try {
            const ticket = await updateData(data => {
                const tickets = Array.isArray(data.ticketsSoporte) ? data.ticketsSoporte : [];
                const found = tickets.find(item => item.id === supportReceiptMatch[1]);
                if (!found) {
                    const error = new Error('No se encontró la consulta de soporte.');
                    error.statusCode = 404;
                    throw error;
                }
                if (found.usuarioId !== session.user.id) {
                    const error = new Error('No tienes permiso para actualizar esta consulta.');
                    error.statusCode = 403;
                    throw error;
                }
                found.vistoPorTecnico = input.visto;
                return found;
            });
            sendJson(response, 200, { ticket: publicSupportTicket(ticket) });
        } catch (error) {
            if ([403, 404].includes(error.statusCode)) {
                sendJson(response, error.statusCode, { error: error.message });
            } else {
                console.error('No se pudo actualizar el estado de lectura de la consulta:', error);
                sendJson(response, 500, { error: 'No se pudo actualizar el estado de lectura.' });
            }
        }
        return;
    }

    const supportReplyMatch = request.method === 'POST'
        ? pathname.match(/^\/api\/soporte\/([a-f0-9-]+)\/respuestas$/i)
        : null;
    if (supportReplyMatch) {
        const session = await getSession(request);
        if (!session) {
            sendJson(response, 401, { error: 'Inicia sesión para responder una consulta.' });
            return;
        }
        if (!requireActiveSubscription(session.user, response)) return;
        let input;
        try {
            input = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
            });
            return;
        }
        const mensaje = input && typeof input.mensaje === 'string' ? input.mensaje.trim() : '';
        if (!mensaje || mensaje.length > 4000) {
            sendJson(response, 400, { error: 'Escribe una respuesta de hasta 4.000 caracteres.' });
            return;
        }
        try {
            const ticket = await updateData(data => {
                const tickets = Array.isArray(data.ticketsSoporte) ? data.ticketsSoporte : [];
                const found = tickets.find(item => item.id === supportReplyMatch[1]);
                if (!found) {
                    const error = new Error('No se encontró la consulta de soporte.');
                    error.statusCode = 404;
                    throw error;
                }
                const isStaff = ['Administrador', 'Colaborador'].includes(session.user.rol);
                if (!isStaff && (session.user.rol !== 'Técnico' || found.usuarioId !== session.user.id)) {
                    const error = new Error('No tienes permiso para responder esta consulta.');
                    error.statusCode = 403;
                    throw error;
                }
                const fecha = new Date().toISOString();
                if (!Array.isArray(found.mensajes)) found.mensajes = [];
                found.mensajes.push({
                    id: randomUUID(),
                    usuarioId: isStaff ? null : session.user.id,
                    nombre: isStaff ? supportReplyRole : session.user.nombre,
                    rol: isStaff ? supportReplyRole : session.user.rol,
                    mensaje,
                    fecha
                });
                found.estado = isStaff ? 'Respondida' : 'Pendiente';
                found.vistoPorStaff = isStaff;
                found.vistoPorTecnico = !isStaff;
                found.actualizadoEn = fecha;
                return found;
            });
            sendJson(response, 200, { ticket: publicSupportTicket(ticket) });
        } catch (error) {
            if ([403, 404].includes(error.statusCode)) {
                sendJson(response, error.statusCode, { error: error.message });
            } else {
                console.error('No se pudo responder la consulta de soporte:', error);
                sendJson(response, 500, { error: 'No se pudo responder la consulta de soporte.' });
            }
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/usuario/contenido') {
        const session = await getSession(request);
        if (!session) {
            sendJson(response, 401, { error: 'Inicia sesión para consultar la biblioteca.' });
            return;
        }
        if (!requireActiveSubscription(session.user, response)) return;
        try {
            const data = await readData();
            const publicaciones = Array.isArray(data.publicaciones)
                ? data.publicaciones.map(item => ({
                    id: item.id,
                    titulo: item.titulo || '',
                    marca: item.marca || '',
                    modelo: item.modelo || '',
                    anio: item.anio ?? null,
                    motor: item.motor || '',
                    modulo: item.modulo || '',
                    imagen: protectedImageUrl(item.imagen),
                    archivosPorModulo: mapModuleAttachments(item.archivosPorModulo),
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
        const session = await getSession(request);
        if (!session) {
            sendJson(response, 401, { error: 'Inicia sesión para consultar la biblioteca.' });
            return;
        }
        if (!requireActiveSubscription(session.user, response)) return;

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
        if (!nombre || nombre.length > 100 || !validEmail(email)
            || password.length < 6 || password.length > 128) {
            sendJson(response, 400, {
                error: 'Revisa el nombre, el correo y la contraseña (6 a 128 caracteres).'
            });
            return;
        }

        try {
            const user = await createUser({ nombre, email, password, rol: 'Técnico' });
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
            const activity = await getSessionActivity(users.map(user => user.id));
            sendJson(response, 200, {
                usuarios: users.map(user => {
                    const userActivity = activity.activityByUser.get(user.id);
                    return {
                        ...user,
                        dispositivosActivos: userActivity ? userActivity.devices : 0,
                        enLinea: userActivity ? userActivity.enLinea : false
                    };
                }),
                conectadosEnLinea: activity.conectadosEnLinea,
                sesionesActivas: activity.sesionesActivas
            });
        } catch (error) {
            console.error('No se pudieron leer las cuentas:', error);
            sendJson(response, 500, { error: 'No se pudieron leer las cuentas.' });
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/admin/actividad') {
        if (!await adminOnly(request, response)) return;
        try {
            const activity = await getSessionActivity();
            sendJson(response, 200, {
                usuarios: Array.from(activity.activityByUser, ([id, userActivity]) => ({
                    id,
                    dispositivosActivos: userActivity.devices,
                    enLinea: userActivity.enLinea
                })),
                conectadosEnLinea: activity.conectadosEnLinea,
                sesionesActivas: activity.sesionesActivas
            });
        } catch (error) {
            console.error('No se pudo leer la actividad de las cuentas:', error);
            sendJson(response, 500, { error: 'No se pudo leer la actividad de las cuentas.' });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/admin/usuarios') {
        const staff = await staffOnly(request, response);
        if (!staff) return;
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
        const rol = staff.user.rol === 'Colaborador' ? 'Técnico' : userInput.rol;
        if (!nombre || nombre.length > 100 || !validEmail(email)
            || password.length < 6 || password.length > 128
            || !accountRoles.includes(rol)) {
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

    const adminSubscriptionMatch = request.method === 'PATCH'
        ? pathname.match(/^\/api\/admin\/usuarios\/([a-f0-9-]+)\/suscripcion$/i)
        : null;
    if (adminSubscriptionMatch) {
        if (!await adminOnly(request, response)) return;
        let input;
        try {
            input = await readRequestBody(request);
        } catch (error) {
            sendJson(response, error.statusCode || 400, {
                error: error.statusCode === 413 ? error.message : 'El cuerpo JSON no es válido.'
            });
            return;
        }
        const subscriptionAction = input && input.action;
        if (subscriptionAction && !['suspend', 'resume'].includes(subscriptionAction)) {
            sendJson(response, 400, { error: 'La acción para la suscripción no es válida.' });
            return;
        }
        if (['suspend', 'resume'].includes(subscriptionAction) && input.plan === undefined) {
            try {
                const user = await updateData(data => {
                    const users = Array.isArray(data.usuarios) ? data.usuarios : [];
                    const found = users.find(item => item.id === adminSubscriptionMatch[1]);
                    if (!found) {
                        const error = new Error('No se encontró la cuenta solicitada.');
                        error.statusCode = 404;
                        throw error;
                    }
                    if (normalizeAccountRole(found.rol) !== 'Técnico') {
                        const error = new Error('Solo se pueden suspender planes de cuentas Técnico.');
                        error.statusCode = 400;
                        throw error;
                    }
                    const subscription = found.suscripcion;
                    const now = new Date();
                    if (!validSubscription(subscription)) {
                        const error = new Error('La cuenta no tiene un plan válido para esta acción.');
                        error.statusCode = 409;
                        throw error;
                    }
                    if (subscriptionAction === 'suspend') {
                        if (subscription.suspendida === true
                            || Date.parse(subscription.vence) <= now.getTime()) {
                            const error = new Error('Solo se puede suspender un plan vigente y activo.');
                            error.statusCode = 409;
                            throw error;
                        }
                        found.suscripcion = {
                            ...subscription,
                            suspendida: true,
                            suspendidaEn: now.toISOString(),
                            milisegundosRestantes: Date.parse(subscription.vence) - now.getTime()
                        };
                    } else {
                        if (subscription.suspendida !== true) {
                            const error = new Error('El plan no está suspendido.');
                            error.statusCode = 409;
                            throw error;
                        }
                        const resumedExpiry = new Date(
                            now.getTime() + subscription.milisegundosRestantes
                        );
                        if (!Number.isFinite(resumedExpiry.getTime())) {
                            const error = new Error('No se pudo calcular una nueva fecha de vencimiento.');
                            error.statusCode = 409;
                            throw error;
                        }
                        const resumedSubscription = { ...subscription };
                        resumedSubscription.vence = resumedExpiry.toISOString();
                        resumedSubscription.suspendida = false;
                        delete resumedSubscription.suspendidaEn;
                        delete resumedSubscription.milisegundosRestantes;
                        found.suscripcion = resumedSubscription;
                    }
                    data.suscripcionesUsuarios[found.id] = found.suscripcion;
                    return found;
                });
                await revokeUserSessions(user);
                sendJson(response, 200, { ok: true, usuario: publicUser(user) });
            } catch (error) {
                if ([400, 404, 409].includes(error.statusCode)) {
                    sendJson(response, error.statusCode, { error: error.message });
                } else {
                    console.error('No se pudo actualizar la suspensión de la suscripción:', error);
                    sendJson(response, 500, { error: 'No se pudo actualizar la suscripción.' });
                }
            }
            return;
        }
        if (subscriptionAction) {
            sendJson(response, 400, { error: 'No combines una acción de suspensión con la asignación de un plan.' });
            return;
        }

        if (!input || typeof input.plan !== 'string'
            || (!subscriptionPlanMonths.has(input.plan) && input.plan !== 'Personalizado')) {
            sendJson(response, 400, { error: 'Selecciona un plan válido o una vigencia personalizada.' });
            return;
        }
        const hasCustomDays = input.dias !== undefined;
        const hasCustomExpiry = input.vence !== undefined;
        const isCustomPlan = input.plan === 'Personalizado';
        const hasValidCustomDays = Number.isSafeInteger(input.dias) && input.dias > 0;
        const customExpiry = hasCustomExpiry && typeof input.vence === 'string'
            ? Date.parse(input.vence)
            : NaN;
        if ((isCustomPlan && (hasCustomDays === hasCustomExpiry
                || (hasCustomDays && !hasValidCustomDays)))
            || (!isCustomPlan && (hasCustomDays || hasCustomExpiry))) {
            sendJson(response, 400, {
                error: 'Para una vigencia personalizada, indica solo una cantidad de días o una fecha futura.'
            });
            return;
        }
        if (hasCustomExpiry
            && (!Number.isFinite(customExpiry) || customExpiry <= Date.now())) {
            sendJson(response, 400, { error: 'La fecha de vencimiento debe ser válida y futura.' });
            return;
        }
        if (hasCustomDays) {
            const customExpiryFromDays = Date.now() + input.dias * 24 * 60 * 60 * 1000;
            if (!Number.isFinite(customExpiryFromDays)
                || !Number.isFinite(new Date(customExpiryFromDays).getTime())) {
                sendJson(response, 400, { error: 'La cantidad de días está fuera del rango permitido.' });
                return;
            }
        }
        try {
            const user = await updateData(data => {
                const users = Array.isArray(data.usuarios) ? data.usuarios : [];
                const found = users.find(item => item.id === adminSubscriptionMatch[1]);
                if (!found) {
                    const error = new Error('No se encontró la cuenta solicitada.');
                    error.statusCode = 404;
                    throw error;
                }
                if (normalizeAccountRole(found.rol) !== 'Técnico') {
                    const error = new Error('Solo se pueden asignar planes a cuentas Técnico.');
                    error.statusCode = 400;
                    throw error;
                }
                const now = new Date();
                const currentSubscription = found.suscripcion;
                const samePlanRenewal = !isCustomPlan
                    && currentSubscription
                    && !currentSubscription.esPrueba
                    && currentSubscription.plan === input.plan;
                const isSuspended = currentSubscription && currentSubscription.suspendida === true;
                let startsAt = now;
                let expiresAt;
                if (hasCustomDays) {
                    expiresAt = new Date(now.getTime() + input.dias * 24 * 60 * 60 * 1000);
                } else if (hasCustomExpiry) {
                    expiresAt = new Date(customExpiry);
                } else if (isSuspended && samePlanRenewal) {
                    const renewedUntil = addCalendarMonths(
                        now,
                        subscriptionPlanMonths.get(input.plan)
                    );
                    expiresAt = new Date(
                        now.getTime()
                        + currentSubscription.milisegundosRestantes
                        + renewedUntil.getTime()
                        - now.getTime()
                    );
                } else {
                    const existingExpiry = currentSubscription
                        ? Date.parse(currentSubscription.vence)
                        : NaN;
                    if (!isSuspended && samePlanRenewal
                        && Number.isFinite(existingExpiry) && existingExpiry > now.getTime()) {
                        startsAt = new Date(existingExpiry);
                    }
                    expiresAt = addCalendarMonths(startsAt, subscriptionPlanMonths.get(input.plan));
                }
                if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= now) {
                    const error = new Error('La fecha de vencimiento calculada no es válida.');
                    error.statusCode = 400;
                    throw error;
                }
                const newSubscription = {
                    plan: input.plan,
                    inicio: startsAt.toISOString(),
                    vence: expiresAt.toISOString(),
                    esPrueba: false
                };
                if (hasCustomDays) newSubscription.diasAsignados = input.dias;
                if (isSuspended) {
                    newSubscription.suspendida = true;
                    newSubscription.suspendidaEn = now.toISOString();
                    newSubscription.milisegundosRestantes = expiresAt.getTime() - now.getTime();
                }
                found.suscripcion = newSubscription;
                data.suscripcionesUsuarios[found.id] = found.suscripcion;
                return found;
            });
            await revokeUserSessions(user);
            sendJson(response, 200, { ok: true, usuario: publicUser(user) });
        } catch (error) {
            if ([400, 404, 409].includes(error.statusCode)) {
                sendJson(response, error.statusCode, { error: error.message });
            } else {
                console.error('No se pudo asignar la suscripción:', error);
                sendJson(response, 500, { error: 'No se pudo asignar el plan.' });
            }
        }
        return;
    }

    const adminCloseSessionsMatch = request.method === 'POST'
        ? pathname.match(/^\/api\/admin\/usuarios\/([a-f0-9-]+)\/sesiones$/i)
        : null;
    if (adminCloseSessionsMatch) {
        const session = await getSession(request);
        if (!session || session.user.rol !== 'Administrador') {
            sendJson(response, 403, { error: 'Se requiere una sesión de administrador.' });
            return;
        }
        const userId = adminCloseSessionsMatch[1];
        if (userId === session.user.id) {
            sendJson(response, 409, {
                error: 'No puedes cerrar todas las sesiones de tu propia cuenta administradora.'
            });
            return;
        }
        try {
            const data = await readData();
            const user = (Array.isArray(data.usuarios) ? data.usuarios : [])
                .find(item => item.id === userId);
            if (!user) {
                sendJson(response, 404, { error: 'No se encontró la cuenta solicitada.' });
                return;
            }
            const sesionesCerradas = await revokeUserSessions(user);
            sendJson(response, 200, { ok: true, sesionesCerradas });
        } catch (error) {
            console.error('No se pudieron cerrar las sesiones de la cuenta:', error);
            sendJson(response, 500, { error: 'No se pudieron cerrar las sesiones de la cuenta.' });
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
                        || !accountRoles.includes(rol)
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
                    const wasTechnician = normalizeAccountRole(user.rol) === 'Técnico';
                    user.nombre = nombre;
                    user.email = email;
                    user.rol = rol;
                    if (password) Object.assign(user, await passwordCredentials(password));
                    if (!wasTechnician && rol === 'Técnico' && !user.suscripcion) {
                        user.suscripcion = createTrialSubscription();
                        data.suscripcionesUsuarios[user.id] = user.suscripcion;
                    }
                } else if (request.method === 'PATCH') {
                    if (typeof input.activo !== 'boolean') {
                        const error = new Error('El estado de la cuenta no es válido.');
                        error.statusCode = 400;
                        throw error;
                    }
                    user.activo = input.activo;
                } else {
                    data.usuarios = users.filter(item => item.id !== userId);
                    delete data.suscripcionesUsuarios[userId];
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
        if (!await staffOnly(request, response)) return;
        try {
            const data = await readData();
            const publications = Array.isArray(data.publicaciones)
                ? data.publicaciones.map(item => ({
                    id: item.id,
                    marca: item.marca || '',
                    modelo: item.modelo || '',
                    anio: item.anio ?? null,
                    motor: item.motor || '',
                    modulo: item.modulo || '',
                    imagen: item.imagen,
                    imagenProtegida: protectedImageUrl(item.imagen),
                    archivosPorModulo: mapModuleAttachments(item.archivosPorModulo, true),
                    fechaPublicacion: item.fechaPublicacion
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
            sendJson(response, 500, { error: 'No se pudo crear el respaldo. Verifica que los archivos vinculados existan.' });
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
        let mediaEntries;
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
            mediaEntries = validateBackupData(importedData, entries);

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

        const newMediaFiles = [];
        try {
            if (!supabaseEnabled) await fs.mkdir(uploadDirectory, { recursive: true });
            for (const [archivePath, entry] of mediaEntries) {
                const file = entry.getData();
                const extension = path.extname(archivePath.slice('uploads/'.length)).toLowerCase();
                if (!Buffer.isBuffer(file) || file.length !== entry.header.size
                    || !validMediaSignature(extension, file)) {
                    throw new Error('Un archivo del respaldo está dañado o no coincide con su extensión.');
                }
                const fileName = `${randomUUID()}${extension}`;
                let restoredUrl;
                if (supabaseEnabled) {
                    const contentType = mediaTypesByExtension[extension];
                    await supabaseRequest(`/storage/v1/object/autopro-media/${fileName}`, {
                        method: 'POST',
                        headers: { 'Content-Type': contentType, 'x-upsert': 'false' },
                        body: file
                    });
                    restoredUrl = `${supabaseUrl}/storage/v1/object/public/autopro-media/${fileName}`;
                } else {
                    await fs.writeFile(path.join(uploadDirectory, fileName), file, { flag: 'wx' });
                    newMediaFiles.push(fileName);
                    restoredUrl = `/uploads/${fileName}`;
                }
                importedData.publicaciones.forEach(publication => {
                    if (publication.imagen && mediaFileName(publication.imagen) === archivePath.slice('uploads/'.length)) {
                        publication.imagen = restoredUrl;
                    }
                    (Array.isArray(publication.archivosPorModulo) ? publication.archivosPorModulo : [])
                        .forEach(moduleEntry => (Array.isArray(moduleEntry.archivos) ? moduleEntry.archivos : [])
                            .forEach(moduleFile => {
                                if (mediaFileName(moduleFile.url) === archivePath.slice('uploads/'.length)) {
                                    moduleFile.url = restoredUrl;
                                }
                            }));
                });
            }
            await replaceData(importedData);
            await revokeAllSessions();
            sendJson(response, 200, {
                ok: true,
                publicaciones: importedData.publicaciones.length,
                archivos: mediaEntries.size
            });
        } catch (error) {
            await Promise.all(newMediaFiles.map(fileName => fs.unlink(path.join(uploadDirectory, fileName)).catch(() => {})));
            console.error('No se pudo importar el respaldo:', error);
            sendJson(response, 500, { error: error.message || 'No se pudo importar el respaldo.' });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/admin/archivos-modulo') {
        if (!await staffOnly(request, response)) return;
        if (supabaseEnabled) {
            try {
                await supabaseRequest('/rest/v1/autopro_publicaciones?select=archivos_por_modulo&limit=0');
            } catch (error) {
                if (error.statusCode === 400) {
                    sendJson(response, 503, {
                        error: 'Actualiza el esquema de Supabase ejecutando supabase/schema.sql antes de adjuntar archivos.'
                    });
                    return;
                }
                console.error('No se pudo verificar el esquema de archivos por módulo:', error);
                sendJson(response, 502, { error: 'No se pudo verificar el almacenamiento de archivos.' });
                return;
            }
        }
        const contentType = (request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (!Object.values(mediaTypesByExtension).includes(contentType)) {
            sendJson(response, 415, { error: 'Formato no permitido. Usa PDF, imágenes, DOC/DOCX o XLS/XLSX.' });
            return;
        }

        let originalName;
        try {
            originalName = decodeURIComponent(request.headers['x-file-name'] || '');
        } catch {
            sendJson(response, 400, { error: 'El nombre del archivo no es válido.' });
            return;
        }
        const safeName = path.basename(originalName).replace(/[^\p{L}\p{N}._ -]/gu, '').trim();
        const extension = path.extname(safeName).toLowerCase();
        if (!safeName || safeName.length > 120 || mediaTypesByExtension[extension] !== contentType) {
            sendJson(response, 400, { error: 'El nombre del archivo debe incluir una extensión compatible con su formato.' });
            return;
        }

        try {
            const file = await readBinaryBody(
                request,
                imageUploadLimit,
                `El archivo excede el límite de ${Math.floor(imageUploadLimit / (1024 * 1024))} MB.`
            );
            if (!file.length || !validMediaSignature(extension, file)) {
                sendJson(response, 400, { error: 'El contenido no coincide con el tipo de archivo indicado.' });
                return;
            }
            if (!supabaseEnabled) await fs.mkdir(uploadDirectory, { recursive: true });
            const storedName = `${randomUUID()}${extension}`;
            let url;
            if (supabaseEnabled) {
                await supabaseRequest(`/storage/v1/object/autopro-media/${storedName}`, {
                    method: 'POST',
                    headers: { 'Content-Type': contentType, 'x-upsert': 'false' },
                    body: file
                });
                url = `${supabaseUrl}/storage/v1/object/public/autopro-media/${storedName}`;
            } else {
                await fs.writeFile(path.join(uploadDirectory, storedName), file, { flag: 'wx' });
                url = `/uploads/${storedName}`;
            }
            sendJson(response, 201, {
                archivo: {
                    url,
                    nombre: safeName,
                    tipo: contentType
                }
            });
        } catch (error) {
            console.error('No se pudo guardar el archivo del módulo:', error);
            sendJson(response, error.statusCode || 500, {
                error: error.statusCode === 413
                    ? error.message
                    : error.statusCode === 400 && supabaseEnabled
                        ? 'Actualiza los formatos permitidos del bucket ejecutando supabase/schema.sql.'
                        : 'No se pudo guardar el archivo del módulo.'
            });
        }
        return;
    }

    if (request.method === 'POST' && pathname === '/api/admin/imagenes') {
        if (!await staffOnly(request, response)) return;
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

    if ((request.method === 'POST' && pathname === '/api/admin/publicaciones')
        || (request.method === 'PUT' && /^\/api\/admin\/publicaciones\/[a-f0-9-]+$/.test(pathname))) {
        if (request.method === 'POST') {
            if (!await staffOnly(request, response)) return;
        } else if (!await adminOnly(request, response)) return;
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
        const contenido = typeof publicationInput.contenido === 'string'
            ? publicationInput.contenido.trim()
            : null;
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
        const moduleNames = modulo.split(',').map(value => value.trim()).filter(Boolean);
        const conectores = typeof publicationInput.conectores === 'string'
            ? publicationInput.conectores.trim()
            : null;
        const categoria = typeof publicationInput.categoria === 'string'
            ? publicationInput.categoria.trim()
            : null;
        const imagen = publicationInput.imagen === '' ? null : publicationInput.imagen;
        let archivosPorModulo = null;
        if (publicationInput.archivosPorModulo !== undefined) {
            try {
                archivosPorModulo = validateModuleAttachments(publicationInput.archivosPorModulo);
            } catch (error) {
                sendJson(response, 400, { error: error.message });
                return;
            }
        }
        if (titulo.length > 150 || (contenido !== null && contenido.length > 10_000)
            || !marca || marca.length > 100 || !modelo || modelo.length > 100
            || !Number.isInteger(anio) || anio < 1886 || anio > 2100
            || !motor || motor.length > 100 || !modulo || modulo.length > 500 || moduleNames.length > 20
            || (conectores !== null && conectores.length > 2000)
            || (categoria !== null && (!categoria || categoria.length > 100))
            || (imagen !== null && !isAllowedImageUrl(imagen))) {
            sendJson(response, 400, {
                error: 'Revisa la marca, el modelo, el año, el motor, los módulos y el diagrama.'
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
                    titulo: titulo || existing?.titulo || `${marca} ${modelo} ${anio}`.slice(0, 150),
                    contenido: contenido ?? existing?.contenido ?? '',
                    marca,
                    categoria: categoria ?? existing?.categoria ?? 'General',
                    modelo,
                    anio,
                    motor,
                    modulo,
                    conectores: conectores ?? existing?.conectores ?? '',
                    imagen,
                    archivosPorModulo: archivosPorModulo
                        || (existing && Array.isArray(existing.archivosPorModulo) ? existing.archivosPorModulo : []),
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
        ? pathname.match(/^\/api\/medios\/([a-f0-9-]+\.(png|jpg|jpeg|webp|gif|pdf|doc|docx|xls|xlsx))$/)
        : null;
    if (mediaMatch) {
        const session = await getSession(request);
        if (!session) {
            sendJson(response, 401, { error: 'Inicia sesión para ver los archivos de la biblioteca.' });
            return;
        }
        if (!requireActiveSubscription(session.user, response)) return;
        try {
            const fileName = mediaMatch[1];
            const data = await readData();
            let downloadName = fileName;
            const isReferenced = (Array.isArray(data.publicaciones) ? data.publicaciones : [])
                .some(publication => {
                    if (publication.imagen && isAllowedMediaUrl(publication.imagen)
                        && mediaFileName(publication.imagen) === fileName) return true;
                    return (Array.isArray(publication.archivosPorModulo) ? publication.archivosPorModulo : [])
                        .some(entry => (Array.isArray(entry.archivos) ? entry.archivos : [])
                            .some(file => {
                                if (!file || !isAllowedMediaUrl(file.url) || mediaFileName(file.url) !== fileName) return false;
                                if (typeof file.nombre === 'string') downloadName = path.basename(file.nombre);
                                return true;
                            }));
                });
            if (!isReferenced) {
                sendJson(response, 404, { error: 'Archivo no encontrado.' });
                return;
            }
            if (vercelDeployment && supabaseEnabled) {
                const isImage = Boolean(imageTypeFromExtension(path.extname(fileName).toLowerCase()));
                const signedUrl = await createSupabaseSignedImageUrl(
                    fileName,
                    isImage ? '' : downloadName
                );
                response.writeHead(302, {
                    Location: signedUrl,
                    'Cache-Control': 'private, no-store'
                });
                response.end();
                return;
            }
            const file = supabaseEnabled
                ? await downloadSupabaseMedia(fileName)
                : await fs.readFile(path.join(uploadDirectory, fileName));
            if (file.length > 5 * 1024 * 1024) {
                sendJson(response, 413, { error: 'El archivo almacenado excede el tamaño permitido.' });
                return;
            }
            const extension = path.extname(fileName).toLowerCase();
            const contentType = mediaTypesByExtension[extension];
            if (!contentType || !validMediaSignature(extension, file)) {
                throw new Error('El archivo almacenado no coincide con un formato permitido.');
            }
            const isImage = Boolean(imageTypeFromExtension(extension));
            const safeDownloadName = downloadName.replace(/["\\\r\n]/g, '_');
            const fallbackDownloadName = safeDownloadName.replace(/[^\x20-\x7E]/g, '_').replace(/[;]/g, '_');
            const encodedDownloadName = encodeURIComponent(safeDownloadName)
                .replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
            response.writeHead(200, {
                'Content-Type': contentType,
                'X-Content-Type-Options': 'nosniff',
                'Content-Disposition': `${isImage ? 'inline' : 'attachment'}; filename="${fallbackDownloadName}"; filename*=UTF-8''${encodedDownloadName}`,
                'Cache-Control': 'private, no-store'
            });
            response.end(file);
        } catch (error) {
            if (error.code === 'ENOENT' || error.statusCode === 404) {
                sendJson(response, 404, { error: 'Archivo no encontrado.' });
            } else {
                console.error('No se pudo leer el archivo de la biblioteca:', error);
                sendJson(response, error.statusCode || 500, { error: 'No se pudo leer el archivo.' });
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
            if (!requireActiveSubscription(user, response)) return;
            const sessionStarted = await startSession(response, user);
            if (!sessionStarted) {
                sendJson(response, 409, {
                    error: 'Esta cuenta ya tiene dos sesiones vigentes. Cierra sesión en otro dispositivo o pide al Administrador que cierre las sesiones anteriores.'
                });
                return;
            }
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
