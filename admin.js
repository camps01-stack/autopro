const adminAlert = document.getElementById('admin-alert');
const setupPanel = document.getElementById('admin-setup');
const loginPanel = document.getElementById('admin-login');
const dashboardPanel = document.getElementById('admin-dashboard');
const publicationForm = document.getElementById('form-publicacion');
const imageInput = document.getElementById('publicacion-imagen');
const imagePreview = document.getElementById('imagen-preview');
const publicationsList = document.getElementById('lista-publicaciones');
const moduleFileInputs = document.getElementById('module-file-inputs');
const addModuleButton = document.getElementById('add-module-button');
const supportInboxDialog = document.getElementById('support-inbox-dialog');
const supportInboxOpen = document.getElementById('support-inbox-open');
const supportInboxCount = document.getElementById('support-inbox-count');
const supportInboxClose = document.getElementById('support-inbox-close');
const usersList = document.getElementById('lista-usuarios');
const usersOnlineSummary = document.getElementById('users-online-summary');
const resetForm = document.getElementById('form-admin-reset');
const resetPanel = document.getElementById('admin-reset-panel');
const megabyte = 1024 * 1024;
let previewUrl = null;
let setupTokenRequired = false;
let resetAvailable = false;
let editingPublicationId = null;
let editingPublicationImage = null;
let currentAdminId = null;
let currentRole = null;
let supportInboxPollInterval = null;
let sessionHeartbeatInterval = null;
let stopSessionActivity = null;
let publicationModules = [];
let nextModuleId = 0;
let imageUploadLimitBytes = 5 * megabyte;
let backupImportLimitBytes = 50 * megabyte;
let backupExportLimitBytes = Infinity;
const attachmentMimeTypes = {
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

function formatMegabytes(bytes) {
    return `${Number((bytes / megabyte).toFixed(1))} MB`;
}

function normalizeModuleKey(value) {
    return String(value || '').trim().toLocaleLowerCase('es');
}

function renderModuleFileInputs() {
    if (!moduleFileInputs) return;
    moduleFileInputs.replaceChildren();
    publicationModules.forEach(module => {
        const section = document.createElement('section');
        section.className = 'rounded-xl border border-slate-200 bg-slate-50 p-4';
        const heading = document.createElement('div');
        heading.className = 'flex items-end gap-3 mb-3';
        const field = document.createElement('div');
        field.className = 'flex-1';
        const label = document.createElement('label');
        label.className = 'block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1';
        label.htmlFor = `publicacion-modulo-${module.id}`;
        label.textContent = 'Nombre del módulo';
        const nameInput = document.createElement('input');
        nameInput.id = label.htmlFor;
        nameInput.type = 'text';
        nameInput.required = true;
        nameInput.maxLength = 100;
        nameInput.placeholder = 'Ej. ECM, ABS o BCM';
        nameInput.value = module.nombre;
        nameInput.className = 'w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-slate-900 focus:outline-none';
        nameInput.addEventListener('input', () => {
            module.nombre = nameInput.value;
        });
        field.append(label, nameInput);
        const removeModule = document.createElement('button');
        removeModule.type = 'button';
        removeModule.className = 'px-3 py-2.5 rounded-xl text-sm font-semibold text-red-700 bg-red-50 hover:bg-red-100';
        removeModule.textContent = 'Quitar módulo';
        removeModule.addEventListener('click', () => {
            if ((module.archivosExistentes.length || module.archivosNuevos.length)
                && !window.confirm(`¿Quitar el módulo "${module.nombre}" y sus archivos de esta publicación?`)) return;
            publicationModules = publicationModules.filter(entry => entry.id !== module.id);
            renderModuleFileInputs();
        });
        heading.append(field, removeModule);

        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.multiple = true;
        fileInput.accept = '.pdf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.xls,.xlsx';
        fileInput.className = 'block w-full text-sm text-slate-600 file:mr-4 file:px-4 file:py-2 file:rounded-lg file:border-0 file:bg-white file:font-semibold';
        fileInput.setAttribute('aria-label', `Adjuntar archivos para el módulo ${module.nombre || 'nuevo'}`);
        fileInput.addEventListener('change', () => {
            const selectedFiles = Array.from(fileInput.files || []);
            selectedFiles.forEach(file => {
                const isDuplicate = module.archivosNuevos.some(existing =>
                    existing.name === file.name
                    && existing.size === file.size
                    && existing.lastModified === file.lastModified);
                if (!isDuplicate) module.archivosNuevos.push(file);
            });
            renderModuleFileInputs();
        });
        section.append(heading, fileInput);

        module.archivosExistentes.forEach(file => {
            if (!file || typeof file.nombre !== 'string') return;
            const row = document.createElement('div');
            row.className = 'flex items-center justify-between gap-2 mt-2 text-xs';
            const link = document.createElement('a');
            link.href = file.descarga || file.url || '#';
            link.className = 'text-sky-800 underline break-all';
            link.textContent = file.nombre;
            link.target = '_blank';
            link.rel = 'noreferrer';
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'shrink-0 text-red-700 underline';
            remove.textContent = 'Quitar';
            remove.addEventListener('click', () => {
                module.archivosExistentes = module.archivosExistentes
                    .filter(existing => existing.url !== file.url);
                renderModuleFileInputs();
            });
            row.append(link, remove);
            section.appendChild(row);
        });

        if (module.archivosNuevos.length) {
            module.archivosNuevos.forEach((file, index) => {
                const row = document.createElement('div');
                row.className = 'flex items-center justify-between gap-2 mt-2 text-xs';
                const name = document.createElement('span');
                name.className = 'text-slate-600 break-all';
                name.textContent = `Nuevo archivo: ${file.name}`;
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'shrink-0 text-red-700 underline';
                remove.textContent = 'Quitar';
                remove.addEventListener('click', () => {
                    module.archivosNuevos.splice(index, 1);
                    renderModuleFileInputs();
                });
                row.append(name, remove);
                section.appendChild(row);
            });
        }
        moduleFileInputs.appendChild(section);
    });
}

function addModuleSection(nombre = '', archivosExistentes = []) {
    publicationModules.push({
        id: ++nextModuleId,
        nombre,
        archivosExistentes: archivosExistentes.map(file => ({ ...file })),
        archivosNuevos: []
    });
    renderModuleFileInputs();
}

function loadPublicationModules(modulo, attachments) {
    const names = [];
    String(modulo || '').split(/[,;|]/).forEach(value => {
        const name = value.trim();
        if (name && !names.some(existing => normalizeModuleKey(existing) === normalizeModuleKey(name))) {
            names.push(name);
        }
    });
    (Array.isArray(attachments) ? attachments : []).forEach(entry => {
        if (entry && typeof entry.modulo === 'string'
            && !names.some(name => normalizeModuleKey(name) === normalizeModuleKey(entry.modulo))) {
            names.push(entry.modulo);
        }
    });
    publicationModules = names.map(name => ({
        id: ++nextModuleId,
        nombre: name,
        archivosExistentes: (Array.isArray(attachments) ? attachments : [])
            .filter(entry => normalizeModuleKey(entry.modulo) === normalizeModuleKey(name))
            .flatMap(entry => (entry.archivos || []).map(file => ({ ...file }))),
        archivosNuevos: []
    }));
    if (!publicationModules.length) {
        publicationModules = [{ id: ++nextModuleId, nombre: '', archivosExistentes: [], archivosNuevos: [] }];
    }
    renderModuleFileInputs();
}

async function prepareModuleAttachments() {
    const modules = publicationModules.map(module => ({
        ...module,
        nombre: module.nombre.trim()
    }));
    if (!modules.length || modules.length > 20 || modules.some(module => !module.nombre)) {
        throw new Error('Agrega entre 1 y 20 módulos y completa el nombre de cada uno.');
    }
    const moduleKeys = new Set();
    let totalFiles = 0;
    modules.forEach(module => {
        const key = normalizeModuleKey(module.nombre);
        if (moduleKeys.has(key)) throw new Error(`El módulo "${module.nombre}" está repetido.`);
        moduleKeys.add(key);
        const filesCount = module.archivosExistentes.length + module.archivosNuevos.length;
        if (filesCount > 10) throw new Error(`El módulo "${module.nombre}" admite como máximo 10 archivos.`);
        totalFiles += filesCount;
    });
    if (totalFiles > 50) throw new Error('Una publicación admite como máximo 50 archivos adjuntos.');

    const attachments = [];
    for (const module of modules) {
        const files = [...module.archivosExistentes];
        for (const file of module.archivosNuevos) {
            const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
            const contentType = attachmentMimeTypes[extension];
            if (!contentType || (file.type && file.type !== contentType)) {
                throw new Error(`El formato del archivo "${file.name}" no está permitido.`);
            }
            if (!file.size || file.size > imageUploadLimitBytes) {
                throw new Error(`Cada archivo debe pesar como máximo ${formatMegabytes(imageUploadLimitBytes)}.`);
            }
            const result = await requestJson('/api/admin/archivos-modulo', {
                method: 'POST',
                headers: {
                    'Content-Type': contentType,
                    'X-File-Name': encodeURIComponent(file.name)
                },
                body: file
            });
            files.push(result.archivo);
        }
        attachments.push({ modulo: module.nombre, archivos: files });
    }

    return attachments;
}

function showAlert(message, type = 'error') {
    adminAlert.textContent = message;
    adminAlert.className = `mb-6 p-4 rounded-xl text-sm font-semibold block ${
        type === 'error'
            ? 'bg-red-50 text-red-700 border border-red-200'
            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
    }`;
}

function hidePanels() {
    setupPanel.classList.add('hidden');
    loginPanel.classList.add('hidden');
    dashboardPanel.classList.add('hidden');
}

async function requestJson(url, options = {}) {
    const response = await fetch(url, options);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'No se pudo completar la operación.');
    return result;
}

