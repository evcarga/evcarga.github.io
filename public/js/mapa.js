/* EvCarga · mapas
 * Usa Google Maps mientras haya cupo del día (la función get-maps-key cuenta cada mapa: máx. 100 al día)
 * y, si no hay cupo, la clave falla o es un robot, usa OpenStreetMap (gratis) con Leaflet.
 * Las librerías de mapas se descargan solo cuando se abre un mapa, así la página carga rápido.
 *
 *   const m = await EvMapa.crear('id-del-div', { centro: [lat, lng], zoom: 13, ... })
 *   m.marcador([lat, lng], { color: 'disponible'|'rapido'|'ocupado'|'caido'|'#hex', tipo: 'pin'|'punto'|'usuario', popup: html | () => html,
 *              popupPropio: true (la ventana trae su propio diseño y un botón [data-ev-cerrar]) })
 *   m.linea([[lat, lng], ...], { color })   m.vista([lat, lng], zoom, animado)   m.encuadrar(puntos, { maxZoom })
 *   opciones de crear: controles, interactivo, gestos ('greedy'|'cooperative'), ubicarme, alUbicar(p), alClic(p), margenPopup (px tapados arriba)
 *   m.miUbicacion([lat, lng], abrirPopup)   m.cerrarPopup()   m.ajustar()   m.centro()   m.zoom()   m.motor ('google'|'osm')
 *   await EvMapa.buscarLugar('texto', { pais: 'ec'|'todos', cerca: [lat, lng] })  → { fuente, lugares: [{ nombre, direccion, lat, lng }] }
 *     (Google con cupo de 50 búsquedas al día; si no hay cupo, OpenStreetMap)
 */
