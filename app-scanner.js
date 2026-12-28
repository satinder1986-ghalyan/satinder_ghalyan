/* ── SIXTH APP: CAMSCANNER PRO CLONE (MULTI-PAGE PDF SCANNER) ───────── */
let _scanPages = []; // [{ id, raw, dataUrl, filter, rot, bright, contrast }]
let _scanGlobalFilter = 'magic';
let _scanBright = 100;
let _scanContrast = 100;

function getScanHistory() {
  const arr = STATE.settings && STATE.settings.extra && STATE.settings.extra.scanHistory;
  return Array.isArray(arr) ? arr : [];
}
function saveScanHistoryBg(nextList) {
  const extra = Object.assign({}, STATE.settings.extra || {}, { scanHistory: nextList });
  STATE.settings = Object.assign({}, STATE.settings, { extra });
  saveOfflineSnapshot();
  _bgSyncPending++;
  _runBgDocsSync();
}

function openScannerApp() {
  STATE.ownerApp = 'scan';
  document.body.classList.remove('locked', 'tenant-mode', 'launcher-mode', 'godown-mode', 'docs-mode', 'okc-mode', 'staff-mode', 'vault-mode');
  document.body.classList.add('scan-mode');
  ['pinGate', 'tenantPortal', 'appLauncher', 'docsApp', 'okcApp', 'staffApp', 'vaultApp'].forEach(id => {
    const el = $(id); if (el) el.classList.add('hidden');
  });
  $('scanApp').classList.remove('hidden');
  renderScannerApp();
}

function renderScannerApp() {
  const hasPages = _scanPages.length > 0;
  $('scanEmptyBox').classList.toggle('hidden', hasPages);
  $('scanWorkBar').classList.toggle('hidden', !hasPages);
  $('scanPagesGrid').classList.toggle('hidden', !hasPages);
  $('scanExportBar').classList.toggle('hidden', !hasPages);

  if (hasPages) {
    $('scanPageCount').textContent = `${_scanPages.length} Page${_scanPages.length === 1 ? '' : 's'}`;
    if ($('scanBrightSlider')) $('scanBrightSlider').value = String(_scanBright);
    if ($('scanContrastSlider')) $('scanContrastSlider').value = String(_scanContrast);
    if ($('scanBrightVal')) $('scanBrightVal').textContent = _scanBright + '%';
    if ($('scanContrastVal')) $('scanContrastVal').textContent = _scanContrast + '%';
    document.querySelectorAll('#scanFilterPills .pill').forEach(p => {
      p.classList.toggle('active', p.dataset.sf === _scanGlobalFilter);
    });
    $('scanPagesGrid').innerHTML = _scanPages.map((pg, idx) => `
      <div class="room-card" style="padding:10px;display:flex;flex-direction:column;gap:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <span class="badge b-part">Page ${idx + 1}</span>
          <span style="font-size:10.5px;font-weight:800;color:var(--mut);text-transform:uppercase;">${esc(pg.filter)}</span>
        </div>
        <div style="background:#0F172A;border-radius:12px;overflow:hidden;display:flex;align-items:center;justify-content:center;aspect-ratio:210/297;cursor:pointer;" onclick="zoomImage('${esc(pg.dataUrl)}','Scan Page ${idx + 1}')">
          <img src="${esc(pg.dataUrl)}" alt="Page ${idx + 1}" style="width:100%;height:100%;object-fit:contain;">
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:center;">
          <button type="button" onclick="cropScanPage('${esc(pg.id)}')" class="btn pri sm" title="Crop, Brightness & Contrast"><i class="fa-solid fa-crop"></i> Crop / Edit</button>
          <button type="button" onclick="rotateScanPage('${esc(pg.id)}', 90)" class="btn sm" title="Rotate 90°"><i class="fa-solid fa-rotate-right"></i></button>
          ${idx > 0 ? `<button type="button" onclick="moveScanPage('${esc(pg.id)}', -1)" class="btn sm" title="Move Left"><i class="fa-solid fa-arrow-left"></i></button>` : ''}
          ${idx < _scanPages.length - 1 ? `<button type="button" onclick="moveScanPage('${esc(pg.id)}', 1)" class="btn sm" title="Move Right"><i class="fa-solid fa-arrow-right"></i></button>` : ''}
          <button type="button" onclick="deleteScanPage('${esc(pg.id)}')" class="btn red sm" title="Delete Page"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>`).join('');
  }
  renderScanHistory();
  if (typeof paintLauncherStats === 'function') paintLauncherStats();
}