function createAdminPublicationCard(publication, moduleFilter = '') {
    const card = document.createElement('article');
    card.className = 'bg-white p-5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row gap-4 sm:items-center sm:justify-between';

    const details = document.createElement('div');
    details.className = 'min-w-0';
    const date = document.createElement('p');
    date.className = 'text-xs text-slate-500 mt-1';
    date.textContent = publication.fechaPublicacion
        ? new Date(publication.fechaPublicacion).toLocaleString('es-MX')
        : 'Fecha no registrada';
    const metadata = [
        publication.marca,
        publication.modelo,
        publication.anio,
        publication.motor,
        publication.modulo
    ].filter(value => value !== null && value !== undefined && value !== '').join(' · ');
    if (metadata) {
        const tags = document.createElement('p');
        tags.className = 'text-xs text-slate-600 mt-1';
        tags.textContent = metadata;
        details.appendChild(tags);
    }
    details.appendChild(date);
    (Array.isArray(publication.archivosPorModulo) ? publication.archivosPorModulo : [])
        .filter(entry => !moduleFilter || normalizeModuleKey(entry.modulo) === normalizeModuleKey(moduleFilter))
        .forEach(entry => {
            if (!entry || !Array.isArray(entry.archivos)) return;
            entry.archivos.forEach(file => {
                if (!file || typeof file.nombre !== 'string') return;
                const attachment = document.createElement('a');
                attachment.href = file.descarga || '#';
                attachment.target = '_blank';
                attachment.rel = 'noreferrer';
                attachment.className = 'text-xs text-sky-800 underline mt-2 mr-3 inline-block';
                attachment.textContent = `${entry.modulo}: ${file.nombre}`;
                details.appendChild(attachment);
            });
        });
    if (publication.imagenProtegida) {
        const image = document.createElement('a');
        image.href = publication.imagenProtegida;
        image.target = '_blank';
        image.rel = 'noreferrer';
        image.className = 'text-xs text-lime-700 underline mt-2 inline-block';
        image.textContent = 'Ver diagrama';
        details.appendChild(image);
    }

    if (currentRole !== 'Administrador') {
        card.appendChild(details);
        return card;
    }

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'shrink-0 px-4 py-2 rounded-lg text-sm font-semibold text-red-700 bg-red-50 hover:bg-red-100';
    deleteButton.textContent = 'Eliminar';
    deleteButton.addEventListener('click', async () => {
        const label = [publication.marca, publication.modelo, publication.anio]
            .filter(value => value !== null && value !== undefined && value !== '')
            .join(' ') || 'sin datos del vehículo';
        if (!window.confirm(`¿Eliminar la publicación "${label}"?`)) return;
        try {
            await requestJson(`/api/admin/publicaciones/${encodeURIComponent(publication.id)}`, {
                method: 'DELETE'
            });
            showAlert('Publicación eliminada.', 'success');
            await loadPublications();
        } catch (error) {
            showAlert(error.message);
        }
    });

    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.className = 'shrink-0 px-4 py-2 rounded-lg text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200';
    editButton.textContent = 'Editar';
    editButton.addEventListener('click', () => {
        editingPublicationId = publication.id;
        editingPublicationImage = publication.imagen || null;
        document.getElementById('publicacion-marca').value = publication.marca || '';
        document.getElementById('publicacion-modelo').value = publication.modelo || '';
        document.getElementById('publicacion-anio').value = publication.anio || '';
        document.getElementById('publicacion-motor').value = publication.motor || '';
        loadPublicationModules(publication.modulo, publication.archivosPorModulo);
        document.getElementById('publicar-btn').textContent = 'Guardar cambios';
        publicationForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    const actions = document.createElement('div');
    actions.className = 'flex gap-2';
    actions.append(editButton, deleteButton);
    card.append(details, actions);
    return card;
}

const adminPublicationFolderLevels = [
    { field: 'marca', label: 'marca' },
    { field: 'modelo', label: 'modelo' },
    { field: 'anio', label: 'año' },
    { field: 'motor', label: 'motor' },
    { field: 'modulo', label: 'módulo' }
];

function renderAdminPublicationFolders(publications, container, depth = 0, moduleFilter = '') {
    let levelIndex = depth;
    while (levelIndex > 0 && levelIndex < adminPublicationFolderLevels.length
        && publications.every(publication => {
            const value = publication[adminPublicationFolderLevels[levelIndex].field];
            return value === null || value === undefined || String(value).trim() === '';
        })) {
        levelIndex += 1;
    }

    if (levelIndex >= adminPublicationFolderLevels.length) {
        const sort = document.getElementById('admin-publication-sort');
        const sorted = [...publications].sort((left, right) => {
            if (sort?.value === 'title') {
                return String(left.titulo || '').localeCompare(String(right.titulo || ''), 'es', { numeric: true, sensitivity: 'base' });
            }
            if (sort?.value === 'brand') {
                return String(left.marca || '').localeCompare(String(right.marca || ''), 'es', { numeric: true, sensitivity: 'base' });
            }
            return new Date(right.fechaPublicacion || 0).getTime() - new Date(left.fechaPublicacion || 0).getTime();
        });
        sorted.forEach(publication => {
            container.appendChild(createAdminPublicationCard(publication, moduleFilter));
        });
        return;
    }

    const level = adminPublicationFolderLevels[levelIndex];
    const folders = new Map();
    publications.forEach(publication => {
        const rawValue = publication[level.field];
        const labels = level.field === 'modulo'
            ? [...new Set(String(rawValue || '').split(/[,;|]/).map(value => value.trim()).filter(Boolean))]
            : [rawValue === null || rawValue === undefined || String(rawValue).trim() === ''
                ? ''
                : String(rawValue).trim()];
        (labels.length ? labels : ['']).forEach(value => {
            const label = value || `Sin ${level.label}`;
            const key = label.toLocaleLowerCase('es');
            if (!folders.has(key)) folders.set(key, { label, publications: [] });
            folders.get(key).publications.push(publication);
        });
    });

    Array.from(folders.values())
        .sort((left, right) => left.label.localeCompare(right.label, 'es', {
            numeric: true,
            sensitivity: 'base'
        }))
        .forEach(folder => {
            const section = document.createElement('details');
            section.className = 'folder-section bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden';
            const heading = document.createElement('summary');
            heading.className = `folder-heading cursor-pointer px-5 py-4 font-semibold text-slate-800 hover:bg-slate-50${levelIndex === 0 ? ' brand-folder-heading' : ''}`;
            const name = document.createElement('span');
            name.className = levelIndex === 0 ? 'brand-folder-name' : 'flex-1';
            name.textContent = folder.label;
            const count = document.createElement('span');
            count.className = 'folder-count';
            count.textContent = `${folder.publications.length} ${folder.publications.length === 1 ? 'publicación' : 'publicaciones'}`;
            const caret = document.createElement('span');
            caret.className = 'folder-caret text-lg text-slate-400';
            caret.textContent = '⌄';
            caret.setAttribute('aria-hidden', 'true');
            heading.append(name, count, caret);

            const contents = document.createElement('div');
            contents.className = 'px-4 pb-4 space-y-3';
            section.append(heading, contents);
            container.appendChild(section);
            renderAdminPublicationFolders(
                folder.publications,
                contents,
                levelIndex + 1,
                level.field === 'modulo' ? folder.label : moduleFilter
            );
        });
}

async function loadPublications() {
    let publications = await requestJson('/api/admin/publicaciones');
    publicationsList.replaceChildren();

    const search = document.getElementById('admin-publication-search');
    const sort = document.getElementById('admin-publication-sort');
    const term = String(search?.value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
    if (term) {
        publications = publications.filter(publication => [
            publication.marca,
            publication.modelo,
            publication.anio,
            publication.motor,
            publication.modulo,
        ].some(value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').includes(term)));
    }
    publications = [...publications].sort((left, right) => {
        if (sort?.value === 'brand') {
            return String(left.marca || '').localeCompare(String(right.marca || ''), 'es', { numeric: true, sensitivity: 'base' });
        }
        return new Date(right.fechaPublicacion || 0).getTime() - new Date(left.fechaPublicacion || 0).getTime();
    });

    if (!publications.length) {
        const emptyMessage = document.createElement('p');
        emptyMessage.className = 'text-sm text-slate-500 bg-white p-5 rounded-2xl';
        emptyMessage.textContent = term
            ? 'No hay publicaciones que coincidan con la búsqueda.'
            : 'Todavía no hay publicaciones.';
        publicationsList.appendChild(emptyMessage);
        return;
    }

    renderAdminPublicationFolders(publications, publicationsList);
}

function localDateInputValue(date) {
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 10);
}

function updateUsersOnlineSummary(result) {
    const onlineUsers = Number.isSafeInteger(result.conectadosEnLinea)
        ? result.conectadosEnLinea
        : 0;
    const activeSessions = Number.isSafeInteger(result.sesionesActivas)
        ? result.sesionesActivas
        : 0;
    usersOnlineSummary.textContent = `En línea ahora: ${onlineUsers} ${
        onlineUsers === 1 ? 'usuario' : 'usuarios'
    } · ${activeSessions} ${activeSessions === 1 ? 'dispositivo' : 'dispositivos'} con sesión vigente.`;
}

function updateUserActivityLine(element, user) {
    const devices = Number.isSafeInteger(user.dispositivosActivos)
        ? user.dispositivosActivos
        : 0;
    element.className = `mt-1 text-xs font-semibold ${
        user.enLinea ? 'text-emerald-700' : 'text-slate-500'
    }`;
    element.textContent = `${user.enLinea ? 'En línea' : 'Fuera de línea'} · ${devices} ${
        devices === 1 ? 'dispositivo' : 'dispositivos'
    } con sesión activa`;
}

async function refreshUserActivity() {
    const result = await requestJson('/api/admin/actividad');
    updateUsersOnlineSummary(result);
    const activityById = new Map(result.usuarios.map(user => [user.id, user]));
    usersList.querySelectorAll('[data-user-activity]').forEach(element => {
        const user = activityById.get(element.dataset.userActivity)
            || { dispositivosActivos: 0, enLinea: false };
        updateUserActivityLine(element, user);
    });
}

async function loadUsers() {
    const result = await requestJson('/api/admin/usuarios');
    const users = result.usuarios;
    updateUsersOnlineSummary(result);
    usersList.replaceChildren();
    users.forEach(user => {
        const row = document.createElement('div');
        row.className = 'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3 rounded-xl bg-slate-50 text-sm';
        const information = document.createElement('div');
        information.className = 'min-w-0';
        const name = document.createElement('span');
        name.className = 'font-semibold text-slate-800';
        name.textContent = `${user.nombre} · ${user.rol}`;
        const email = document.createElement('span');
        email.className = 'text-slate-500';
        email.textContent = user.email;
        const userActivity = document.createElement('p');
        userActivity.dataset.userActivity = user.id;
        updateUserActivityLine(userActivity, user);
        const status = document.createElement('span');
        status.className = `ml-2 text-xs font-semibold ${user.activo === false ? 'text-red-700' : 'text-emerald-700'}`;
        status.textContent = user.activo === false ? 'Suspendida' : 'Activa';
        information.append(name, status, document.createElement('br'), email, userActivity);
        if (user.rol === 'Técnico') {
            const subscriptionStatus = document.createElement('p');
            subscriptionStatus.className = 'mt-1 text-xs font-semibold text-slate-600';
            if (!user.suscripcion) {
                subscriptionStatus.textContent = 'Acceso activo sin plan asignado';
            } else {
                const expiresAt = Date.parse(user.suscripcion.vence);
                if (!Number.isFinite(expiresAt)
                    || (user.suscripcion.suspendida === true
                        && (!Number.isSafeInteger(user.suscripcion.milisegundosRestantes)
                            || user.suscripcion.milisegundosRestantes <= 0))) {
                    subscriptionStatus.textContent = 'Suscripción no válida';
                    subscriptionStatus.className = 'mt-1 text-xs font-semibold text-red-700';
                } else if (user.suscripcion.suspendida === true) {
                    const daysRemaining = Math.ceil(
                        user.suscripcion.milisegundosRestantes / (24 * 60 * 60 * 1000)
                    );
                    subscriptionStatus.textContent = `Plan ${user.suscripcion.plan} suspendido · conserva ${daysRemaining} ${
                        daysRemaining === 1 ? 'día' : 'días'
                    }`;
                    subscriptionStatus.className = 'mt-1 text-xs font-semibold text-violet-700';
                } else if (expiresAt <= Date.now()) {
                    subscriptionStatus.textContent = `Vencida el ${new Date(expiresAt).toLocaleDateString('es-MX')}`;
                    subscriptionStatus.className = 'mt-1 text-xs font-semibold text-amber-700';
                } else {
                    const daysRemaining = Math.ceil((expiresAt - Date.now()) / (24 * 60 * 60 * 1000));
                    const planName = user.suscripcion.esPrueba
                        ? 'Prueba gratuita'
                        : `Plan ${user.suscripcion.plan}`;
                    subscriptionStatus.textContent = `${planName}: ${daysRemaining} ${
                        daysRemaining === 1 ? 'día' : 'días'
                    } restantes · vence ${new Date(expiresAt).toLocaleDateString('es-MX')}`;
                }
            }
            information.appendChild(subscriptionStatus);
        }

        const actions = document.createElement('div');
        actions.className = 'flex flex-wrap gap-2';
        if (user.id !== currentAdminId) {
            const editButton = document.createElement('button');
            editButton.type = 'button';
            editButton.className = 'px-3 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100';
            editButton.textContent = 'Editar';
            editButton.addEventListener('click', () => {
                document.getElementById('editar-usuario-id').value = user.id;
                document.getElementById('editar-usuario-nombre').value = user.nombre;
                document.getElementById('editar-usuario-email').value = user.email;
                document.getElementById('editar-usuario-rol').value = user.rol;
                document.getElementById('editar-usuario-password').value = '';
                document.getElementById('form-editar-usuario').classList.remove('hidden');
                document.getElementById('form-editar-usuario').scrollIntoView({ behavior: 'smooth', block: 'center' });
            });

            const statusButton = document.createElement('button');
            statusButton.type = 'button';
            statusButton.className = `px-3 py-2 rounded-lg text-xs font-semibold ${
                user.activo === false
                    ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                    : 'text-amber-700 bg-amber-50 hover:bg-amber-100'
            }`;
            statusButton.textContent = user.activo === false ? 'Reactivar' : 'Suspender';
            statusButton.addEventListener('click', async () => {
                const suspend = user.activo !== false;
                const action = suspend ? 'suspender' : 'reactivar';
                if (!window.confirm(`¿Deseas ${action} la cuenta de ${user.nombre}?`)) return;
                try {
                    await requestJson(`/api/admin/usuarios/${encodeURIComponent(user.id)}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ activo: !suspend })
                    });
                    showAlert(`Cuenta ${suspend ? 'suspendida' : 'reactivada'}.`, 'success');
                    await loadUsers();
                } catch (error) {
                    showAlert(error.message);
                }
            });

            const deleteButton = document.createElement('button');
            deleteButton.type = 'button';
            deleteButton.className = 'px-3 py-2 rounded-lg text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100';
            deleteButton.textContent = 'Eliminar';
            deleteButton.addEventListener('click', async () => {
                if (!window.confirm(`¿Eliminar permanentemente la cuenta de ${user.nombre} (${user.email})?`)) return;
                try {
                    await requestJson(`/api/admin/usuarios/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
                    showAlert('Cuenta eliminada.', 'success');
                    await loadUsers();
                } catch (error) {
                    showAlert(error.message);
                }
            });
            const activeSessions = Number.isSafeInteger(user.dispositivosActivos)
                ? user.dispositivosActivos
                : 0;
            const closeSessionsButton = document.createElement('button');
            closeSessionsButton.type = 'button';
            closeSessionsButton.className = 'px-3 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 disabled:cursor-not-allowed disabled:opacity-50';
            closeSessionsButton.textContent = `Cerrar sesiones (${activeSessions})`;
            closeSessionsButton.disabled = activeSessions === 0;
            closeSessionsButton.setAttribute(
                'aria-label',
                `Cerrar todas las sesiones de ${user.nombre}`
            );
            closeSessionsButton.addEventListener('click', async () => {
                if (!window.confirm(
                    `¿Cerrar todas las sesiones de ${user.nombre}? Tendrá que iniciar sesión de nuevo en sus dispositivos.`
                )) return;
                closeSessionsButton.disabled = true;
                try {
                    const result = await requestJson(
                        `/api/admin/usuarios/${encodeURIComponent(user.id)}/sesiones`,
                        { method: 'POST' }
                    );
                    const closedCount = Number.isSafeInteger(result.sesionesCerradas)
                        ? result.sesionesCerradas
                        : 0;
                    showAlert(
                        closedCount
                            ? `Se cerraron ${closedCount} ${closedCount === 1 ? 'sesión' : 'sesiones'} de ${user.nombre}.`
                            : `La cuenta de ${user.nombre} ya no tenía sesiones abiertas.`,
                        'success'
                    );
                    await loadUsers();
                } catch (error) {
                    showAlert(error.message);
                } finally {
                    closeSessionsButton.disabled = false;
                }
            });
            actions.append(editButton, statusButton, deleteButton, closeSessionsButton);
        } else {
            const selfLabel = document.createElement('span');
            selfLabel.className = 'text-xs text-slate-500';
            selfLabel.textContent = 'Tu cuenta';
            actions.appendChild(selfLabel);
        }
        if (currentRole === 'Administrador' && user.rol === 'Técnico') {
            const planSelect = document.createElement('select');
            planSelect.className = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700';
            planSelect.setAttribute('aria-label', `Plan de suscripción para ${user.nombre}`);
            [
                ['1 mes', '1 mes'],
                ['3 meses', '3 meses'],
                ['6 meses', '6 meses'],
                ['1 año', '1 año'],
                ['Personalizado', 'Personalizado']
            ].forEach(([value, label]) => {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = label;
                planSelect.appendChild(option);
            });
            if (user.suscripcion
                && Array.from(planSelect.options).some(option => option.value === user.suscripcion.plan)) {
                planSelect.value = user.suscripcion.plan;
            }

            const customOptions = document.createElement('div');
            customOptions.className = `flex flex-wrap gap-2${planSelect.value === 'Personalizado' ? '' : ' hidden'}`;
            const customMode = document.createElement('select');
            customMode.className = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700';
            customMode.setAttribute('aria-label', `Tipo de vigencia personalizada para ${user.nombre}`);
            [
                ['dias', 'Cantidad de días'],
                ['fecha', 'Fecha de vencimiento']
            ].forEach(([value, label]) => {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = label;
                customMode.appendChild(option);
            });
            const customDays = document.createElement('input');
            customDays.type = 'number';
            customDays.min = '1';
            customDays.step = '1';
            customDays.value = user.suscripcion
                && user.suscripcion.plan === 'Personalizado'
                && Number.isSafeInteger(user.suscripcion.diasAsignados)
                ? String(user.suscripcion.diasAsignados)
                : '30';
            customDays.placeholder = 'Días';
            customDays.className = 'w-24 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700';
            customDays.setAttribute('aria-label', `Cantidad de días para ${user.nombre}`);
            const customExpiry = document.createElement('input');
            customExpiry.type = 'date';
            customExpiry.className = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700';
            customExpiry.setAttribute('aria-label', `Fecha de vencimiento para ${user.nombre}`);
            customExpiry.min = localDateInputValue(new Date());
            if (user.suscripcion
                && user.suscripcion.plan === 'Personalizado'
                && !Number.isSafeInteger(user.suscripcion.diasAsignados)) {
                customMode.value = 'fecha';
                const currentExpiry = Date.parse(user.suscripcion.vence);
                if (Number.isFinite(currentExpiry)) {
                    const currentDate = localDateInputValue(new Date(currentExpiry));
                    if (currentDate >= customExpiry.min) customExpiry.value = currentDate;
                }
                customDays.classList.add('hidden');
            }
            customExpiry.classList.add('hidden');
            if (customMode.value === 'fecha') customExpiry.classList.remove('hidden');
            customMode.addEventListener('change', () => {
                customDays.classList.toggle('hidden', customMode.value !== 'dias');
                customExpiry.classList.toggle('hidden', customMode.value !== 'fecha');
            });
            customOptions.append(customMode, customDays, customExpiry);
            planSelect.addEventListener('change', () => {
                customOptions.classList.toggle('hidden', planSelect.value !== 'Personalizado');
            });

            const assignPlan = document.createElement('button');
            assignPlan.type = 'button';
            assignPlan.className = 'rounded-lg bg-lime-100 px-3 py-2 text-xs font-semibold text-lime-900 hover:bg-lime-200';
            assignPlan.textContent = user.suscripcion ? 'Guardar plan' : 'Asignar plan';
            assignPlan.addEventListener('click', async () => {
                const payload = { plan: planSelect.value };
                let renewalNote = '';
                if (planSelect.value === 'Personalizado') {
                    if (customMode.value === 'dias') {
                        const days = Number(customDays.value);
                        if (!Number.isSafeInteger(days) || days < 1) {
                            showAlert('Indica una cantidad válida de días (mínimo 1).');
                            return;
                        }
                        payload.dias = days;
                        renewalNote = ` Se aplicarán ${days} días desde hoy y reemplazarán la vigencia anterior.`;
                    } else {
                        if (!customExpiry.value) {
                            showAlert('Selecciona una fecha de vencimiento.');
                            return;
                        }
                        const expiresAt = new Date(`${customExpiry.value}T23:59:59.999`);
                        if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()) {
                            showAlert('La fecha de vencimiento debe ser hoy o una fecha futura.');
                            return;
                        }
                        payload.vence = expiresAt.toISOString();
                        renewalNote = ` Se aplicará la fecha seleccionada (${expiresAt.toLocaleDateString('es-MX')}) y reemplazará la vigencia anterior.`;
                    }
                } else {
                    const expiry = user.suscripcion ? Date.parse(user.suscripcion.vence) : NaN;
                    const samePlan = user.suscripcion
                        && user.suscripcion.plan === planSelect.value
                        && !user.suscripcion.esPrueba;
                    const extendsCurrentPlan = samePlan
                        && (user.suscripcion.suspendida === true
                            || (Number.isFinite(expiry) && expiry > Date.now()));
                    renewalNote = extendsCurrentPlan
                        ? ' Se agregará al vencimiento vigente.'
                        : ' Empezará hoy y no se sumará al plan anterior.';
                }
                if (user.suscripcion && user.suscripcion.suspendida === true) {
                    renewalNote += ' El plan seguirá suspendido hasta que lo reactives.';
                }
                if (!window.confirm(`¿Guardar ${planSelect.value} para ${user.nombre}?${renewalNote}`)) return;
                assignPlan.disabled = true;
                try {
                    const result = await requestJson(
                        `/api/admin/usuarios/${encodeURIComponent(user.id)}/suscripcion`,
                        {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(payload)
                        }
                    );
                    const expiresAt = new Date(result.usuario.suscripcion.vence).toLocaleDateString('es-MX');
                    const suspendedMessage = result.usuario.suscripcion.suspendida
                        ? ' El plan permanece suspendido.'
                        : '';
                    showAlert(`Plan ${result.usuario.suscripcion.plan} actualizado para ${user.nombre}. Vence el ${expiresAt}.${suspendedMessage}`, 'success');
                    await loadUsers();
                } catch (error) {
                    showAlert(error.message);
                } finally {
                    assignPlan.disabled = false;
                }
            });
            actions.append(planSelect, customOptions, assignPlan);

            const subscription = user.suscripcion;
            const expiry = subscription ? Date.parse(subscription.vence) : NaN;
            if (subscription && (subscription.suspendida === true
                || (Number.isFinite(expiry) && expiry > Date.now()))) {
                const isSuspended = subscription.suspendida === true;
                const suspensionButton = document.createElement('button');
                suspensionButton.type = 'button';
                suspensionButton.className = `rounded-lg px-3 py-2 text-xs font-semibold ${
                    isSuspended
                        ? 'bg-violet-100 text-violet-900 hover:bg-violet-200'
                        : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                }`;
                suspensionButton.textContent = isSuspended ? 'Reactivar plan' : 'Suspender plan';
                suspensionButton.addEventListener('click', async () => {
                    const action = isSuspended ? 'resume' : 'suspend';
                    const confirmation = isSuspended
                        ? `¿Reactivar el plan de ${user.nombre}? Se conservarán los días restantes.`
                        : `¿Suspender el plan de ${user.nombre}? Se bloqueará el acceso y se pausará el contador.`;
                    if (!window.confirm(confirmation)) return;
                    suspensionButton.disabled = true;
                    try {
                        await requestJson(
                            `/api/admin/usuarios/${encodeURIComponent(user.id)}/suscripcion`,
                            {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ action })
                            }
                        );
                        showAlert(
                            isSuspended ? 'Plan reactivado; conserva los días restantes.' : 'Plan suspendido; se conservaron los días restantes.',
                            'success'
                        );
                        await loadUsers();
                    } catch (error) {
                        showAlert(error.message);
                    } finally {
                        suspensionButton.disabled = false;
                    }
                });
                actions.appendChild(suspensionButton);
            }
        }
        row.append(information, actions);
        usersList.appendChild(row);
    });
    if (!users.length) {
        const emptyMessage = document.createElement('p');
        emptyMessage.className = 'text-sm text-slate-500';
        emptyMessage.textContent = 'Todavía no hay cuentas registradas.';
        usersList.appendChild(emptyMessage);
    }
}

function showSupportAlert(message, type = 'error') {
    const alert = document.getElementById('support-inbox-alert');
    alert.textContent = message;
    alert.className = `mb-4 p-3 rounded-xl text-sm font-semibold block ${
        type === 'error'
            ? 'bg-red-50 text-red-700 border border-red-200'
            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
    }`;
}

function renderSupportTickets(tickets) {
    const container = document.getElementById('support-inbox-list');
    container.replaceChildren();
    tickets.forEach(ticket => {
        const card = document.createElement('article');
        card.className = 'rounded-2xl border border-slate-200 bg-slate-50 p-4';
        const heading = document.createElement('div');
        heading.className = 'flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2';
        const title = document.createElement('div');
        const subject = document.createElement('h3');
        subject.className = 'font-bold text-slate-900';
        subject.textContent = ticket.asunto;
        const metadata = document.createElement('p');
        metadata.className = 'text-xs text-slate-500 mt-1';
        metadata.textContent = `${ticket.nombreUsuario} · ${ticket.tema} · ${ticket.estado} · ${
            ticket.vistoPorStaff ? 'Visto' : 'Pendiente de revisar'
        }`;
        title.append(subject, metadata);
        const date = document.createElement('time');
        date.className = 'text-xs text-slate-500';
        date.textContent = ticket.actualizadoEn
            ? new Date(ticket.actualizadoEn).toLocaleString('es-MX')
            : 'Fecha no registrada';
        const headerActions = document.createElement('div');
        headerActions.className = 'flex shrink-0 flex-wrap items-center gap-2';
        headerActions.appendChild(date);
        const markSeen = document.createElement('button');
        const isViewed = ticket.vistoPorStaff === true;
        markSeen.type = 'button';
        markSeen.className = `rounded-lg px-3 py-2 text-xs font-semibold ${
            isViewed
                ? 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
        }`;
        markSeen.textContent = isViewed ? 'Marcar pendiente' : 'Marcar como visto';
        markSeen.setAttribute('aria-pressed', String(isViewed));
        markSeen.addEventListener('click', async () => {
            markSeen.disabled = true;
            try {
                await requestJson(`/api/soporte/${encodeURIComponent(ticket.id)}/bandeja`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ visto: !isViewed })
                });
                showSupportAlert(isViewed ? 'Consulta marcada como pendiente.' : 'Consulta marcada como vista.', 'success');
                await loadSupportTickets();
            } catch (error) {
                showSupportAlert(error.message);
            } finally {
                markSeen.disabled = false;
            }
        });
        headerActions.appendChild(markSeen);
        heading.append(title, headerActions);
        const messages = document.createElement('div');
        messages.className = 'space-y-3 mt-4';
        (Array.isArray(ticket.mensajes) ? ticket.mensajes : []).forEach(message => {
            const entry = document.createElement('div');
            entry.className = 'rounded-xl bg-white border border-slate-200 p-3';
            const label = document.createElement('p');
            label.className = 'text-xs font-semibold text-slate-500 mb-1';
            const sender = ['Administrador', 'Colaborador', 'Soporte Técnico'].includes(message.rol)
                ? 'Soporte Técnico'
                : `${message.nombre} · ${message.rol}`;
            label.textContent = `${sender} · ${
                message.fecha ? new Date(message.fecha).toLocaleString('es-MX') : ''
            }`;
            const content = document.createElement('p');
            content.className = 'text-sm text-slate-800 whitespace-pre-wrap break-words';
            content.textContent = message.mensaje;
            entry.append(label, content);
            messages.appendChild(entry);
        });
        const form = document.createElement('form');
        form.className = 'mt-4 flex flex-col sm:flex-row gap-2';
        const input = document.createElement('textarea');
        input.required = true;
        input.maxLength = 4000;
        input.rows = 2;
        input.placeholder = 'Escribe una respuesta para el usuario técnico';
        input.className = 'flex-1 px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm';
        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'px-4 py-2 rounded-xl text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800';
        submit.textContent = 'Responder';
        form.addEventListener('submit', async event => {
            event.preventDefault();
            submit.disabled = true;
            try {
                await requestJson(`/api/soporte/${encodeURIComponent(ticket.id)}/respuestas`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ mensaje: input.value.trim() })
                });
                showSupportAlert('Respuesta enviada al usuario.', 'success');
                await loadSupportTickets();
            } catch (error) {
                showSupportAlert(error.message);
            } finally {
                submit.disabled = false;
            }
        });
        form.append(input, submit);
        card.append(heading, messages, form);
        container.appendChild(card);
    });
    if (!tickets.length) {
        const empty = document.createElement('p');
        empty.className = 'text-sm text-slate-500';
        empty.textContent = 'No hay consultas de soporte por el momento.';
        container.appendChild(empty);
    }
    const unreadCount = tickets.filter(ticket => ticket.vistoPorStaff !== true).length;
    supportInboxCount.classList.toggle('hidden', unreadCount === 0);
    supportInboxCount.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
}