(function () {
  'use strict';
  const FN = 'https://yjnlfewsgksdsvsimdjs.supabase.co/functions/v1/get-maps-key';
  const LEAFLET = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet';
  const ES_ROBOT = /bot|crawl|spider|slurp|lighthouse|inspectiontool|pagespeed|headless/i.test(navigator.userAgent);
  const COLOR = { disponible: '#16a34a', rapido: '#2563eb', ocupado: '#dc2626', caido: '#94a3b8', origen: '#0f172a', destino: '#7c3aed' };

  let googleCaido = false; // la clave falló (restricción, facturación…): todo pasa a OpenStreetMap
  let promGoogle = null, promLeaflet = null;
  const mapasGoogle = new Set();

  const conTiempo = (p, ms) => Promise.race([p, new Promise((_, falla) => setTimeout(() => falla(new Error('tiempo agotado')), ms))]);

  function cargarScript(src) {
    return new Promise((ok, falla) => {
      const s = document.createElement('script');
      s.src = src; s.async = true; s.onload = ok;
      s.onerror = () => { s.remove(); falla(new Error('No se pudo cargar ' + src)); };
      document.head.appendChild(s);
    });
  }

  function cargarLeaflet() {
    if (!promLeaflet) {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = LEAFLET + '.css';
      document.head.prepend(css); // al inicio: los estilos propios de cada página siguen mandando
      promLeaflet = (window.L ? Promise.resolve() : cargarScript(LEAFLET + '.js'))
        .then(() => window.L)
        .catch((e) => { promLeaflet = null; throw e; });
    }
    return promLeaflet;
  }

  function cargarGoogle(key) {
    if (!promGoogle) {
      promGoogle = new Promise((ok, falla) => {
        window.__evGoogleListo = ok;
        // Google llama a esta función si la clave no sirve: se cambia a OpenStreetMap sin recargar
        window.gm_authFailure = () => { googleCaido = true; mapasGoogle.forEach((m) => m.pasarAOsm()); };
        const q = new URLSearchParams({ key, v: 'weekly', loading: 'async', language: 'es', region: 'EC', callback: '__evGoogleListo' });
        cargarScript('https://maps.googleapis.com/maps/api/js?' + q).catch(falla);
      })
        .then(() => Promise.all([google.maps.importLibrary('maps'), google.maps.importLibrary('marker')]))
        .catch((e) => { promGoogle = null; throw e; });
    }
    return promGoogle;
  }

  // Pide permiso para 1 carga de Google Maps. Devuelve la clave o null (sin cupo / sin conexión).
  async function reservarCarga() {
    try {
      const r = await conTiempo(fetch(FN + '?accion=carga', { cache: 'no-store' }), 5000);
      const d = await r.json();
      return d.ok && d.key ? d.key : null;
    } catch (e) {
      return null;
    }
  }

  // ---------- Íconos (mismo dibujo en Google y en OpenStreetMap) ----------
  const AUTO = '<path transform="translate(9.5 8.3) scale(.71)" fill="#ef4444" d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.22.42-1.42 1.01L3 12v7.5c0 .83.67 1.5 1.5 1.5S6 20.33 6 19.5V19h12v.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5V12l-2.08-5.99zM7.5 16.5C6.67 16.5 6 15.83 6 15s.67-1.5 1.5-1.5S9 14.17 9 15s-.67 1.5-1.5 1.5zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/>';
  function icono(tipo, color) {
    const c = COLOR[color] || color || COLOR.disponible;
    if (tipo === 'usuario') return { w: 36, h: 46, ax: 18, ay: 45, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="46" viewBox="0 0 36 46" style="display:block"><path d="M18 1.5C9 1.5 1.5 8.7 1.5 17.6c0 12 16.5 26.9 16.5 26.9s16.5-14.9 16.5-26.9C34.5 8.7 27 1.5 18 1.5z" fill="#ef4444" stroke="#fff" stroke-width="2.5"/><circle cx="18" cy="17.5" r="11" fill="#fff"/>${AUTO}</svg>` };
    if (tipo === 'punto') return { w: 16, h: 16, ax: 8, ay: 8, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" style="display:block"><circle cx="8" cy="8" r="6.3" fill="${c}" stroke="#fff" stroke-width="2.5"/></svg>` };
    return { w: 30, h: 40, ax: 15, ay: 39, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40" viewBox="0 0 30 40" style="display:block"><path d="M15 1.5C7.5 1.5 1.5 7.4 1.5 14.8c0 9.9 13.5 23.7 13.5 23.7s13.5-13.8 13.5-23.7C28.5 7.4 22.5 1.5 15 1.5z" fill="${c}" stroke="#fff" stroke-width="2.5"/><circle cx="15" cy="14.5" r="5.5" fill="#fff"/></svg>` };
  }
  const cacheIconos = new Map();
  function iconoGoogle(tipo, color) {
    const k = 'g' + tipo + color;
    if (!cacheIconos.has(k)) {
      const i = icono(tipo, color);
      cacheIconos.set(k, { url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(i.svg), scaledSize: new google.maps.Size(i.w, i.h), anchor: new google.maps.Point(i.ax, i.ay) });
    }
    return cacheIconos.get(k);
  }
  function iconoOsm(tipo, color) {
    const k = 'l' + tipo + color;
    if (!cacheIconos.has(k)) {
      const i = icono(tipo, color);
      cacheIconos.set(k, L.divIcon({ className: '', html: i.svg, iconSize: [i.w, i.h], iconAnchor: [i.ax, i.ay], popupAnchor: [0, tipo === 'punto' ? -6 : -i.ay + 4] }));
    }
    return cacheIconos.get(k);
  }

  function botonUbicarme(alClic) {
    const b = document.createElement('button');
    b.type = 'button'; b.title = 'Mi ubicación'; b.setAttribute('aria-label', 'Mi ubicación');
    b.style.cssText = 'width:40px;height:40px;margin:10px;background:#fff;border:0;border-radius:8px;box-shadow:0 1px 4px rgba(0,0,0,.3);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0';
    b.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="8.5" stroke-width="1.6"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/></svg>';
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); alClic(); });
    return b;
  }

  // ---------- Motor Google ----------
  function motorGoogle(m) {
    const g = google.maps, op = m.op, ll = (p) => ({ lat: +p[0], lng: +p[1] });
    const map = new g.Map(m.div, {
      center: ll(op.centro), zoom: op.zoom,
      clickableIcons: false, streetViewControl: false, mapTypeControl: false, fullscreenControl: false, rotateControl: false,
      zoomControl: !!op.controles, scaleControl: !!op.controles, cameraControl: false,
      gestureHandling: op.interactivo === false ? 'none' : (op.gestos || 'greedy'),
      keyboardShortcuts: op.interactivo !== false,
    });
    const info = new g.InfoWindow({ maxWidth: 300 });
    // Si hay algo encima del mapa (p. ej. el buscador), se baja la ventana para que no quede tapada
    const bajarPopup = () => {
      if (!op.margenPopup) return;
      setTimeout(() => {
        const el = m.div.querySelector('.gm-style-iw-c');
        if (!el) return;
        const arriba = el.getBoundingClientRect().top - m.div.getBoundingClientRect().top;
        if (arriba < op.margenPopup) map.panBy(0, arriba - op.margenPopup - 8);
      }, 350);
    };
    if (op.alClic) map.addListener('click', (e) => op.alClic({ lat: e.latLng.lat(), lng: e.latLng.lng() }));
    map.addListener('click', () => info.close()); // tocar fuera del pin cierra la ventana
    if (op.ubicarme) map.controls[g.ControlPosition.RIGHT_BOTTOM].push(botonUbicarme(() => m.ubicarme()));
    return {
      vista(p, z, animado) {
        if (z != null && z !== map.getZoom()) map.setZoom(z);
        animado ? map.panTo(ll(p)) : map.setCenter(ll(p));
      },
      encuadrar(pts, maxZoom) {
        const b = new g.LatLngBounds();
        pts.forEach((p) => b.extend(ll(p)));
        g.event.addListenerOnce(map, 'idle', () => { if (map.getZoom() > maxZoom) map.setZoom(maxZoom); });
        map.fitBounds(b, 40);
      },
      marcador(it) {
        const o = it.o;
        const mk = new g.Marker({ position: ll(it.datos), map, icon: iconoGoogle(o.tipo || 'pin', o.color), title: o.titulo || '', zIndex: o.z || 0, optimized: true });
        const abrir = () => {
          if (!o.popup) return;
          const el = document.createElement('div');
          el.innerHTML = typeof o.popup === 'function' ? o.popup() : o.popup;
          el.querySelectorAll('[data-ev-cerrar]').forEach((b) => b.addEventListener('click', () => info.close()));
          if (info.setHeaderDisabled) info.setHeaderDisabled(!!o.popupPropio);
          info.setContent(el);
          info.open({ anchor: mk, map, shouldFocus: false }); // sin el borde negro de foco al abrir
          g.event.addListenerOnce(info, 'domready', bajarPopup);
        };
        if (o.popup) mk.addListener('click', abrir);
        return { quitar() { g.event.clearInstanceListeners(mk); mk.setMap(null); }, abrir, mover(p) { mk.setPosition(ll(p)); } };
      },
      linea(it) {
        const o = it.o;
        const pl = new g.Polyline({ path: it.datos.map(ll), strokeColor: o.color || '#16a34a', strokeWeight: o.grosor || 5, strokeOpacity: o.opacidad || 0.85, map });
        return { quitar() { pl.setMap(null); } };
      },
      cerrarPopup() { info.close(); },
      centro() { const c = map.getCenter(); return [c.lat(), c.lng()]; },
      zoom() { return map.getZoom(); },
      ajustar() {},
      destruir() { info.close(); g.event.clearInstanceListeners(map); },
    };
  }

  // ---------- Motor OpenStreetMap (Leaflet) ----------
  function motorOsm(m) {
    const op = m.op, fijo = op.interactivo === false;
    const map = L.map(m.div, {
      zoomControl: !!op.controles, attributionControl: true,
      dragging: !fijo, touchZoom: !fijo, doubleClickZoom: !fijo, boxZoom: false, keyboard: !fijo,
      scrollWheelZoom: !fijo && op.gestos !== 'cooperative',
    }).setView(op.centro, op.zoom);
    if (op.controles) map.zoomControl.setPosition('bottomright');
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 20, maxNativeZoom: 19,
    }).addTo(map);
    if (op.controles) L.control.scale({ position: 'bottomleft', imperial: false }).addTo(map);
    if (op.ubicarme) {
      const Ctl = L.Control.extend({ onAdd() { const b = botonUbicarme(() => m.ubicarme()); b.style.margin = '0'; L.DomEvent.disableClickPropagation(b); return b; } });
      new Ctl({ position: 'bottomright' }).addTo(map);
    }
    if (op.alClic) map.on('click', (e) => op.alClic({ lat: e.latlng.lat, lng: e.latlng.lng }));
    return {
      vista(p, z, animado) { animado ? map.flyTo(p, z ?? map.getZoom(), { duration: 0.8 }) : map.setView(p, z ?? map.getZoom()); },
      encuadrar(pts, maxZoom, animado) {
        const b = L.latLngBounds(pts).pad(0.15);
        animado ? map.flyToBounds(b, { maxZoom, duration: 0.8 }) : map.fitBounds(b, { maxZoom });
      },
      marcador(it) {
        const o = it.o;
        const mk = L.marker(it.datos, { icon: iconoOsm(o.tipo || 'pin', o.color), title: o.titulo || '', zIndexOffset: o.z || 0, keyboard: false }).addTo(map);
        if (o.popup) {
          mk.bindPopup(typeof o.popup === 'function' ? () => o.popup() : o.popup, {
            autoPanPaddingTopLeft: [10, (op.margenPopup || 0) + 10], autoPanPaddingBottomRight: [10, 20],
            closeButton: !o.popupPropio, className: o.popupPropio ? 'ev-popup' : '', maxWidth: 300,
          });
          if (o.popupPropio) mk.on('popupopen', (e) => e.popup.getElement()?.querySelectorAll('[data-ev-cerrar]').forEach((b) => { b.onclick = () => mk.closePopup(); }));
        }
        return { quitar() { mk.remove(); }, abrir() { mk.openPopup(); }, mover(p) { mk.setLatLng(p); } };
      },
      linea(it) {
        const o = it.o;
        const pl = L.polyline(it.datos, { color: o.color || '#16a34a', weight: o.grosor || 5, opacity: o.opacidad || 0.85 }).addTo(map);
        return { quitar() { pl.remove(); } };
      },
      cerrarPopup() { map.closePopup(); },
      centro() { const c = map.getCenter(); return [c.lat, c.lng]; },
      zoom() { return map.getZoom(); },
      ajustar() { map.invalidateSize(); },
      destruir() { map.remove(); },
    };
  }

  // ---------- Mapa (igual para los dos motores) ----------
  class Elemento {
    constructor(mapa, clase, datos, o) { this.mapa = mapa; this.clase = clase; this.datos = datos; this.o = o; }
    montar() { this.h = this.mapa.impl[this.clase](this); }
    quitar() { if (this.h) this.h.quitar(); this.h = null; this.mapa.elementos.delete(this); }
    abrirPopup() { if (this.h && this.h.abrir) this.h.abrir(); }
    mover(p) { this.datos = p; if (this.h && this.h.mover) this.h.mover(p); }
  }

  class Mapa {
    constructor(cont, op) { this.cont = cont; this.op = op; this.elementos = new Set(); }
    montar(motor) {
      this.motor = motor;
      if (getComputedStyle(this.cont).position === 'static') this.cont.style.position = 'relative';
      this.cont.style.isolation = 'isolate'; // los controles del mapa no tapan menús de la página
      this.div = document.createElement('div');
      this.div.style.cssText = 'position:absolute;inset:0;border-radius:inherit;overflow:hidden';
      this.cont.appendChild(this.div);
      this.impl = motor === 'google' ? motorGoogle(this) : motorOsm(this);
      if (motor === 'google') mapasGoogle.add(this); else mapasGoogle.delete(this);
      this.elementos.forEach((e) => e.montar());
    }
    async pasarAOsm() {
      if (this.motor !== 'google') return;
      try { this.op = { ...this.op, centro: this.impl.centro(), zoom: this.impl.zoom() }; this.impl.destruir(); } catch (e) {}
      this.div.remove();
      await cargarLeaflet();
      this.montar('osm');
    }
    vista(p, z, animado) { this.impl.vista(p, z, animado); }
    encuadrar(pts, o = {}) {
      const maxZoom = o.maxZoom || 15;
      if (!pts.length) return;
      if (pts.length === 1) return this.vista(pts[0], maxZoom, o.animado);
      this.impl.encuadrar(pts, maxZoom, o.animado);
    }
    marcador(p, o = {}) { const e = new Elemento(this, 'marcador', p, o); e.montar(); this.elementos.add(e); return e; }
    linea(pts, o = {}) { const e = new Elemento(this, 'linea', pts, o); e.montar(); this.elementos.add(e); return e; }
    cerrarPopup() { this.impl.cerrarPopup(); }
    centro() { return this.impl.centro(); }
    zoom() { return this.impl.zoom(); }
    ajustar() { this.impl.ajustar(); }
    miUbicacion(p, abrir) {
      if (this.yo) this.yo.mover(p);
      else this.yo = this.marcador(p, { tipo: 'usuario', popup: '<b>📍 Estás aquí</b>', z: 1000, titulo: 'Tu ubicación' });
      if (abrir) this.yo.abrirPopup();
    }
    ubicarme() {
      if (!navigator.geolocation) return alert('Tu navegador no permite obtener la ubicación.');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const p = [pos.coords.latitude, pos.coords.longitude];
          this.vista(p, 15, true);
          this.miUbicacion(p, true);
          if (this.op.alUbicar) this.op.alUbicar(p);
        },
        () => alert('No pudimos obtener tu ubicación. Revisa los permisos del navegador.'),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    }
  }

  async function crear(el, opciones = {}) {
    const cont = typeof el === 'string' ? document.getElementById(el) : el;
    const op = { centro: [-1.8312, -78.1834], zoom: 6, controles: true, interactivo: true, ...opciones };
    const m = new Mapa(cont, op);
    const aviso = document.createElement('div');
    aviso.textContent = 'Cargando mapa…';
    aviso.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:600 13px/1.2 Inter,system-ui,sans-serif;color:#64748b;background:#f1f5f9;border-radius:inherit;z-index:1';
    if (getComputedStyle(cont).position === 'static') cont.style.position = 'relative';
    cont.appendChild(aviso);
    let motor = 'osm';
    try {
      if (op.google !== false && !ES_ROBOT && !googleCaido) {
        const key = await reservarCarga();
        if (key) {
          try { await conTiempo(cargarGoogle(key), 10000); motor = googleCaido ? 'osm' : 'google'; }
          catch (e) { console.warn('Google Maps no disponible, se usa OpenStreetMap:', e.message); }
        }
      }
      if (motor === 'osm') await cargarLeaflet();
      m.montar(motor);
    } finally {
      aviso.remove();
    }
    return m;
  }

  // Busca un lugar: Google (cupo diario) y, si no hay cupo o falla, OpenStreetMap
  async function buscarLugar(texto, o = {}) {
    const q = String(texto || '').trim();
    if (q.length < 2) return { fuente: '', lugares: [] };
    try {
      const u = new URL(FN);
      u.searchParams.set('accion', 'buscar');
      u.searchParams.set('q', q);
      if (o.pais === 'todos') u.searchParams.set('pais', 'todos');
      if (o.cerca) { u.searchParams.set('lat', (+o.cerca[0]).toFixed(3)); u.searchParams.set('lng', (+o.cerca[1]).toFixed(3)); }
      const r = await conTiempo(fetch(u, { cache: 'no-store' }), 7000);
      const d = await r.json();
      if (d.ok) return { fuente: 'google', lugares: d.lugares || [] };
    } catch (e) { /* se usa OpenStreetMap */ }
    const paises = o.pais === 'todos' ? 'ec,co' : 'ec';
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=es&countrycodes=${paises}&q=${encodeURIComponent(q)}`);
    const d = await r.json();
    return {
      fuente: 'osm',
      lugares: (d || []).map((x) => ({ nombre: x.name || String(x.display_name || '').split(',')[0], direccion: x.display_name || '', lat: +x.lat, lng: +x.lon })),
    };
  }

  window.EvMapa = { crear, buscarLugar, cargarLeaflet, COLOR };
})();
