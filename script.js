// Configuración de Supabase (nueva instancia)
const SUPABASE_URL = 'https://jqkwiuskymdhtmkqwhdi.supabase.co';
const SUPABASE_KEY = 'sb_publishable_0CJtELnJrO81Ud0wkILxZg_8ckqiNsU';
const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const SUPABASE_ENABLED = true;

// Inicialización del mapa
const map = L.map('map', { zoomControl: false }).setView([-12.0464, -77.0428], 13);
L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);
L.control.zoom({ position: 'bottomleft' }).addTo(map);

// Restringir el mapa a los límites aproximados de Perú para evitar alejarse
try {
    const peruBounds = L.latLngBounds([
        [-18.35, -81.33], // SW
        [0.03, -68.65]    // NE
    ]);
    map.setMaxBounds(peruBounds);
    map.options.maxBoundsViscosity = 1.0;
    // Limitar zoom para evitar comportamiento raro
    try { map.setMinZoom(4); } catch(e) {}
    try { map.setMaxZoom(18); } catch(e) {}
} catch (err) { console.warn('No se pudieron aplicar límites al mapa:', err); }

// Geocoder
const geocoder = L.Control.geocoder({
    defaultMarkGeocode: false,
    placeholder: "Busca una calle o lugar...",
    errorMessage: "No se encontró el lugar.",
    position: 'topleft'
}).on('markgeocode', function(e) {
    const latlng = e.geocode.center;
    map.setView(latlng, 17);
    alert("¡Lugar encontrado! Ahora haz clic exacto con tu puntero para registrar la capacitación.");
}).addTo(map);

// Utilidades: compresión de imagen
async function comprimirImagen(archivo) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.readAsDataURL(archivo);
        reader.onload = (event) => {
            const img = new Image();
            img.src = event.target.result;
            img.onload = () => {
                const canvas = document.createElement('canvas');
                const MAX_WIDTH = 1000;
                let width = img.width;
                let height = img.height;
                if (width > MAX_WIDTH) {
                    height *= MAX_WIDTH / width;
                    width = MAX_WIDTH;
                }
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                canvas.toBlob((blob) => { resolve(blob); }, 'image/jpeg', 0.7);
            };
        };
    });
}

// Estado de la app centrada en puntos (capacitaciones)
let ubicacionActual = null;
let modoAgregarPintas = false;
let pintasRegistradas = [];
let marcadoresPintas = [];
let pintasVisibles = false;
let puntosCargados = false;
let panelModo = null; // 'pintas' | null

function registrarMarcadorPinta(marcador) {
    marcadoresPintas.push(marcador);
    if (!pintasVisibles && map.hasLayer(marcador)) {
        map.removeLayer(marcador);
    }
}

function mostrarPintasMapa(visible) {
    pintasVisibles = visible;
    marcadoresPintas.forEach((marcador) => {
        if (visible) {
            if (!map.hasLayer(marcador)) marcador.addTo(map);
        } else if (map.hasLayer(marcador)) {
            map.removeLayer(marcador);
        }
    });
}

function setPanelInfo(titulo, ayuda) {
    const tituloEl = document.querySelector('.panel-titulo');
    const ayudaEl = document.querySelector('.panel-ayuda');
    if (tituloEl) tituloEl.textContent = titulo;
    if (ayudaEl) ayudaEl.textContent = ayuda;
}

function renderListaPintas() {
    const contenedor = document.getElementById('lista-pintas');
    if (!contenedor) return;

    setPanelListaVisibleForPintas();

    const ordenadas = pintasRegistradas.slice().sort((a, b) => {
        const fechaA = a.fecha ? new Date(a.fecha) : new Date(0);
        const fechaB = b.fecha ? new Date(b.fecha) : new Date(0);
        return fechaB - fechaA;
    });

    contenedor.innerHTML = '';
    if (ordenadas.length === 0) {
        setPanelInfo('Cursos Presenciales', 'No hay cursos presenciales registrados.');
        return;
    }

    setPanelInfo('Cursos Presenciales', 'Cursos presenciales registrados.');
    ordenadas.forEach((p) => {
        const item = document.createElement('div');
        item.className = 'punto-item';
        item.innerHTML = `
            <span>
                <span class="punto-nombre">${escapeHtml(p.descripcion || 'Sin descripcion')}</span>
                <span class="punto-fecha">${formatearFecha(p.fecha)}</span>
            </span>
        `;
        contenedor.appendChild(item);
    });
}