async function loadSupportTickets() {
    const tickets = await requestJson('/api/soporte');
    renderSupportTickets(Array.isArray(tickets) ? tickets : []);
}

function stopSupportInboxPolling() {
    if (!supportInboxPollInterval) return;
    window.clearInterval(supportInboxPollInterval);
    supportInboxPollInterval = null;
}

function stopSessionHeartbeat() {
    if (sessionHeartbeatInterval) {
        window.clearInterval(sessionHeartbeatInterval);
        sessionHeartbeatInterval = null;
    }
    if (stopSessionActivity) {
        stopSessionActivity();
        stopSessionActivity = null;
    }
}

function startSessionHeartbeat() {
    stopSessionHeartbeat();
    stopSessionActivity = window.AutoproSessionActivity.start({
        checkSession: () => requestJson('/api/sesion'),
        onExpired: async () => {
            await initializeAdmin();
            showAlert('Tu sesión se cerró por 5 minutos sin actividad. Inicia sesión nuevamente.');
        },
        onError: error => showAlert(error.message)
    });
    if (currentRole === 'Administrador') {
        sessionHeartbeatInterval = window.setInterval(async () => {
            try {
                await refreshUserActivity();
            } catch (error) {
                showAlert(error.message);
            }
        }, 30000);
    }
}

