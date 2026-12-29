// ⚠️ REEMPLAZA ESTA LÍNEA CON TU URL DE GOOGLE APPS SCRIPT (termina en /exec)
const API_URL = "https://script.google.com/macros/s/AKfycbzjJ52VUx8pcqCeueksIUcMhDc4fR0gkDIvsybD3iU7KOs1JPYZMmtbxWnWKmmrMdQ/exec";

let state = {
  usuario: null,
  ultimoEventoHoy: null,
  locales: [],
  marcas: [],
  documentos: [],
  seguimiento: [],
  pipeline: []
};

// ==========================================
// INICIO Y SERVICE WORKER
// ==========================================
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

window.addEventListener("DOMContentLoaded", () => {
  iniciarReloj();
  // Mostrar botón de huella/patrón si ya fue activado antes en este teléfono
  if (localStorage.getItem("rade_bio_id") && localStorage.getItem("rade_bio_user")) {
    document.getElementById("btn-bio-login")?.classList.remove("hidden");
  }

  const sesion = localStorage.getItem("rade_user");
  if (sesion) {
    state.usuario = JSON.parse(sesion);
    const ultima = Number(localStorage.getItem("rade_ultima_actividad") || 0);
    if (ultima && (Date.now() - ultima) >= MINUTOS_INACTIVIDAD * 60 * 1000) {
      cerrarSesion(true);
      return;
    }
    state.ultimoEventoHoy = localStorage.getItem("rade_ultimo_evento") || null;
    mostrarApp();
    registrarActividad();
    cargarDatosIniciales();
  }
});

// ==========================================
// UTILIDADES DE RED, GPS Y NORMALIZACIÓN
// ==========================================
async function apiGet(params) {
  const query = new URLSearchParams(params).toString();
  const res = await fetch(`${API_URL}?${query}`);
  return res.json();
}

// Usa text/plain para evitar bloqueo CORS preflight de Google Apps Script
async function apiPost(payload) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
  return res.json();
}

function obtenerGPS() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      return reject("Tu dispositivo no soporta GPS.");
    }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({
        lat: Number(pos.coords.latitude.toFixed(6)),
        lng: Number(pos.coords.longitude.toFixed(6))
      }),
      err => reject("Activa el GPS y permite la ubicación en el navegador."),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });
}

// Lee propiedades del Sheet tolerando espacios, acentos o guiones bajos
function val(obj, ...posiblesClaves) {
  if (!obj) return "";
  const norm = s => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
  const map = {};
  Object.keys(obj).forEach(k => { map[norm(k)] = obj[k]; });
  for (const clave of posiblesClaves) {
    const v = map[norm(clave)];
    if (v !== undefined && v !== null && v !== "") return String(v);
  }
  return "";
}

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 3500);
}

function iniciarReloj() {
  const actualizar = () => {
    const el = document.getElementById("reloj-vivo");
    if (el) el.textContent = new Date().toLocaleTimeString("es-MX", { hour12: false });
  };
  actualizar();
  setInterval(actualizar, 1000);
}
function formatearFechaCDMX(valor) {
  if (!valor) return "";
  const str = String(valor).trim();

  // Tolera tanto formato ISO (con T y Z) como texto "YYYY-MM-DD HH:mm:ss"
  const fecha = new Date(str.includes("T") ? str : str.replace(" ", "T"));
  if (isNaN(fecha.getTime())) return str;

  const partes = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(fecha);

  const get = tipo => partes.find(p => p.type === tipo)?.value || "";
  return `${get("day")}-${get("month")}-${get("year")} | ${get("hour")}:${get("minute")}`;
}
// ==========================================
// LOGIN Y SESIÓN
// ==========================================
document.getElementById("form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-login");
  btn.disabled = true;
  btn.textContent = "Verificando...";

  try {
    const correo = document.getElementById("login-correo").value.trim();
    const pin = document.getElementById("login-pin").value.trim();
    // Valida: al menos 1 mayúscula, 1 número y 1 carácter especial (mínimo 6 caracteres)
    const regexPass = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{6,}$/;
    if (!regexPass.test(pin)) {
      toast("La contraseña debe incluir al menos 1 mayúscula, números y 1 carácter especial.");
      btn.disabled = false;
      btn.textContent = "Ingresar";
      return;
    }
    const res = await apiGet({ action: "login", correo, pin });

    if (res.status !== "ok") {
      toast(res.message || "Error al iniciar sesión");
    } else {
      state.usuario = res.usuario;
      state.ultimoEventoHoy = res.ultimoEventoHoy || null;
      localStorage.setItem("rade_user", JSON.stringify(res.usuario));
      if (state.ultimoEventoHoy) localStorage.setItem("rade_ultimo_evento", state.ultimoEventoHoy);
      mostrarApp();
      registrarActividad();
      cargarDatosIniciales();
    }
  } catch (err) {
    toast("Error de conexión con el servidor");
  } finally {
    btn.disabled = false;
    btn.textContent = "Ingresar";
  }
});
function esAdmin() {
  return String(state.usuario?.rol || "").trim().toLowerCase().startsWith("admin");
}
function mostrarApp() {
  document.getElementById("view-login").classList.add("hidden");
  document.getElementById("app-shell").classList.remove("hidden");
  document.getElementById("header-user").textContent = `${state.usuario.nombre} (${state.usuario.rol})`;

  const admin = esAdmin();
  document.getElementById("admin-menu-wrap")?.classList.toggle("hidden", !admin);
  document.getElementById("nav-supervision")?.classList.toggle("hidden", !admin);

  // Aplicar permisos de secciones
  const permitidas = admin
    ? ["asistencia", "visitas", "seguimiento", "marcas", "documentos", "supervision", "pipeline"]
    : (state.usuario.permisos || ["asistencia", "visitas", "seguimiento", "marcas", "documentos", "pipeline"]);

  const botones = document.querySelectorAll(".bottom-nav button[data-tab]");
  let primerTabVisible = null;

  botones.forEach(btn => {
    const tab = btn.dataset.tab;
    if (tab === "supervision") return; // Controlado por rol Admin
    const habilitado = permitidas.includes(tab);
    btn.classList.toggle("hidden", !habilitado);
    if (habilitado && !primerTabVisible) primerTabVisible = btn;
  });

  // Abrir automáticamente la primera sección habilitada del usuario
  if (primerTabVisible) {
    primerTabVisible.click();
  }
  renderAsistencia();
}

