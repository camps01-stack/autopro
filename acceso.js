const authPanel = document.getElementById('portal-auth');
const libraryPanel = document.getElementById('portal-library');
const loginForm = document.getElementById('form-login');
const signupForm = document.getElementById('form-signup');
const loginAlert = document.getElementById('login-alert');
const signupAlert = document.getElementById('signup-alert');
const libraryAlert = document.getElementById('library-alert');
const librarySearch = document.getElementById('library-search');
const libraryClear = document.getElementById('library-clear');
const libraryBrand = document.getElementById('library-brand');
const libraryModel = document.getElementById('library-model');
const libraryYear = document.getElementById('library-year');
const libraryEngine = document.getElementById('library-engine');
const libraryModule = document.getElementById('library-module');
const librarySort = document.getElementById('library-sort');
const libraryCount = document.getElementById('library-count');
const libraryPublications = document.getElementById('library-publications');
let allPublications = [];
let brandOpenCounts = new Map();

function showAlert(container, message, type = 'error') {
    container.textContent = message;
    container.className = `mt-4 p-3 rounded-xl text-sm font-semibold block ${
        type === 'error'
            ? 'bg-red-50 text-red-700 border border-red-200'
            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
    }`;
}

async function requestJson(url, options = {}) {
    const response = await fetch(url, options);
    const result = await response.json();
    if (!response.ok) {
        throw new Error(result.error || 'No se pudo completar la operación.');
    }
    return result;
}

async function showLibrary(user) {
    const result = await requestJson('/api/usuario/contenido');
    allPublications = Array.isArray(result.publicaciones) ? result.publicaciones : [];
    brandOpenCounts = normalizeBrandOpenCounts(result.aperturasMarcas);
    populateLibraryFilters();
    document.getElementById('library-welcome').textContent =
        `Hola, ${user.nombre}. Aquí puedes consultar la información publicada en Autopro.`;
    authPanel.classList.add('hidden');
    libraryPanel.classList.remove('hidden');
    filterPublications();
}

function normalizeSearchText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('es');
}

function populateSelect(select, values) {
    const current = select.value;
    select.replaceChildren();
    const allOption = document.createElement('option');
    allOption.value = '';
    allOption.textContent = select === libraryBrand ? 'Todas'
        : select === libraryModule ? 'Todos'
        : select === libraryModel ? 'Todos'
        : select === libraryYear ? 'Todos'
        : select === libraryEngine ? 'Todos'
        : 'Todas';
    select.appendChild(allOption);
    values.forEach(value => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        select.appendChild(option);
    });
    if ([...select.options].some(option => option.value === current)) select.value = current;
}

function uniquePublicationValues(field, publications = allPublications) {
    return [...new Set(publications
        .map(publication => String(publication[field] || '').trim())
        .filter(Boolean))]
        .sort((left, right) => left.localeCompare(right, 'es', { numeric: true, sensitivity: 'base' }));
}

function uniqueModuleValues(publications = allPublications) {
    const modules = new Set();
    publications.forEach(publication => {
        String(publication.modulo || '')
            .split(/[,;|]/)
            .map(value => value.trim())
            .filter(Boolean)
            .forEach(value => modules.add(value));
    });
    return [...modules].sort((left, right) =>
        left.localeCompare(right, 'es', { numeric: true, sensitivity: 'base' }));
}

function populateLibraryFilters() {
    populateDependentFilters();
}

function publicationsMatchingBefore(field) {
    return allPublications.filter(publication => {
        if (field !== 'model' && libraryBrand.value
            && normalizeSearchText(publication.marca) !== normalizeSearchText(libraryBrand.value)) return false;
        if (field !== 'year' && field !== 'model' && libraryModel.value
            && normalizeSearchText(publication.modelo) !== normalizeSearchText(libraryModel.value)) return false;
        if (field !== 'engine' && field !== 'year' && libraryYear.value
            && String(publication.anio || '') !== libraryYear.value) return false;
        if (field !== 'module' && libraryEngine.value
            && normalizeSearchText(publication.motor) !== normalizeSearchText(libraryEngine.value)) return false;
        return true;
    });
}