function startSupportInboxPolling() {
    stopSupportInboxPolling();
    supportInboxPollInterval = window.setInterval(async () => {
        if (supportInboxDialog.open) return;
        try {
            await loadSupportTickets();
        } catch (error) {
            showSupportAlert(error.message);
        }
    }, 30000);
}

async function openDashboard(user) {
    hidePanels();
    dashboardPanel.classList.remove('hidden');
    currentAdminId = user.id;
    currentRole = user.rol;
    document.getElementById('admin-welcome').textContent = `Sesión iniciada como ${user.nombre}.`;
    const isAdmin = currentRole === 'Administrador';
    document.getElementById('user-management-panel').classList.toggle('hidden', !isAdmin);
    document.getElementById('backup-panel').classList.toggle('hidden', !isAdmin);
    document.getElementById('user-creation-description').textContent = isAdmin
        ? 'Crea cuentas técnicas, colaboradoras o administradoras. Cada cuenta Técnico nueva recibe 1 día de prueba.'
        : 'Como colaborador puedes crear cuentas técnicas; cada cuenta nueva recibe 1 día de prueba.';
    Array.from(document.getElementById('usuario-admin-rol').options).forEach(option => {
        option.hidden = !isAdmin && option.value !== 'Técnico';
    });
    document.getElementById('usuario-admin-rol').value = 'Técnico';
    const tasks = [loadPublications()];
    if (isAdmin) tasks.push(loadUsers());
    await Promise.all(tasks);
    try {
        await loadSupportTickets();
    } catch (error) {
        showSupportAlert(error.message);
    }
    startSupportInboxPolling();
    startSessionHeartbeat();
}