function setPanelListaVisibleForPintas() {
    const listaRutas = document.getElementById('lista-rutas');
    const listaPintas = document.getElementById('lista-pintas');
    if (listaRutas) listaRutas.classList.add('lista-oculta');
    if (listaPintas) listaPintas.classList.remove('lista-oculta');
}

function escapeHtml(texto) {
    const div = document.createElement('div');
    div.textContent = texto || '';
    return div.innerHTML;
}

function formatearFecha(fechaString) {
    if (!fechaString) return 'Sin fecha';
    const fecha = new Date(fechaString + 'T00:00:00');
    const opciones = { year: 'numeric', month: 'long', day: 'numeric' };
    return fecha.toLocaleDateString('es-ES', opciones);
}

function normalizarNumero(valor) {
    if (valor === null || valor === undefined) return null;
    const texto = String(valor).replace(',', '.').trim();
    if (!texto) return null;
    const numero = Number(texto);
    return Number.isFinite(numero) ? numero : null;
}

function formatearUrlFoto(url) {
    if (!url) return '';
    if (url.includes('/storage/v1/object/fotos/') && !url.includes('/public/')) {
        return url.replace('/storage/v1/object/fotos/', '/storage/v1/object/public/fotos/');
    }
    return url;
}

// Cargar puntos (capacitaciones)
async function cargarPuntosAprobados() {
    if (!SUPABASE_ENABLED) return;
    const { data, error } = await _supabase.from('puntos').select('*');
    if (error) {
        console.error('Error al cargar puntos:', error.message);
        return;
    }
    if (data) {
        pintasRegistradas = [];
        marcadoresPintas.forEach(m => { if (map.hasLayer(m)) map.removeLayer(m); });
        marcadoresPintas = [];

        data.forEach(p => {
            const lat = normalizarNumero(p.latitud ?? p.lat ?? p.latitude);
            const lng = normalizarNumero(p.longitud ?? p.lng ?? p.longitude);
            if (lat === null || lng === null) return;
            const estado = String(p.estado || '').trim().toLowerCase();
            pintasRegistradas.push({
                id: p.id,
                lat,
                lng,
                fecha: p.fecha_registro,
                descripcion: p.descripcion,
                estado
            });

            const fechaFormateada = p.fecha_registro ? formatearFecha(p.fecha_registro) : 'Sin fecha';
            const fotoHtml = p.foto_url ? `<img src="${formatearUrlFoto(p.foto_url)}" width="150px" style="border-radius:8px; margin:10px 0;">` : '';
            const marcador = L.marker([lat, lng], { opacity: estado === 'pendiente' ? 0.6 : 1 })
                .addTo(map)
                .bindPopup(`<div style="text-align:center;">
                    <b style="color:${estado==='aprobado' ? '#27ae60':'#f39c12'}; font-size:1.05em;">${p.descripcion}</b>
                    <br><small style="color:#666; font-weight:bold;">📅 ${fechaFormateada}</small>
                    <br><small style="color:#999;">Por: ${p.nombre_persona || 'Anónimo'}</small>
                    ${fotoHtml}
                </div>`);
            registrarMarcadorPinta(marcador);
        });

        if (panelModo === 'pintas') renderListaPintas();
    }
}

// Manejo de clics en el mapa para añadir puntos
map.on('click', function(e) {
    if (!modoAgregarPintas) return;
    ubicacionActual = { lat: e.latlng.lat, lng: e.latlng.lng };

    // Crear marcador provisional donde el usuario hizo click
    try {
        if (window.marcadorProvisional && map.hasLayer(window.marcadorProvisional)) {
            map.removeLayer(window.marcadorProvisional);
        }
        window.marcadorProvisional = L.marker([ubicacionActual.lat, ubicacionActual.lng], { opacity: 0.6, title: 'Marcador provisional' }).addTo(map);
    } catch (err) { console.warn('No fue posible crear marcador provisional:', err); }

    const modal = document.getElementById('modal-formulario');
    if (modal) {
        modal.style.display = 'flex';
        document.getElementById('formulario-zona').reset();
        setControlesBloqueados(true);
        document.getElementById('nombre-archivo').textContent = 'Ningún archivo seleccionado';
    }
});