function populateDependentFilters() {
    const brandPublications = publicationsMatchingBefore('model');
    populateSelect(libraryBrand, uniquePublicationValues('marca'));

    const modelPublications = allPublications.filter(publication =>
        !libraryBrand.value
        || normalizeSearchText(publication.marca) === normalizeSearchText(libraryBrand.value));
    populateSelect(libraryModel, uniquePublicationValues('modelo', modelPublications));

    const yearPublications = modelPublications.filter(publication =>
        !libraryModel.value
        || normalizeSearchText(publication.modelo) === normalizeSearchText(libraryModel.value));
    populateSelect(libraryYear, uniquePublicationValues('anio', yearPublications));

    const enginePublications = yearPublications.filter(publication =>
        !libraryYear.value || String(publication.anio || '') === libraryYear.value);
    populateSelect(libraryEngine, uniquePublicationValues('motor', enginePublications));

    const modulePublications = enginePublications.filter(publication =>
        !libraryEngine.value
        || normalizeSearchText(publication.motor) === normalizeSearchText(libraryEngine.value));
    populateSelect(libraryModule, uniqueModuleValues(modulePublications));
}

function normalizeBrandOpenCounts(entries) {
    const counts = new Map();
    if (!Array.isArray(entries)) return counts;
    entries.forEach(entry => {
        if (!entry || typeof entry.marca !== 'string'
            || !Number.isSafeInteger(entry.total) || entry.total < 0) return;
        const key = entry.marca.trim().toLocaleLowerCase('es');
        if (key) counts.set(key, (counts.get(key) || 0) + entry.total);
    });
    return counts;
}

function getBrandOpenCount(brand) {
    return brandOpenCounts.get(brand.trim().toLocaleLowerCase('es')) || 0;
}

function sortBrandSections(left, right) {
    const popularity = getBrandOpenCount(right.dataset.brandKey)
        - getBrandOpenCount(left.dataset.brandKey);
    return popularity || left.dataset.brandName.localeCompare(
        right.dataset.brandName,
        'es',
        { numeric: true, sensitivity: 'base' }
    );
}

function reorderBrandFolders() {
    const brandSections = Array.from(libraryPublications.children)
        .filter(element => element.tagName === 'DETAILS' && element.dataset.brandKey);
    brandSections.sort(sortBrandSections);
    brandSections.forEach(section => libraryPublications.appendChild(section));
}

async function recordBrandOpen(brand) {
    try {
        const result = await requestJson('/api/usuario/aperturas-marca', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ marca: brand })
        });
        brandOpenCounts = normalizeBrandOpenCounts(result.aperturasMarcas);
        reorderBrandFolders();
    } catch (error) {
        showAlert(libraryAlert, `No se pudo guardar la consulta de la marca: ${error.message}`);
    }
}