async function initializeAdmin() {
    stopSupportInboxPolling();
    stopSessionHeartbeat();
    hidePanels();
    try {
        const [status, session] = await Promise.all([
            requestJson('/api/admin/status'),
            requestJson('/api/sesion')
        ]);
        setupTokenRequired = status.setupTokenRequired;
        resetAvailable = status.resetAvailable;
        const limits = status.limits || {};
        if (Number.isSafeInteger(limits.maxImageBytes)) imageUploadLimitBytes = limits.maxImageBytes;
        if (Number.isSafeInteger(limits.maxBackupImportBytes)) backupImportLimitBytes = limits.maxBackupImportBytes;
        if (Number.isSafeInteger(limits.maxBackupExportBytes)) backupExportLimitBytes = limits.maxBackupExportBytes;
        document.getElementById('imagen-label').textContent =
            `Diagrama o imagen (opcional, máximo ${formatMegabytes(imageUploadLimitBytes)})`;
        document.getElementById('respaldo-label').textContent =
            `Importar respaldo (máximo ${formatMegabytes(backupImportLimitBytes)})`;
        document.getElementById('export-limit').textContent = Number.isFinite(backupExportLimitBytes)
            ? `Tamaño máximo de descarga en este hosting: ${formatMegabytes(backupExportLimitBytes)}.`
            : 'Descarga el respaldo completo con todos los datos e imágenes vinculadas.';
        document.getElementById('reset-availability').textContent = resetAvailable
            ? 'Ingresa el correo administrador, el token configurado en el servidor y una contraseña nueva.'
            : 'Esta opción requiere que el administrador del servidor configure AUTOPRO_ADMIN_RESET_TOKEN (mínimo 32 caracteres).';
        document.getElementById('btn-admin-reset').disabled = !resetAvailable;
        if (session.usuario && ['Administrador', 'Colaborador'].includes(session.usuario.rol)) {
            await openDashboard(session.usuario);
        } else if (status.setupRequired) {
            if (setupTokenRequired) {
                document.getElementById('setup-token-container').classList.remove('hidden');
                document.getElementById('setup-token').required = true;
            }
            setupPanel.classList.remove('hidden');
        } else {
            loginPanel.classList.remove('hidden');
        }
    } catch (error) {
        showAlert(error.message);
    }
}