// Bloquear controles UI
function setControlesBloqueados(activo) {
    const contenedor = document.getElementById('control-ruta');
    if (!contenedor) return;
    contenedor.classList.toggle('controles-bloqueados', activo);
}

// Modal y formulario
function cerrarModal() {
    const modal = document.getElementById('modal-formulario');
    if (modal) modal.style.display = 'none';
    document.getElementById('formulario-zona').reset();
    document.getElementById('nombre-archivo').textContent = 'Ningún archivo seleccionado';
    setControlesBloqueados(false);

    // Si había un marcador provisional, eliminarlo
    try {
        if (window.marcadorProvisional && map.hasLayer(window.marcadorProvisional)) {
            map.removeLayer(window.marcadorProvisional);
        }
        window.marcadorProvisional = null;
    } catch (err) { /* ignore */ }

    // Salir del modo añadir si estaba activo y restaurar controles
    if (modoAgregarPintas) {
        modoAgregarPintas = false;
        const extra = document.getElementById('control-pintas-extra');
        const btn = document.getElementById('btn-toggle-pintas');
        const activar = document.getElementById('btn-activar-pintas');
        const cancelar = document.getElementById('btn-cancelar-pintas');
        if (extra) extra.classList.add('control-oculto');
        if (btn) btn.style.display = '';
        if (activar) activar.style.display = '';
        if (cancelar) cancelar.textContent = 'Salir';
        panelModo = null;
        mostrarPintasMapa(false);
        map.getContainer().style.cursor = '';
    }
}

document.addEventListener('keydown', function(e) { if (e.key === 'Escape') cerrarModal(); });

// Subir foto a Supabase
async function subirFoto(archivoOptimizado) {
    if (!archivoOptimizado) return null;
    // validar tipo/size si es posible
    try {
        const nombreArchivo = `${Date.now()}_capacitacion.jpg`;
        const opciones = { cacheControl: 'public, max-age=31536000', upsert: false };
        const { data, error } = await _supabase.storage.from('fotos').upload(nombreArchivo, archivoOptimizado, opciones);
        if (error) throw error;
        // No devolver URL pública: guardamos solo el nombre de archivo (foto_path).
        return nombreArchivo;
    } catch (err) {
        console.error('Error subiendo foto:', err.message || err);
        throw err;
    }
}

