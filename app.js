// Estado global
let datosLanding = {
    temasRecientes: [],
    modulosTecnicos: [],
    informacionContacto: {}
};

// Referencias del DOM
const listaTemas = document.getElementById('lista-temas');
const contenedorModulos = document.getElementById('contenedor-modulos');
const contactoContainer = document.getElementById('contacto-info');
const formContacto = document.getElementById('form-contacto');
const alertaForm = document.getElementById('alerta-form');

// 1. Lectura y consumo de datos desde data.json
async function inicializarLanding() {
    try {
        const respuesta = await fetch('/api/data');
        if (!respuesta.ok) throw new Error('No se pudo cargar el archivo data.json');
        
        datosLanding = await respuesta.json();
        
        renderizarTemas(datosLanding.temasRecientes);
        renderizarModulos(datosLanding.modulosTecnicos);
        renderizarContacto(datosLanding.informacionContacto);
    } catch (error) {
        console.error('Error al sincronizar datos:', error);
    }
}

function renderizarContacto(contacto) {
    if (!contactoContainer || !contacto) return;

    contactoContainer.innerHTML = `
        <div class="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs">
            <div class="flex items-center gap-3 mb-5">
                <div class="w-10 h-10 rounded-2xl bg-[#f3f4ed] flex items-center justify-center text-slate-900">
                    <i class="fa-solid fa-headset"></i>
                </div>
                <div>
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-500 block">Contacto</span>
                    <h3 class="text-xl font-extrabold text-slate-900">Información para contactar</h3>
                </div>
            </div>
            <div class="grid gap-3 text-sm text-slate-600">
                <div class="flex items-center gap-3">
                    <i class="fa-solid fa-phone text-[#84cc16]"></i>
                    <span>${contacto.telefono}</span>
                </div>
                <div class="flex items-center gap-3">
                    <i class="fa-solid fa-envelope text-[#84cc16]"></i>
                    <a href="mailto:${contacto.email}" class="hover:text-slate-900">${contacto.email}</a>
                </div>
                <div class="flex items-center gap-3">
                    <i class="fa-brands fa-whatsapp text-[#84cc16]"></i>
                    <a href="https://wa.me/${contacto.whatsapp.replace(/\D/g, '')}" target="_blank" rel="noreferrer" class="hover:text-slate-900">WhatsApp</a>
                </div>
                <div class="flex items-center gap-3">
                    <i class="fa-solid fa-location-dot text-[#84cc16]"></i>
                    <span>${contacto.direccion}</span>
                </div>
                <div class="flex items-center gap-3">
                    <i class="fa-regular fa-clock text-[#84cc16]"></i>
                    <span>${contacto.horario}</span>
                </div>
            </div>
        </div>
    `;
}

// Renderizar historial de temas guardados (Entidad 1)
function renderizarTemas(temas) {
    if (!listaTemas) return;
    listaTemas.innerHTML = '';

    temas.forEach(item => {
        const div = document.createElement('div');
        div.className = "flex items-center justify-between py-2 border-b border-slate-800 text-sm";
        div.innerHTML = `
            <div class="flex items-center gap-3">
                <i class="fa-regular fa-circle-check text-[#a3e635]"></i>
                <span class="font-medium text-slate-200">${item.titulo}</span>
            </div>
            <span class="text-xs text-slate-400">${item.estado}</span>
        `;
        listaTemas.appendChild(div);
    });
}

// Renderizar módulos técnicos (Entidad 2)
function renderizarModulos(modulos) {
    if (!contenedorModulos) return;
    contenedorModulos.innerHTML = '';

    modulos.forEach(mod => {
        const tarjeta = document.createElement('div');
        tarjeta.className = "bg-white p-6 rounded-3xl border border-slate-200 shadow-xs flex items-center justify-between cursor-pointer hover:border-slate-300";
        tarjeta.innerHTML = `
            <div>
                <span class="text-xs font-bold uppercase tracking-wider text-slate-400 block mb-1">${mod.tipo}</span>
                <h3 class="text-lg font-bold text-slate-900 mb-1">${mod.titulo}</h3>
                <p class="text-xs text-slate-600">${mod.descripcion}</p>
            </div>
            <div class="w-10 h-10 rounded-full bg-[#f3f4ed] flex items-center justify-center text-slate-700">
                <i class="fa-solid fa-chevron-right text-xs"></i>
            </div>
        `;
        contenedorModulos.appendChild(tarjeta);
    });
}

// 2. Validación de formulario y registro en tiempo real
if (formContacto) {
    formContacto.addEventListener('submit', async function(e) {
        e.preventDefault();

        const nombre = document.getElementById('nombre').value.trim();
        const telefono = document.getElementById('telefono').value.trim();
        const servicio = document.getElementById('servicio').value;

        // Regla de validación: campos requeridos y número de teléfono mínimo
        if (!nombre || !telefono || !servicio) {
            mostrarAlerta('Por favor completa todos los campos del formulario.', 'error');
            return;
        }

        if (telefono.length < 8) {
            mostrarAlerta('Por favor ingresa un número de teléfono válido.', 'error');
            return;
        }

        try {
            const respuesta = await fetch('/api/registros', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nombre, telefono, servicio })
            });
            const resultado = await respuesta.json();

            if (!respuesta.ok) {
                throw new Error(resultado.error || 'No se pudo guardar el registro.');
            }

            mostrarAlerta(`¡Registro exitoso, ${nombre}! Te enviaremos los recursos de ${servicio} muy pronto.`, 'success');
            formContacto.reset();
        } catch (error) {
            console.error('Error al guardar el registro:', error);
            mostrarAlerta('No se pudo guardar tu registro. Comprueba que el servidor local esté en ejecución e inténtalo de nuevo.', 'error');
        }
    });
}

function mostrarAlerta(mensaje, tipo) {
    if (!alertaForm) return;
    alertaForm.textContent = mensaje;
    alertaForm.className = `mb-4 p-3 rounded-xl text-xs font-semibold block ${
        tipo === 'error' ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
    }`;

    setTimeout(() => {
        alertaForm.className = "hidden mb-4 p-3 rounded-xl text-xs font-semibold";
    }, 5000);
}

document.addEventListener('DOMContentLoaded', inicializarLanding);