function _applyScanFilterToDataUrl(src, filterName, rotDeg, brightPct, contrastPct) {
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => {
      const rot = ((rotDeg || 0) % 360 + 360) % 360;
      const bMul = (typeof brightPct === 'number' ? brightPct : 100) / 100;
      const cMul = (typeof contrastPct === 'number' ? contrastPct : 100) / 100;
      const maxDim = 1800;
      const sc = Math.min(1, maxDim / Math.max(im.naturalWidth || im.width, im.naturalHeight || im.height));
      const sw = Math.round((im.naturalWidth || im.width) * sc);
      const sh = Math.round((im.naturalHeight || im.height) * sc);
      const c = document.createElement('canvas');
      if (rot === 90 || rot === 270) { c.width = sh; c.height = sw; }
      else { c.width = sw; c.height = sh; }
      const ctx = c.getContext('2d');
      ctx.save();
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(rot * Math.PI / 180);
      if (filterName === 'magic') ctx.filter = `contrast(${(1.32 * cMul).toFixed(2)}) brightness(${(1.08 * bMul).toFixed(2)}) saturate(1.18)`;
      else if (filterName === 'bw') ctx.filter = `grayscale(1) contrast(${(2.1 * cMul).toFixed(2)}) brightness(${(1.12 * bMul).toFixed(2)})`;
      else if (filterName === 'gray') ctx.filter = `grayscale(1) contrast(${(1.22 * cMul).toFixed(2)}) brightness(${(1.06 * bMul).toFixed(2)})`;
      else if (filterName === 'bright') ctx.filter = `brightness(${(1.22 * bMul).toFixed(2)}) contrast(${(1.12 * cMul).toFixed(2)})`;
      else ctx.filter = `brightness(${bMul.toFixed(2)}) contrast(${cMul.toFixed(2)})`;
      ctx.drawImage(im, -sw / 2, -sh / 2, sw, sh);
      ctx.restore();

      // Extra hard threshold cleanup for classic crisp CamScanner B&W document look
      if (filterName === 'bw') {
        try {
          const imgd = ctx.getImageData(0, 0, c.width, c.height);
          const d = imgd.data;
          for (let i = 0; i < d.length; i += 4) {
            const lum = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
            const v = lum > 168 ? 255 : lum < 92 ? 0 : Math.round((lum - 92) * 3.35);
            d[i] = d[i + 1] = d[i + 2] = Math.min(255, Math.max(0, v));
          }
          ctx.putImageData(imgd, 0, 0);
        } catch (e) {}
      }
      resolve(c.toDataURL('image/jpeg', 0.88));
    };
    im.onerror = () => resolve(src);
    im.src = src;
  });
}

async function addScanFiles(input) {
  const files = Array.from(input.files || []);
  input.value = '';
  if (!files.length) return;
  const addedIds = [];
  for (const f of files) {
    const raw = await new Promise(res => {
      const rd = new FileReader();
      rd.onload = () => res(rd.result);
      rd.onerror = () => res(null);
      rd.readAsDataURL(f);
    });
    if (!raw) continue;
    const id = 'sc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    const processed = await _applyScanFilterToDataUrl(raw, _scanGlobalFilter, 0, _scanBright, _scanContrast);
    _scanPages.push({
      id,
      raw,
      dataUrl: processed,
      filter: _scanGlobalFilter,
      rot: 0,
      bright: _scanBright,
      contrast: _scanContrast
    });
    addedIds.push(id);
  }
  renderScannerApp();
  // When scanning 1 photo (Camera), open Crop + Brightness + Contrast editor immediately!
  if (addedIds.length === 1 && typeof editExistingDataUrl === 'function') {
    cropScanPage(addedIds[0]);
  }
}

async function setScanFilterAll(filterName) {
  _scanGlobalFilter = filterName || 'magic';
  if (!_scanPages.length) { renderScannerApp(); return; }
  for (const pg of _scanPages) {
    pg.filter = _scanGlobalFilter;
    pg.bright = _scanBright;
    pg.contrast = _scanContrast;
    pg.dataUrl = await _applyScanFilterToDataUrl(pg.raw, pg.filter, pg.rot, pg.bright, pg.contrast);
  }
  renderScannerApp();
}