function cerrarSesion(porInactividad = false) {
  localStorage.removeItem("rade_user");
  localStorage.removeItem("rade_ultimo_evento");
  localStorage.removeItem("rade_ultima_actividad");
  // Nota: NO borramos rade_bio_id para que pueda volver a entrar con huella/patrón
  if (porInactividad) {
    alert("Tu sesión se cerró automáticamente por inactividad.");
  }
  location.reload();
}

function cambiarTab(tabId, titulo) {
  document.querySelectorAll(".tab-view").forEach(v => v.classList.add("hidden"));
  document.getElementById(`tab-${tabId}`).classList.remove("hidden");
  document.getElementById("header-title").textContent = titulo;
  document.querySelectorAll(".bottom-nav button").forEach(b => {
    b.classList.toggle("active", b.dataset.tab === tabId);
  });
}

// ==========================================
// CARGA DE CATÁLOGOS
// ==========================================
async function cargarDatosIniciales(mostrarAviso = false) {
  try {
    if (mostrarAviso) toast("Sincronizando datos...");
    const res = await apiGet({ action: "init" });
    if (res.status === "ok") {
      state.locales = res.locales || [];
      state.marcas = res.marcas || [];
      state.documentos = res.documentos || [];
      state.seguimiento = res.seguimiento || [];
      state.pipeline = res.pipeline || [];

      llenarSelects();
      renderMarcas();
      renderSeguimiento();
      renderDocumentos();
      llenarFiltrosPipeline();
      renderPipeline();
      if (mostrarAviso) toast("Datos actualizados");
    }
  } catch (err) {
    toast("No se pudieron cargar los catálogos");
  }
}

function llenarSelects() {
  // Plazas únicas para Visitas
  const plazas = [...new Set(state.locales.map(l => val(l, "Plaza")).filter(Boolean))];
  const selPlaza = document.getElementById("vis-plaza");
  selPlaza.innerHTML = `<option value="">Selecciona plaza...</option>` +
    plazas.map(p => `<option value="${p}">${p}</option>`).join("");

  // Locales para Seguimiento (con etiqueta VIP)
  const selSegLocal = document.getElementById("seg-local");
  selSegLocal.innerHTML = `<option value="">Selecciona local...</option>` +
    state.locales.map(l => {
      const plaza = val(l, "Plaza");
      const num = val(l, "Numero_Local", "Local");
      const prio = val(l, "Prioridad").toUpperCase() === "VIP" ? "[VIP] " : "";
      const texto = `${prio}${plaza} - ${num}`;
      return `<option value="${texto}">${texto}</option>`;
    }).join("");

  // Copiar la lista ya llena al modal de selección de inmueble
  const selMslLocal = document.getElementById("msl-local");
  if (selMslLocal) selMslLocal.innerHTML = selSegLocal.innerHTML;

  // Marcas para Visitas y Seguimiento
  const opcionesMarcas = state.marcas.map(m => {
    const n = val(m, "Nombre Comercial", "Nombre_Comercial", "Marca");
    return `<option value="${n}">${n}</option>`;
  }).join("");

  document.getElementById("vis-marca").innerHTML = `<option value="">Ninguna / Recorrido interno</option>` + opcionesMarcas;
  document.getElementById("seg-marca").innerHTML = `<option value="">Selecciona marca...</option>` + opcionesMarcas;
}

// Cascada Plaza -> Local en Visitas
document.getElementById("vis-plaza").addEventListener("change", (e) => {
  const plazaSel = e.target.value;
  const filtrados = state.locales.filter(l => val(l, "Plaza") === plazaSel);
  document.getElementById("vis-local").innerHTML = `<option value="">Selecciona local...</option>` +
    filtrados.map(l => {
      const num = val(l, "Numero_Local", "Local");
      const sup = val(l, "Superficie_m2", "Superficie");
      return `<option value="${num}">${num}${sup ? ` (${sup} m²)` : ""}</option>`;
    }).join("");
});

// ==========================================
// MÓDULO 1: ASISTENCIA
// ==========================================
function renderAsistencia() {
  const ult = state.ultimoEventoHoy;
  document.getElementById("asist-ultimo").textContent = ult || "Sin registros hoy";

  let opciones = [];
  if (!ult || ult === "Salida") {
    opciones = [{ tipo: "Entrada", clase: "btn-success", texto: "🟢 Registrar Entrada" }];
  } else if (ult === "Entrada") {
    opciones = [
      { tipo: "Inicio Comida", clase: "btn-warn", texto: "🍽️ Inicio de Comida" },
      { tipo: "Salida", clase: "btn-danger", texto: "🔴 Registrar Salida" }
    ];
  } else if (ult === "Inicio Comida") {
    opciones = [{ tipo: "Fin Comida", clase: "btn-success", texto: "✅ Fin de Comida" }];
  } else if (ult === "Fin Comida") {
    opciones = [{ tipo: "Salida", clase: "btn-danger", texto: "🔴 Registrar Salida" }];
  }

  document.getElementById("asist-botones").innerHTML = opciones.map(o =>
    `<button class="btn ${o.clase}" onclick="registrarAsistencia('${o.tipo}', this)">${o.texto}</button>`
  ).join("");
}

async function registrarAsistencia(tipoEvento, btn) {
  btn.disabled = true;
  const textoOrig = btn.textContent;
  btn.textContent = "Obteniendo GPS...";

  try {
    const gps = await obtenerGPS();
    btn.textContent = "Guardando...";
    const res = await apiPost({
      action: "guardar_asistencia",
      empleado: state.usuario.nombre,
      tipoEvento,
      lat: gps.lat,
      lng: gps.lng,
      nota: document.getElementById("asist-nota").value.trim()
    });

    if (res.status === "ok") {
      state.ultimoEventoHoy = tipoEvento;
      localStorage.setItem("rade_ultimo_evento", tipoEvento);
      document.getElementById("asist-nota").value = "";
      renderAsistencia();
      toast(`✅ ${tipoEvento} guardada (${res.estatusZona} - ${res.distancia}m)`);
    } else {
      toast(res.message || "Error al guardar");
    }
  } catch (err) {
    toast(typeof err === "string" ? err : "Error de conexión");
  } finally {
    btn.disabled = false;
    btn.textContent = textoOrig;
  }
}