function createPublicationCard(publication, moduleFilter = '') {
    const card = document.createElement('article');
    card.className = 'bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden select-none';
    card.addEventListener('contextmenu', event => {
        if (event.target.tagName === 'IMG') event.preventDefault();
    });
    card.addEventListener('dragstart', event => {
        if (event.target.tagName === 'IMG') event.preventDefault();
    });
    const body = document.createElement('div');
    body.className = 'p-6';

    const metadataFields = [
        ['Marca', publication.marca],
        ['Modelo', publication.modelo],
        ['Año', publication.anio],
        ['Motor', publication.motor],
        ['Módulo', publication.modulo],
        ['Categoría', publication.categoria]
    ];
    const metadata = document.createElement('dl');
    metadata.className = 'grid grid-cols-2 sm:grid-cols-3 gap-2 mb-4';
    metadataFields.forEach(([label, value]) => {
        const field = document.createElement('div');
        field.className = 'rounded-xl border border-slate-100 bg-slate-50 px-3 py-2';
        const fieldLabel = document.createElement('dt');
        fieldLabel.className = 'text-[10px] font-bold uppercase tracking-wider text-slate-500';
        fieldLabel.textContent = label;
        const fieldValue = document.createElement('dd');
        fieldValue.className = 'text-sm font-semibold text-slate-800 break-words';
        fieldValue.textContent = value === null || value === undefined || String(value).trim() === ''
            ? 'No registrado'
            : String(value);
        field.append(fieldLabel, fieldValue);
        metadata.appendChild(field);
    });
    body.appendChild(metadata);

    if (publication.conectores) {
        const connectors = document.createElement('p');
        connectors.className = 'text-sm text-slate-700 leading-relaxed whitespace-pre-line mb-3';
        connectors.textContent = `Conectores y pines: ${publication.conectores}`;
        body.appendChild(connectors);
    }

    (Array.isArray(publication.archivosPorModulo) ? publication.archivosPorModulo : [])
        .filter(entry => !moduleFilter || normalizeSearchText(entry.modulo) === normalizeSearchText(moduleFilter))
        .forEach(entry => {
            if (!entry || typeof entry.modulo !== 'string' || !Array.isArray(entry.archivos)) return;
            const section = document.createElement('div');
            section.className = 'mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3';
            const label = document.createElement('h3');
            label.className = 'text-xs font-bold uppercase tracking-wider text-slate-600 mb-2';
            label.textContent = `Archivos · ${entry.modulo}`;
            const links = document.createElement('ul');
            links.className = 'space-y-1';
            entry.archivos.forEach(file => {
                if (!file || typeof file.url !== 'string'
                    || !/^\/api\/medios\/[a-f0-9-]+\.(png|jpg|jpeg|webp|gif|pdf|doc|docx|xls|xlsx)$/.test(file.url)) return;
                const item = document.createElement('li');
                const link = document.createElement('a');
                link.href = file.url;
                link.className = 'text-sm font-semibold text-sky-800 underline break-all';
                link.textContent = file.nombre || 'Descargar archivo';
                link.setAttribute('download', '');
                item.appendChild(link);
                links.appendChild(item);
            });
            if (links.childElementCount) {
                section.append(label, links);
                body.appendChild(section);
            }
        });

    const title = document.createElement('h2');
    title.className = 'text-xl font-bold text-slate-900 mb-2';
    title.textContent = publication.titulo;
    const content = document.createElement('p');
    content.className = 'text-sm text-slate-600 leading-relaxed whitespace-pre-line';
    content.textContent = publication.contenido;
    body.append(title, content);

    if (typeof publication.imagen === 'string'
        && /^\/api\/medios\/[a-f0-9-]+\.(png|jpg|webp|gif)$/.test(publication.imagen)) {
        const image = document.createElement('img');
        image.src = publication.imagen;
        image.alt = publication.titulo;
        image.loading = 'lazy';
        image.draggable = false;
        image.className = 'w-full max-h-96 object-contain pointer-events-none';
        card.appendChild(image);
    }

    card.appendChild(body);
    return card;
}

const folderLevels = [
    { field: 'marca', label: 'marca' },
    { field: 'modelo', label: 'modelo' },
    { field: 'anio', label: 'año' },
    { field: 'motor', label: 'motor' },
    { field: 'modulo', label: 'módulo' }
];