document.getElementById('form-admin-setup').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = {
        nombre: document.getElementById('setup-nombre').value.trim(),
        email: document.getElementById('setup-email').value.trim(),
        password: document.getElementById('setup-password').value
    };
    try {
        const headers = { 'Content-Type': 'application/json' };
        if (setupTokenRequired) {
            headers['X-Autopro-Setup-Token'] = document.getElementById('setup-token').value;
        }
        const result = await requestJson('/api/admin/setup', {
            method: 'POST',
            headers,
            body: JSON.stringify(payload)
        });
        form.reset();
        await openDashboard(result.usuario);
        showAlert('Cuenta administradora creada. Ya puedes publicar contenido.', 'success');
    } catch (error) {
        showAlert(error.message);
    }
});

document.getElementById('form-usuario-admin').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
        const result = await requestJson('/api/admin/usuarios', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                nombre: document.getElementById('usuario-admin-nombre').value.trim(),
                email: document.getElementById('usuario-admin-email').value.trim(),
                password: document.getElementById('usuario-admin-password').value,
                rol: document.getElementById('usuario-admin-rol').value
            })
        });
        form.reset();
        showAlert(result.usuario.rol === 'Técnico'
            ? `Cuenta Técnico creada para ${result.usuario.nombre} con 1 día de prueba gratis.`
            : `Cuenta ${result.usuario.rol} creada para ${result.usuario.nombre}.`, 'success');
        await loadUsers();
    } catch (error) {
        showAlert(error.message);
    } finally {
        button.disabled = false;
    }
});