// ==========================================
// MÓDULO 2: VISITAS
// ==========================================
document.getElementById("form-visita").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-guardar-visita");
  btn.disabled = true;
  btn.textContent = "Obteniendo ubicación GPS...";

  try {
    const gps = await obtenerGPS();
    btn.textContent = "Guardando visita...";
    const res = await apiPost({
      action: "guardar_visita",
      asesor: state.usuario.nombre,
      plaza: document.getElementById("vis-plaza").value,
      local: document.getElementById("vis-local").value,
      tipoVisita: document.getElementById("vis-tipo").value,
      marcaCliente: document.getElementById("vis-marca").value,
      comentarios: document.getElementById("vis-comentarios").value.trim(),
      lat: gps.lat,
      lng: gps.lng
    });

    if (res.status === "ok") {
      e.target.reset();
      toast(`✅ Visita ${res.id} registrada con GPS`);
    } else {
      toast(res.message || "Error al guardar visita");
    }
  } catch (err) {
    toast(typeof err === "string" ? err : "Error de conexión");
  } finally {
    btn.disabled = false;
    btn.textContent = "📍 Guardar Visita con GPS";
  }
});

// ==========================================
// MÓDULO 3: SEGUIMIENTO
// ==========================================
document.getElementById("form-seguimiento").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-guardar-seg");
  btn.disabled = true;
  btn.textContent = "Guardando...";

  try {
    const res = await apiPost({
      action: "guardar_seguimiento",
      asesor: state.usuario.nombre,
      localPlaza: document.getElementById("seg-local").value,
      marca: document.getElementById("seg-marca").value,
      canal: document.getElementById("seg-canal").value,
      estatus: document.getElementById("seg-estatus").value,
      proximoSeguimiento: document.getElementById("seg-proximo").value,
      notas: document.getElementById("seg-notas").value.trim()
    });

    if (res.status === "ok") {
      e.target.reset();
      toast(`✅ Seguimiento ${res.id} guardado`);
      cargarDatosIniciales();
    } else {
      toast(res.message || "Error al guardar");
    }
  } catch (err) {
    toast("Error de conexión");
  } finally {
    btn.disabled = false;
    btn.textContent = "Guardar Seguimiento";
  }
});

function renderSeguimiento() {
  const cont = document.getElementById("lista-seguimiento");
  if (!state.seguimiento.length) {
    cont.innerHTML = `<p style="color:var(--muted); font-size:13px;">Sin seguimientos recientes.</p>`;
    return;
  }
  cont.innerHTML = state.seguimiento.slice(0, 20).map(s => `
    <div class="item-card">
      <div class="item-header">
        <span class="item-title">${val(s, "Marca")}</span>
        <span class="badge">${val(s, "Estatus")}</span>
      </div>
      <div class="item-meta">
        <strong>${val(s, "Local_Plaza", "Local / Plaza")}</strong><br>
        ${val(s, "Notas", "Notas / Motivo")}<br>
        <small>${val(s, "Asesor")} · ${val(s, "Canal")} · ${formatearFechaCDMX(val(s, "Fecha_Hora"))}</small>
      </div>
    </div>
  `).join("");
}

// ==========================================
// MÓDULO 4: DIRECTORIO DE MARCAS + WHATSAPP
// ==========================================
// ==========================================
// MÓDULO 4: DIRECTORIO DE MARCAS + WHATSAPP
// ==========================================
let marcasFiltradasCache = [];

function toggleFormMarca() {
  document.getElementById("box-nueva-marca").classList.toggle("hidden");
}

document.getElementById("form-marca").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-guardar-marca");
  btn.disabled = true;
  btn.textContent = "Guardando...";

  try {
    const res = await apiPost({
      action: "guardar_marca",
      nombreComercial: document.getElementById("mrc-nombre").value.trim(),
      giro: document.getElementById("mrc-giro").value,
      directorExpansion: document.getElementById("mrc-director").value.trim(),
      whatsapp: document.getElementById("mrc-whatsapp").value.trim(),
      correo: document.getElementById("mrc-correo").value.trim(),
      telefonoFijo: document.getElementById("mrc-fijo").value.trim()
    });

    if (res.status === "ok") {
      e.target.reset();
      toggleFormMarca();
      toast("✅ Marca agregada al directorio");
      cargarDatosIniciales();
    } else {
      toast(res.message || "Error al guardar marca");
    }
  } catch (err) {
    toast("Error de conexión");
  } finally {
    btn.disabled = false;
    btn.textContent = "Guardar Marca";
  }
});

document.getElementById("buscar-marca").addEventListener("input", renderMarcas);