let _scanAdjTimer = null;
function onScanAdjustInput() {
  _scanBright = parseInt($('scanBrightSlider').value, 10) || 100;
  _scanContrast = parseInt($('scanContrastSlider').value, 10) || 100;
  if ($('scanBrightVal')) $('scanBrightVal').textContent = _scanBright + '%';
  if ($('scanContrastVal')) $('scanContrastVal').textContent = _scanContrast + '%';
  clearTimeout(_scanAdjTimer);
  _scanAdjTimer = setTimeout(async () => {
    for (const pg of _scanPages) {
      pg.bright = _scanBright;
      pg.contrast = _scanContrast;
      pg.dataUrl = await _applyScanFilterToDataUrl(pg.raw, pg.filter, pg.rot, pg.bright, pg.contrast);
    }
    renderScannerApp();
  }, 160);
}

async function resetScanAdjust() {
  _scanBright = 100;
  _scanContrast = 100;
  if ($('scanBrightSlider')) $('scanBrightSlider').value = '100';
  if ($('scanContrastSlider')) $('scanContrastSlider').value = '100';
  for (const pg of _scanPages) {
    pg.bright = 100;
    pg.contrast = 100;
    pg.dataUrl = await _applyScanFilterToDataUrl(pg.raw, pg.filter, pg.rot, 100, 100);
  }
  renderScannerApp();
}

async function rotateScanPage(id, delta) {
  const pg = _scanPages.find(x => x.id === id);
  if (!pg) return;
  pg.rot = ((pg.rot || 0) + (delta || 90)) % 360;
  pg.dataUrl = await _applyScanFilterToDataUrl(pg.raw, pg.filter, pg.rot, pg.bright, pg.contrast);
  renderScannerApp();
}

function cropScanPage(id) {
  const pg = _scanPages.find(x => x.id === id);
  if (!pg) return;
  // Open our full Crop + Rotate + Brightness + Contrast editor (#photoEditorModal)!
  if (typeof editExistingDataUrl === 'function') {
    editExistingDataUrl(pg.raw, async edited => {
      pg.raw = edited;
      pg.rot = 0;
      pg.filter = 'custom';
      pg.bright = 100;
      pg.contrast = 100;
      pg.dataUrl = edited;
      renderScannerApp();
      toast('Crop, Brightness & Contrast saved! Ab PDF Save karein.');
    });
  } else {
    toast('Photo editor unavailable', true);
  }
}

function moveScanPage(id, dir) {
  const i = _scanPages.findIndex(x => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= _scanPages.length) return;
  const tmp = _scanPages[i];
  _scanPages[i] = _scanPages[j];
  _scanPages[j] = tmp;
  renderScannerApp();
}

function deleteScanPage(id) {
  _scanPages = _scanPages.filter(x => x.id !== id);
  renderScannerApp();
}

function clearAllScanPages() {
  if (!_scanPages.length) return;
  if (!confirm('Saare current scan pages clear karein?')) return;
  _scanPages = [];
  renderScannerApp();
}