// Manejo del formulario
document.addEventListener('DOMContentLoaded', function() {
    const fotoInput = document.getElementById('foto');
    if (fotoInput) {
        fotoInput.addEventListener('change', function(e) {
            const archivo = e.target.files[0];
            const nombreArchivSpan = document.getElementById('nombre-archivo');
            if (archivo) {
                nombreArchivSpan.innerHTML = `\n                    <span style="color: #27ae60; font-weight: bold;">✓ ${archivo.name}</span>\n                    <br>\n                    <small style="color: #999; margin-top: 5px; display: block;">${(archivo.size / 1024).toFixed(2)} KB</small>\n                    <button type="button" style="margin-top: 10px; padding: 5px 10px; background: #e67e22; color: white; border: none; border-radius: 5px; cursor: pointer; font-size: 0.85em;" onclick="cambiarImagen()">Cambiar imagen</button>\n                `;
            } else {
                nombreArchivSpan.textContent = 'Ningún archivo seleccionado';
            }
        });
    }

    const form = document.getElementById('formulario-zona');
    if (form) {
        form.addEventListener('submit', async function(e) {
            e.preventDefault();
            if (!ubicacionActual || !ubicacionActual.lat || !ubicacionActual.lng) {
                alert('❌ Error: No se detectó la ubicación. Haz clic en el mapa donde registrar la capacitación.');
                return;
            }

            const btnEnviar = document.querySelector('.btn-confirmar');
            const archivo = document.getElementById('foto').files[0];
            const descripcion = document.getElementById('descripcion').value;
            const persona = document.getElementById('persona').value;
            const fecha = document.getElementById('fecha').value;

            cerrarModal();
            mostrarCarga();

            try {
                let urlFinal = null;
                if (archivo) {
                    const imagenComprimida = await comprimirImagen(archivo);
                    urlFinal = await subirFoto(imagenComprimida);
                }

                if (!SUPABASE_ENABLED) {
                    const urlLocal = archivo ? URL.createObjectURL(archivo) : null;
                    setTimeout(() => mostrarCheck(), 1000);
                    setTimeout(() => {
                        cerrarModalExito();
                        const descripcionFinal = formatearDescripcionUbicacion(descripcion, ubicacionActual.lat, ubicacionActual.lng, '');
                        try { if (window.marcadorProvisional && map.hasLayer(window.marcadorProvisional)) map.removeLayer(window.marcadorProvisional); window.marcadorProvisional = null; } catch(e){}
                        agregarMarcadorPendiente(ubicacionActual.lat, ubicacionActual.lng, descripcionFinal, persona, urlLocal);
                        modoAgregarPintas = false;
                    }, 2500);
                    return;
                }

                const payload = {
                    nombre_persona: persona,
                    descripcion,
                    fecha_registro: fecha,
                    estado: 'pendiente',
                    latitud: ubicacionActual.lat,
                    longitud: ubicacionActual.lng
                };
                if (urlFinal) payload.foto_path = urlFinal; // guardamos el nombre de archivo en lugar de URL pública

                const { error } = await _supabase.from('puntos').insert([payload]);
                if (!error) {
                    setTimeout(() => mostrarCheck(), 1000);
                    setTimeout(() => {
                        cerrarModalExito();
                        const descripcionFinal = formatearDescripcionUbicacion(descripcion, ubicacionActual.lat, ubicacionActual.lng, '');
                        try { if (window.marcadorProvisional && map.hasLayer(window.marcadorProvisional)) map.removeLayer(window.marcadorProvisional); window.marcadorProvisional = null; } catch(e){}
                        // No hay URL pública todavía (archivo privado). Mostrar marcador sin foto.
                        agregarMarcadorPendiente(ubicacionActual.lat, ubicacionActual.lng, descripcionFinal, persona, null);
                        modoAgregarPintas = false;
                        cargarPuntosAprobados();
                    }, 2500);
                } else {
                    cerrarModalExito();
                    alert('❌ Error: ' + error.message);
                }
            } catch (err) {
                cerrarModalExito();
                alert('❌ Error: ' + err.message);
            } finally {
                if (btnEnviar) { btnEnviar.disabled = false; btnEnviar.textContent = 'Enviar Registro'; }
            }
        });
    }
});

function cambiarImagen() { document.getElementById('foto').click(); }

function mostrarCarga() { const modalExito = document.getElementById('modal-exito'); if (!modalExito) return; document.getElementById('spinner-carga').style.display = 'block'; document.getElementById('check-exito').style.display = 'none'; modalExito.style.display = 'flex'; }
function mostrarCheck() { document.getElementById('spinner-carga').style.display = 'none'; document.getElementById('check-exito').style.display = 'block'; }
function cerrarModalExito() { const modalExito = document.getElementById('modal-exito'); if (modalExito) modalExito.style.display = 'none'; }

let ultimoRegistro = { latitud: null, longitud: null, descripcion: null, nombre_persona: null, foto_url: null, marcador: null };

function agregarMarcadorPendiente(latitud, longitud, descripcion, nombre_persona, foto_url) {
    const fechaHoy = formatearFecha(new Date().toISOString().split('T')[0]);
    const fotoHtml = foto_url ? `<img src="${foto_url}" width="150px" style="border-radius:8px; display:block; margin:10px auto;">` : '';
    const marcador = L.marker([latitud, longitud], { opacity: 0.6, title: 'Pendiente de validación' }).addTo(map)
    .bindPopup(`<div style="text-align:center; opacity:0.9;">\n        <b style="color:#f39c12;">⏳ ${descripcion}</b>\n        <br><small style="color:#666;">📅 ${fechaHoy}</small>\n        <br><small style="color:#666;">Subido por: ${nombre_persona}</small>\n        ${fotoHtml}\n        <br><small style="color:#f39c12; font-weight:bold;">En revisión</small>\n    </div>`);
    marcador.openPopup();
    registrarMarcadorPinta(marcador);

    ultimoRegistro = { latitud, longitud, descripcion, nombre_persona, foto_url, marcador };
    pintasRegistradas.push({ id: Date.now(), lat: latitud, lng: longitud, fecha: new Date().toISOString().split('T')[0], descripcion, estado: 'pendiente' });
    if (panelModo === 'pintas') renderListaPintas();
}