function normalizarTexto(texto) {
  return String(texto || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function renderMarcas() {
  const q = normalizarTexto(document.getElementById("buscar-marca").value.trim());

  marcasFiltradasCache = state.marcas.filter(m => {
    if (!q) return true;
    const nombre = normalizarTexto(val(m, "Nombre Comercial", "Nombre_Comercial"));
    const giro = normalizarTexto(val(m, "Giro"));
    const palabrasClave = normalizarTexto(val(m, "Palabras_Clave", "Palabras Clave", "Etiquetas"));

    return nombre.includes(q) || giro.includes(q) || palabrasClave.includes(q);
  });

  // Actualizar contador (vista principal vs filtro de búsqueda)
  const contador = document.getElementById("contador-marcas");
  if (contador) {
    const total = state.marcas.length;
    const mostradas = marcasFiltradasCache.length;
    contador.textContent = q
      ? `Mostrando ${mostradas} de ${total} marcas`
      : `Total de marcas disponibles: ${total}`;
  }

  document.getElementById("lista-marcas").innerHTML = marcasFiltradasCache.map((m, idx) => {
    const nombre = val(m, "Nombre Comercial", "Nombre_Comercial");
    const giro = val(m, "Giro");
    const dir = val(m, "Director de Expansión", "Director_Expansion", "Director", "Contacto");

    return `
      <div class="item-card">
        <div class="item-header">
          <span class="item-title">${nombre}</span>
          <span class="badge">${giro}</span>
        </div>
        <div class="item-meta">
          👤 ${dir || "Sin contacto registrado"}
        </div>
        <button class="btn btn-outline" style="margin-top:10px; padding:9px;" onclick="verContactoMarca(${idx}, this)">
          👁️ Ver información de contacto
        </button>
      </div>
    `;
  }).join("") || `<p style="color:var(--muted); font-size:13px;">No se encontraron marcas.</p>`;
}

let marcaPendienteIdx = null;

function verContactoMarca(idx) {
  const m = marcasFiltradasCache[idx];
  if (!m) return;

  marcaPendienteIdx = idx;
  const nombre = val(m, "Nombre Comercial", "Nombre_Comercial");

  document.getElementById("msl-titulo").textContent = `Contacto: ${nombre}`;
  document.getElementById("msl-local").value = "";
  const alerta = document.getElementById("msl-alerta");
  alerta.textContent = "";
  alerta.classList.add("hidden");

  document.getElementById("modal-seleccion-local").classList.remove("hidden");
}

function cerrarModalSeleccion() {
  document.getElementById("modal-seleccion-local").classList.add("hidden");
  marcaPendienteIdx = null;
}

async function confirmarConsultaContacto() {
  const m = marcasFiltradasCache[marcaPendienteIdx];
  const inmueble = document.getElementById("msl-local").value;
  const alerta = document.getElementById("msl-alerta");

  if (!inmueble) {
    alerta.textContent = "Por favor selecciona un inmueble o local para continuar.";
    alerta.classList.remove("hidden");
    return;
  }

  const idMarca = val(m, "ID_Marca", "ID Marca", "ID");
  const nombre = val(m, "Nombre Comercial", "Nombre_Comercial");
  const dir = val(m, "Director de Expansión", "Director_Expansion", "Director");
  const wa = val(m, "WhatsApp", "Telefono");
  const fijo = val(m, "Telefono_Fijo", "Teléfono Fijo", "Fijo");
  const correo = val(m, "Correo");

  const btn = document.getElementById("btn-confirmar-local");
  btn.disabled = true;
  btn.textContent = "Validando...";
  alerta.classList.add("hidden");

  try {
    const res = await apiPost({
      action: "registrar_consulta_contacto",
      usuario: state.usuario.nombre,
      idMarca: idMarca,
      marca: nombre,
      inmueble: inmueble
    });

    if (res.status === "duplicado") {
      alerta.textContent = "⚠️ " + res.message;
      alerta.classList.remove("hidden");
      return;
    }

    if (res.status !== "ok") {
      alerta.textContent = "Error: " + (res.message || "No se pudo registrar la consulta.");
      alerta.classList.remove("hidden");
      return;
    }

    // Cerrar selector de inmueble y mostrar modal con datos del contacto + aviso NocNok
    cerrarModalSeleccion();

    document.getElementById("mc-marca").textContent = idMarca ? `${idMarca} · ${nombre}` : nombre;
    document.getElementById("mc-director").textContent = dir || "No registrado";
    document.getElementById("mc-wa").textContent = wa || "No registrado";
    document.getElementById("mc-fijo").textContent = fijo || "No registrado";
    document.getElementById("mc-correo").textContent = correo || "No registrado";

    const btnWa = document.getElementById("mc-btn-wa");
    const soloDigitos = String(wa).replace(/\D/g, "");

    if (soloDigitos.length >= 10) {
      btnWa.disabled = false;
      btnWa.textContent = "💬 Contactar por WhatsApp";
      btnWa.onclick = () => {
        cerrarModalContacto();
        contactarWhatsApp(nombre, dir, wa);
      };
    } else {
      btnWa.disabled = true;
      btnWa.textContent = "WhatsApp no disponible (sin número móvil)";
      btnWa.onclick = null;
    }

    document.getElementById("modal-contacto").classList.remove("hidden");
  } catch (err) {
    alerta.textContent = "Error de conexión con el servidor.";
    alerta.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Validar y ver contacto";
  }
}

function cerrarModalContacto() {
  document.getElementById("modal-contacto").classList.add("hidden");
}

function contactarWhatsApp(marca, director, telefono) {
  let num = String(telefono).replace(/\D/g, "");
  if (num.length === 10) num = "52" + num;
  const saludo = `Hola ${director || ""}, te contacto de RADE Grupo Inmobiliario para compartirte una ubicación comercial disponible ideal para ${marca}.`;
  window.open(`https://wa.me/${num}?text=${encodeURIComponent(saludo)}`, "_blank");

  // Precarga la pestaña de Seguimiento para que el asesor solo elija el local y guarde
  document.getElementById("seg-marca").value = marca;
  document.getElementById("seg-canal").value = "WhatsApp";
  cambiarTab("seguimiento", "Seguimiento");
  toast("Selecciona el local para registrar el contacto");
}

// ==========================================
// MÓDULO 5: REPOSITORIO DOCUMENTAL
// ==========================================
document.getElementById("filtro-docs").addEventListener("change", renderDocumentos);

function renderDocumentos() {
  const cat = document.getElementById("filtro-docs").value;
  const filtrados = state.documentos.filter(d => !cat || val(d, "Categoria") === cat);

  document.getElementById("lista-docs").innerHTML = filtrados.map(d => {
    const titulo = val(d, "Titulo");
    const categoria = val(d, "Categoria");
    const url = val(d, "URL_Drive", "URL", "Enlace");
    return `
      <div class="item-card">
        <div class="item-header">
          <span class="item-title">${titulo}</span>
          <span class="badge">${categoria}</span>
        </div>
        <div style="margin-top:10px;">
          <a href="${url}" target="_blank" class="btn btn-outline" style="display:block; text-align:center; text-decoration:none; padding:9px; margin:0;">
            Abrir / Descargar PDF
          </a>
        </div>
      </div>
    `;
  }).join("") || `<p style="color:var(--muted); font-size:13px;">No hay documentos en esta categoría.</p>`;
}
// ==========================================
// CIERRE DE SESIÓN POR INACTIVIDAD
// ==========================================
const MINUTOS_INACTIVIDAD = 15; // Cambia este número a los minutos que necesites
let timerInactividad = null;

function registrarActividad() {
  if (!state.usuario) return;
  localStorage.setItem("rade_ultima_actividad", Date.now().toString());
  clearTimeout(timerInactividad);
  timerInactividad = setTimeout(verificarInactividad, MINUTOS_INACTIVIDAD * 60 * 1000);
}

function verificarInactividad() {
  if (!state.usuario) return;
  const ultima = Number(localStorage.getItem("rade_ultima_actividad") || 0);
  const transcurrido = Date.now() - ultima;
  if (ultima && transcurrido >= MINUTOS_INACTIVIDAD * 60 * 1000) {
    cerrarSesion(true);
  }
}

// Detecta toques, clics, teclado y cuando el usuario vuelve a abrir la app
["click", "touchstart", "keydown", "scroll"].forEach(evt =>
  window.addEventListener(evt, registrarActividad, { passive: true })
);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") verificarInactividad();
});