async function _buildScannedPdf(shouldShare, saveToCloud) {
  if (!_scanPages.length) { toast('Pehle Camera ya Gallery se page scan karein!', true); return; }
  const title = ($('scanPdfTitle').value || '').trim() || `Scan_${localToday()}`;
  const pageSize = $('scanPageSize').value || 'a4';
  const marginMode = $('scanMargin').value || 'small';
  const orientPref = $('scanOrient').value || 'auto';
  const qualMode = $('scanQuality').value || 'hd';
  const watermark = ($('scanWatermark').value || '').trim();

  toast('Building Multi-Page PDF...');
  const loadScript = (src, chk) => chk() ? Promise.resolve(true) : new Promise(res => {
    const s = document.createElement('script'); s.src = src; s.onload = () => res(chk()); s.onerror = () => res(false); document.head.appendChild(s);
  });
  const ok = await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', () => !!(window.jspdf && window.jspdf.jsPDF));
  if (!ok) { toast('PDF library failed (check internet)', true); return; }

  const { jsPDF } = window.jspdf;
  const qVal = qualMode === 'small' ? 0.56 : qualMode === 'med' ? 0.74 : 0.90;
  const maxD = qualMode === 'small' ? 1100 : qualMode === 'med' ? 1450 : 1900;
  let pdf = null;

  for (let i = 0; i < _scanPages.length; i++) {
    const pg = _scanPages[i];
    const sz = await _loadImgSize(pg.dataUrl);
    const isLand = orientPref === 'l' || (orientPref === 'auto' && sz.w > sz.h * 1.15);
    const orient = isLand ? 'l' : 'p';

    // Re-encode with user-selected quality/compression
    const c = document.createElement('canvas');
    const sc = Math.min(1, maxD / Math.max(sz.w, sz.h));
    c.width = Math.max(1, Math.round(sz.w * sc));
    c.height = Math.max(1, Math.round(sz.h * sc));
    if (sz.img) c.getContext('2d').drawImage(sz.img, 0, 0, c.width, c.height);
    const jpgUrl = c.toDataURL('image/jpeg', qVal);

    const fmt = pageSize === 'letter' ? 'letter' : pageSize === 'fit' ? [c.width * 0.264583, c.height * 0.264583] : 'a4';
    if (!pdf) pdf = new jsPDF({ orientation: orient, unit: 'mm', format: fmt });
    else pdf.addPage(fmt, orient);

    const pw = pdf.internal.pageSize.getWidth();
    const ph = pdf.internal.pageSize.getHeight();
    const pad = marginMode === 'none' ? 0 : marginMode === 'border' ? 10 : 5;

    if (marginMode === 'border') {
      pdf.setDrawColor(15, 23, 42); pdf.setLineWidth(0.6);
      pdf.rect(6, 6, pw - 12, ph - 12);
    }

    const availW = pw - pad * 2;
    const availH = ph - pad * 2;
    const r = Math.min(availW / c.width, availH / c.height);
    const dw = c.width * r, dh = c.height * r;
    const dx = pad + (availW - dw) / 2;
    const dy = pad + (availH - dh) / 2;
    pdf.addImage(jpgUrl, 'JPEG', dx, dy, dw, dh);

    if (watermark) {
      pdf.saveGraphicsState && pdf.saveGraphicsState();
      pdf.setTextColor(180, 180, 180);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(34);
      pdf.text(watermark.toUpperCase(), pw / 2, ph / 2, { align: 'center', angle: 35 });
      pdf.restoreGraphicsState && pdf.restoreGraphicsState();
    }
  }

  const fname = `${title}.pdf`.replace(/[^a-z0-9_.-]+/gi, '_');
  if (saveToCloud) {
    const thumb = await _compressForInlineFallback(_scanPages[0].dataUrl, 360, 0.65);
    const hist = getScanHistory();
    saveScanHistoryBg([{
      id: 'sh-' + Date.now(), title, pages: _scanPages.length,
      date: localToday(), filter: _scanGlobalFilter, thumb
    }].concat(hist).slice(0, 40));
    renderScanHistory();
  }
  await shareOrDownloadPdf(pdf, fname, !!shouldShare, title);
}

function downloadScannedPdf(shouldShare) {
  _buildScannedPdf(!!shouldShare, true);
}

function renderScanHistory() {
  const box = $('scanHistoryGrid');
  if (!box) return;
  const list = getScanHistory();
  if (!list.length) {
    box.innerHTML = `<div style="grid-column:1/-1;font-size:12px;color:var(--mut);font-weight:700;text-align:center;padding:12px;">No saved scan records yet</div>`;
    return;
  }
  box.innerHTML = list.map(h => `
    <div class="room-card" style="padding:10px;display:flex;align-items:center;gap:10px;">
      ${h.thumb ? `<img src="${esc(h.thumb)}" onclick="zoomImage(this.src,'${esc(h.title)}')" style="width:46px;height:58px;object-fit:cover;border-radius:8px;border:1px solid var(--line);cursor:pointer;flex-shrink:0;" alt="Scan">` : ''}
      <div style="min-width:0;flex:1;">
        <div style="font-size:13px;font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(h.title)}</div>
        <div style="font-size:11px;color:var(--mut);font-weight:700;">${h.pages} page${h.pages === 1 ? '' : 's'} · ${dmy(h.date)} · ${esc(String(h.filter || '').toUpperCase())}</div>
      </div>
      <button type="button" onclick="deleteScanHistory('${esc(h.id)}')" class="btn red sm"><i class="fa-solid fa-trash"></i></button>
    </div>`).join('');
}

function deleteScanHistory(id) {
  if (!confirm('History se remove karein?')) return;
  saveScanHistoryBg(getScanHistory().filter(x => x.id !== id));
  renderScanHistory();
}