function formatearDescripcionUbicacion(descripcion, lat, lng, direccion) {
    const latFmt = Number(lat).toFixed(6);
    const lngFmt = Number(lng).toFixed(6);
    const partes = [descripcion || ''];
    partes.push(`Coord: ${latFmt}, ${lngFmt}`);
    if (direccion) partes.push(`Dir: ${direccion}`);
    return partes.filter(Boolean).join(' | ');
}

function obtenerDireccion(lat, lng) {
    return fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`, { headers: { 'Accept-Language': 'es' } })
        .then(res => res.ok ? res.json() : null)
        .then(data => {
            if (!data) return '';
            const address = data.address || {};
            const calle = address.road || address.pedestrian || address.path || address.residential || '';
            const numero = address.house_number ? ` ${address.house_number}` : '';
            if (calle) return `${calle}${numero}`;
            if (data.display_name) return data.display_name.split(',')[0].trim();
            return '';
        }).catch(() => '');
}

// Controles del panel de Cursos Presenciales
async function togglePintas() {
    const btn = document.getElementById('btn-toggle-pintas');
    const extra = document.getElementById('control-pintas-extra');
    if (!btn || !extra) return;
    if (extra.classList.contains('control-oculto')) {
        extra.classList.remove('control-oculto');
        btn.style.display = 'none';
        panelModo = 'pintas';
        // Marcar visibles antes de cargar para que los marcadores se añadan directamente
        pintasVisibles = true;
        if (SUPABASE_ENABLED && !puntosCargados) {
            await cargarPuntosAprobados();
            puntosCargados = true;
        }
        mostrarPintasMapa(true);
        renderListaPintas();
    } else {
        extra.classList.add('control-oculto');
        btn.style.display = '';
        panelModo = null;
        pintasVisibles = false;
        mostrarPintasMapa(false);
    }
}

function activarModoAgregarPintas() {
    modoAgregarPintas = true;
    const activar = document.getElementById('btn-activar-pintas');
    const cancelar = document.getElementById('btn-cancelar-pintas');
    if (activar) activar.style.display = 'none';
    if (cancelar) { cancelar.textContent = 'Cancelar'; cancelar.style.display = ''; }
    setPanelInfo('Cursos Presenciales', 'Haz clic en el mapa para marcar el punto donde registrar la capacitación.');
    map.getContainer().style.cursor = 'crosshair';
}

function cancelarAgregarPintas() {
    modoAgregarPintas = false;
    const extra = document.getElementById('control-pintas-extra');
    const btn = document.getElementById('btn-toggle-pintas');
    const activar = document.getElementById('btn-activar-pintas');
    const cancelar = document.getElementById('btn-cancelar-pintas');
    if (activar) { activar.style.display = ''; }
    if (cancelar) { cancelar.textContent = 'Salir'; }
    if (extra) { extra.classList.add('control-oculto'); }
    if (btn) btn.style.display = '';
    panelModo = null;
    mostrarPintasMapa(false);
    try { if (window.marcadorProvisional && map.hasLayer(window.marcadorProvisional)) map.removeLayer(window.marcadorProvisional); window.marcadorProvisional = null; } catch(e){}
    map.getContainer().style.cursor = '';
}

// Inicializar controles y cargar puntos
function inicializarControles() {
    mostrarPintasMapa(false);
    setPanelInfo('Cursos Presenciales', 'Haz clic en el mapa para registrar un curso presencial.');
}

inicializarControles();
// Puntos se cargarán cuando el usuario abra 'Cursos Presenciales' (togglePintas)