// ==========================================
// VALIDACIÓN BIOMÉTRICA / PATRÓN (WebAuthn)
// ==========================================
function bufToBase64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}
function base64ToBuf(str) {
  return Uint8Array.from(atob(str), c => c.charCodeAt(0));
}

async function registrarBiometria() {
  if (!window.PublicKeyCredential) {
    return toast("Este dispositivo no soporta validación biométrica en web.");
  }
  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "RADE Operaciones" },
        user: {
          id: new TextEncoder().encode(state.usuario.correo),
          name: state.usuario.correo,
          displayName: state.usuario.nombre
        },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: {
          authenticatorAttachment: "platform", // Fuerza huella/rostro/patrón del celular
          userVerification: "required"
        },
        timeout: 60000
      }
    });

    localStorage.setItem("rade_bio_id", bufToBase64(cred.rawId));
    localStorage.setItem("rade_bio_user", JSON.stringify(state.usuario));
    toast("✅ Huella / Patrón activado en este dispositivo");
  } catch (err) {
    toast("No se pudo activar la biometría o fue cancelada.");
  }
}

async function iniciarConBiometria() {
  const bioId = localStorage.getItem("rade_bio_id");
  const bioUser = localStorage.getItem("rade_bio_user");
  if (!bioId || !bioUser) return;

  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    await navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials: [{ id: base64ToBuf(bioId), type: "public-key" }],
        userVerification: "required",
        timeout: 60000
      }
    });

    // Validación exitosa en el dispositivo
    state.usuario = JSON.parse(bioUser);
    localStorage.setItem("rade_user", bioUser);
    registrarActividad();
    mostrarApp();
    cargarDatosIniciales();
    toast(`Bienvenido, ${state.usuario.nombre}`);
  } catch (err) {
    toast("Validación cancelada. Ingresa con correo y contraseña.");
  }
}
// ==========================================
// MENÚ ADMIN Y GESTIÓN DE PERMISOS
// ==========================================
let usuariosAdminCache = [];

function toggleAdminMenu(e) {
  e.stopPropagation();
  document.getElementById("admin-dropdown")?.classList.toggle("hidden");
}

// Cierra el menú desplegable si el admin toca fuera de él
document.addEventListener("click", () => {
  document.getElementById("admin-dropdown")?.classList.add("hidden");
});

async function abrirModalPermisos() {
  document.getElementById("admin-dropdown")?.classList.add("hidden");
  const modal = document.getElementById("modal-permisos");
  const sel = document.getElementById("perm-usuario");
  sel.innerHTML = `<option value="">Cargando usuarios...</option>`;
  modal.classList.remove("hidden");

  try {
    const res = await apiGet({ action: "usuarios_admin", correo: state.usuario.correo });
    if (res.status !== "ok") {
      toast(res.message || "No se pudieron cargar los usuarios");
      cerrarModalPermisos();
      return;
    }

    // Filtrar para mostrar colaboradores (o todos si deseas)
    usuariosAdminCache = res.usuarios || [];
    sel.innerHTML = usuariosAdminCache.map(u =>
      `<option value="${u.correo}">${u.nombre} (${u.rol})</option>`
    ).join("");

    cargarCheckboxesPermisos();
  } catch (err) {
    toast("Error de conexión al cargar usuarios");
    cerrarModalPermisos();
  }
}

function cargarCheckboxesPermisos() {
  const correoSel = document.getElementById("perm-usuario").value;
  const user = usuariosAdminCache.find(u => u.correo === correoSel);
  const lista = user && user.permisos
    ? user.permisos.split(",").map(p => p.trim().toLowerCase())
    : ["asistencia", "visitas", "seguimiento", "marcas", "documentos", "pipeline"];

  document.querySelectorAll("#perm-lista-checks input[type='checkbox']").forEach(chk => {
    chk.checked = lista.includes(chk.value);
  });
}

async function guardarPermisosUsuario() {
  const correoSel = document.getElementById("perm-usuario").value;
  if (!correoSel) return;

  const seleccionados = Array.from(
    document.querySelectorAll("#perm-lista-checks input[type='checkbox']:checked")
  ).map(chk => chk.value);

  if (!seleccionados.length) {
    return toast("Debes dejar al menos una sección habilitada.");
  }

  const btn = document.getElementById("btn-guardar-permisos");
  btn.disabled = true;
  btn.textContent = "Guardando...";

  try {
    const res = await apiPost({
      action: "actualizar_permisos",
      adminCorreo: state.usuario.correo,
      usuarioCorreo: correoSel,
      permisos: seleccionados.join(",")
    });

    if (res.status === "ok") {
      // Actualizar caché local
      const u = usuariosAdminCache.find(x => x.correo === correoSel);
      if (u) u.permisos = seleccionados.join(",");
      toast("✅ Permisos actualizados. Aplicarán en el próximo inicio de sesión del usuario.");
      cerrarModalPermisos();
    } else {
      toast(res.message || "Error al guardar permisos");
    }
  } catch (err) {
    toast("Error de conexión");
  } finally {
    btn.disabled = false;
    btn.textContent = "Guardar permisos";
  }
}