const brandStyles = [
    { names: ['toyota'], initials: 'TO', color: '#c6283d', tint: '#ffebee', logo: '/brand-logos/toyota.png', brandName: 'Toyota' },
    { names: ['chevrolet'], initials: 'CH', color: '#926600', tint: '#fff4cf', logo: '/brand-logos/chevrolet.png', brandName: 'Chevrolet' },
    { names: ['ford', 'explorer', 'ford explorer'], initials: 'FO', color: '#1551a1', tint: '#e8f0ff', logo: '/brand-logos/ford.png', brandName: 'Ford' },
    { names: ['honda'], initials: 'HO', color: '#c62828', tint: '#ffebee', logo: '/brand-logos/honda.png', brandName: 'Honda' },
    { names: ['nissan'], initials: 'NI', color: '#334155', tint: '#edf2f7' },
    { names: ['hyundai'], initials: 'HY', color: '#075985', tint: '#e0f2fe', logo: '/brand-logos/hyundai.png', brandName: 'Hyundai' },
    { names: ['kia'], initials: 'KI', color: '#9f1239', tint: '#fff1f2' },
    { names: ['volkswagen', 'vw'], initials: 'VW', color: '#14529a', tint: '#eaf2ff' },
    { names: ['mazda'], initials: 'MZ', color: '#9f1239', tint: '#fff1f2' },
    { names: ['bmw'], initials: 'BM', color: '#1762aa', tint: '#e8f2ff' },
    { names: ['mercedes', 'mercedes-benz'], initials: 'MB', color: '#334155', tint: '#edf2f7' },
    { names: ['mitsubishi'], initials: 'MI', color: '#bd2434', tint: '#fff0f1', logo: '/brand-logos/mitsubishi.png', brandName: 'Mitsubishi' },
    { names: ['subaru'], initials: 'SU', color: '#1d4e89', tint: '#eaf2ff' },
    { names: ['renault'], initials: 'RE', color: '#8a6400', tint: '#fff5d6' },
    { names: ['peugeot'], initials: 'PE', color: '#1d4ed8', tint: '#eef2ff' },
    { names: ['jeep'], initials: 'JE', color: '#42633d', tint: '#eff6e8' },
    { names: ['dodge'], initials: 'DO', color: '#b42332', tint: '#fff0f1' },
    { names: ['audi'], initials: 'AU', color: '#374151', tint: '#f1f3f5' },
    { names: ['suzuki'], initials: 'SZ', color: '#c62828', tint: '#ffebee' },
    { names: ['volvo'], initials: 'VO', color: '#14532d', tint: '#eaf7ed' },
    { names: ['lexus'], initials: 'LX', color: '#4b5563', tint: '#f1f3f5' },
    { names: ['isuzu'], initials: 'IS', color: '#b42332', tint: '#fff0f1' },
    { names: ['fiat'], initials: 'FI', color: '#b42332', tint: '#fff0f1' },
    { names: ['tesla'], initials: 'TE', color: '#c62828', tint: '#ffebee' }
];

const genericBrandColors = [
    { color: '#9a4f18', tint: '#fff0dc' },
    { color: '#176b62', tint: '#e5f7f2' },
    { color: '#5350a4', tint: '#efedff' },
    { color: '#a43b68', tint: '#fff0f5' },
    { color: '#315b80', tint: '#eaf4fb' }
];

function createBrandBadge(label, useFallback = false) {
    const key = label.toLocaleLowerCase('es');
    const style = brandStyles.find(brand => brand.names.includes(key));
    if (style && style.logo && !useFallback) {
        const logo = document.createElement('img');
        logo.className = 'brand-logo';
        logo.alt = key === 'explorer' || key === 'ford explorer'
            ? 'Logotipo de Ford para Explorer'
            : `Logotipo de ${style.brandName}`;
        logo.title = logo.alt;
        logo.width = 100;
        logo.height = 60;
        logo.loading = 'lazy';
        logo.addEventListener('error', () => {
            logo.replaceWith(createBrandBadge(label, true));
        }, { once: true });
        logo.src = style.logo;
        return logo;
    }

    const colorIndex = Array.from(key).reduce((total, character) => total + character.charCodeAt(0), 0)
        % genericBrandColors.length;
    const fallbackStyle = genericBrandColors[colorIndex];
    const words = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/gi) || [];
    const fallbackInitials = words.length > 1
        ? words.slice(0, 2).map(part => part[0]).join('')
        : (words[0] || 'AU').slice(0, 2);
    const initials = style ? style.initials : fallbackInitials.toUpperCase();
    const badge = document.createElement('span');
    badge.className = 'brand-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.title = `Insignia de ${label}`;
    badge.style.setProperty('--brand-color', style ? style.color : fallbackStyle.color);
    badge.style.setProperty('--brand-tint', style ? style.tint : fallbackStyle.tint);
    const carIcon = document.createElement('i');
    carIcon.className = 'fa-solid fa-car-side';
    carIcon.setAttribute('aria-hidden', 'true');
    const monogram = document.createElement('span');
    monogram.className = 'brand-badge-initials';
    monogram.textContent = initials;
    badge.append(carIcon, monogram);
    return badge;
}

