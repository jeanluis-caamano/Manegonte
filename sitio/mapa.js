/* ---------- Mapa ----------
   Se dibuja con los mismos datos de la tabla (observaciones.csv), más tres archivos propios:
   estaciones.csv (dónde está cada estación), mapa-provincias.json (bordes) y normal-indomet.txt
   (el mapa oficial de lluvia normal anual 1971-2000 de INDOMET, calcado en celdas de 0.01°).
   Arranca cuando terminan de cargar los datos de la página: el primer script llama iniciarMapa(),
   o este archivo lo llama solo si los datos ya estaban listos. */
(function () {
  const W = 900, H = 560, S = 3, LLUVIA_DIA_MAPA = 1;
  const COLORES = ["#efe4c6", "#d9e0ad", "#a9cf9a", "#72b8a0", "#4a9cb3", "#3a7bb5", "#335ca4", "#2a418a", "#1c2a66"];
  const CAPAS = {
    s30: { t: "Lluvia de los últimos 30 días", th: [0, 10, 25, 50, 75, 100, 150, 200, 250, 300], u: "mm en 30 días", lista: "Más lluvia en 30 días" },
    ayer: { t: "Lluvia del último informe", th: [0, 1, 2, 5, 10, 15, 20, 30, 45, 60], u: "mm en el día", lista: "Más lluvia en el último informe" },
    normal: { t: "Lluvia en un año normal", th: [0, 500, 750, 1000, 1250, 1500, 1750, 2000, 2500], u: "mm al año", lista: "Las más lluviosas en un año normal" },
  };
  const MID = [250, 625, 875, 1125, 1375, 1625, 1875, 2250, 2750];
  let arrancado = false, capa = "s30", elegida = -1, est = [], dias = [], IND = [], proj = null, gBandas = null, gEst = null, sinUbicar = 0, nFijo = 0, nTotal = 0, primera = true;

  const rampa = () => d3.interpolateRgbBasis(COLORES);
  const color = (i, n) => rampa()(i / (n - 1));
  const mm1 = v => v === null || v === undefined ? "" : v.toFixed(1);
  const anioAntes = f => `${Number(f.slice(0, 4)) - 1}${f.slice(4) === "-02-29" ? "-02-28" : f.slice(4)}`;
  const indAt = (lon, lat) => { const ch = (IND[Math.round((20 - lat) / .01)] || "")[Math.round((lon + 72.05) / .01)]; return ch && ch !== "." ? MID[+ch] : null; };
  const banda = v => { const t = CAPAS.normal.th; let i = 0; t.forEach((x, j) => { if (v >= x) i = j; }); return i === 0 ? "<" + t[1] : i === t.length - 1 ? t[i] + "+" : t[i] + "–" + t[i + 1]; };
  const val = (e, c) => c === "s30" ? e.s30 : c === "ayer" ? e.ayer : e.normal;
  const etiqueta = (e, c) => { const v = val(e, c); return v === null ? "sin dato" : c === "normal" ? banda(v) : mm1(v); };

  async function iniciarMapa() {
    if (arrancado) return; arrancado = true;
    let dom, normal, ubic;
    try {
      [dom, normal, ubic] = await Promise.all([
        fetch("mapa-provincias.json").then(r => r.json()),
        fetch("normal-indomet.txt").then(r => r.text()),
        fetch("estaciones.csv", { cache: "no-cache" }).then(r => r.text()),
      ]);
    } catch (e) { $("m-nota").textContent = "No se pudo cargar el mapa. Intente recargar la página."; return; }
    if (!window.d3) { $("m-nota").textContent = "No se pudo cargar la herramienta del mapa. Intente recargar la página."; return; }
    IND = normal.trim().split("|");

    // Últimos 30 días hasta el último informe, y los mismos días del año anterior.
    const desde = sumarDias(ultimo, -29);
    for (let f = desde; f <= ultimo; f = sumarDias(f, 1)) dias.push(f);
    const pDesde = anioAntes(desde), pHasta = anioAntes(ultimo);
    // Una estación es su nombre, como en Informes. INDOMET a veces deja la provincia en blanco; se usa la última que puso.
    const filas = new Map(), previas = new Map(), ultimoInf = new Map(), provDe = new Map();
    for (const d of datos) {
      const k = d.estacion;
      if (!k) continue;
      if (d.fecha >= desde && d.fecha <= ultimo) { if (!filas.has(k)) filas.set(k, new Map()); filas.get(k).set(d.fecha, d); }
      else if (d.fecha >= pDesde && d.fecha <= pHasta) { if (!previas.has(k)) previas.set(k, new Map()); previas.get(k).set(d.fecha, d); }
      if (!ultimoInf.has(k) || d.fecha > ultimoInf.get(k).fecha) ultimoInf.set(k, d);
      if (d.provincia && (!provDe.has(k) || d.fecha >= provDe.get(k)[0])) provDe.set(k, [d.fecha, d.provincia]);
    }
    // En el mapa solo salen las estaciones que reportan casi a diario (8 de cada 10 días del último año); las demás cuentan para los colores.
    const d365 = sumarDias(ultimo, -364), diasCon = new Set(), diasDe = new Map();
    for (const d of datos) if (d.fecha >= d365 && d.estacion) { diasCon.add(d.fecha); if (!diasDe.has(d.estacion)) diasDe.set(d.estacion, new Set()); diasDe.get(d.estacion).add(d.fecha); }
    const lugar = new Map();
    for (const u of leerCSV(ubic)) if (!lugar.has(u.estacion) || u.provincia) lugar.set(u.estacion, u);
    for (const [k, porFecha] of filas) {
      const u = lugar.get(k);
      if (!u) sinUbicar++; // sin ubicación: no sale en el mapa, pero sí en las listas y en la búsqueda
      const serie = dias.map(f => porFecha.has(f) ? porFecha.get(f).lluvia : null);
      const prev = previas.get(k), serieAnt = dias.map(f => { const d = prev && prev.get(anioAntes(f)); return d ? d.lluvia : null; });
      const con = serie.filter(v => v !== null), conAnt = serieAnt.filter(v => v !== null);
      const ult = ultimoInf.get(k), n = k, p = provDe.has(k) ? provDe.get(k)[1] : "";
      const lon = u ? Number(u.lon) : null, lat = u ? Number(u.lat) : null;
      est.push({ n, p, lon, lat, tipo: ult.tipo, serie, serieAnt, fijo: !!u && (diasDe.has(k) ? diasDe.get(k).size : 0) >= .8 * diasCon.size,
        s30: con.length ? con.reduce((a, b) => a + b, 0) : null, dl: con.filter(v => v >= LLUVIA_DIA_MAPA).length, dias30: con.length,
        s30Ant: conAnt.length >= 15 ? conAnt.reduce((a, b) => a + b, 0) : null,
        ayer: porFecha.has(ultimo) ? porFecha.get(ultimo).lluvia : null, normal: u ? indAt(lon, lat) : null,
        uf: ult.fecha, tmax: ult.tmax, tmin: ult.tmin, ll: ult.lluvia });
    }

    proj = d3.geoMercator().fitExtent([[24, 24], [W - 24, H - 24]], dom);
    const geo = d3.geoPath(proj);
    est.forEach(e => { if (e.lon !== null) [e.x, e.y] = proj([e.lon, e.lat]); });
    const svg = d3.select("#m-svg").attr("viewBox", `0 0 ${W} ${H}`);
    svg.append("defs").append("clipPath").attr("id", "m-rd").append("path").attr("d", geo(dom));
    svg.append("text").attr("class", "m-mar").attr("x", W * .40).attr("y", 30).text("Océano Atlántico");
    svg.append("text").attr("class", "m-mar").attr("x", W * .52).attr("y", H - 18).text("Mar Caribe");
    svg.append("path").attr("d", geo(dom)).attr("fill", "#eceee9");
    gBandas = svg.append("g").attr("clip-path", "url(#m-rd)");
    svg.append("path").attr("d", geo(dom)).attr("fill", "none").attr("stroke", "rgba(255,255,255,.85)").attr("stroke-width", .8).attr("stroke-linejoin", "round");
    gEst = svg.append("g");

    const s = $("m-escoger");
    s.innerHTML = `<option value="">Escoja una estación…</option>` + est.map((e, i) => ({ e, i })).sort((a, b) => a.e.n.localeCompare(b.e.n, "es"))
      .map(({ e, i }) => `<option value="${i}">${esc(e.n)} · ${esc(e.p)}</option>`).join("");
    s.onchange = ev => escoger(ev.target.value === "" ? -1 : +ev.target.value);
    document.querySelectorAll(".m-capas button").forEach(b => b.onclick = () => {
      capa = b.dataset.capa;
      document.querySelectorAll(".m-capas button").forEach(x => x.setAttribute("aria-pressed", x === b));
      pintarMapa();
    });
    nFijo = est.filter(e => e.fijo).length; nTotal = filas.size; // todas las que reportaron, ubicadas o no
    $("m-nota").textContent = `El mapa muestra las ${nFijo} estaciones que reportan casi todos los días (al menos 8 de cada 10 días del último año). ` +
      `Las otras ${nTotal - nFijo} estaciones de INDOMET reportan de vez en cuando: sus datos también cuentan para los colores, se pueden buscar arriba y aparecen completas en Informes. ` +
      "Los colores entre estaciones son estimados a partir de las estaciones más cercanas; en cada estación, el color es su propio dato. " +
      "La ubicación de cada estación es la del lugar de su nombre, según OpenStreetMap. \"Año normal\" viene del mapa oficial de precipitación normal anual 1971–2000 de INDOMET." +
      (sinUbicar ? ` ${plural(sinUbicar, "estación no aparece", "estaciones no aparecen")} en el mapa porque no se pudo ubicar.` : "") + " Datos: INDOMET.";
    puntos(); pintarMapa();
  }

  // Interpolación por distancia inversa: en cada estación manda su propio dato.
  function campo(c) {
    const gw = Math.ceil(W / S) + 1, gh = Math.ceil(H / S) + 1, v = new Array(gw * gh);
    if (c === "normal") {
      for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const ll = proj.invert([i * S, j * S]), z = ll ? indAt(ll[0], ll[1]) : null; v[j * gw + i] = z === null ? -1 : z; }
      return { v, gw, gh };
    }
    const pts = est.filter(e => e.lon !== null && val(e, c) !== null).map(e => [e.x, e.y, val(e, c)]);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const x = i * S, y = j * S; let n = 0, d = 0;
      for (const [a, b, z] of pts) { const w = 1 / Math.pow((a - x) ** 2 + (b - y) ** 2 + 1, 1.5); n += w * z; d += w; }
      v[j * gw + i] = d ? n / d : -1;
    }
    return { v, gw, gh };
  }

  function pintarMapa() {
    const C = CAPAS[capa], { v, gw, gh } = campo(capa);
    const bandas = d3.contours().size([gw, gh]).smooth(true).thresholds(C.th)(v);
    const p = d3.geoPath(d3.geoIdentity().scale(S));
    gBandas.selectAll("*").remove();
    bandas.forEach((b, i) => gBandas.append("path").attr("d", p(b)).attr("fill", color(i, C.th.length)).attr("stroke", i ? "rgba(255,255,255,.35)" : "none").attr("stroke-width", .6));
    $("m-titulo").textContent = C.t;
    const conAyer = est.filter(e => e.ayer !== null).length;
    $("m-bajada").textContent = capa === "s30" ? `Del ${rangoFechas(dias[0], ultimo)} · ${nFijo} estaciones en el mapa (las que reportan casi a diario), de ${nTotal} con datos`
      : capa === "ayer" ? `Informe del ${fechaLarga(ultimo)} · ${plural(conAyer, "estación", "estaciones")} con dato` : "Mapa oficial de INDOMET: promedio de 1971 a 2000";
    const th = C.th;
    $("m-ley").innerHTML = `<strong>${C.u}</strong><div class="m-esc">${th.map((t, i) => `<div><i style="background:${color(i, th.length)}"></i><span>${i === 0 ? (capa === "normal" ? "<" + th[1] : "0") : i === th.length - 1 ? t + "+" : t}</span></div>`).join("")}</div>`;
    lado();
  }

  function puntos() {
    gEst.selectAll("*").remove();
    est.forEach((e, i) => {
      if (e.lon === null || (!e.fijo && i !== elegida)) return;
      const g = gEst.append("g").attr("class", "m-est" + (i === elegida ? " sel" : "") + (primera ? " pulso" : "")).attr("tabindex", 0).attr("role", "button").attr("aria-label", e.n);
      g.append("circle").attr("class", "hit").attr("cx", e.x).attr("cy", e.y).attr("r", 12);
      g.append("circle").attr("class", "halo").attr("cx", e.x).attr("cy", e.y).attr("r", 14);
      g.append("circle").attr("class", "p").attr("cx", e.x).attr("cy", e.y).attr("r", 6);
      const izq = e.x > W * .62;
      g.append("text").attr("x", izq ? e.x - 16 : e.x + 16).attr("y", e.y + 4).attr("text-anchor", izq ? "end" : "start").text(e.n);
      const n = g.node(), alternar = () => escoger(elegida === i ? -1 : i);
      n.addEventListener("click", alternar);
      n.addEventListener("keydown", ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); alternar(); } });
      n.addEventListener("pointerenter", () => tip(e, true));
      n.addEventListener("pointerleave", () => tip(e, false));
    });
    primera = false;
  }
  function tip(e, on) {
    const t = $("m-tip");
    if (!on) { t.style.opacity = 0; return; }
    const sc = $("m-lienzo").getBoundingClientRect().width / W, v = val(e, capa);
    t.innerHTML = `${esc(e.n)} <span>· ${v === null ? "sin dato" : etiqueta(e, capa) + " mm"}</span>`;
    t.style.left = e.x * sc + "px"; t.style.top = e.y * sc + "px"; t.style.opacity = 1;
  }

  function barras(e) {
    const vs = e.serie, va = e.serieAnt, todos = [...vs, ...va].filter(v => v !== null), mx = Math.max(10, ...todos), bw = 300 / 30;
    let h = `<svg viewBox="0 0 310 112" role="img" aria-label="Lluvia diaria de los últimos 30 días y de los mismos días del año pasado">`;
    va.forEach((v, i) => { if (v) { const ht = Math.max(2, v / mx * 76); h += `<rect x="${i * bw + .5}" y="${86 - ht}" width="${bw - 1}" height="${ht}" fill="#d4d8db"><title>${fechaLarga(anioAntes(dias[i]))}: ${mm1(v)} mm</title></rect>`; } });
    vs.forEach((v, i) => {
      const x = i * bw + 2;
      if (v === null) { h += `<rect x="${x}" y="85" width="${bw - 4}" height="1.5" fill="#8a8f93"><title>${fechaLarga(dias[i])}: sin informe</title></rect>`; return; }
      const ht = Math.max(v > 0 ? 2 : 0, v / mx * 76);
      h += `<rect x="${x}" y="${86 - ht}" width="${bw - 4}" height="${ht}" rx="1.5" fill="#3a7bb5"><title>${fechaLarga(dias[i])}: ${mm1(v)} mm</title></rect>`;
    });
    h += `<line x1="0" x2="300" y1="86.5" y2="86.5" stroke="#e4e6e3"/>`;
    const ok = vs.filter(v => v !== null), im = ok.length ? vs.indexOf(Math.max(...ok)) : -1;
    if (im >= 0 && vs[im] > 0) h += `<text x="${Math.min(Math.max(im * bw + bw / 2, 14), 290)}" y="${86 - vs[im] / mx * 76 - 5}" text-anchor="middle" font-size="10" font-weight="600" fill="#17181a">${mm1(vs[im])}</text>`;
    h += `<text x="0" y="102" font-size="10" fill="#5c6165">${fechaCorta(dias[0])}</text><text x="300" y="102" font-size="10" fill="#5c6165" text-anchor="end">${fechaCorta(dias[29])}</text></svg>`;
    return h + `<p class="m-ley-barras"><i style="background:#3a7bb5"></i>Este año <i style="background:#d4d8db"></i>Mismos días del año pasado</p>`;
  }

  function lado() {
    const det = $("m-det"), C = CAPAS[capa];
    $("m-escoger").value = elegida < 0 ? "" : elegida;
    if (elegida < 0) {
      const top = est.map((e, i) => ({ e, i, v: val(e, capa) })).filter(o => o.v !== null).sort((a, b) => b.v - a.v).slice(0, 8), mx = top.length ? top[0].v || 1 : 1;
      const th = C.th, ci = v => { let k = 0; th.forEach((t, j) => { if (v >= t) k = j; }); return color(k, th.length); };
      det.innerHTML = `<div><div class="m-etq">${C.lista}</div><ol class="m-rank">${top.map((o, k) => `<li><button data-i="${o.i}"><span class="i">${k + 1}</span><span class="nm">${esc(o.e.n)}</span><span class="v">${etiqueta(o.e, capa)} <small>mm</small></span><span class="m"><i style="width:${Math.max(2, o.v / mx * 100)}%;background:${ci(o.v)}"></i></span></button></li>`).join("")}</ol></div>`;
      det.querySelectorAll(".m-rank button").forEach(b => b.onclick = () => escoger(+b.dataset.i));
      return;
    }
    const e = est[elegida];
    let comp = "";
    if (e.normal !== null && e.s30 !== null) { const r = e.s30 / (e.normal / 12); comp = r > 1.25 ? " Es más de lo que suele llover en un mes ahí." : r < .75 ? " Es menos de lo que suele llover en un mes ahí." : " Es más o menos lo que suele llover en un mes ahí."; }
    const antes = e.s30Ant === null ? "" : ` En los mismos días del año pasado cayeron ${mm1(e.s30Ant)} mm.`;
    det.innerHTML = `<button class="m-volver" id="m-volver">← Todas las estaciones</button>
      <div><h3>${esc(e.n)}</h3><div class="m-sub">${esc(e.p)} · estación ${esc(e.tipo)}</div>${e.lon === null ? '<p class="m-pista">Esta estación no aparece en el mapa porque no se pudo ubicar.</p>' : ""}</div>
      <div><div class="m-etq">Informe del ${fechaLarga(e.uf)}</div>
      <div class="m-cifras"><div><small>Máxima</small><b>${e.tmax === null ? "—" : mm1(e.tmax)}</b> <span>°C</span></div><div><small>Mínima</small><b>${e.tmin === null ? "—" : mm1(e.tmin)}</b> <span>°C</span></div><div><small>Lluvia</small><b>${e.ll === null ? "—" : mm1(e.ll)}</b> <span>mm</span></div></div></div>
      <div><div class="m-etq">Lluvia diaria, últimos 30 días</div>${barras(e)}</div>
      <p class="m-resumen">En los últimos 30 días cayeron <strong>${e.s30 === null ? "—" : mm1(e.s30)} mm</strong> en ${e.dl} de ${e.dias30} días con informe.${comp}${antes}</p>
      <div class="m-botones"><button class="principal" id="m-informe">Ver informe de esta estación</button><button id="m-tabla">Ver datos diarios</button></div>`;
    $("m-volver").onclick = () => escoger(-1);
    $("m-informe").onclick = () => { sel.provincia = null; sel.localidad = null; sel.estacion = new Set([e.n]); ponerVistaInforme("resumen"); };
    $("m-tabla").onclick = () => { sel.provincia = null; sel.localidad = null; sel.estacion = new Set([e.n]); ponerVistaInforme("diarios"); };
  }
  function escoger(i) { elegida = i; puntos(); lado(); }

  window.iniciarMapa = iniciarMapa;
  if (window.datosListos) iniciarMapa();
})();