function cerrarModalPermisos() {
  document.getElementById("modal-permisos").classList.add("hidden");
}
// ==========================================
// MÓDULO 6: PIPELINE COMERCIAL
// ==========================================
let pipelineSeleccionadoId = null;

function llenarFiltrosPipeline() {
  const selProp = document.getElementById("pip-propiedad");
  const selAsesor = document.getElementById("pip-asesor");
  if (!selProp || !selAsesor) return;

  const propActual = selProp.value;
  const asesorActual = selAsesor.value;

  // Propiedades desde Locales + las que ya existan en Consultas_Contacto
  const propsLocales = state.locales.map(l => {
    const plaza = val(l, "Plaza");
    const num = val(l, "Numero_Local", "Local");
    const prio = val(l, "Prioridad").toUpperCase() === "VIP" ? "[VIP] " : "";
    return `${prio}${plaza} - ${num}`;
  });
  const propsConsultas = state.pipeline.map(p => val(p, "Inmueble_Local", "Inmueble")).filter(Boolean);
  const propiedadesUnicas = [...new Set([...propsLocales, ...propsConsultas])].filter(Boolean);

  selProp.innerHTML = `<option value="">Selecciona una propiedad...</option>` +
    propiedadesUnicas.map(p => `<option value="${p}">${p}</option>`).join("");
  selProp.value = propActual;

  const asesoresUnicos = [...new Set(state.pipeline.map(p => val(p, "Usuario")).filter(Boolean))];
  selAsesor.innerHTML = `<option value="">Todos los asesores</option>` +
    asesoresUnicos.map(a => `<option value="${a}">${a}</option>`).join("");
  selAsesor.value = asesorActual;
}

const ORDEN_PIPELINE = {
  "Firma": 1,
  "Documentación": 2,
  "Negociando": 3,
  "Cita": 4,
  "Interesado": 5,
  "Contactado sin respuesta": 6,
  "Descartado": 7
};

function claseEtapaPipeline(estatus) {
  switch (estatus) {
    case "Firma": return "firma";
    case "Documentación": return "documentacion";
    case "Negociando": return "negociando";
    case "Cita": return "cita";
    case "Interesado": return "interesado";
    case "Descartado": return "descartado";
    default: return "contactado";
  }
}