document.getElementById('form-editar-usuario').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
        const password = document.getElementById('editar-usuario-password').value;
        await requestJson(`/api/admin/usuarios/${encodeURIComponent(document.getElementById('editar-usuario-id').value)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                nombre: document.getElementById('editar-usuario-nombre').value.trim(),
                email: document.getElementById('editar-usuario-email').value.trim(),
                rol: document.getElementById('editar-usuario-rol').value,
                ...(password ? { password } : {})
            })
        });
        form.reset();
        form.classList.add('hidden');
        showAlert('Cuenta actualizada. La persona deberá iniciar sesión nuevamente.', 'success');
        await loadUsers();
    } catch (error) {
        showAlert(error.message);
    } finally {
        button.disabled = false;
    }
});

document.getElementById('cancelar-edicion-usuario').addEventListener('click', () => {
    const form = document.getElementById('form-editar-usuario');
    form.reset();
    form.classList.add('hidden');
});

document.getElementById('btn-show-reset').addEventListener('click', () => {
    resetPanel.classList.toggle('hidden');
});

resetForm.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = document.getElementById('btn-admin-reset');
    button.disabled = true;
    try {
        const password = document.getElementById('reset-password').value;
        if (password !== document.getElementById('reset-password-confirm').value) {
            throw new Error('Las contraseñas no coinciden.');
        }
        await requestJson('/api/admin/restablecer-contrasena', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Autopro-Reset-Token': document.getElementById('reset-token').value
            },
            body: JSON.stringify({
                email: document.getElementById('reset-email').value.trim(),
                password
            })
        });
        document.getElementById('admin-email').value = document.getElementById('reset-email').value.trim();
        form.reset();
        resetPanel.classList.add('hidden');
        showAlert('Contraseña restablecida. Ya puedes iniciar sesión.', 'success');
    } catch (error) {
        showAlert(error.message);
    } finally {
        button.disabled = !resetAvailable;
    }
});

document.getElementById('form-admin-login').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = {
        email: document.getElementById('admin-email').value.trim(),
        password: document.getElementById('admin-password').value
    };
    try {
        const result = await requestJson('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!['Administrador', 'Colaborador'].includes(result.usuario.rol)) {
            await requestJson('/api/logout', { method: 'POST' });
            throw new Error('Esta cuenta no tiene permisos para entrar al panel de gestión.');
        }
        form.reset();
        await openDashboard(result.usuario);
    } catch (error) {
        showAlert(error.message);
    }
});

imageInput.addEventListener('change', () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const file = imageInput.files[0];
    if (!file) {
        imagePreview.classList.add('hidden');
        imagePreview.removeAttribute('src');
        previewUrl = null;
        return;
    }
    previewUrl = URL.createObjectURL(file);
    imagePreview.src = previewUrl;
    imagePreview.classList.remove('hidden');
});

addModuleButton.addEventListener('click', () => addModuleSection());

publicationForm.addEventListener('submit', async event => {
    event.preventDefault();
    const submitButton = document.getElementById('publicar-btn');
    submitButton.disabled = true;
    submitButton.textContent = 'Guardando…';

    try {
        let imagen = '';
        const file = imageInput.files[0];
        if (file) {
            const allowedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
            if (!allowedTypes.includes(file.type) || file.size > imageUploadLimitBytes) {
                throw new Error(`Selecciona una imagen PNG, JPG, WEBP o GIF de máximo ${formatMegabytes(imageUploadLimitBytes)}.`);
            }
            const upload = await requestJson('/api/admin/imagenes', {
                method: 'POST',
                headers: { 'Content-Type': file.type },
                body: file
            });
            imagen = upload.imagen;
        }

        const archivosPorModulo = await prepareModuleAttachments();
        await requestJson(editingPublicationId
            ? `/api/admin/publicaciones/${encodeURIComponent(editingPublicationId)}`
            : '/api/admin/publicaciones', {
            method: editingPublicationId ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                marca: document.getElementById('publicacion-marca').value.trim(),
                modelo: document.getElementById('publicacion-modelo').value.trim(),
                anio: Number(document.getElementById('publicacion-anio').value),
                motor: document.getElementById('publicacion-motor').value.trim(),
                modulo: publicationModules.map(module => module.nombre.trim()).filter(Boolean).join(', '),
                imagen: imagen || editingPublicationImage || '',
                archivosPorModulo
            })
        });
        publicationForm.reset();
        editingPublicationId = null;
        editingPublicationImage = null;
        publicationModules = [];
        addModuleSection();
        document.getElementById('publicar-btn').textContent = 'Publicar en biblioteca';
        imagePreview.classList.add('hidden');
        imagePreview.removeAttribute('src');
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = null;
        showAlert('Publicación guardada en la biblioteca de usuarios.', 'success');
        await loadPublications();
    } catch (error) {
        showAlert(error.message);
    } finally {
        submitButton.disabled = false;
        submitButton.textContent = editingPublicationId ? 'Guardar cambios' : 'Publicar en biblioteca';
    }
});

document.getElementById('admin-logout').addEventListener('click', async () => {
    try {
        await requestJson('/api/logout', { method: 'POST' });
        await initializeAdmin();
        showAlert('Sesión cerrada.', 'success');
    } catch (error) {
        showAlert(error.message);
    }
});

document.getElementById('exportar-backup').addEventListener('click', async event => {
    event.preventDefault();
    try {
        const response = await fetch('/api/admin/exportar');
        if (!response.ok) {
            let result = {};
            try {
                result = await response.json();
            } catch {
                result = {};
            }
            throw new Error(result.error || 'No se pudo descargar el respaldo.');
        }
        const blob = await response.blob();
        const disposition = response.headers.get('Content-Disposition') || '';
        const filename = disposition.match(/filename="([^"]+)"/i)?.[1] || 'autopro-respaldo.zip';
        const downloadUrl = URL.createObjectURL(blob);
        const downloadLink = document.createElement('a');
        downloadLink.href = downloadUrl;
        downloadLink.download = filename;
        document.body.appendChild(downloadLink);
        downloadLink.click();
        downloadLink.remove();
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    } catch (error) {
        showAlert(error.message);
    }
});

document.getElementById('form-importar').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const file = document.getElementById('archivo-respaldo').files[0];
    if (!file || !file.name.toLowerCase().endsWith('.zip') || file.size > backupImportLimitBytes) {
        showAlert(`Selecciona un archivo ZIP de respaldo de máximo ${formatMegabytes(backupImportLimitBytes)}.`);
        return;
    }
    if (!window.confirm('La importación reemplazará todas las cuentas, registros y publicaciones actuales. ¿Continuar?')) {
        return;
    }

    const button = document.getElementById('importar-btn');
    button.disabled = true;
    try {
        const response = await fetch('/api/admin/importar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/zip' },
            body: file
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'No se pudo importar el respaldo.');

        form.reset();
        await initializeAdmin();
        showAlert(`Respaldo restaurado: ${result.publicaciones} publicaciones y ${result.archivos} archivos. Inicia sesión nuevamente.`, 'success');
    } catch (error) {
        showAlert(error.message);
    } finally {
        button.disabled = false;
    }
});

document.getElementById('admin-publication-search')?.addEventListener('input', loadPublications);
document.getElementById('admin-publication-sort')?.addEventListener('change', loadPublications);
supportInboxOpen.addEventListener('click', async () => {
    if (!supportInboxDialog.open) supportInboxDialog.showModal();
    supportInboxOpen.setAttribute('aria-expanded', 'true');
    supportInboxClose.focus();
    try {
        await loadSupportTickets();
    } catch (error) {
        showSupportAlert(error.message);
    }
});
supportInboxClose.addEventListener('click', () => supportInboxDialog.close());
supportInboxDialog.addEventListener('click', event => {
    if (event.target === supportInboxDialog) supportInboxDialog.close();
});
supportInboxDialog.addEventListener('close', () => {
    supportInboxOpen.setAttribute('aria-expanded', 'false');
    if (!dashboardPanel.classList.contains('hidden')) supportInboxOpen.focus();
});
document.getElementById('support-inbox-refresh')?.addEventListener('click', async () => {
    try {
        await loadSupportTickets();
    } catch (error) {
        showSupportAlert(error.message);
    }
});
document.addEventListener('DOMContentLoaded', () => {
    addModuleSection();
    initializeAdmin();
});