function renderFolders(publications, container, depth = 0, moduleFilter = '') {
    let levelIndex = depth;
    while (levelIndex > 0 && levelIndex < folderLevels.length
        && publications.every(publication => {
            const value = publication[folderLevels[levelIndex].field];
            return value === null || value === undefined || String(value).trim() === '';
        })) {
        levelIndex += 1;
    }

    if (levelIndex >= folderLevels.length) {
        const sortedPublications = [...publications].sort((left, right) => {
            if (librarySort.value === 'title') {
                return String(left.titulo || '').localeCompare(String(right.titulo || ''), 'es', { numeric: true, sensitivity: 'base' });
            }
            if (librarySort.value === 'brand') {
                return String(left.marca || '').localeCompare(String(right.marca || ''), 'es', { numeric: true, sensitivity: 'base' });
            }
            if (librarySort.value === 'newest') {
                return new Date(right.fechaPublicacion || 0).getTime() - new Date(left.fechaPublicacion || 0).getTime();
            }
            return 0;
        });
        sortedPublications.forEach(publication => {
            container.appendChild(createPublicationCard(publication, moduleFilter));
        });
        return;
    }

    const level = folderLevels[levelIndex];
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

    const sortedFolders = Array.from(folders.values()).sort((left, right) => (
        (levelIndex === 0 ? getBrandOpenCount(right.label) - getBrandOpenCount(left.label) : 0)
            || left.label.localeCompare(right.label, 'es', { numeric: true, sensitivity: 'base' })
    ));

    sortedFolders.forEach(folder => {
        const section = document.createElement('details');
        section.className = 'folder-section bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden';
        const hasActiveSearch = Boolean(
            librarySearch.value.trim()
            || libraryBrand.value
            || libraryModel.value
            || libraryYear.value
            || libraryEngine.value
            || libraryModule.value
        );
        if (hasActiveSearch && levelIndex <= 1) section.open = true;
        if (levelIndex === 0) {
            section.dataset.brandKey = folder.label.toLocaleLowerCase('es');
            section.dataset.brandName = folder.label;
            section.addEventListener('toggle', () => {
                if (section.open) recordBrandOpen(folder.label);
            });
        }
        const heading = document.createElement('summary');
        heading.className = `folder-heading cursor-pointer px-5 py-4 font-semibold text-slate-800 hover:bg-slate-50${levelIndex === 0 ? ' brand-folder-heading' : ''}`;
        if (levelIndex === 0) heading.appendChild(createBrandBadge(folder.label));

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

        renderFolders(
            folder.publications,
            contents,
            levelIndex + 1,
            level.field === 'modulo' ? folder.label : moduleFilter
        );
    });
}

function filterPublications() {
    const terms = normalizeSearchText(librarySearch.value).split(/\s+/).filter(Boolean);
    const selectedBrand = normalizeSearchText(libraryBrand.value);
    const selectedModel = normalizeSearchText(libraryModel.value);
    const selectedYear = libraryYear.value;
    const selectedEngine = normalizeSearchText(libraryEngine.value);
    const selectedModule = normalizeSearchText(libraryModule.value);

    const filtered = allPublications.filter(publication => {
        const searchableText = normalizeSearchText([
            publication.titulo,
            publication.contenido,
            publication.marca,
            publication.modelo,
            publication.anio === null || publication.anio === undefined ? '' : String(publication.anio),
            publication.motor,
            publication.modulo,
            publication.conectores,
            publication.categoria
        ].filter(value => value !== null && value !== undefined).join(' '));
        const matchesText = terms.every(term => searchableText.includes(term));
        const matchesBrand = !selectedBrand
            || normalizeSearchText(publication.marca) === selectedBrand;
        const matchesModel = !selectedModel
            || normalizeSearchText(publication.modelo) === selectedModel;
        const matchesYear = !selectedYear
            || String(publication.anio || '') === selectedYear;
        const matchesEngine = !selectedEngine
            || normalizeSearchText(publication.motor) === selectedEngine;
        const matchesModule = !selectedModule
            || String(publication.modulo || '')
                .split(/[,;|]/)
                .map(normalizeSearchText)
                .includes(selectedModule);
        return matchesText && matchesBrand && matchesModel && matchesYear
            && matchesEngine && matchesModule;
    });

    const brands = new Set(filtered.map(publication => {
        const brand = publication.marca === null || publication.marca === undefined
            ? ''
            : String(publication.marca).trim();
        return brand ? brand.toLocaleLowerCase('es') : 'sin marca';
    }));
    libraryCount.textContent = allPublications.length
        ? `Mostrando ${filtered.length} de ${allPublications.length} publicaciones en ${brands.size} carpetas de marca.`
        : 'No hay información publicada todavía.';
    libraryPublications.replaceChildren();

    if (!filtered.length) {
        const emptyMessage = document.createElement('p');
        emptyMessage.className = 'text-sm text-slate-500 bg-white p-5 rounded-2xl';
        emptyMessage.textContent = allPublications.length
            ? 'No hay publicaciones que coincidan con la búsqueda.'
            : 'Todavía no hay información publicada.';
        libraryPublications.appendChild(emptyMessage);
        return;
    }

    renderFolders(filtered, libraryPublications);
}

loginForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = document.getElementById('login-button');
    button.disabled = true;
    try {
        const user = await requestJson('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: document.getElementById('login-email').value.trim(),
                password: document.getElementById('login-password').value
            })
        });
        loginForm.reset();
        await showLibrary(user.usuario);
    } catch (error) {
        showAlert(loginAlert, error.message);
    } finally {
        button.disabled = false;
    }
});

signupForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = document.getElementById('signup-button');
    button.disabled = true;
    try {
        const email = document.getElementById('signup-email').value.trim();
        await requestJson('/api/usuarios', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                nombre: document.getElementById('signup-nombre').value.trim(),
                email,
                password: document.getElementById('signup-password').value,
                rol: document.getElementById('signup-rol').value
            })
        });
        signupForm.reset();
        document.getElementById('login-email').value = email;
        showAlert(signupAlert, 'Cuenta creada. Ahora inicia sesión para entrar a la biblioteca.', 'success');
        document.getElementById('login-password').focus();
    } catch (error) {
        showAlert(signupAlert, error.message);
    } finally {
        button.disabled = false;
    }
});

librarySearch.addEventListener('input', filterPublications);
libraryBrand.addEventListener('change', () => {
    libraryModel.value = '';
    libraryYear.value = '';
    libraryEngine.value = '';
    libraryModule.value = '';
    populateDependentFilters();
    filterPublications();
});
libraryModel.addEventListener('change', () => {
    libraryYear.value = '';
    libraryEngine.value = '';
    libraryModule.value = '';
    populateDependentFilters();
    filterPublications();
});
libraryYear.addEventListener('change', () => {
    libraryEngine.value = '';
    libraryModule.value = '';
    populateDependentFilters();
    filterPublications();
});
libraryEngine.addEventListener('change', () => {
    libraryModule.value = '';
    populateDependentFilters();
    filterPublications();
});
[libraryModule, librarySort].forEach(control => {
    control.addEventListener('change', filterPublications);
});
libraryClear.addEventListener('click', () => {
    librarySearch.value = '';
    libraryBrand.value = '';
    libraryModel.value = '';
    libraryYear.value = '';
    libraryEngine.value = '';
    libraryModule.value = '';
    librarySort.value = 'relevance';
    populateDependentFilters();
    filterPublications();
    librarySearch.focus();
});

document.getElementById('logout-button').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
        await requestJson('/api/logout', { method: 'POST' });
        allPublications = [];
        librarySearch.value = '';
        libraryPublications.replaceChildren();
        libraryPanel.classList.add('hidden');
        authPanel.classList.remove('hidden');
        showAlert(loginAlert, 'Sesión cerrada.', 'success');
    } catch (error) {
        showAlert(libraryAlert, error.message);
    } finally {
        button.disabled = false;
    }
});

document.addEventListener('DOMContentLoaded', async () => {
    try {
        const { usuario } = await requestJson('/api/sesion');
        if (usuario) await showLibrary(usuario);
    } catch (error) {
        showAlert(loginAlert, error.message);
    }
});