function obtenerFechaISOCDMX(valor) {
  if (!valor) return "";
  const str = String(valor).trim();
  const fecha = new Date(str.includes("T") ? str : str.replace(" ", "T"));
  if (isNaN(fecha.getTime())) return "";

  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(fecha);

  const get = tipo => partes.find(p => p.type === tipo)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function renderPipeline() {
  const cont = document.getElementById("lista-pipeline");
  const contador = document.getElementById("pip-contador");
  if (!cont) return;

  const propSel = document.getElementById("pip-propiedad").value;
  const etapaSel = document.getElementById("pip-etapa").value;
  const asesorSel = document.getElementById("pip-asesor").value;
  const fechaDesde = document.getElementById("pip-fecha-desde")?.value || "";
  const fechaHasta = document.getElementById("pip-fecha-hasta")?.value || "";

  if (!propSel) {
    if (contador) contador.textContent = "";
    cont.innerHTML = `<p style="color:var(--muted); font-size:13px; text-align:center; padding:20px 0;">Selecciona una propiedad arriba para ver las marcas contactadas.</p>`;
    return;
  }

  // 1. Total de marcas en la propiedad seleccionada
  const dePropiedad = state.pipeline.filter(item => {
    const inm = val(item, "Inmueble_Local", "Inmueble");
    return inm === propSel;
  });

  // 2. Aplicar filtros de etapa, asesor y fechas
  const filtrados = dePropiedad.filter(item => {
    const est = val(item, "Estatus") || "Contactado sin respuesta";
    const usr = val(item, "Usuario");
    const fechaItem = obtenerFechaISOCDMX(val(item, "Fecha_Hora"));

    if (etapaSel && est !== etapaSel) return false;
    if (asesorSel && usr !== asesorSel) return false;
    if (fechaDesde && (!fechaItem || fechaItem < fechaDesde)) return false;
    if (fechaHasta && (!fechaItem || fechaItem > fechaHasta)) return false;
    return true;
  });

  // 3. Ordenar por etapa (Firma -> Documentación -> Negociando -> Cita -> Interesado -> Contactado -> Descartado)
  filtrados.sort((a, b) => {
    const estA = val(a, "Estatus") || "Contactado sin respuesta";
    const estB = val(b, "Estatus") || "Contactado sin respuesta";
    const rankA = ORDEN_PIPELINE[estA] || 99;
    const rankB = ORDEN_PIPELINE[estB] || 99;
    return rankA - rankB;
  });

  // 4. Conteo totales vs filtrados
  if (contador) {
    const hayFiltros = Boolean(etapaSel || asesorSel || fechaDesde || fechaHasta);
    contador.textContent = hayFiltros
      ? `Mostrando ${filtrados.length} de ${dePropiedad.length} interesados en esta propiedad`
      : `Total de interesados en esta propiedad: ${dePropiedad.length}`;
  }

  cont.innerHTML = filtrados.map(item => {
    const id = val(item, "ID", "ID_Consulta", "ID Consulta", "Folio");
    const marca = val(item, "Marca");
    const estatus = val(item, "Estatus") || "Contactado sin respuesta";
    const motivo = val(item, "Motivo_Descarte");
    const asesor = val(item, "Usuario");
    const fecha = formatearFechaCDMX(val(item, "Fecha_Hora"));
    const sufijo = claseEtapaPipeline(estatus);

    return `
      <div class="item-card card-${sufijo}" style="cursor:pointer;" onclick="abrirModalPipeline('${id}')">
        <div class="item-header">
          <span class="item-title">${marca}</span>
          <span class="badge badge-${sufijo}">${estatus}</span>
        </div>
        <div class="item-meta">
          👤 <strong>${asesor}</strong> · 📅 ${fecha}
          ${motivo ? `<br><span style="color:var(--danger);">Motivo: ${motivo}</span>` : ""}
        </div>
      </div>
    `;
  }).join("") || `<p style="color:var(--muted); font-size:13px; text-align:center;">No hay marcas registradas con estos filtros.</p>`;
}
function abrirModalPipeline(id) {
  const item = state.pipeline.find(p => val(p, "ID", "ID_Consulta", "ID Consulta", "Folio") === id);
  if (!item) return;

  pipelineSeleccionadoId = id;
  const marca = val(item, "Marca");
  const inmueble = val(item, "Inmueble_Local", "Inmueble");
  const asesor = val(item, "Usuario");
  const estatus = val(item, "Estatus") || "Contactado sin respuesta";
  const motivo = val(item, "Motivo_Descarte");

  document.getElementById("pip-m-titulo").textContent = marca;
  document.getElementById("pip-m-subtitulo").textContent = `${inmueble} · Asesor: ${asesor}`;

  // Renderizar historial de comentarios
  let historial = [];
  try {
    const raw = val(item, "Historial_Comentarios");
    if (raw) historial = JSON.parse(raw);
  } catch (e) {
    historial = [];
  }

  const contHist = document.getElementById("pip-m-historial");
  contHist.innerHTML = historial.length
    ? historial.map(h => `
        <div class="pip-comment">
          <div class="pip-comment-meta">
            <strong>${h.usuario || asesor}</strong> · ${formatearFechaCDMX(h.fecha)} · <em>${h.estatus || ""}</em>
          </div>
          <div>${h.texto || ""}</div>
        </div>
      `).join("")
    : `<p style="color:var(--muted); font-size:12px; margin:4px 0;">Sin comentarios registrados todavía.</p>`;

  // Validar si el usuario actual es el asesor asignado
  const esAsignado = asesor.trim().toLowerCase() === String(state.usuario?.nombre || "").trim().toLowerCase();
  document.getElementById("pip-m-controles").classList.toggle("hidden", !esAsignado);
  document.getElementById("pip-m-solo-lectura").classList.toggle("hidden", esAsignado);

  if (esAsignado) {
    document.getElementById("pip-m-estatus").value = estatus;
    document.getElementById("pip-m-motivo").value = motivo;
    document.getElementById("pip-m-comentario").value = "";
    toggleMotivoDescarte();
  }

  document.getElementById("modal-pipeline").classList.remove("hidden");
}

function toggleMotivoDescarte() {
  const est = document.getElementById("pip-m-estatus").value;
  document.getElementById("pip-m-wrap-motivo").classList.toggle("hidden", est !== "Descartado");
}

function cerrarModalPipeline() {
  document.getElementById("modal-pipeline").classList.add("hidden");
  pipelineSeleccionadoId = null;
}

async function guardarCambioPipeline() {
  if (!pipelineSeleccionadoId) return;

  const estatus = document.getElementById("pip-m-estatus").value;
  const motivoDescarte = document.getElementById("pip-m-motivo").value;
  const comentario = document.getElementById("pip-m-comentario").value.trim();

  if (estatus === "Descartado" && !motivoDescarte) {
    return toast("Selecciona un motivo de descarte para continuar.");
  }

  const btn = document.getElementById("btn-guardar-pipeline");
  btn.disabled = true;
  btn.textContent = "Guardando...";

  try {
    const res = await apiPost({
      action: "actualizar_pipeline",
      id: pipelineSeleccionadoId,
      usuario: state.usuario.nombre,
      estatus: estatus,
      motivoDescarte: motivoDescarte,
      comentario: comentario
    });

    if (res.status === "ok") {
      toast("✅ Pipeline actualizado");
      cerrarModalPipeline();
      cargarDatosIniciales();
    } else {
      toast(res.message || "Error al actualizar");
    }
  } catch (err) {
    toast("Error de conexión con el servidor");
  } finally {
    btn.disabled = false;
    btn.textContent = "Guardar cambios";
  }
}
// ==========================================
// GRÁFICAS DE PIPELINE
// ==========================================
let chartEtapasInstance = null;
let chartAsesoresInstance = null;
let chartTendenciaInstance = null;
let chartDescartesInstance = null;

function abrirGraficasPipeline() {
  document.querySelectorAll(".tab-view").forEach(v => v.classList.add("hidden"));
  const vista = document.getElementById("tab-pipeline-graficas");
  if (vista) vista.classList.remove("hidden");
  const titulo = document.getElementById("header-title");
  if (titulo) titulo.textContent = "Gráficas de Pipeline";

  llenarFiltrosGraficas();
  renderGraficasPipeline();
}

function llenarFiltrosGraficas() {
  const selProp = document.getElementById("graf-propiedad");
  const selAsesor = document.getElementById("graf-asesor");
  if (!selProp || !selAsesor) return;

  const propActual = selProp.value;
  const asesorActual = selAsesor.value;

  const propiedades = [...new Set(
    state.pipeline.map(p => val(p, "Inmueble_Local", "Inmueble")).filter(Boolean)
  )].sort();

  const asesores = [...new Set(
    state.pipeline.map(p => val(p, "Usuario")).filter(Boolean)
  )].sort();

  selProp.innerHTML = `<option value="">Todas las propiedades (Total)</option>` +
    propiedades.map(p => `<option value="${p}">${p}</option>`).join("");
  selProp.value = propActual;

  selAsesor.innerHTML = `<option value="">Todos los asesores</option>` +
    asesores.map(a => `<option value="${a}">${a}</option>`).join("");
  selAsesor.value = asesorActual;
}

function renderGraficasPipeline() {
  const propSel = document.getElementById("graf-propiedad")?.value || "";
  const asesorSel = document.getElementById("graf-asesor")?.value || "";

  // Filtrar datos según selección general
  const datos = state.pipeline.filter(item => {
    const inm = val(item, "Inmueble_Local", "Inmueble");
    const usr = val(item, "Usuario");
    if (propSel && inm !== propSel) return false;
    if (asesorSel && usr !== asesorSel) return false;
    return true;
  });

  // Actualizar KPI superior
  const totalEl = document.getElementById("graf-total-historico");
  const labelEl = document.getElementById("graf-total-label");
  if (totalEl) totalEl.textContent = datos.length;
  if (labelEl) {
    labelEl.textContent = (propSel || asesorSel)
      ? "Total de registros filtrados"
      : "Total histórico de registros";
  }

  const etapas = [
    "Firma",
    "Documentación",
    "Negociando",
    "Cita",
    "Interesado",
    "Contactado sin respuesta",
    "Descartado"
  ];

  const coloresEtapas = [
    "#16a34a", // Firma
    "#65a30d", // Documentación
    "#ca8a04", // Negociando
    "#d97706", // Cita
    "#2563eb", // Interesado
    "#94a3b8", // Contactado sin respuesta
    "#dc2626"  // Descartado
  ];

  const paletaAsesores = [
    "#2563eb", "#16a34a", "#d97706", "#dc2626",
    "#7c3aed", "#0891b2", "#db2777", "#4f46e5",
    "#059669", "#ea580c"
  ];

  // ------------------------------------------
  // 1. GRÁFICA: MARCAS POR ETAPA
  // ------------------------------------------
  const conteoEtapas = etapas.map(etapa =>
    datos.filter(item => (val(item, "Estatus") || "Contactado sin respuesta") === etapa).length
  );

  const ctxEtapas = document.getElementById("chart-pipeline-etapas");
  if (ctxEtapas) {
    if (chartEtapasInstance) chartEtapasInstance.destroy();
    chartEtapasInstance = new Chart(ctxEtapas, {
      type: "bar",
      data: {
        labels: etapas,
        datasets: [{
          label: "Marcas",
          data: conteoEtapas,
          backgroundColor: coloresEtapas,
          borderRadius: 6
        }]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { x: { beginAtZero: true, ticks: { precision: 0 } } }
      }
    });
  }

  // ------------------------------------------
  // 2. GRÁFICA: TOTALES POR ASESOR Y ETAPA (BARRAS APILADAS)
  // ------------------------------------------
  const asesoresLista = [...new Set(datos.map(d => val(d, "Usuario") || "Sin asesor"))].sort();

  const datasetsApilados = etapas.map((etapa, idx) => ({
    label: etapa,
    data: asesoresLista.map(asesor =>
      datos.filter(item =>
        (val(item, "Usuario") || "Sin asesor") === asesor &&
        (val(item, "Estatus") || "Contactado sin respuesta") === etapa
      ).length
    ),
    backgroundColor: coloresEtapas[idx]
  }));

  const ctxAsesores = document.getElementById("chart-pipeline-asesores");
  if (ctxAsesores) {
    if (chartAsesoresInstance) chartAsesoresInstance.destroy();
    chartAsesoresInstance = new Chart(ctxAsesores, {
      type: "bar",
      data: {
        labels: asesoresLista,
        datasets: datasetsApilados
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: "bottom",
            labels: { boxWidth: 10, font: { size: 11 } }
          }
        },
        scales: {
          x: { stacked: true },
          y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } }
        }
      }
    });
  }

  // ------------------------------------------
  // 3. GRÁFICA: TENDENCIA DE CONTACTOS POR FECHA POR ASESOR
  // ------------------------------------------
  const fechasUnicas = [...new Set(
    datos.map(d => obtenerFechaISOCDMX(val(d, "Fecha_Hora"))).filter(Boolean)
  )].sort();

  const labelsFechas = fechasUnicas.map(f => {
    const [yyyy, mm, dd] = f.split("-");
    return `${dd}/${mm}/${yyyy.slice(2)}`;
  });

  const datasetsTendencia = asesoresLista.map((asesor, idx) => {
    const color = paletaAsesores[idx % paletaAsesores.length];
    return {
      label: asesor,
      data: fechasUnicas.map(fecha =>
        datos.filter(item =>
          (val(item, "Usuario") || "Sin asesor") === asesor &&
          obtenerFechaISOCDMX(val(item, "Fecha_Hora")) === fecha
        ).length
      ),
      borderColor: color,
      backgroundColor: color,
      tension: 0.25,
      fill: false,
      pointRadius: 3
    };
  });

  const ctxTendencia = document.getElementById("chart-pipeline-tendencia");
  if (ctxTendencia) {
    if (chartTendenciaInstance) chartTendenciaInstance.destroy();
    chartTendenciaInstance = new Chart(ctxTendencia, {
      type: "line",
      data: {
        labels: labelsFechas,
        datasets: datasetsTendencia
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: "bottom",
            labels: { boxWidth: 10, font: { size: 11 } }
          }
        },
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 } }
        }
      }
    });
  }

  // ------------------------------------------
  // 4. GRÁFICA: MOTIVOS DE DESCARTE
  // ------------------------------------------
  const conteoMotivos = {};
  datos.forEach(item => {
    if (val(item, "Estatus") === "Descartado") {
      const motivo = val(item, "Motivo_Descarte") || "Sin motivo especificado";
      conteoMotivos[motivo] = (conteoMotivos[motivo] || 0) + 1;
    }
  });

  const labelsMotivos = Object.keys(conteoMotivos);
  const dataMotivos = Object.values(conteoMotivos);

  const ctxDescartes = document.getElementById("chart-pipeline-descartes");
  if (ctxDescartes) {
    if (chartDescartesInstance) chartDescartesInstance.destroy();
    chartDescartesInstance = new Chart(ctxDescartes, {
      type: "doughnut",
      data: {
        labels: labelsMotivos.length ? labelsMotivos : ["Sin descartes"],
        datasets: [{
          data: dataMotivos.length ? dataMotivos : [1],
          backgroundColor: labelsMotivos.length
            ? ["#dc2626", "#f97316", "#eab308", "#8b5cf6", "#64748b"]
            : ["#e2e8f0"]
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: "bottom",
            labels: { boxWidth: 12, font: { size: 11 } }
          }
        }
      }
    });
  }
}
