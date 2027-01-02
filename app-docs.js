    /* ── SECOND APP: FAMILY DOCUMENTS & HOME APPLIANCES BILLS VAULT ────── */
    const DEFAULT_DOC_TYPES = [
      'Aadhaar Card', 'PAN Card', 'Passport', 'Driving Licence', 'Voter ID Card',
      'Birth Certificate', 'Ration Card', 'ABHA / Health Card', '10th Marksheet',
      '12th Marksheet', 'Graduation / Degree', 'Marriage Certificate',
      'Bank Passbook / Cheque', 'Insurance Policy', 'Property / Registry',
      'Vehicle RC', 'PUC / Pollution'
    ];
    const DEFAULT_APP_TYPES = [
      'AC (Air Conditioner)', 'Refrigerator / Fridge', 'Washing Machine', 'LED TV',
      'RO / Water Purifier', 'Geyser', 'Cooler', 'Ceiling Fan',
      'Inverter / Battery', 'Microwave / Oven', 'Mixer / Grinder',
      'Laptop / Mobile', 'CCTV Camera', 'Water Motor / Pump', 'Other Appliance'
    ];

    function getFamilyDocsData() {
      const fd = (STATE.settings && STATE.settings.extra && STATE.settings.extra.familyDocs) || {};
      return {
        members: Array.isArray(fd.members) ? fd.members : [],
        docs: Array.isArray(fd.docs) ? fd.docs : [],
        appliances: Array.isArray(fd.appliances) ? fd.appliances : [],
        customDocTypes: Array.isArray(fd.customDocTypes) ? fd.customDocTypes : [],
        customAppTypes: Array.isArray(fd.customAppTypes) ? fd.customAppTypes : []
      };
    }
    /* ── BACKGROUND SAVE QUEUE + SUPABASE STORAGE (ZERO TIMEOUT!) ─────── */
    let _bgSyncPending = 0;
    let _bgSyncRunning = false;
    let _bgSyncFailed = false;
    let _vaultStorageOk = null; // null = untried, true = bucket ready, false = fallback compress

    function updateBgSyncPill(msg, color) {
      const el = $('bgSyncPill');
      if (!el) return;
      if (!msg) { el.classList.add('hidden'); return; }
      el.classList.remove('hidden');
      el.style.background = color || '#0F172A';
      el.innerHTML = msg;
    }

    function _dataUrlToBlob(dataUrl) {
      const parts = String(dataUrl).split(',');
      const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
      const bin = atob(parts[1]);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    }

    function _compressForInlineFallback(dataUrl, maxDim, quality) {
      return new Promise(resolve => {
        if (!dataUrl || !/^data:image\//i.test(dataUrl) || dataUrl.length < 180000) { resolve(dataUrl); return; }
        const im = new Image();
        im.onload = () => {
          const sw = im.naturalWidth || im.width, sh = im.naturalHeight || im.height;
          const sc = Math.min(1, maxDim / Math.max(sw, sh));
          const c = document.createElement('canvas');
          c.width = Math.round(sw * sc); c.height = Math.round(sh * sc);
          c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
          const out = c.toDataURL('image/jpeg', quality);
          resolve(out.length < dataUrl.length ? out : dataUrl);
        };
        im.onerror = () => resolve(dataUrl);
        im.src = dataUrl;
      });
    }

    async function _uploadToVaultStorage(dataUrl, prefix) {
      if (!dataUrl || !/^data:image\//i.test(dataUrl)) return dataUrl;
      if (!SUPABASE_URL || !SUPABASE_ANON || STATE.offline || STATE.nomig) return dataUrl;
      if (_vaultStorageOk === false) return _compressForInlineFallback(dataUrl, 1280, 0.72);
      try {
        const blob = _dataUrlToBlob(dataUrl);
        const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
        const path = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
        const headers = SUPABASE_ANON.split('.').length === 3
          ? { apikey: SUPABASE_ANON, Authorization: 'Bearer ' + SUPABASE_ANON, 'Content-Type': blob.type, 'x-upsert': 'true' }
          : { apikey: SUPABASE_ANON, 'Content-Type': blob.type, 'x-upsert': 'true' };
        const res = await fetch(`${SUPABASE_URL}/storage/v1/object/vault-photos/${path}`, {
          method: 'POST', headers, body: blob
        });
        if (res.ok) {
          _vaultStorageOk = true;
          return `${SUPABASE_URL}/storage/v1/object/public/vault-photos/${path}`;
        }
        // Bucket not created yet (400/404) -> remember & fallback to fast inline compression
        if (res.status === 400 || res.status === 404) _vaultStorageOk = false;
      } catch (e) {}
      return _compressForInlineFallback(dataUrl, 1280, 0.72);
    }

    async function _optimizeFamilyDocsAssets(fd) {
      const members = [];
      for (const m of (fd.members || [])) {
        const nm = Object.assign({}, m);
        if (nm.photo && /^data:image\//i.test(nm.photo)) nm.photo = await _uploadToVaultStorage(nm.photo, 'mem');
        if (nm.signature && /^data:image\//i.test(nm.signature) && nm.signature.length > 80000) nm.signature = await _uploadToVaultStorage(nm.signature, 'sig');
        members.push(nm);
      }
      const docs = [];
      for (const d of (fd.docs || [])) {
        const nd = Object.assign({}, d);
        if (nd.frontPhoto && /^data:image\//i.test(nd.frontPhoto)) nd.frontPhoto = await _uploadToVaultStorage(nd.frontPhoto, 'docf');
        if (nd.backPhoto && /^data:image\//i.test(nd.backPhoto)) nd.backPhoto = await _uploadToVaultStorage(nd.backPhoto, 'docb');
        docs.push(nd);
      }
      const appliances = [];
      for (const a of (fd.appliances || [])) {
        const na = Object.assign({}, a);
        if (na.photo && /^data:image\//i.test(na.photo)) na.photo = await _uploadToVaultStorage(na.photo, 'app');
        appliances.push(na);
      }
      return {
        members, docs, appliances,
        customDocTypes: fd.customDocTypes || [],
        customAppTypes: fd.customAppTypes || []
      };
    }

    async function _runBgDocsSync() {
      if (_bgSyncRunning) return;
      _bgSyncRunning = true;
      _bgSyncFailed = false;
      while (_bgSyncPending > 0) {
        updateBgSyncPill(`<i class="fa-solid fa-cloud-arrow-up fa-bounce"></i> Saving in background (${_bgSyncPending})...`, '#007AFF');
        const currentPending = _bgSyncPending;
        try {
          const curFd = getFamilyDocsData();
          const optimized = await _optimizeFamilyDocsAssets(curFd);
          const curOkc = getOkCreditData();
          const optOkc = await _optimizeOkCreditAssets(curOkc);
          const curStf = getStaffData();
          const optStf = await _optimizeStaffAssets(curStf);
          const extra = Object.assign({}, STATE.settings.extra || {}, { familyDocs: optimized, okCredit: optOkc, staffApp: optStf });
          const next = Object.assign({}, STATE.settings, { extra });
          STATE.settings = next;
          saveOfflineSnapshot();
          if (!STATE.nomig && !STATE.offline) {
            await rpc('rent_settings_save', { p_row: next });
          }
          _bgSyncPending = Math.max(0, _bgSyncPending - currentPending);
        } catch (e) {
          _bgSyncFailed = true;
          _bgSyncRunning = false;
          const isTimeout = /timeout|canceling statement/i.test(String(e && e.message || ''));
          updateBgSyncPill(
            isTimeout
              ? `<i class="fa-solid fa-triangle-exclamation"></i> Timeout — Tap to Retry (Run VAULT_STORAGE_SETUP.sql)`
              : `<i class="fa-solid fa-triangle-exclamation"></i> Sync failed — Tap to Retry`,
            '#DC2626'
          );
          toast(isTimeout ? 'Large photos! Run sql/VAULT_STORAGE_SETUP.sql for instant full-quality upload.' : ('Background save failed: ' + (e.message || 'Error')), true);
          return;
        }
      }
      _bgSyncRunning = false;
      updateBgSyncPill(`<i class="fa-solid fa-circle-check"></i> All saved to cloud!`, '#16A34A');
      setTimeout(() => { if (!_bgSyncRunning && !_bgSyncFailed) updateBgSyncPill(''); }, 2600);
    }

    function retryBgDocsSync() {
      if (_bgSyncRunning) return;
      if (_bgSyncPending <= 0) _bgSyncPending = 1;
      _runBgDocsSync();
    }

    // Immediate local save + non-blocking background Supabase upload!
    function saveFamilyDocsDataBg(nextFd) {
      const prev = getFamilyDocsData();
      const merged = {
        members: nextFd.members != null ? nextFd.members : prev.members,
        docs: nextFd.docs != null ? nextFd.docs : prev.docs,
        appliances: nextFd.appliances != null ? nextFd.appliances : prev.appliances,
        customDocTypes: nextFd.customDocTypes != null ? nextFd.customDocTypes : prev.customDocTypes,
        customAppTypes: nextFd.customAppTypes != null ? nextFd.customAppTypes : prev.customAppTypes
      };
      const extra = Object.assign({}, STATE.settings.extra || {}, { familyDocs: merged });
      STATE.settings = Object.assign({}, STATE.settings, { extra });
      saveOfflineSnapshot();
      _bgSyncPending++;
      _runBgDocsSync();
    }

    async function saveFamilyDocsData(nextFd) {
      saveFamilyDocsDataBg(nextFd);
    }
    function populateDocTypeSelect(selectedVal) {
      const fd = getFamilyDocsData();
      const all = Array.from(new Set(DEFAULT_DOC_TYPES.concat(fd.customDocTypes)));
      const sel = $('fdName');
      if (!sel) return;
      sel.innerHTML = all.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('') + `<option value="Other">Other (Custom)</option>`;
      if (selectedVal && all.includes(selectedVal)) {
        sel.value = selectedVal;
        $('fdCustomWrap').classList.add('hidden');
        $('fdCustomName').value = '';
      } else if (selectedVal) {
        sel.value = 'Other';
        $('fdCustomWrap').classList.remove('hidden');
        $('fdCustomName').value = selectedVal;
      } else {
        sel.value = 'Aadhaar Card';
        $('fdCustomWrap').classList.add('hidden');
        $('fdCustomName').value = '';
      }
    }
    async function addCustomDocType() {
      const val = (prompt('Naya Document Type likhein (e.g. Gas Connection, E-Shram Card, Domicile):') || '').trim();
      if (!val) return;
      const fd = getFamilyDocsData();
      const exists = DEFAULT_DOC_TYPES.concat(fd.customDocTypes).some(x => x.toLowerCase() === val.toLowerCase());
      if (!exists) {
        const nextTypes = fd.customDocTypes.concat([val]);
        await saveFamilyDocsData({ customDocTypes: nextTypes });
        toast(`Document Type "${val}" added!`);
      }
      populateDocTypeSelect(val);
    }
    function populateAppTypeSelect(selectedVal) {
      const fd = getFamilyDocsData();
      const all = Array.from(new Set(DEFAULT_APP_TYPES.concat(fd.customAppTypes)));
      const sel = $('abName');
      if (!sel) return;
      sel.innerHTML = all.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
      if (selectedVal && all.includes(selectedVal)) sel.value = selectedVal;
      else sel.value = all[0];
    }
    async function addCustomAppType() {
      const val = (prompt('Nayi Appliance Category likhein (e.g. Chimney, Solar Panel, Induction):') || '').trim();
      if (!val) return;
      const fd = getFamilyDocsData();
      const exists = DEFAULT_APP_TYPES.concat(fd.customAppTypes).some(x => x.toLowerCase() === val.toLowerCase());
      if (!exists) {
        const nextTypes = fd.customAppTypes.concat([val]);
        await saveFamilyDocsData({ customAppTypes: nextTypes });
        toast(`Category "${val}" added!`);
      }
      populateAppTypeSelect(val);
    }

    /* ── PHOTO PREVIEW & EDITOR (CROP + ROTATE + BRIGHTNESS + CONTRAST) ── */
    let _peImg = null, _peRotation = 0, _peCallback = null;
    function editExistingDataUrl(dataUrl, cb) {
      if (!dataUrl) return;
      const img = new Image();
      img.onload = () => {
        _peImg = img;
        _peRotation = 0;
        _peCallback = cb;
        $('peBright').value = 100;
        $('peContrast').value = 100;
        $('peCropTop').value = 0;
        $('peCropBottom').value = 0;
        $('peCropLeft').value = 0;
        $('peCropRight').value = 0;
        $('photoEditorModal').classList.remove('hidden');
        renderPhotoEditorPreview();
      };
      img.src = dataUrl;
    }
    function pickDocImg(input, cb) {
      const f = input.files && input.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => editExistingDataUrl(rd.result, cb);
      rd.readAsDataURL(f);
      input.value = '';
    }
    function applyPhotoPreset(bright, contrast) {
      $('peBright').value = bright;
      $('peContrast').value = contrast;
      renderPhotoEditorPreview();
    }
    function rotatePhotoEditor(deg) {
      _peRotation = (_peRotation + deg) % 360;
      renderPhotoEditorPreview();
    }
    function resetPhotoCrop() {
      $('peCropTop').value = 0; $('peCropBottom').value = 0;
      $('peCropLeft').value = 0; $('peCropRight').value = 0;
      renderPhotoEditorPreview();
    }
    function resetPhotoEditor() {
      _peRotation = 0;
      $('peBright').value = 100; $('peContrast').value = 100;
      resetPhotoCrop();
    }
    let _peBox = { ox: 0, oy: 0, iw: 1, ih: 1 };
    function _getRotatedSourceCanvas(isPreview) {
      const sw = _peImg.naturalWidth || _peImg.width;
      const sh = _peImg.naturalHeight || _peImg.height;
      // Preview uses max 1200px for smooth 60fps mobile touch; final upload keeps 100% ORIGINAL pixel resolution!
      const sc = isPreview ? Math.min(1, 1200 / Math.max(sw, sh)) : 1;
      const dw = Math.round(sw * sc), dh = Math.round(sh * sc);
      const swap = (_peRotation === 90 || _peRotation === 270);
      const c = document.createElement('canvas');
      c.width = swap ? dh : dw;
      c.height = swap ? dw : dh;
      const ctx = c.getContext('2d');
      ctx.filter = `brightness(${$('peBright').value}%) contrast(${$('peContrast').value}%)`;
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(_peRotation * Math.PI / 180);
      ctx.drawImage(_peImg, -dw / 2, -dh / 2, dw, dh);
      return c;
    }
    function renderPhotoEditorPreview() {
      if (!_peImg) return;
      const br = parseInt($('peBright').value, 10) || 100;
      const ct = parseInt($('peContrast').value, 10) || 100;
      const top = parseInt($('peCropTop').value, 10) || 0;
      const bot = parseInt($('peCropBottom').value, 10) || 0;
      const lft = parseInt($('peCropLeft').value, 10) || 0;
      const rgt = parseInt($('peCropRight').value, 10) || 0;
      $('peBrightVal').textContent = br + '%';
      $('peContrastVal').textContent = ct + '%';
      $('peCropTopVal').textContent = top + '%';
      $('peCropBottomVal').textContent = bot + '%';
      $('peCropLeftVal').textContent = lft + '%';
      $('peCropRightVal').textContent = rgt + '%';

      const src = _getRotatedSourceCanvas(true);
      // Add generous touch padding around ALL 4 edges so top & bottom handles are easy to grab on mobile!
      const pad = Math.max(36, Math.round(Math.max(src.width, src.height) * 0.085));
      const canvas = $('peCanvas');
      canvas.width = src.width + pad * 2;
      canvas.height = src.height + pad * 2;
      _peBox = { ox: pad, oy: pad, iw: src.width, ih: src.height };

      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(src, pad, pad);

      // Visual crop overlay relative to image box (ox, oy, iw, ih)
      const cx = Math.round(pad + src.width * (lft / 100));
      const cy = Math.round(pad + src.height * (top / 100));
      const cw = Math.max(10, Math.round(src.width * (1 - (lft + rgt) / 100)));
      const ch = Math.max(10, Math.round(src.height * (1 - (top + bot) / 100)));

      if (top > 0 || bot > 0 || lft > 0 || rgt > 0) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
        ctx.fillRect(pad, pad, src.width, cy - pad);
        ctx.fillRect(pad, cy + ch, src.width, (pad + src.height) - (cy + ch));
        ctx.fillRect(pad, cy, cx - pad, ch);
        ctx.fillRect(cx + cw, cy, (pad + src.width) - (cx + cw), ch);
      }
      // Subtle rule-of-thirds grid
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = Math.max(1, Math.round(src.width * 0.002));
      ctx.beginPath();
      ctx.moveTo(cx + cw / 3, cy); ctx.lineTo(cx + cw / 3, cy + ch);
      ctx.moveTo(cx + (cw * 2) / 3, cy); ctx.lineTo(cx + (cw * 2) / 3, cy + ch);
      ctx.moveTo(cx, cy + ch / 3); ctx.lineTo(cx + cw, cy + ch / 3);
      ctx.moveTo(cx, cy + (ch * 2) / 3); ctx.lineTo(cx + cw, cy + (ch * 2) / 3);
      ctx.stroke();

      // Main crop border
      const bw = Math.max(3, Math.round(Math.max(src.width, src.height) * 0.005));
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = bw;
      ctx.strokeRect(cx, cy, cw, ch);

      // Extra-clear mobile thumb handles (4 corners + 4 side pill bars)
      const hr = Math.max(14, Math.round(Math.min(src.width, src.height) * 0.032));
      const corners = [[cx, cy], [cx + cw, cy], [cx, cy + ch], [cx + cw, cy + ch]];
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = Math.max(3, Math.round(bw * 0.9));
      for (const [hx, hy] of corners) {
        ctx.beginPath();
        ctx.arc(hx, hy, hr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      const edgePill = Math.max(28, Math.round(hr * 2.5));
      const edgeThk = Math.max(9, Math.round(hr * 0.72));
      ctx.fillStyle = '#38BDF8';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2, Math.round(bw * 0.5));
      // Top & Bottom grab bars
      ctx.fillRect(cx + cw / 2 - edgePill / 2, cy - edgeThk / 2, edgePill, edgeThk);
      ctx.strokeRect(cx + cw / 2 - edgePill / 2, cy - edgeThk / 2, edgePill, edgeThk);
      ctx.fillRect(cx + cw / 2 - edgePill / 2, cy + ch - edgeThk / 2, edgePill, edgeThk);
      ctx.strokeRect(cx + cw / 2 - edgePill / 2, cy + ch - edgeThk / 2, edgePill, edgeThk);
      // Left & Right grab bars
      ctx.fillRect(cx - edgeThk / 2, cy + ch / 2 - edgePill / 2, edgeThk, edgePill);
      ctx.strokeRect(cx - edgeThk / 2, cy + ch / 2 - edgePill / 2, edgeThk, edgePill);
      ctx.fillRect(cx + cw - edgeThk / 2, cy + ch / 2 - edgePill / 2, edgeThk, edgePill);
      ctx.strokeRect(cx + cw - edgeThk / 2, cy + ch / 2 - edgePill / 2, edgeThk, edgePill);
    }

    function clampCropSliders(changed) {
      const minSpan = 10;
      let t = parseInt($('peCropTop').value, 10) || 0;
      let b = parseInt($('peCropBottom').value, 10) || 0;
      let l = parseInt($('peCropLeft').value, 10) || 0;
      let r = parseInt($('peCropRight').value, 10) || 0;
      if (t + b > 100 - minSpan) {
        if (changed === 't') t = 100 - minSpan - b;
        else b = 100 - minSpan - t;
      }
      if (l + r > 100 - minSpan) {
        if (changed === 'l') l = 100 - minSpan - r;
        else r = 100 - minSpan - l;
      }
      $('peCropTop').value = Math.max(0, t);
      $('peCropBottom').value = Math.max(0, b);
      $('peCropLeft').value = Math.max(0, l);
      $('peCropRight').value = Math.max(0, r);
    }

    /* ── TOUCH & MOUSE DRAG CROP HANDLES ON #peCanvas ──────────────────── */
    let _peDrag = null;
    function _peCanvasPt(e) {
      const c = $('peCanvas');
      const rect = c.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * c.width,
        y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * c.height,
        ox: _peBox.ox, oy: _peBox.oy, iw: _peBox.iw, ih: _peBox.ih
      };
    }
    function _peHitMode(pt) {
      const top = (parseInt($('peCropTop').value, 10) || 0) / 100;
      const bot = (parseInt($('peCropBottom').value, 10) || 0) / 100;
      const lft = (parseInt($('peCropLeft').value, 10) || 0) / 100;
      const rgt = (parseInt($('peCropRight').value, 10) || 0) / 100;
      const x1 = pt.ox + lft * pt.iw, x2 = pt.ox + (1 - rgt) * pt.iw;
      const y1 = pt.oy + top * pt.ih, y2 = pt.oy + (1 - bot) * pt.ih;
      // Generous hit-zone including the outer padding margin so top/bottom touch always registers!
      const hit = Math.max(52, Math.min(pt.iw, pt.ih) * 0.12);
      const nearL = Math.abs(pt.x - x1) <= hit;
      const nearR = Math.abs(pt.x - x2) <= hit;
      const nearT = Math.abs(pt.y - y1) <= hit;
      const nearB = Math.abs(pt.y - y2) <= hit;
      if (nearT && nearL) return 'tl';
      if (nearT && nearR) return 'tr';
      if (nearB && nearL) return 'bl';
      if (nearB && nearR) return 'br';
      if (nearT && pt.x >= x1 - hit && pt.x <= x2 + hit) return 't';
      if (nearB && pt.x >= x1 - hit && pt.x <= x2 + hit) return 'b';
      if (nearL && pt.y >= y1 - hit && pt.y <= y2 + hit) return 'l';
      if (nearR && pt.y >= y1 - hit && pt.y <= y2 + hit) return 'r';
      if (pt.x > x1 && pt.x < x2 && pt.y > y1 && pt.y < y2) return 'move';
      return null;
    }
    (function bindPeTouchCrop() {
      const c = $('peCanvas');
      if (!c) return;
      c.addEventListener('pointerdown', e => {
        if (!_peImg) return;
        const pt = _peCanvasPt(e);
        const mode = _peHitMode(pt);
        if (!mode) return;
        e.preventDefault();
        try { c.setPointerCapture(e.pointerId); } catch (err) {}
        _peDrag = {
          mode,
          startX: pt.x, startY: pt.y,
          startTop: parseInt($('peCropTop').value, 10) || 0,
          startBot: parseInt($('peCropBottom').value, 10) || 0,
          startLft: parseInt($('peCropLeft').value, 10) || 0,
          startRgt: parseInt($('peCropRight').value, 10) || 0
        };
      }, { passive: false });
      c.addEventListener('pointermove', e => {
        if (!_peImg) return;
        const pt = _peCanvasPt(e);
        if (!_peDrag) {
          const m = _peHitMode(pt);
          const cur = { tl:'nwse-resize', br:'nwse-resize', tr:'nesw-resize', bl:'nesw-resize', t:'ns-resize', b:'ns-resize', l:'ew-resize', r:'ew-resize', move:'move' };
          c.style.cursor = cur[m] || 'crosshair';
          return;
        }
        e.preventDefault();
        const dxPct = ((pt.x - _peDrag.startX) / Math.max(1, pt.iw)) * 100;
        const dyPct = ((pt.y - _peDrag.startY) / Math.max(1, pt.ih)) * 100;
        const minSpan = 10;
        let t = _peDrag.startTop, b = _peDrag.startBot, l = _peDrag.startLft, r = _peDrag.startRgt;
        const m = _peDrag.mode;
        if (m === 'move') {
          const wPct = 100 - l - r;
          const hPct = 100 - t - b;
          l = Math.max(0, Math.min(100 - wPct, l + dxPct));
          r = 100 - wPct - l;
          t = Math.max(0, Math.min(100 - hPct, t + dyPct));
          b = 100 - hPct - t;
        } else {
          if (m.includes('t')) t = Math.max(0, Math.min(100 - minSpan - b, t + dyPct));
          if (m.includes('b')) b = Math.max(0, Math.min(100 - minSpan - t, b - dyPct));
          if (m.includes('l')) l = Math.max(0, Math.min(100 - minSpan - r, l + dxPct));
          if (m.includes('r')) r = Math.max(0, Math.min(100 - minSpan - l, r - dxPct));
        }
        $('peCropTop').value = Math.round(t);
        $('peCropBottom').value = Math.round(b);
        $('peCropLeft').value = Math.round(l);
        $('peCropRight').value = Math.round(r);
        renderPhotoEditorPreview();
      }, { passive: false });
      const endDrag = () => { _peDrag = null; };
      c.addEventListener('pointerup', endDrag);
      c.addEventListener('pointercancel', endDrag);
    })();
    function confirmPhotoUpload() {
      if (!_peImg || !_peCallback) { cancelPhotoEdit(); return; }
      const top = parseInt($('peCropTop').value, 10) || 0;
      const bot = parseInt($('peCropBottom').value, 10) || 0;
      const lft = parseInt($('peCropLeft').value, 10) || 0;
      const rgt = parseInt($('peCropRight').value, 10) || 0;
      // Full ORIGINAL pixel resolution (NO downscaling!) at 0.95 crisp quality!
      const src = _getRotatedSourceCanvas(false);
      const sx = Math.round(src.width * (lft / 100));
      const sy = Math.round(src.height * (top / 100));
      const sw = Math.max(20, Math.round(src.width * (1 - (lft + rgt) / 100)));
      const sh = Math.max(20, Math.round(src.height * (1 - (top + bot) / 100)));
      const out = document.createElement('canvas');
      out.width = sw;
      out.height = sh;
      out.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
      const dataUrl = out.toDataURL('image/jpeg', 0.95);
      const cb = _peCallback;
      _peImg = null; _peCallback = null;
      closeModal('photoEditorModal');
      cb(dataUrl);
      toast(`Original quality photo ready (${sw}×${sh} px)! Save karein.`);
    }
    function cancelPhotoEdit() {
      _peImg = null; _peCallback = null;
      closeModal('photoEditorModal');
    }
    function zoomImage(src, title) {
      if (!src) return;
      $('izTitle').textContent = title || 'DOCUMENT VIEW';
      $('izImg').src = src;
      const a = $('izDownload');
      a.href = src;
      a.download = String(title || 'document').replace(/[^a-z0-9]+/gi, '_') + '.jpg';
      $('imgZoomModal').classList.remove('hidden');
    }
    function copyDocNo(txt) {
      if (!txt) return;
      try { navigator.clipboard.writeText(txt); toast('Copied: ' + txt); }
      catch (e) { toast(txt); }
    }
    function switchDocsTab(tab) {
      STATE.docsTab = tab === 'appliances' ? 'appliances' : 'family';
      const isApp = STATE.docsTab === 'appliances';
      $('docsTabFamily').classList.toggle('active', !isApp);
      $('docsTabAppliances').classList.toggle('active', isApp);
      $('docsFamilyView').classList.toggle('hidden', isApp);
      $('docsAppliancesView').classList.toggle('hidden', !isApp);
      renderDocsApp();
    }
    function expiryBadgeHtml(iso, labelPrefix) {
      if (!iso) return '';
      const dl = daysUntilIso(iso);
      if (dl === null) return '';
      const pre = labelPrefix || 'Exp';
      if (dl < 0) return `<span class="badge b-over">${pre}: Expired (${esc(dmy(iso))})</span>`;
      if (dl <= 30) return `<span class="badge b-due">${pre}: ${dl}d left (${esc(dmy(iso))})</span>`;
      return `<span class="badge b-paid">${pre}: ${esc(dmy(iso))}</span>`;
    }
    function renderDocsApp() {
      const fd = getFamilyDocsData();
      const sub = $('docsHdrSub');
      if (sub) sub.textContent = `${fd.members.length} Members · ${fd.docs.length} Docs · ${fd.appliances.length} Appliance Bills`;

      // Expiry alert strip inside Docs app
      const expDocs = fd.docs.filter(d => { const dl = daysUntilIso(d.expiryDate); return dl !== null && dl <= 30; });
      const expApps = fd.appliances.filter(a => { const dl = daysUntilIso(a.warrantyDate); return dl !== null && dl <= 30; });
      const alBox = $('docsExpiryAlert');
      if (expDocs.length || expApps.length) {
        alBox.className = 'alert-strip';
        alBox.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;">
          <strong><i class="fa-solid fa-triangle-exclamation" style="color:var(--amber);"></i> Expiry Alerts:</strong>
          ${expDocs.length ? `<span class="apill red">${expDocs.length} Document(s) expiring / expired</span>` : ''}
          ${expApps.length ? `<span class="apill amb">${expApps.length} Warranty expiring / expired</span>` : ''}
        </div>`;
      } else {
        alBox.className = 'hidden'; alBox.innerHTML = '';
      }

      if (STATE.docsTab === 'appliances') renderApplianceBills();
      else renderFamilyDocsSection();
    }

    /* ── FAMILY MEMBERS & DOCUMENTS ────────────────────────────────────── */
    function renderFamilyDocsSection() {
      const fd = getFamilyDocsData();
      const q = ($('docsSearch').value || '').trim().toLowerCase();
      const listWrap = $('famMembersListWrap');
      const detWrap = $('famMemberDetailWrap');

      if (!STATE.activeFamMemberId) {
        listWrap.classList.remove('hidden');
        detWrap.classList.add('hidden');
        const members = fd.members.filter(m => !q || [m.name, m.email].join(' ').toLowerCase().includes(q) || fd.docs.some(d => d.memberId === m.id && [d.docName, d.docNo].join(' ').toLowerCase().includes(q)));
        $('famMembersGrid').innerHTML = members.map(m => {
          const cnt = fd.docs.filter(d => d.memberId === m.id).length;
          const initial = (m.name || 'M').trim().charAt(0).toUpperCase();
          return `<button type="button" onclick="openFamMemberAccount('${esc(m.id)}')" class="member-tile" style="border:1.5px solid var(--line);">
            <span class="member-cnt">${cnt} ${cnt === 1 ? 'doc' : 'docs'}</span>
            ${m.photo ? `<img src="${esc(m.photo)}" alt="${esc(m.name)}" class="member-avatar">` : `<div class="member-avatar">${esc(initial)}</div>`}
            <div style="font-size:13px;font-weight:900;color:var(--ink);line-height:1.2;">${esc(m.name)}</div>
            ${m.dob ? `<div style="font-size:10.5px;color:var(--mut);font-weight:700;">DOB: ${esc(dmy(m.dob))}</div>` : ''}
          </button>`;
        }).join('') + `<button type="button" onclick="openFamMemberModal()" class="member-tile" style="border-style:dashed;background:var(--bg2);">
          <div class="member-avatar" style="border-style:dashed;background:transparent;"><i class="fa-solid fa-plus"></i></div>
          <div style="font-size:12.5px;font-weight:800;color:var(--blue);">Add Member</div>
        </button>`;
        return;
      }

      const m = fd.members.find(x => x.id === STATE.activeFamMemberId);
      if (!m) { STATE.activeFamMemberId = null; renderFamilyDocsSection(); return; }
      listWrap.classList.add('hidden');
      detWrap.classList.remove('hidden');

      const initial = (m.name || 'M').trim().charAt(0).toUpperCase();
      $('famMemberHeaderCard').innerHTML = `
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
          <div style="display:flex;align-items:center;gap:12px;">
            ${m.photo ? `<img src="${esc(m.photo)}" onclick="zoomImage(this.src,'${esc(m.name)}')" alt="${esc(m.name)}" class="member-avatar" style="width:68px;height:68px;cursor:pointer;">` : `<div class="member-avatar" style="width:68px;height:68px;">${esc(initial)}</div>`}
            <div>
              <div style="font-size:17px;font-weight:900;">${esc(m.name)}</div>
              <div style="font-size:12px;color:var(--mut);font-weight:700;">
                ${m.dob ? `DOB: <b>${esc(dmy(m.dob))}</b>` : ''}${m.birthTime ? ` · Time: <b>${esc(m.birthTime)}</b>` : ''}
              </div>
              ${m.email ? `<div style="font-size:11.5px;color:var(--blue);font-weight:700;">${esc(m.email)}</div>` : ''}
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" onclick="STATE.activeFamMemberId=null;renderFamilyDocsSection()" class="btn sm">← All Members</button>
            <button type="button" onclick="openBulkDocsModal('cards', '${esc(m.id)}')" class="btn amb sm"><i class="fa-solid fa-id-card"></i> All Cards</button>
            <button type="button" onclick="openBulkDocsModal('a4', '${esc(m.id)}')" class="btn ind sm"><i class="fa-solid fa-file-lines"></i> A4 Doc</button>
            <button type="button" onclick="openBulkDocsModal('family_id', null)" class="btn grn sm"><i class="fa-solid fa-people-group"></i> Family ID</button>
            <button type="button" onclick="openFamMemberModal('${esc(m.id)}')" class="btn sm"><i class="fa-solid fa-pen"></i> Edit Member</button>
            <button type="button" onclick="openFamDocModal('${esc(m.id)}')" class="btn pri sm"><i class="fa-solid fa-plus"></i> Add Document</button>
          </div>
        </div>`;

      const docs = fd.docs.filter(d => d.memberId === m.id && (!q || [d.docName, d.docNo, d.notes].join(' ').toLowerCase().includes(q)));
      $('famDocsGrid').innerHTML = docs.map(d => {
        const isCardDoc = _isCardDocument(d);
        return `
        <div class="room-card">
          <div class="room-top">
            <span class="room-no" style="font-size:14px;"><i class="fa-solid fa-id-card" style="color:var(--blue);"></i> ${esc(d.docName)}</span>
            <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
              <span class="badge ${isCardDoc ? 'b-due' : 'b-part'}">${isCardDoc ? 'CARD' : 'A4'}</span>
              ${expiryBadgeHtml(d.expiryDate, 'Exp')}
            </div>
          </div>
          <div class="room-body">
            ${d.docNo ? `<div style="display:flex;align-items:center;justify-content:space-between;background:var(--bg2);padding:6px 10px;border-radius:10px;border:1px solid var(--line);">
              <span style="font-size:13px;font-weight:900;letter-spacing:.03em;">${esc(d.docNo)}</span>
              <button type="button" onclick="copyDocNo('${esc(d.docNo)}')" class="btn sm" style="padding:3px 8px;font-size:11px;"><i class="fa-regular fa-copy"></i> Copy</button>
            </div>` : ''}
            <div class="${(d.frontPhoto && d.backPhoto) ? 'g2' : ''}" style="display:grid;${(d.frontPhoto && d.backPhoto) ? '' : 'grid-template-columns:1fr;'}gap:8px;">
              ${d.frontPhoto ? `<div><div style="font-size:10px;font-weight:800;color:var(--mut);margin-bottom:2px;text-align:center;">FRONT ${isCardDoc ? '(LANDSCAPE CARD)' : '(PORTRAIT A4)'}</div><img src="${esc(d.frontPhoto)}" onclick="zoomImage(this.src,'${esc(m.name + ' - ' + d.docName + ' Front')}')" class="doc-thumb ${isCardDoc ? 'card-view' : 'a4-view'}" alt="Front"></div>` : ''}
              ${d.backPhoto ? `<div><div style="font-size:10px;font-weight:800;color:var(--mut);margin-bottom:2px;text-align:center;">BACK ${isCardDoc ? '(LANDSCAPE CARD)' : '(PORTRAIT A4)'}</div><img src="${esc(d.backPhoto)}" onclick="zoomImage(this.src,'${esc(m.name + ' - ' + d.docName + ' Back')}')" class="doc-thumb ${isCardDoc ? 'card-view' : 'a4-view'}" alt="Back"></div>` : ''}
            </div>
            ${d.notes ? `<div style="font-size:11.5px;color:var(--mut);">${esc(d.notes)}</div>` : ''}
          </div>
          <div class="room-acts">
            <button type="button" onclick="downloadFamDocPdf('${esc(d.id)}', false)" class="btn amb sm"><i class="fa-solid fa-file-pdf"></i> PDF</button>
            <button type="button" onclick="downloadFamDocPdf('${esc(d.id)}', true)" class="btn grn sm"><i class="fa-solid fa-share-nodes"></i> Share</button>
            <button type="button" onclick="openFamDocModal('${esc(m.id)}','${esc(d.id)}')" class="btn sm"><i class="fa-solid fa-pen"></i> Edit</button>
            ${d.frontPhoto ? `<a href="${esc(d.frontPhoto)}" download="${esc((m.name + '_' + d.docName + '_front').replace(/\s+/g,'_'))}.jpg" class="btn pri sm"><i class="fa-solid fa-download"></i> Front</a>` : ''}
            ${d.backPhoto ? `<a href="${esc(d.backPhoto)}" download="${esc((m.name + '_' + d.docName + '_back').replace(/\s+/g,'_'))}.jpg" class="btn sm"><i class="fa-solid fa-download"></i> Back</a>` : ''}
            <button type="button" onclick="deleteFamDocById('${esc(d.id)}')" class="btn red sm"><i class="fa-solid fa-trash"></i></button>
          </div>
        </div>`;
      }).join('') || `<div class="card" style="grid-column:1/-1;text-align:center;padding:28px;">
          <div style="font-weight:800;color:var(--mut);margin-bottom:10px;">Abhi koi document save nahi hua hai.</div>
          <button type="button" onclick="openFamDocModal('${esc(m.id)}')" class="btn pri"><i class="fa-solid fa-plus"></i> Add First Document</button>
        </div>`;
    }
    function _loadImgSize(src) {
      return new Promise(resolve => {
        const im = new Image();
        if (/^https?:/i.test(src)) im.crossOrigin = 'anonymous';
        im.onload = () => resolve({ w: im.naturalWidth || im.width || 100, h: im.naturalHeight || im.height || 100, img: im });
        im.onerror = () => resolve({ w: 100, h: 100, img: null });
        im.src = src;
      });
    }
    async function _toPdfDataUrl(src) {
      if (!src) return null;
      if (/^data:image\//i.test(src)) return src;
      const info = await _loadImgSize(src);
      if (!info.img) return null;
      const c = document.createElement('canvas');
      c.width = info.w; c.height = info.h;
      c.getContext('2d').drawImage(info.img, 0, 0);
      return c.toDataURL(/\.png(\?|$)/i.test(src) ? 'image/png' : 'image/jpeg', 0.94);
    }
    async function _drawPdfA4BorderAndHeader(pdf, docTitle, memberName, metaTxt, signatureDataUrl) {
      // Crisp double border around A4 page (210 x 297 mm)
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.8);
      pdf.rect(8, 8, 194, 281);
      pdf.setDrawColor(100, 116, 139);
      pdf.setLineWidth(0.25);
      pdf.rect(10.5, 10.5, 189, 276);

      // Clean Document Header: Document Name -> Member Name
      pdf.setFillColor(241, 245, 249);
      pdf.rect(11, 11, 188, metaTxt ? 26 : 21, 'F');

      pdf.setTextColor(15, 23, 42);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(16);
      pdf.text(String(docTitle || 'DOCUMENT').toUpperCase(), 105, 20, { align: 'center' });

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(12);
      pdf.setTextColor(0, 102, 204);
      pdf.text(String(memberName || '').toUpperCase(), 105, 27, { align: 'center' });

      if (metaTxt) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.5);
        pdf.setTextColor(71, 85, 105);
        pdf.text(metaTxt, 105, 33.5, { align: 'center' });
      }

      // Header bottom divider line
      const lineY = metaTxt ? 37 : 32;
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.45);
      pdf.line(11, lineY, 199, lineY);

      // Bottom-left: Today Date ONLY | Bottom-right: Digital Signature (NO software footer!)
      pdf.setTextColor(15, 23, 42);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(10);
      pdf.text(`Date: ${dmy(localToday())}`, 16, 279);

      if (signatureDataUrl) {
        const sigData = await _toPdfDataUrl(signatureDataUrl);
        if (sigData) {
          const sFmt = /^data:image\/png/i.test(sigData) ? 'PNG' : 'JPEG';
          const sSz = await _loadImgSize(sigData);
          const maxW = 48, maxH = 17;
          const sc = Math.min(maxW / sSz.w, maxH / sSz.h);
          const sw = sSz.w * sc, sh = sSz.h * sc;
          const sx = 194 - sw;
          const sy = 274 - sh;
          pdf.addImage(sigData, sFmt, sx, sy, sw, sh);
        }
      }
      pdf.setDrawColor(100, 116, 139);
      pdf.setLineWidth(0.25);
      pdf.line(146, 275, 194, 275);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.5);
      pdf.setTextColor(71, 85, 105);
      pdf.text('Signature', 170, 279.5, { align: 'center' });

      return lineY + 5;
    }
    async function _drawContainedPdfImage(pdf, dataUrl, boxX, boxY, boxW, boxH, label) {
      if (!dataUrl) return;
      const safeUrl = await _toPdfDataUrl(dataUrl);
      if (!safeUrl) return;
      const fmt = /^data:image\/png/i.test(safeUrl) ? 'PNG' : 'JPEG';
      const sz = await _loadImgSize(safeUrl);
      let topY = boxY;
      let availH = boxH;
      if (label) {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9.5);
        pdf.setTextColor(51, 65, 85);
        pdf.text(label, boxX + boxW / 2, topY + 3.5, { align: 'center' });
        topY += 6;
        availH -= 6;
      }
      const scale = Math.min(boxW / sz.w, availH / sz.h);
      const dw = sz.w * scale;
      const dh = sz.h * scale;
      const dx = boxX + (boxW - dw) / 2;
      const dy = topY + (availH - dh) / 2;

      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.35);
      pdf.rect(dx - 0.8, dy - 0.8, dw + 1.6, dh + 1.6);
      pdf.addImage(safeUrl, fmt, dx, dy, dw, dh);
    }
    async function shareOrDownloadPdf(pdf, fileName, shouldShare, shareTitle) {
      if (shouldShare) {
        try {
          const blob = pdf.output('blob');
          const file = new File([blob], fileName, { type: 'application/pdf' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
              title: shareTitle || fileName.replace(/\.pdf$/i, ''),
              text: shareTitle || fileName,
              files: [file]
            });
            return;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') return; // user closed share sheet
        }
        pdf.save(fileName);
        toast('Is browser par direct share supported nahi — PDF download ho gayi!', true);
        return;
      }
      pdf.save(fileName);
    }

    async function downloadFamDocPdf(docId, shouldShare) {
      const fd = getFamilyDocsData();
      const d = fd.docs.find(x => x.id === docId);
      if (!d) return;
      const m = fd.members.find(x => x.id === d.memberId);
      const memberName = m ? m.name : 'FAMILY MEMBER';
      if (!d.frontPhoto && !d.backPhoto) {
        toast('PDF ke liye kam se kam ek photo upload honi chahiye.', true);
        return;
      }
      toast('Building Document PDF...');
      const loadScript = (src, chk) => chk() ? Promise.resolve(true) : new Promise(res => { const s = document.createElement('script'); s.src = src; s.onload = () => res(chk()); s.onerror = () => res(false); document.head.appendChild(s); });
      const ok = await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', () => !!(window.jspdf && window.jspdf.jsPDF));
      if (!ok) { toast('PDF library failed (check internet)', true); return; }

      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      const isA4 = !_isCardDocument(d);
      const sigUrl = m && m.signature ? m.signature : null;
      // Do NOT print document type/format (CARD/A4) on PDF!
      const metaParts = [
        d.docNo ? `Doc No: ${d.docNo}` : '',
        d.expiryDate ? `Expiry: ${dmy(d.expiryDate)}` : ''
      ].filter(Boolean);
      const metaTxt = metaParts.join('   |   ');

      if (isA4) {
        // A4 type: full page Front photo with header + A4 border + Date + Signature (+ Back on page 2)
        if (d.frontPhoto) {
          const yStart = await _drawPdfA4BorderAndHeader(pdf, d.docName, memberName, metaTxt, sigUrl);
          await _drawContainedPdfImage(pdf, d.frontPhoto, 16, yStart, 178, 252 - yStart, d.backPhoto ? 'FRONT PAGE' : '');
        }
        if (d.backPhoto) {
          if (d.frontPhoto) pdf.addPage('a4', 'p');
          const yStart = await _drawPdfA4BorderAndHeader(pdf, d.docName + ' (BACK)', memberName, metaTxt, sigUrl);
          await _drawContainedPdfImage(pdf, d.backPhoto, 16, yStart, 178, 252 - yStart, 'BACK PAGE');
        }
      } else {
        // CARD type: ALWAYS single A4 sheet with Header + Front + Back + A4 border + Date + Signature
        const yStart = await _drawPdfA4BorderAndHeader(pdf, d.docName, memberName, metaTxt, sigUrl);
        const usableBottom = 256;
        const availH = usableBottom - yStart;
        const cardW = 156;
        const cardX = (210 - cardW) / 2;
        if (d.frontPhoto && d.backPhoto) {
          const gap = 10;
          const cardH = Math.min(98, Math.floor((availH - gap - 6) / 2));
          const totalBlock = cardH * 2 + gap;
          const startY = yStart + Math.max(2, Math.floor((availH - totalBlock) / 2));
          await _drawContainedPdfImage(pdf, d.frontPhoto, cardX, startY, cardW, cardH, 'FRONT SIDE');
          await _drawContainedPdfImage(pdf, d.backPhoto, cardX, startY + cardH + gap, cardW, cardH, 'BACK SIDE');
        } else if (d.frontPhoto) {
          await _drawContainedPdfImage(pdf, d.frontPhoto, cardX, yStart + 18, cardW, 112, 'FRONT SIDE');
        } else {
          await _drawContainedPdfImage(pdf, d.backPhoto, cardX, yStart + 18, cardW, 112, 'BACK SIDE');
        }
      }

      const fileName = `${memberName}_${d.docName}.pdf`.replace(/[^a-z0-9_.-]+/gi, '_');
      await shareOrDownloadPdf(pdf, fileName, !!shouldShare, `${d.docName} — ${memberName}`);
    }

    /* ── BULK PRINT / MULTI-SELECT PDF: ALL CARDS | A4 DOCS | FAMILY ID ── */
    let _bdMode = 'cards';
    let _bdMemberId = null;
    let _bdItems = [];
    let _bdSelected = new Set();

    function _isAadhaarName(name) {
      return /aadha+r|adhaar|adhar/i.test(String(name || ''));
    }

    function _isCardDocName(name) {
      const s = String(name || '').trim();
      if (!s) return false;
      return /aadha+r|adhaar|adhar|\bpan\b|voter\s*id|\bepic\b|driving\s*licen[cs]e|\bd\.?l\.?\b|abha|health\s*card|vehicle\s*rc|\brc\b|ration\s*card|e-?shram|ayushman|smart\s*card|id\s*card|atm\s*card|debit\s*card|credit\s*card|labour\s*card|labor\s*card|kisan\s*card|\bcard\b/i.test(s);
    }

    function _isCardDocument(d) {
      if (!d) return true;
      const fmt = String(d.docFormat || '').trim().toUpperCase();
      if (fmt === 'CARD') return true;
      // Card-style ID docs (Aadhaar, PAN, Voter ID, DL, ABHA, RC, etc.) ALWAYS print
      // Front (top) + Back (bottom) on ONE single A4 page even if saved as A4.
      if (_isCardDocName(d.docName)) return true;
      return fmt !== 'A4';
    }

    function openBulkDocsModal(mode, memberId) {
      _bdMode = mode;
      _bdMemberId = memberId || null;
      const fd = getFamilyDocsData();
      const memberMap = {};
      fd.members.forEach(m => { memberMap[m.id] = m; });

      let filtered = [];
      if (mode === 'cards') {
        filtered = fd.docs.filter(d => _isCardDocument(d) && (!_bdMemberId || d.memberId === _bdMemberId));
        $('bdTitle').textContent = _bdMemberId && memberMap[_bdMemberId] ? `ALL CARDS — ${memberMap[_bdMemberId].name}` : 'ALL CARDS (1-PAGE A4 PRINT)';
        $('bdSub').textContent = 'Cards select karein — size aur quantity ke hisaab se sabhi AUTO-FIT hokar 1 hi A4 page par aayenge!';
        $('bdPdfBtn').innerHTML = '<i class="fa-solid fa-file-pdf"></i> Download 1-Page A4 PDF';
      } else if (mode === 'a4') {
        filtered = fd.docs.filter(d => !_isCardDocument(d) && (!_bdMemberId || d.memberId === _bdMemberId));
        $('bdTitle').textContent = _bdMemberId && memberMap[_bdMemberId] ? `A4 DOCUMENTS — ${memberMap[_bdMemberId].name}` : 'ALL A4 DOCUMENTS (MULTI-PAGE PDF)';
        $('bdSub').textContent = 'Multiple A4 documents select karein — sabhi ek single Multi-Page A4 PDF me download ho jayenge!';
        $('bdPdfBtn').innerHTML = '<i class="fa-solid fa-file-pdf"></i> Download Multi-Page PDF';
      } else {
        filtered = fd.docs.filter(d => _isAadhaarName(d.docName));
        $('bdTitle').textContent = 'FAMILY ID — ALL MEMBERS AADHAAR CARDS';
        $('bdSub').textContent = 'Jis family member ka Aadhaar select karenge — Front (Left) & Back (Right) ek hi A4 page par auto-fit honge!';
        $('bdPdfBtn').innerHTML = '<i class="fa-solid fa-file-pdf"></i> Download Family ID A4 PDF';
      }

      _bdItems = filtered.map(d => ({ doc: d, member: memberMap[d.memberId] || { name: 'MEMBER', signature: null, photo: null } }));
      // Pre-select all by default for fast 1-click printing!
      _bdSelected = new Set(_bdItems.map(x => x.doc.id));
      renderBulkDocsGrid();
      $('bulkDocsModal').classList.remove('hidden');
    }

    function toggleBulkDocItem(docId) {
      if (_bdSelected.has(docId)) _bdSelected.delete(docId);
      else _bdSelected.add(docId);
      renderBulkDocsGrid();
    }

    function toggleAllBulkDocs(selectAll) {
      if (selectAll) _bdSelected = new Set(_bdItems.map(x => x.doc.id));
      else _bdSelected.clear();
      renderBulkDocsGrid();
    }

    function renderBulkDocsGrid() {
      $('bdCountBadge').textContent = `${_bdSelected.size} / ${_bdItems.length} Selected`;
      if (!_bdItems.length) {
        const emptyMsg = _bdMode === 'cards' ? 'Koi Card-format document abhi save nahi hai.'
          : _bdMode === 'a4' ? 'Koi A4-format document abhi save nahi hai.'
          : 'Kisi bhi family member ka Aadhaar Card abhi save nahi hai.';
        $('bdGrid').innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;padding:26px;color:var(--mut);font-weight:700;">${emptyMsg}</div>`;
        return;
      }
      const isA4Mode = _bdMode === 'a4';
      $('bdGrid').innerHTML = _bdItems.map(({ doc: d, member: m }) => {
        const checked = _bdSelected.has(d.id);
        return `<div onclick="toggleBulkDocItem('${esc(d.id)}')" class="room-card" style="cursor:pointer;border:2px solid ${checked ? 'var(--blue)' : 'var(--line)'};background:${checked ? 'var(--bg2)' : 'var(--card)'};padding:10px;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <div style="display:flex;align-items:center;gap:7px;min-width:0;">
              <input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();toggleBulkDocItem('${esc(d.id)}')" style="width:17px;height:17px;flex-shrink:0;">
              <div style="min-width:0;">
                <div style="font-size:12.5px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(m.name)}</div>
                <div style="font-size:11px;font-weight:700;color:var(--blue);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(d.docName)}</div>
              </div>
            </div>
            ${m.photo && _bdMode === 'family_id' ? `<img src="${esc(m.photo)}" style="width:30px;height:30px;border-radius:999px;object-fit:cover;border:1.5px solid var(--blue);flex-shrink:0;">` : ''}
          </div>
          ${d.docNo ? `<div style="font-size:10.5px;color:var(--mut);font-weight:700;">No: ${esc(d.docNo)}</div>` : ''}
          <div style="display:grid;grid-template-columns:${(d.frontPhoto && d.backPhoto && !isA4Mode) ? '1fr 1fr' : '1fr'};gap:4px;">
            ${d.frontPhoto ? `<img src="${esc(d.frontPhoto)}" class="doc-thumb ${isA4Mode ? 'a4-view' : 'card-view'}" style="${isA4Mode ? 'max-height:170px;' : 'max-height:85px;'}" alt="Front">` : ''}
            ${d.backPhoto && !isA4Mode ? `<img src="${esc(d.backPhoto)}" class="doc-thumb card-view" style="max-height:85px;" alt="Back">` : ''}
          </div>
        </div>`;
      }).join('');
    }

    async function downloadBulkDocsPdf(shouldShare) {
      const picked = _bdItems.filter(x => _bdSelected.has(x.doc.id) && (x.doc.frontPhoto || x.doc.backPhoto));
      if (!picked.length) {
        toast('Kam se kam 1 document (with photo) select karein!', true);
        return;
      }
      toast('Building A4 PDF...');
      const loadScript = (src, chk) => chk() ? Promise.resolve(true) : new Promise(res => { const s = document.createElement('script'); s.src = src; s.onload = () => res(chk()); s.onerror = () => res(false); document.head.appendChild(s); });
      const ok = await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', () => !!(window.jspdf && window.jspdf.jsPDF));
      if (!ok) { toast('PDF library failed (check internet)', true); return; }

      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

      if (_bdMode === 'a4') {
        // Multi-page A4 PDF: 1 clean page per Front / Back image
        let firstPage = true;
        for (const { doc: d, member: m } of picked) {
          const metaTxt = [d.docNo ? `Doc No: ${d.docNo}` : '', d.expiryDate ? `Expiry: ${dmy(d.expiryDate)}` : ''].filter(Boolean).join('   |   ');
          const sigUrl = m && m.signature ? m.signature : null;
          if (_isCardDocument(d)) {
            if (!firstPage) pdf.addPage('a4', 'p');
            firstPage = false;
            const yStart = await _drawPdfA4BorderAndHeader(pdf, d.docName, m.name, metaTxt, sigUrl);
            const availH = 256 - yStart;
            const cardW = 156, cardX = (210 - cardW) / 2;
            if (d.frontPhoto && d.backPhoto) {
              const gap = 10, cardH = Math.min(98, Math.floor((availH - gap - 6) / 2));
              const startY = yStart + Math.max(2, Math.floor((availH - (cardH * 2 + gap)) / 2));
              await _drawContainedPdfImage(pdf, d.frontPhoto, cardX, startY, cardW, cardH, 'FRONT SIDE');
              await _drawContainedPdfImage(pdf, d.backPhoto, cardX, startY + cardH + gap, cardW, cardH, 'BACK SIDE');
            } else if (d.frontPhoto) {
              await _drawContainedPdfImage(pdf, d.frontPhoto, cardX, yStart + 18, cardW, 112, 'FRONT SIDE');
            } else if (d.backPhoto) {
              await _drawContainedPdfImage(pdf, d.backPhoto, cardX, yStart + 18, cardW, 112, 'BACK SIDE');
            }
          } else {
            if (d.frontPhoto) {
              if (!firstPage) pdf.addPage('a4', 'p');
              firstPage = false;
              const yStart = await _drawPdfA4BorderAndHeader(pdf, d.docName, m.name, metaTxt, sigUrl);
              await _drawContainedPdfImage(pdf, d.frontPhoto, 16, yStart, 178, 252 - yStart, d.backPhoto ? 'FRONT PAGE' : '');
            }
            if (d.backPhoto) {
              if (!firstPage) pdf.addPage('a4', 'p');
              firstPage = false;
              const yStart = await _drawPdfA4BorderAndHeader(pdf, d.docName + ' (BACK)', m.name, metaTxt, sigUrl);
              await _drawContainedPdfImage(pdf, d.backPhoto, 16, yStart, 178, 252 - yStart, 'BACK PAGE');
            }
          }
        }
        await shareOrDownloadPdf(pdf, `A4_Documents_${picked.length}.pdf`, !!shouldShare, `A4 Documents (${picked.length})`);
        return;
      }

      // ── 1-PAGE AUTO-FIT A4 PDF (ALL CARDS & FAMILY ID AADHAAR) ──
      const uniqueMembers = Array.from(new Set(picked.map(x => x.member.id || x.member.name)));
      const singleMember = uniqueMembers.length === 1 ? picked[0].member : null;
      const headerTitle = _bdMode === 'family_id' ? 'FAMILY ID — AADHAAR CARDS' : 'DOCUMENTS SHEET';
      const headerSub = singleMember ? singleMember.name : `${picked.length} Selected Cards (${uniqueMembers.length} Member${uniqueMembers.length > 1 ? 's' : ''})`;
      const sigForSheet = singleMember && singleMember.signature ? singleMember.signature : null;
      const yStart = await _drawPdfA4BorderAndHeader(pdf, headerTitle, headerSub, '', sigForSheet);

      const safeLeft = 14;
      const safeRight = 196;
      const safeW = safeRight - safeLeft; // 182 mm
      const safeBottom = 257;
      const availH = safeBottom - yStart;
      const n = picked.length;
      const rowGap = n >= 6 ? 2.5 : 4;
      const rowH = Math.max(22, (availH - rowGap * (n - 1)) / n);
      const colGap = 4;
      const halfW = (safeW - colGap) / 2; // 89 mm each for Front (Left) & Back (Right)

      for (let i = 0; i < n; i++) {
        const { doc: d, member: m } = picked[i];
        const rowY = yStart + i * (rowH + rowGap);

        // Subtle row label strip
        const titleH = Math.min(5.5, Math.max(4, rowH * 0.16));
        pdf.setFillColor(241, 245, 249);
        pdf.rect(safeLeft, rowY, safeW, titleH, 'F');
        pdf.setTextColor(15, 23, 42);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(Math.min(8.5, Math.max(6.2, titleH * 1.45)));
        const rowTitle = (_bdMode === 'family_id' ? `${m.name} — ${d.docName}` : `${d.docName} — ${m.name}`) + (d.docNo ? `   |   No: ${d.docNo}` : '');
        pdf.text(rowTitle, safeLeft + 2.5, rowY + titleH - 1.3);

        const imgY = rowY + titleH + 1;
        const imgH = Math.max(12, rowH - titleH - 2);

        if (d.frontPhoto && d.backPhoto) {
          // Left: Front | Right: Back
          await _drawContainedPdfImage(pdf, d.frontPhoto, safeLeft, imgY, halfW, imgH, '');
          await _drawContainedPdfImage(pdf, d.backPhoto, safeLeft + halfW + colGap, imgY, halfW, imgH, '');
        } else if (d.frontPhoto) {
          await _drawContainedPdfImage(pdf, d.frontPhoto, safeLeft + (safeW - Math.min(halfW * 1.35, safeW)) / 2, imgY, Math.min(halfW * 1.35, safeW), imgH, '');
        } else if (d.backPhoto) {
          await _drawContainedPdfImage(pdf, d.backPhoto, safeLeft + (safeW - Math.min(halfW * 1.35, safeW)) / 2, imgY, Math.min(halfW * 1.35, safeW), imgH, '');
        }
      }

      const fname = _bdMode === 'family_id'
        ? `Family_ID_Aadhaar_${picked.length}.pdf`
        : `${(singleMember ? singleMember.name + '_' : '')}All_Cards_${picked.length}.pdf`.replace(/[^a-z0-9_.-]+/gi, '_');
      await shareOrDownloadPdf(pdf, fname, !!shouldShare, headerTitle + ' — ' + headerSub);
    }

    function openFamMemberAccount(memberId) {
      STATE.activeFamMemberId = memberId;
      renderFamilyDocsSection();
    }
    function setFmPhoto(dataUrl) {
      STATE.fmPhoto = dataUrl || null;
      $('fmPhotoPreview').src = STATE.fmPhoto || '';
      $('fmPhotoPreview').classList.toggle('hidden', !STATE.fmPhoto);
      $('fmPhotoPlaceholder').classList.toggle('hidden', !!STATE.fmPhoto);
      $('fmPhotoClear').classList.toggle('hidden', !STATE.fmPhoto);
      const eb = $('fmPhotoEditBtn'); if (eb) eb.classList.toggle('hidden', !STATE.fmPhoto);
    }
    /* ── FAMILY MEMBER DIGITAL SIGNATURE PAD ───────────────────────────── */
    let _fmSigHasInk = false, _fmSigDrawing = false, _fmSigUploaded = null;
    function clearFmSigPad() {
      const c = $('fmSigCanvas');
      if (!c) return;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      _fmSigHasInk = false;
      _fmSigUploaded = null;
      const st = $('fmSigStatus');
      if (st) st.textContent = 'Box me ungli / mouse se apna sign banayein ya Upload Sign use karein.';
    }
    function loadFmSignatureImage(dataUrl) {
      if (!dataUrl) return;
      const c = $('fmSigCanvas');
      if (!c) return;
      const im = new Image();
      im.onload = () => {
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, c.width, c.height);
        const sc = Math.min((c.width - 16) / im.width, (c.height - 16) / im.height);
        const dw = im.width * sc, dh = im.height * sc;
        ctx.drawImage(im, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
        _fmSigHasInk = true;
        _fmSigUploaded = dataUrl;
        const st = $('fmSigStatus');
        if (st) st.textContent = 'Signature ready ✓ (Dubara sign ya Clear kar sakte hain)';
      };
      im.src = dataUrl;
    }
    function _getFmSigDataUrl() {
      if (!_fmSigHasInk) return null;
      if (_fmSigUploaded) return _fmSigUploaded;
      const c = $('fmSigCanvas');
      return c ? c.toDataURL('image/png') : null;
    }
    (function bindFmSigPad() {
      const c = $('fmSigCanvas');
      if (!c) return;
      const pt = e => {
        const r = c.getBoundingClientRect();
        return { x: ((e.clientX - r.left) / Math.max(1, r.width)) * c.width, y: ((e.clientY - r.top) / Math.max(1, r.height)) * c.height };
      };
      c.addEventListener('pointerdown', e => {
        e.preventDefault();
        try { c.setPointerCapture(e.pointerId); } catch (err) {}
        const p = pt(e);
        const ctx = c.getContext('2d');
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        _fmSigDrawing = true;
        _fmSigUploaded = null;
        _fmSigHasInk = true;
        const st = $('fmSigStatus');
        if (st) st.textContent = 'Signature ready ✓';
      }, { passive: false });
      c.addEventListener('pointermove', e => {
        if (!_fmSigDrawing) return;
        e.preventDefault();
        const p = pt(e);
        const ctx = c.getContext('2d');
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }, { passive: false });
      const end = () => { _fmSigDrawing = false; };
      c.addEventListener('pointerup', end);
      c.addEventListener('pointercancel', end);
    })();

    function openFamMemberModal(id) {
      const fd = getFamilyDocsData();
      const m = id ? fd.members.find(x => x.id === id) : null;
      $('fmId').value = m ? m.id : '';
      $('fmTitle').textContent = m ? 'EDIT FAMILY MEMBER' : 'ADD FAMILY MEMBER';
      $('fmName').value = m ? m.name : '';
      $('fmDob').value = m ? (m.dob || '') : '';
      $('fmBirthTime').value = m ? (m.birthTime || '') : '';
      $('fmEmail').value = m ? (m.email || '') : '';
      setFmPhoto(m ? m.photo : null);
      clearFmSigPad();
      if (m && m.signature) loadFmSignatureImage(m.signature);
      $('fmDelBtn').classList.toggle('hidden', !m);
      $('fmErr').textContent = '';
      $('famMemberModal').classList.remove('hidden');
    }
    async function saveFamMember() {
      const name = $('fmName').value.trim().toUpperCase();
      if (!name) { $('fmErr').textContent = 'Member Name required.'; return; }
      const signature = _getFmSigDataUrl();
      if (!signature) { $('fmErr').textContent = 'Digital Signature required hai — box me sign karein ya Upload Sign use karein!'; return; }
      const id = $('fmId').value || ('fm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
      const isNew = !$('fmId').value;
      const fd = getFamilyDocsData();
      const entry = {
        id, name,
        dob: ($('fmDob').value || '').trim(),
        birthTime: ($('fmBirthTime').value || '').trim(),
        email: $('fmEmail').value.trim(),
        photo: STATE.fmPhoto,
        signature,
        createdAt: new Date().toISOString()
      };
      const members = fd.members.filter(x => x.id !== id).concat([entry]);
      saveFamilyDocsDataBg({ members, docs: fd.docs, appliances: fd.appliances });
      closeModal('famMemberModal');
      toast(isNew ? `${name} saved (syncing in background)!` : `${name} updated (syncing in background)!`);
      if (isNew) STATE.activeFamMemberId = id;
      renderDocsApp();
    }
    async function deleteFamMember() {
      const id = $('fmId').value;
      if (!id || !confirm('Delete this family member AND all their documents?')) return;
      const fd = getFamilyDocsData();
      await saveFamilyDocsData({
        members: fd.members.filter(x => x.id !== id),
        docs: fd.docs.filter(d => d.memberId !== id),
        appliances: fd.appliances
      });
      STATE.activeFamMemberId = null;
      closeModal('famMemberModal');
      toast('Member deleted');
      renderDocsApp();
    }

    function setFdPhoto(side, dataUrl) {
      if (side === 'front') {
        STATE.fdFrontPhoto = dataUrl || null;
        $('fdFrontPreview').src = STATE.fdFrontPhoto || '';
        $('fdFrontPreview').classList.toggle('hidden', !STATE.fdFrontPhoto);
        $('fdFrontClear').classList.toggle('hidden', !STATE.fdFrontPhoto);
      } else {
        STATE.fdBackPhoto = dataUrl || null;
        $('fdBackPreview').src = STATE.fdBackPhoto || '';
        $('fdBackPreview').classList.toggle('hidden', !STATE.fdBackPhoto);
        $('fdBackClear').classList.toggle('hidden', !STATE.fdBackPhoto);
      }
    }
    function syncFdPreviewFormat() {
      const fmt = ($('fdFormat').value || '').toUpperCase();
      ['fdFrontPreview', 'fdBackPreview'].forEach(id => {
        const el = $(id);
        if (!el) return;
        el.classList.toggle('a4-view', fmt === 'A4');
        el.classList.toggle('card-view', fmt !== 'A4');
      });
    }
    function onFdNameChange() {
      const val = $('fdName').value;
      $('fdCustomWrap').classList.toggle('hidden', val !== 'Other');
      if (!$('fdId').value && _isCardDocName(val)) {
        $('fdFormat').value = 'CARD';
        syncFdPreviewFormat();
      }
    }
    function openFamDocModal(memberId, docId) {
      const fd = getFamilyDocsData();
      const d = docId ? fd.docs.find(x => x.id === docId) : null;
      $('fdId').value = d ? d.id : '';
      $('fdMemberId').value = memberId;
      $('fdTitle').textContent = d ? 'EDIT DOCUMENT' : 'ADD DOCUMENT';
      populateDocTypeSelect(d ? d.docName : 'Aadhaar Card');
      if (d) {
        $('fdFormat').value = _isCardDocName(d.docName) ? 'CARD' : (d.docFormat || '');
      } else {
        $('fdFormat').value = _isCardDocName($('fdName').value) ? 'CARD' : '';
      }
      syncFdPreviewFormat();
      $('fdDocNo').value = d ? (d.docNo || '') : '';
      $('fdExpiry').value = d ? (d.expiryDate || '') : '';
      $('fdNotes').value = d ? (d.notes || '') : '';
      setFdPhoto('front', d ? d.frontPhoto : null);
      setFdPhoto('back', d ? d.backPhoto : null);
      $('fdDelBtn').classList.toggle('hidden', !d);
      $('fdErr').textContent = '';
      $('famDocModal').classList.remove('hidden');
    }
    async function saveFamDoc() {
      const memberId = $('fdMemberId').value;
      const selName = $('fdName').value;
      const docName = selName === 'Other' ? $('fdCustomName').value.trim() : selName;
      const docFormat = ($('fdFormat').value || '').trim().toUpperCase();
      if (!docName) { $('fdErr').textContent = 'Document Name enter karein.'; return; }
      if (docFormat !== 'CARD' && docFormat !== 'A4') { $('fdErr').textContent = 'Document Format select karein: Card ya A4 (mandatory).'; return; }
      const id = $('fdId').value || ('fd-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
      const fd = getFamilyDocsData();
      const entry = {
        id, memberId, docName, docFormat,
        docNo: $('fdDocNo').value.trim(),
        expiryDate: ($('fdExpiry').value || '').trim(),
        frontPhoto: STATE.fdFrontPhoto,
        backPhoto: STATE.fdBackPhoto,
        notes: $('fdNotes').value.trim(),
        updatedAt: new Date().toISOString()
      };
      const docs = [entry].concat(fd.docs.filter(x => x.id !== id));
      saveFamilyDocsDataBg({ members: fd.members, docs, appliances: fd.appliances });
      closeModal('famDocModal');
      toast(`${docName} queued! Background me save ho raha hai — next document enter karein.`);
      renderDocsApp();
    }
    async function deleteFamDoc() {
      const id = $('fdId').value;
      if (!id) return;
      await deleteFamDocById(id);
      closeModal('famDocModal');
    }
    async function deleteFamDocById(id) {
      if (!confirm('Delete this document?')) return;
      const fd = getFamilyDocsData();
      await saveFamilyDocsData({ members: fd.members, docs: fd.docs.filter(x => x.id !== id), appliances: fd.appliances });
      toast('Document deleted');
      renderDocsApp();
    }

    /* ── HOME APPLIANCES BILLS ─────────────────────────────────────────── */
    function renderApplianceBills() {
      const fd = getFamilyDocsData();
      const q = ($('docsSearch').value || '').trim().toLowerCase();
      const list = fd.appliances
        .filter(a => !q || [a.name, a.brand, a.serialNo, a.shop, a.notes].join(' ').toLowerCase().includes(q))
        .slice().sort((a, b) => String(b.purchaseDate || '').localeCompare(String(a.purchaseDate || '')));
      const totalSpent = fd.appliances.reduce((t, a) => t + num(a.amount), 0);
      const activeWarr = fd.appliances.filter(a => { const dl = daysUntilIso(a.warrantyDate); return dl !== null && dl >= 0; }).length;
      const expSoon = fd.appliances.filter(a => { const dl = daysUntilIso(a.warrantyDate); return dl !== null && dl >= 0 && dl <= 30; }).length;

      $('appBillsKpis').innerHTML = `
        <div class="kpi"><div class="kpi-lbl">Total Bills</div><div class="kpi-val">${fd.appliances.length}</div><div class="kpi-sub">Saved appliances</div></div>
        <div class="kpi ind"><div class="kpi-lbl">Total Spent</div><div class="kpi-val" style="color:var(--indigo)">${money(totalSpent)}</div><div class="kpi-sub">All bills</div></div>
        <div class="kpi grn"><div class="kpi-lbl">Active Warranty</div><div class="kpi-val" style="color:var(--green)">${activeWarr}</div><div class="kpi-sub">Covered</div></div>
        <div class="kpi amb"><div class="kpi-lbl">Expiring (≤30d)</div><div class="kpi-val" style="color:var(--amber)">${expSoon}</div><div class="kpi-sub">Check soon</div></div>`;

      $('appBillsGrid').innerHTML = list.map(a => `
        <div class="room-card">
          <div class="room-top">
            <span class="room-no" style="font-size:14px;"><i class="fa-solid fa-plug" style="color:#0891B2;"></i> ${esc(a.name)}</span>
            ${expiryBadgeHtml(a.warrantyDate, 'Warr')}
          </div>
          <div class="room-body">
            <div><strong>${esc(a.brand || '-')}</strong>${a.amount > 0 ? ` · <b style="color:var(--indigo);">${money(a.amount)}</b>` : ''}</div>
            <div style="font-size:11.5px;color:var(--mut);font-weight:700;">Bought: ${esc(dmy(a.purchaseDate))}${a.serialNo ? ` · S/N: ${esc(a.serialNo)}` : ''}</div>
            ${a.shop ? `<div style="font-size:11.5px;color:var(--blue);font-weight:700;">Shop/Help: ${esc(a.shop)}</div>` : ''}
            ${a.photo ? `<img src="${esc(a.photo)}" onclick="zoomImage(this.src,'${esc(a.name + ' Bill')}')" class="doc-thumb" alt="Bill">` : ''}
            ${a.notes ? `<div style="font-size:11.5px;color:var(--mut);">${esc(a.notes)}</div>` : ''}
          </div>
          <div class="room-acts">
            <button type="button" onclick="openAppBillModal('${esc(a.id)}')" class="btn sm"><i class="fa-solid fa-pen"></i> Edit</button>
            ${a.photo ? `<a href="${esc(a.photo)}" download="${esc((a.name + '_bill').replace(/\s+/g,'_'))}.jpg" class="btn pri sm"><i class="fa-solid fa-download"></i> Bill</a>` : ''}
            <button type="button" onclick="deleteAppBillById('${esc(a.id)}')" class="btn red sm"><i class="fa-solid fa-trash"></i></button>
          </div>
        </div>`).join('') || `<div class="card" style="grid-column:1/-1;text-align:center;padding:28px;color:var(--mut);font-weight:700;">No appliance bills saved yet. Click "+ Add Appliance Bill" above!</div>`;
    }
    function setAbPhoto(dataUrl) {
      STATE.abPhoto = dataUrl || null;
      $('abPhotoPreview').src = STATE.abPhoto || '';
      $('abPhotoPreview').classList.toggle('hidden', !STATE.abPhoto);
      $('abPhotoClear').classList.toggle('hidden', !STATE.abPhoto);
    }
    function openAppBillModal(id) {
      const fd = getFamilyDocsData();
      const a = id ? fd.appliances.find(x => x.id === id) : null;
      $('abId').value = a ? a.id : '';
      $('abTitle').textContent = a ? 'EDIT APPLIANCE BILL' : 'ADD APPLIANCE BILL';
      populateAppTypeSelect(a ? a.name : 'AC (Air Conditioner)');
      $('abBrand').value = a ? (a.brand || '') : '';
      $('abDate').value = a ? (a.purchaseDate || localToday()) : localToday();
      $('abAmount').value = a ? num(a.amount) : '';
      $('abWarranty').value = a ? (a.warrantyDate || '') : '';
      $('abSerial').value = a ? (a.serialNo || '') : '';
      $('abShop').value = a ? (a.shop || '') : '';
      $('abNotes').value = a ? (a.notes || '') : '';
      setAbPhoto(a ? a.photo : null);
      $('abDelBtn').classList.toggle('hidden', !a);
      $('abErr').textContent = '';
      $('appBillModal').classList.remove('hidden');
    }
    async function saveAppBill() {
      const name = $('abName').value;
      const purchaseDate = ($('abDate').value || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) { $('abErr').textContent = 'Purchase Date required.'; return; }
      const id = $('abId').value || ('ab-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
      const fd = getFamilyDocsData();
      const entry = {
        id, name,
        brand: $('abBrand').value.trim(),
        purchaseDate,
        amount: Math.max(0, num($('abAmount').value)),
        warrantyDate: ($('abWarranty').value || '').trim(),
        serialNo: $('abSerial').value.trim(),
        shop: $('abShop').value.trim(),
        photo: STATE.abPhoto,
        notes: $('abNotes').value.trim(),
        updatedAt: new Date().toISOString()
      };
      const appliances = [entry].concat(fd.appliances.filter(x => x.id !== id));
      saveFamilyDocsDataBg({ members: fd.members, docs: fd.docs, appliances });
      closeModal('appBillModal');
      toast(`${name} bill queued! Background me save ho raha hai.`);
      renderDocsApp();
    }
    async function deleteAppBill() {
      const id = $('abId').value;
      if (!id) return;
      await deleteAppBillById(id);
      closeModal('appBillModal');
    }
    async function deleteAppBillById(id) {
      if (!confirm('Delete this appliance bill?')) return;
      const fd = getFamilyDocsData();
      await saveFamilyDocsData({ members: fd.members, docs: fd.docs, appliances: fd.appliances.filter(x => x.id !== id) });
      toast('Appliance bill deleted');
      renderDocsApp();
    }

    /* ── SUBMIT PREVIOUS PAYMENT (SPLIT BIJLI & RENT + CALENDAR DATE) ──── */
    let _ppQrTimer = null;
    async function renderPrevPayQr(amountNum) {
      const qrBox = $('ppQrBox');
      if (!qrBox) return;
      qrBox.innerHTML = '';
      const r = STATE.rooms.find(x => x.id === $('ppRoomId').value);
      const upi = (STATE.settings.upiId || '').trim();
      if (!upi) {
        qrBox.innerHTML = `<span style="font-size:11px;color:#475569;">Add UPI ID in Settings for QR</span>`;
        $('ppQrMeta').textContent = 'UPI ID not set';
        return;
      }
      const pSplit = r ? calcRoomPendingSplit(r.id, STATE.activeMonth) : { totalPrev: 0 };
      const amt = (amountNum > 0 ? amountNum : pSplit.totalPrev).toFixed(2);
      const uri = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(STATE.settings.buildingName || 'ANITA GODOWN')}&am=${encodeURIComponent(amt)}&cu=INR&tn=${encodeURIComponent('Room ' + (r ? r.roomNo : '') + ' Prev Due')}`;
      $('ppQrMeta').textContent = `${upi} · ${money(amt)}`;
      if (window.SarvQR && await SarvQR.ready()) SarvQR.draw(qrBox, uri, 155);
      else qrBox.innerHTML = `<span style="font-size:11px;color:#475569;">${esc(upi)}</span>`;
    }
    function openPrevPayModal(roomId) {
      const r = STATE.rooms.find(x => x.id === roomId);
      if (!r) return;
      const pSplit = calcRoomPendingSplit(r.id, STATE.activeMonth);
      $('ppRoomId').value = r.id;
      $('ppTitle').textContent = `PREVIOUS PAYMENT — ROOM ${r.roomNo}`;
      $('ppTenantLine').innerHTML = `${esc(r.tenantName || 'TENANT')}${r.tenantPhone ? ' · <span style="color:var(--blue);">' + esc(r.tenantPhone) + '</span>' : ''}`;
      $('ppElecPending').textContent = money(pSplit.prevElec);
      $('ppRentPending').textContent = money(pSplit.prevRent);
      $('ppPayElec').value = '';
      $('ppPayRent').value = '';
      $('ppDate').value = localToday();
      $('ppMode').value = 'CASH';
      $('ppNote').value = '';
      $('ppErr').textContent = '';
      onPrevPayInput();

      const hist = getPrevPayments(r.id).slice().reverse();
      $('ppHistory').innerHTML = hist.length
        ? hist.map(p => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:1.5px solid var(--line);border-radius:10px;font-size:12px;background:var(--bg2);">
            <span style="min-width:0;"><b>${money(p.amount)}</b> <span style="color:var(--mut);">[Bijli: ${money(p.elecAmount)} + Rent: ${money(p.rentAmount)}]</span><br><span style="color:var(--mut);font-size:11px;">${esc(p.mode)} · <b>${esc(dmy(p.date))}</b>${p.note ? ' · ' + esc(p.note) : ''}</span></span>
            <button type="button" onclick="deletePrevPayment('${esc(p.id)}')" class="btn red sm" style="white-space:nowrap;flex-shrink:0;" title="Delete this payment"><i class="fa-solid fa-trash"></i> Delete</button>
          </div>`).join('')
        : `<div style="font-size:12px;color:var(--mut);">Abhi koi previous payment jama nahi hui hai.</div>`;

      $('prevPayModal').classList.remove('hidden');
    }
    function fillPrevPayFull(part) {
      const r = STATE.rooms.find(x => x.id === $('ppRoomId').value);
      if (!r) return;
      const pSplit = calcRoomPendingSplit(r.id, STATE.activeMonth);
      if (part === 'elec') $('ppPayElec').value = Math.round(pSplit.prevElec);
      else $('ppPayRent').value = Math.round(pSplit.prevRent);
      onPrevPayInput();
    }
    function onPrevPayInput() {
      const r = STATE.rooms.find(x => x.id === $('ppRoomId').value);
      if (!r) return;
      const pSplit = calcRoomPendingSplit(r.id, STATE.activeMonth);
      const pe = Math.max(0, num($('ppPayElec').value));
      const pr = Math.max(0, num($('ppPayRent').value));
      const tot = Math.round((pe + pr) * 100) / 100;
      $('ppNowTotal').textContent = money(tot);
      const leftE = Math.max(0, Math.round((pSplit.prevElec - pe) * 100) / 100);
      const leftR = Math.max(0, Math.round((pSplit.prevRent - pr) * 100) / 100);
      $('ppAfterLine').textContent = `After payment — Prev Bijli Due: ${money(leftE)} | Prev Rent Due: ${money(leftR)} | Total Due: ${money(leftE + leftR)}`;
      clearTimeout(_ppQrTimer);
      _ppQrTimer = setTimeout(() => renderPrevPayQr(tot), 220);
    }
    async function savePrevPayment() {
      const r = STATE.rooms.find(x => x.id === $('ppRoomId').value);
      if (!r) return;
      const pe = Math.max(0, num($('ppPayElec').value));
      const pr = Math.max(0, num($('ppPayRent').value));
      const amt = Math.round((pe + pr) * 100) / 100;
      const dt = ($('ppDate').value || '').trim();
      if (amt <= 0) { $('ppErr').textContent = 'Bijli ya Rent me se kam se kam ek amount daalein.'; return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) { $('ppErr').textContent = 'Payment Date calendar se select karein.'; return; }
      $('ppSaveBtn').disabled = true; $('ppErr').textContent = '';
      try {
        const entry = {
          id: 'pp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
          roomId: r.id,
          roomNo: r.roomNo,
          tenantName: r.tenantName || 'TENANT',
          elecAmount: pe,
          rentAmount: pr,
          amount: amt,
          mode: $('ppMode').value,
          date: dt,
          note: $('ppNote').value.trim(),
          createdAt: new Date().toISOString()
        };
        const list = getPrevPayments(null).concat([entry]);
        await savePrevPaymentsList(list);
        const curBill = STATE.bills.find(x => x.roomId === r.id && x.billMonth === STATE.activeMonth);
        if (curBill) {
          const splitNow = calcRoomPendingSplit(r.id, STATE.activeMonth);
          await persistBill(Object.assign({}, curBill, { prevArrears: splitNow.totalPrev }));
        }
        toast(`Previous payment saved: ${money(amt)} (${dmy(dt)})`);
        openPrevPayModal(r.id);
        renderAll();
      } catch (e) { $('ppErr').textContent = e.message; }
      finally { $('ppSaveBtn').disabled = false; }
    }
    async function deletePrevPayment(id) {
      if (!confirm('Delete this previous payment entry? Balance will be restored automatically.')) return;
      const target = getPrevPayments(null).find(x => x.id === id);
      const list = getPrevPayments(null).filter(x => x.id !== id);
      await savePrevPaymentsList(list);
      if (target) {
        const curBill = STATE.bills.find(x => x.roomId === target.roomId && x.billMonth === STATE.activeMonth);
        if (curBill) {
          const splitNow = calcRoomPendingSplit(target.roomId, STATE.activeMonth);
          await persistBill(Object.assign({}, curBill, { prevArrears: splitNow.totalPrev }));
        }
        openPrevPayModal(target.roomId);
      }
      toast('Previous payment removed');
      renderAll();
    }
    function sharePrevPayWhatsApp() {
      const r = STATE.rooms.find(x => x.id === $('ppRoomId').value);
      if (!r) return;
      const pSplit = calcRoomPendingSplit(r.id, STATE.activeMonth);
      const pe = Math.max(0, num($('ppPayElec').value));
      const pr = Math.max(0, num($('ppPayRent').value));
      const dt = $('ppDate').value || localToday();
      const lines = [
        `*${STATE.settings.buildingName || 'ANITA GODOWN'} — PREVIOUS DUE RECEIPT*`,
        `Room: *${r.roomNo}* | Tenant: *${r.tenantName || '-'}*`,
        `Date: *${dmy(dt)}*`,
        `Bijli Paid: ${money(pe)} | Rent Paid: ${money(pr)}`,
        `*Total Collected: ${money(pe + pr)}*`,
        ``,
        `*Remaining Previous Due:*`,
        `Bijli Due: ${money(pSplit.prevElec)} | Rent Due: ${money(pSplit.prevRent)}`,
        `*Total Balance: ${money(pSplit.totalPrev)}*`
      ].join('\n');
      const digits = String(r.tenantPhone || '').replace(/\D/g, '');
      const phone = digits.length === 10 ? ('91' + digits) : digits;
      const mode = STATE.settings.waMode || 'app';
      const url = mode === 'web'
        ? (phone ? `https://wa.me/${phone}?text=${encodeURIComponent(lines)}` : `https://web.whatsapp.com/`)
        : (phone ? `whatsapp://send?phone=${phone}&text=${encodeURIComponent(lines)}` : `whatsapp://send?text=${encodeURIComponent(lines)}`);
      window.open(url, '_blank', 'noopener');
    }

    /* ── TENANT LEDGER / KHATA PASSBOOK (SIMPLE RUNNING BALANCE) ───────── */
    function openLedgerForRoom(roomId) {
      STATE.ledgerRoomId = roomId;
      switchTab('ledger');
    }
    function onLedgerSearchInput() {
      const q = ($('ldSearch').value || '').trim().toLowerCase();
      if (!q) {
        STATE.ledgerRoomId = '';
        renderLedger();
        return;
      }
      const match = STATE.rooms.find(r => [r.roomNo, r.tenantName, r.tenantPhone].join(' ').toLowerCase().includes(q));
      if (match) STATE.ledgerRoomId = match.id;
      else STATE.ledgerRoomId = '';
      renderLedger();
    }
    function buildRoomLedger(roomId, fromDate, toDate) {
      const r = STATE.rooms.find(x => x.id === roomId);
      if (!r) return null;
      const events = [];
      const ob = getOpeningBalance(roomId);
      let totalElec = ob.elec;
      let totalRent = ob.rent;

      // 1) Opening balance row
      if (ob.rent > 0 || ob.elec > 0) {
        events.push({
          sortKey: '0000-00-00_0',
          date: '',
          dateLbl: 'Opening',
          type: 'OPENING',
          desc: `Purana Baaki (Rent ${money(ob.rent)} + Bijli ${money(ob.elec)})`,
          debit: Math.round((ob.rent + ob.elec) * 100) / 100,
          credit: 0
        });
      }

      // 2) Previous payments
      getPrevPayments(roomId).forEach(p => {
        const dt = String(p.date || localToday()).slice(0, 10);
        events.push({
          sortKey: dt + '_1_' + (p.createdAt || p.id),
          date: dt,
          dateLbl: dmy(dt),
          type: 'PREV_PAY',
          desc: `Jama (Prev Payment) · ${p.mode || 'CASH'} [Bijli ${money(p.elecAmount)} + Rent ${money(p.rentAmount)}]${p.note ? ' · ' + p.note : ''}`,
          debit: 0,
          credit: num(p.amount)
        });
      });

      // 3) Bills (separate Electricity & Rent rows for total clarity!)
      const bills = STATE.bills.filter(b => b.roomId === roomId).sort((a, b) => a.billMonth.localeCompare(b.billMonth));
      bills.forEach(b => {
        const mEntry = getMeterEntry(roomId, b.billMonth);
        const prd = billPeriodInfo(b);
        const billDt = (mEntry && /^\d{4}-\d{2}-\d{2}$/.test(String(mEntry.readingDate || ''))) ? mEntry.readingDate : prd.rentFrom;
        if (num(b.elecAmount) > 0 || num(b.unitsUsed) > 0) {
          totalElec = Math.round((totalElec + num(b.elecAmount)) * 100) / 100;
          events.push({
            sortKey: billDt + '_2_' + b.billMonth + '_E',
            date: billDt,
            dateLbl: dmy(billDt),
            type: 'ELEC_BILL',
            desc: `Bijli Bill (${b.billMonth}) · ${prd.elecFromDmy}→${prd.elecToDmy} · ${num(b.prevMeter)}→${num(b.currMeter)} (${num(b.unitsUsed)}u @ ₹${num(b.elecRate)})`,
            debit: num(b.elecAmount),
            credit: 0
          });
        }
        const rentAmt = billRentChargesThisMonth(b);
        if (rentAmt > 0) {
          totalRent = Math.round((totalRent + rentAmt) * 100) / 100;
          const extras = num(b.waterCharge) + num(b.maintCharge) + num(b.wifiCharge) + num(b.otherCharge) + num(b.lateFee);
          events.push({
            sortKey: billDt + '_2_' + b.billMonth + '_R',
            date: billDt,
            dateLbl: dmy(billDt),
            type: 'RENT_BILL',
            desc: `Room Rent (${b.billMonth}) · ${prd.rentFromDmy}→${prd.rentToDmy} (${b.occupiedDays}/${b.totalDays}d)${extras > 0 ? ' + Extras/Late ' + money(extras) : ''}`,
            debit: rentAmt,
            credit: 0
          });
        }
        (b.payments || []).forEach((p, idx) => {
          const pdt = String(p.date || billDt).slice(0, 10);
          const splitNote = (p.elecAmount != null || p.rentAmount != null)
            ? ` [Bijli ${money(p.elecAmount)} + Rent ${money(p.rentAmount)}]` : '';
          events.push({
            sortKey: pdt + '_3_' + b.billMonth + '_' + idx,
            date: pdt,
            dateLbl: dmy(pdt),
            type: 'PAY',
            desc: `Jama (Bill ${b.billMonth}) · ${p.mode || 'UPI'}${splitNote}${p.note ? ' · ' + p.note : ''}`,
            debit: 0,
            credit: num(p.amount)
          });
        });
      });

      // 4) Tenant-paid building expenses (auto credit / deduction!)
      const em = getExpenseMetaMap();
      Object.keys(em).forEach(eid => {
        const m = em[eid];
        if (!m || m.paidByType !== 'TENANT' || m.paidByRoomId !== roomId) return;
        if (STATE.expenses.length && !STATE.expenses.some(e => e.id === eid)) return;
        const edt = String(m.expDate || '').slice(0, 10);
        events.push({
          sortKey: edt + '_4_' + eid,
          date: edt,
          dateLbl: dmy(edt),
          type: 'EXP_CREDIT',
          desc: `Expense Paid by Tenant · ${m.category}${m.title ? ' (' + m.title + ')' : ''}`,
          debit: 0,
          credit: num(m.amount)
        });
      });

      events.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

      // Filter by optional date range (while keeping opening balance accurate)
      let runBal = 0;
      let totalDebit = 0, totalCredit = 0;
      const rows = [];
      let carriedIn = 0;
      for (const ev of events) {
        if (fromDate && ev.date && ev.date < fromDate) {
          carriedIn = Math.round((carriedIn + ev.debit - ev.credit) * 100) / 100;
          continue;
        }
        if (toDate && ev.date && ev.date > toDate) continue;
        if (fromDate && !rows.length && carriedIn !== 0) {
          runBal = carriedIn;
          rows.push({
            date: fromDate, dateLbl: 'Opening', type: 'OPENING',
            desc: `Balance Brought Forward (before ${dmy(fromDate)})`,
            debit: carriedIn > 0 ? carriedIn : 0,
            credit: carriedIn < 0 ? Math.abs(carriedIn) : 0,
            balance: runBal
          });
          totalDebit += carriedIn > 0 ? carriedIn : 0;
          totalCredit += carriedIn < 0 ? Math.abs(carriedIn) : 0;
        }
        runBal = Math.round((runBal + ev.debit - ev.credit) * 100) / 100;
        totalDebit = Math.round((totalDebit + ev.debit) * 100) / 100;
        totalCredit = Math.round((totalCredit + ev.credit) * 100) / 100;
        rows.push(Object.assign({}, ev, { balance: runBal }));
      }
      return {
        room: r, rows, totalElec, totalRent,
        totalDebit, totalCredit, closingBal: runBal
      };
    }

    function renderLedger() {
      const sel = $('ldRoomSelect');
      if (!sel) return;
      const rooms = STATE.rooms.slice().sort((a, b) => String(a.roomNo).localeCompare(String(b.roomNo), undefined, { numeric: true }));
      sel.innerHTML = `<option value="">-- All Rooms Summary --</option>` + rooms.map(r => `<option value="${esc(r.id)}" ${STATE.ledgerRoomId === r.id ? 'selected' : ''}>Room ${esc(r.roomNo)} — ${esc(r.occupied ? (r.tenantName || 'TENANT') : 'VACANT')}</option>`).join('');

      const rid = STATE.ledgerRoomId;
      const fromD = ($('ldFrom').value || '').trim();
      const toD = ($('ldTo').value || '').trim();

      if (!rid) {
        // Show clean All-Rooms Khata Summary!
        let totBilledAll = 0, totPaidAll = 0, totDueAll = 0;
        const rowsHtml = rooms.map(r => {
          const ld = buildRoomLedger(r.id, fromD, toD);
          totBilledAll += ld.totalDebit;
          totPaidAll += ld.totalCredit;
          totDueAll += Math.max(0, ld.closingBal);
          return `<tr>
            <td><b>Room ${esc(r.roomNo)}</b></td>
            <td>${esc(r.occupied ? (r.tenantName || 'TENANT') : 'VACANT')}</td>
            <td>${money(ld.totalDebit)}</td>
            <td style="color:var(--green);font-weight:700;">${money(ld.totalCredit)}</td>
            <td style="font-weight:900;color:${ld.closingBal > 0 ? 'var(--red)' : 'var(--green)'};">${money(ld.closingBal)}</td>
            <td><button type="button" onclick="STATE.ledgerRoomId='${esc(r.id)}';renderLedger()" class="btn pri sm"><i class="fa-solid fa-book-open"></i> Open Ledger</button></td>
          </tr>`;
        }).join('');
        $('ldKpis').innerHTML = `
          <div class="kpi"><div class="kpi-lbl">Kul Bill (All Rooms)</div><div class="kpi-val">${money(totBilledAll)}</div><div class="kpi-sub">${rooms.length} Rooms</div></div>
          <div class="kpi grn"><div class="kpi-lbl">Kul Jama (All Rooms)</div><div class="kpi-val" style="color:var(--green)">${money(totPaidAll)}</div><div class="kpi-sub">Total Collected</div></div>
          <div class="kpi red"><div class="kpi-lbl">Kul Baaki (All Rooms)</div><div class="kpi-val" style="color:var(--red)">${money(totDueAll)}</div><div class="kpi-sub">Total Pending</div></div>`;
        $('ldView').innerHTML = `<div class="tbl-wrap"><table>
          <thead><tr><th>Room</th><th>Tenant</th><th>Kul Bill (+)</th><th>Kul Jama (−)</th><th>Baaki Balance</th><th>Action</th></tr></thead>
          <tbody>${rowsHtml || `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--mut);font-weight:700;">No rooms found.</td></tr>`}</tbody>
        </table></div>`;
        return;
      }

      const ld = buildRoomLedger(rid, fromD, toD);
      if (!ld) return;
      $('ldKpis').innerHTML = `
        <div class="kpi"><div class="kpi-lbl">Kul Bijli Bill</div><div class="kpi-val" style="color:var(--amber)">${money(ld.totalElec)}</div><div class="kpi-sub">All-time electricity</div></div>
        <div class="kpi"><div class="kpi-lbl">Kul Kiraya Bill</div><div class="kpi-val" style="color:var(--blue)">${money(ld.totalRent)}</div><div class="kpi-sub">All-time rent</div></div>
        <div class="kpi"><div class="kpi-lbl">Kul Bill (+)</div><div class="kpi-val">${money(ld.totalDebit)}</div><div class="kpi-sub">Total Charged</div></div>
        <div class="kpi grn"><div class="kpi-lbl">Kul Jama (−)</div><div class="kpi-val" style="color:var(--green)">${money(ld.totalCredit)}</div><div class="kpi-sub">Total Paid + Credits</div></div>
        <div class="kpi ${ld.closingBal > 0 ? 'red' : 'grn'}"><div class="kpi-lbl">Baaki Balance</div><div class="kpi-val" style="color:${ld.closingBal > 0 ? 'var(--red)' : 'var(--green)'}">${money(ld.closingBal)}</div><div class="kpi-sub">${ld.closingBal > 0 ? 'Pending Due' : 'All Clear ✓'}</div></div>`;

      $('ldView').innerHTML = `
        <div class="card" style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 14px;">
          <div style="font-size:13.5px;font-weight:900;">Passbook: Room ${esc(ld.room.roomNo)} — ${esc(ld.room.tenantName || 'VACANT')}</div>
          <button type="button" onclick="STATE.ledgerRoomId='';$('ldSearch').value='';renderLedger()" class="btn sm">← All Rooms</button>
        </div>
        <div class="tbl-wrap"><table>
          <thead><tr><th>Date</th><th>Kya Hua (Simple Details)</th><th>Bill / Dena (+)</th><th>Jama / Diya (−)</th><th>Bacha Balance</th></tr></thead>
          <tbody>
            ${ld.rows.map(row => `<tr>
              <td style="white-space:nowrap;"><b>${esc(row.dateLbl)}</b></td>
              <td>${esc(row.desc)}</td>
              <td style="font-weight:800;color:var(--red);white-space:nowrap;">${row.debit > 0 ? money(row.debit) : '—'}</td>
              <td style="font-weight:800;color:var(--green);white-space:nowrap;">${row.credit > 0 ? money(row.credit) : '—'}</td>
              <td style="font-weight:900;white-space:nowrap;color:${row.balance > 0 ? 'var(--red)' : 'var(--green)'};">${money(row.balance)}</td>
            </tr>`).join('') || `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--mut);font-weight:700;">Is date range me koi entry nahi hai.</td></tr>`}
            <tr style="background:var(--bg2);font-weight:900;">
              <td colspan="2">TOTAL HISAAB</td>
              <td style="color:var(--red);">${money(ld.totalDebit)}</td>
              <td style="color:var(--green);">${money(ld.totalCredit)}</td>
              <td style="color:${ld.closingBal > 0 ? 'var(--red)' : 'var(--green)'};">${money(ld.closingBal)}</td>
            </tr>
          </tbody>
        </table></div>`;
    }

    async function downloadLedgerPdf(overrideRoomId) {
      const rid = overrideRoomId || STATE.ledgerRoomId;
      if (!rid) { toast('Pehle Room ya Tenant select karein', true); return; }
      const fromD = overrideRoomId ? '' : (($('ldFrom') && $('ldFrom').value) || '');
      const toD = overrideRoomId ? '' : (($('ldTo') && $('ldTo').value) || '');
      const ld = buildRoomLedger(rid, fromD, toD);
      if (!ld) return;
      toast('Building Ledger PDF...');
      const loadScript = (src, chk) => chk() ? Promise.resolve(true) : new Promise(res => { const s = document.createElement('script'); s.src = src; s.onload = () => res(chk()); s.onerror = () => res(false); document.head.appendChild(s); });
      const ok1 = await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', () => !!(window.jspdf && window.jspdf.jsPDF));
      const ok2 = ok1 && await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js', () => !!(window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API && window.jspdf.jsPDF.API.autoTable));
      if (!ok2) { toast('PDF library failed', true); return; }
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      const rs = v => 'Rs. ' + num(v).toFixed(2);
      const clean = s => String(s || '').replace(/₹/g, 'Rs.').replace(/→/g, '->');
      doc.setFillColor(15, 23, 42);
      doc.rect(14, 10, 182, 20, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(14); doc.setFont('helvetica', 'bold');
      doc.text(`${STATE.settings.buildingName || 'ANITA GODOWN'} — TENANT LEDGER / KHATA`, 18, 19);
      doc.setFontSize(9); doc.setFont('helvetica', 'normal');
      doc.text(`Room: ${ld.room.roomNo}  |  Tenant: ${ld.room.tenantName || '-'}  |  Phone: ${ld.room.tenantPhone || '-'}  |  Date: ${dmy(localToday())}`, 18, 25);
      doc.setTextColor(15, 23, 42);
      doc.autoTable({
        startY: 33, margin: { left: 14, right: 14 }, theme: 'grid',
        styles: { fontSize: 8.5, cellPadding: 2.2 },
        head: [['Total Electricity Bill', 'Total Rent Bill', 'Total Bill (+)', 'Total Paid (-)', 'Balance Due']],
        body: [[rs(ld.totalElec), rs(ld.totalRent), rs(ld.totalDebit), rs(ld.totalCredit), rs(ld.closingBal)]],
        headStyles: { fillColor: [8, 145, 178] }
      });
      doc.autoTable({
        startY: doc.lastAutoTable.finalY + 5, margin: { left: 14, right: 14 }, theme: 'grid',
        styles: { fontSize: 7.8, cellPadding: 2 },
        head: [['Date', 'Details', 'Bill (+)', 'Paid (-)', 'Balance']],
        body: ld.rows.map(r => [r.dateLbl, clean(r.desc), r.debit > 0 ? rs(r.debit) : '-', r.credit > 0 ? rs(r.credit) : '-', rs(r.balance)])
          .concat([['', 'TOTAL HISAAB', rs(ld.totalDebit), rs(ld.totalCredit), rs(ld.closingBal)]]),
        headStyles: { fillColor: [15, 23, 42] },
        columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 84 }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } }
      });
      doc.save(`Ledger_Room_${ld.room.roomNo}_${(ld.room.tenantName || 'TENANT').replace(/\s+/g, '_')}.pdf`);
    }
    function exportLedgerCsv() {
      const rid = STATE.ledgerRoomId;
      if (!rid) { toast('Pehle Room ya Tenant select karein', true); return; }
      const ld = buildRoomLedger(rid, $('ldFrom').value || '', $('ldTo').value || '');
      if (!ld) return;
      const escCsv = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
      const lines = ['Date,Details,Bill(+),Paid(-),Balance']
        .concat(ld.rows.map(r => [r.dateLbl, r.desc, r.debit, r.credit, r.balance].map(escCsv).join(',')));
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Ledger_Room_${ld.room.roomNo}.csv`; a.click();
    }
    function shareLedgerWhatsApp() {
      const rid = STATE.ledgerRoomId;
      if (!rid) { toast('Pehle Room ya Tenant select karein', true); return; }
      const ld = buildRoomLedger(rid, $('ldFrom').value || '', $('ldTo').value || '');
      if (!ld) return;
      const lines = [
        `*${STATE.settings.buildingName || 'ANITA GODOWN'} — KHATA / LEDGER*`,
        `Room: *${ld.room.roomNo}* | Tenant: *${ld.room.tenantName || '-'}*`,
        `Kul Bijli Bill: ${money(ld.totalElec)}`,
        `Kul Kiraya Bill: ${money(ld.totalRent)}`,
        `*Kul Bill (+): ${money(ld.totalDebit)}*`,
        `*Kul Jama (−): ${money(ld.totalCredit)}*`,
        `*Final Baaki Balance: ${money(ld.closingBal)}*`,
        ``,
        `*Recent Entries:*`,
        ...ld.rows.slice(-8).map(r => `• ${r.dateLbl}: ${r.debit > 0 ? '+' + money(r.debit) : '-' + money(r.credit)} (Bal ${money(r.balance)}) — ${r.desc}`)
      ].join('\n');
      const digits = String(ld.room.tenantPhone || '').replace(/\D/g, '');
      const phone = digits.length === 10 ? ('91' + digits) : digits;
      const mode = STATE.settings.waMode || 'app';
      const url = mode === 'web'
        ? (phone ? `https://wa.me/${phone}?text=${encodeURIComponent(lines)}` : `https://web.whatsapp.com/`)
        : (phone ? `whatsapp://send?phone=${phone}&text=${encodeURIComponent(lines)}` : `whatsapp://send?text=${encodeURIComponent(lines)}`);
      window.open(url, '_blank', 'noopener');
    }

    /* ── FEATURE 2: MAIN METER vs SUB-METERS LOSS / THEFT CHECK ────────── */
    function renderMainMeterLossCheck() {
      const box = $('mmLossCard');
      if (!box) return;
      const ym = STATE.activeMonth;
      const bills = getUhbvnBills();
      const mBill = bills.find(x => String(x.newDate || '').slice(0, 7) === ym) || bills[0];
      if (!mBill) { box.className = 'hidden'; box.innerHTML = ''; return; }
      const mainUnits = num(mBill.units);
      const rate = num(mBill.rate) > 0 ? num(mBill.rate) : num(STATE.settings.elecRate || 8);
      const monthBills = STATE.bills.filter(b => b.billMonth === ym);
      const subUnits = Math.round(monthBills.reduce((t, b) => t + num(b.unitsUsed), 0) * 100) / 100;
      const diff = Math.round((mainUnits - subUnits) * 100) / 100;
      const pct = mainUnits > 0 ? Math.round((diff / mainUnits) * 100) : 0;
      const lossAmt = Math.round(diff * rate * 100) / 100;
      const cls = diff <= 0 ? 'b-paid' : pct > 15 ? 'b-over' : pct > 5 ? 'b-due' : 'b-paid';
      const statusMsg = diff < 0
        ? `Sub-meters +${Math.abs(diff)}u higher than Main Meter (check reading!)`
        : pct > 15 ? `HIGH LOSS ALERT (${pct}%): Check common load / pump / theft!`
        : pct > 5 ? `Moderate common load (${pct}%): ${money(lossAmt)}`
        : `Normal / Healthy loss (${pct}%)`;
      box.className = 'card';
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
          <strong style="font-size:13.5px;"><i class="fa-solid fa-scale-balanced" style="color:var(--indigo);"></i> Main Meter vs Sub-Meters Loss Check (${esc(ym)})</strong>
          <span class="badge ${cls}">${statusMsg}</span>
        </div>
        <div class="g3" style="font-size:12px;">
          <div style="background:var(--bg2);padding:8px 10px;border-radius:12px;border:1px solid var(--line);"><div style="color:var(--mut);font-weight:700;">UHBVN Main Meter</div><div style="font-size:18px;font-weight:900;">${mainUnits} u</div></div>
          <div style="background:var(--bg2);padding:8px 10px;border-radius:12px;border:1px solid var(--line);"><div style="color:var(--mut);font-weight:700;">Sub-Meters Total (${monthBills.length} bills)</div><div style="font-size:18px;font-weight:900;color:var(--blue);">${subUnits} u</div></div>
          <div style="background:var(--bg2);padding:8px 10px;border-radius:12px;border:1px solid var(--line);"><div style="color:var(--mut);font-weight:700;">Difference / Common Load</div><div style="font-size:18px;font-weight:900;color:${pct>15?'var(--red)':diff>0?'var(--amber)':'var(--green)'};">${diff} u <span style="font-size:12px;">(${money(lossAmt)})</span></div></div>
        </div>`;
    }

    /* ── FEATURE 3: QUICK BULK METER READING ───────────────────────────── */
    function openBulkMeterModal() {
      const ym = STATE.activeMonth;
      $('bkmTitle').textContent = `QUICK BULK METER READING (${ym})`;
      $('bkmCommonDate').value = localToday();
      $('bkmErr').textContent = '';
      const occ = STATE.rooms.filter(r => r.occupied);
      if (!occ.length) { toast('No occupied rooms found', true); return; }
      $('bkmRows').innerHTML = occ.map(r => {
        const entry = getMeterEntry(r.id, ym);
        const opening = (entry && entry.prevReading != null) ? num(entry.prevReading) : num(r.currMeter);
        const val = entry ? num(entry.reading) : '';
        const dt = entry && entry.readingDate ? entry.readingDate : localToday();
        return `<div class="card" style="padding:10px 12px;background:var(--bg2);display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:space-between;">
          <div style="min-width:130px;">
            <strong style="font-size:13px;">Room ${esc(r.roomNo)} — ${esc(r.tenantName || 'TENANT')}</strong>
            <div style="font-size:11px;color:var(--mut);font-weight:700;">Opening: ${opening} · <span id="bkmUnit_${esc(r.id)}" style="color:#EA580C;">${val !== '' ? Math.max(0, Math.round((num(val)-opening)*100)/100) + ' u' : 'Pending'}</span></div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <input type="number" min="0" step="0.1" id="bkmRead_${esc(r.id)}" data-open="${opening}" value="${val}" oninput="recalcBulkRow('${esc(r.id)}')" class="fx font-bold" placeholder="New Reading" style="width:125px;padding:6px 9px;">
            <input type="date" id="bkmDate_${esc(r.id)}" value="${esc(dt)}" class="fx bkm-date" style="width:145px;padding:6px 9px;">
          </div>
        </div>`;
      }).join('');
      $('bulkMeterModal').classList.remove('hidden');
    }
    function applyCommonBulkDate() {
      const d = $('bkmCommonDate').value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      document.querySelectorAll('.bkm-date').forEach(el => { el.value = d; });
    }
    function recalcBulkRow(roomId) {
      const inp = $('bkmRead_' + roomId);
      const out = $('bkmUnit_' + roomId);
      if (!inp || !out) return;
      const opening = num(inp.getAttribute('data-open'));
      const raw = inp.value.trim();
      if (raw === '') { out.textContent = 'Pending'; out.style.color = '#EA580C'; return; }
      const curr = num(raw);
      if (curr < opening) { out.textContent = 'Invalid (< opening)'; out.style.color = 'var(--red)'; return; }
      out.textContent = `${Math.round((curr - opening) * 100) / 100} u`;
      out.style.color = 'var(--green)';
    }
    async function saveBulkMeterReadings() {
      const ym = STATE.activeMonth;
      const occ = STATE.rooms.filter(r => r.occupied);
      const autoBill = $('bkmAutoBill').checked;
      let savedCount = 0;
      $('bkmSaveBtn').disabled = true;
      $('bkmErr').textContent = '';
      try {
        for (const r of occ) {
          const inp = $('bkmRead_' + r.id);
          const dtInp = $('bkmDate_' + r.id);
          if (!inp || !dtInp) continue;
          const raw = inp.value.trim();
          const dt = (dtInp.value || '').trim();
          if (raw === '') continue;
          const opening = num(inp.getAttribute('data-open'));
          const curr = num(raw);
          if (curr < opening) { $('bkmErr').textContent = `Room ${r.roomNo}: New reading opening (${opening}) se kam nahi ho sakti.`; return; }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) { $('bkmErr').textContent = `Room ${r.roomNo}: Valid reading date select karein.`; return; }
          await saveMeterEntry(r.id, ym, curr, dt, opening);
          savedCount++;
        }
        if (!savedCount) { $('bkmErr').textContent = 'Kam se kam ek room ki reading enter karein.'; return; }
        closeModal('bulkMeterModal');
        if (autoBill) await generateMonthBills();
        else toast(`${savedCount} room reading(s) saved for ${ym}`);
        renderAll();
      } catch (e) { $('bkmErr').textContent = e.message; }
      finally { $('bkmSaveBtn').disabled = false; }
    }

    /* ── FEATURE 4: SMART CHECKOUT & DEPOSIT SETTLEMENT ────────────────── */
    function openCheckoutModal(roomId) {
      const r = STATE.rooms.find(x => x.id === roomId);
      if (!r) return;
      const ym = STATE.activeMonth;
      const pSplit = calcRoomPendingSplit(r.id, ym);
      const b = STATE.bills.find(x => x.roomId === r.id && x.billMonth === ym);
      const rate = r.elecRateOverride != null ? num(r.elecRateOverride) : num(STATE.settings.elecRate || 8);
      $('coRoomId').value = r.id;
      $('coTitle').textContent = `CHECKOUT — ROOM ${r.roomNo} (${r.tenantName || 'TENANT'})`;
      $('coDate').value = localToday();
      $('coDeposit').value = num(r.securityDeposit);
      $('coPrevRent').value = pSplit.prevRent;
      $('coPrevElec').value = pSplit.prevElec;
      $('coCurrRent').value = b ? billSplitBreakdown(b).currRent : num(r.baseRent);
      $('coDamage').value = 0;
      $('coPrevMeter').value = num(r.currMeter);
      $('coFinalMeter').value = num(r.currMeter);
      $('coRate').value = rate;
      $('coNotes').value = '';
      $('coErr').textContent = '';
      recalcCheckout();
      $('checkoutModal').classList.remove('hidden');
    }
    function recalcCheckout() {
      const dep = num($('coDeposit').value);
      const prevR = num($('coPrevRent').value);
      const prevE = num($('coPrevElec').value);
      const currR = num($('coCurrRent').value);
      const dmg = num($('coDamage').value);
      const pm = num($('coPrevMeter').value);
      const fm = Math.max(pm, num($('coFinalMeter').value));
      const units = Math.round((fm - pm) * 100) / 100;
      const rate = num($('coRate').value);
      const finalElec = Math.round(units * rate * 100) / 100;
      const totalDeduct = Math.round((prevR + prevE + currR + finalElec + dmg) * 100) / 100;
      const net = Math.round((dep - totalDeduct) * 100) / 100;
      $('coSummary').innerHTML = `
        <div style="display:flex;justify-content:space-between;"><span>Final Electricity (${pm} → ${fm} = ${units}u × ₹${rate})</span><b>${money(finalElec)}</b></div>
        <div style="display:flex;justify-content:space-between;"><span>Total Deductions (Rent + Bijli + Damage)</span><b style="color:var(--red);">${money(totalDeduct)}</b></div>
        <div style="display:flex;justify-content:space-between;"><span>Security Deposit Held</span><b style="color:var(--blue);">${money(dep)}</b></div>
        <div style="display:flex;justify-content:space-between;padding-top:6px;border-top:1px dashed var(--line);font-size:15px;font-weight:900;">
          <span>${net >= 0 ? 'REFUND TO TENANT' : 'COLLECT FROM TENANT'}</span>
          <span style="color:${net >= 0 ? 'var(--green)' : 'var(--red)'};">${money(Math.abs(net))}</span>
        </div>`;
      return { dep, prevR, prevE, currR, dmg, pm, fm, units, rate, finalElec, totalDeduct, net };
    }
    async function confirmCheckoutRoom() {
      const id = $('coRoomId').value;
      const r = STATE.rooms.find(x => x.id === id);
      if (!r) return;
      const calc = recalcCheckout();
      if (!confirm(`Confirm checkout for Room ${r.roomNo} (${r.tenantName || 'TENANT'})?\n${calc.net >= 0 ? 'Refund: ' + money(calc.net) : 'Collect: ' + money(Math.abs(calc.net))}`)) return;
      $('coConfirmBtn').disabled = true;
      try {
        const extra = Object.assign({}, STATE.settings.extra || {});
        const checkouts = Array.isArray(extra.checkouts) ? extra.checkouts.slice() : [];
        checkouts.unshift({
          id: 'co-' + Date.now(), roomId: r.id, roomNo: r.roomNo, tenantName: r.tenantName,
          date: $('coDate').value || localToday(), ...calc, notes: $('coNotes').value.trim()
        });
        extra.checkouts = checkouts.slice(0, 100);
        const ob = Object.assign({}, extra.openingBalances || {});
        ob[r.id] = { rent: 0, elec: 0 };
        extra.openingBalances = ob;
        const nextSettings = Object.assign({}, STATE.settings, { extra });
        if (!STATE.nomig && !STATE.offline) await rpc('rent_settings_save', { p_row: nextSettings });
        STATE.settings = nextSettings;

        const updatedRoom = Object.assign({}, r, {
          occupied: false, currMeter: calc.fm, tenantName: '', tenantPhone: '',
          checkInDate: '', securityDeposit: 0, agreementExpiry: '', policeStatus: 'PENDING', idPhoto: null
        });
        if (!STATE.nomig && !STATE.offline) {
          const d = await rpc('rent_room_save', { p_row: updatedRoom });
          if (d.row) Object.assign(updatedRoom, d.row);
        }
        const idx = STATE.rooms.findIndex(x => x.id === r.id);
        if (idx >= 0) STATE.rooms[idx] = updatedRoom;
        saveOfflineSnapshot();
        closeModal('checkoutModal');
        toast(`Room ${r.roomNo} checked out & marked Vacant!`);
        renderAll();
      } catch (e) { $('coErr').textContent = e.message; }
      finally { $('coConfirmBtn').disabled = false; }
    }
    async function downloadCheckoutPdf() {
      const r = STATE.rooms.find(x => x.id === $('coRoomId').value);
      if (!r) return;
      const calc = recalcCheckout();
      const loadScript = (src, chk) => chk() ? Promise.resolve(true) : new Promise(res => { const s = document.createElement('script'); s.src = src; s.onload = () => res(chk()); s.onerror = () => res(false); document.head.appendChild(s); });
      const ok1 = await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', () => !!(window.jspdf && window.jspdf.jsPDF));
      const ok2 = ok1 && await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js', () => !!(window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API && window.jspdf.jsPDF.API.autoTable));
      if (!ok2) { toast('PDF library failed', true); return; }
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      const rs = v => 'Rs. ' + num(v).toFixed(2);
      doc.setFontSize(15); doc.setFont('helvetica', 'bold');
      doc.text(`${STATE.settings.buildingName || 'ANITA GODOWN'} — FINAL SETTLEMENT`, 14, 16);
      doc.setFontSize(10); doc.setFont('helvetica', 'normal');
      doc.text(`Room: ${r.roomNo}  |  Tenant: ${r.tenantName || '-'}  |  Checkout: ${dmy($('coDate').value)}`, 14, 24);
      doc.autoTable({
        startY: 30, margin: { left: 14, right: 14 }, theme: 'grid',
        head: [['Particulars', 'Amount']],
        body: [
          ['Security Deposit Held', rs(calc.dep)],
          ['Less: Pending Previous Rent', rs(calc.prevR)],
          ['Less: Pending Previous Electricity', rs(calc.prevE)],
          ['Less: Final Month Rent', rs(calc.currR)],
          [`Less: Final Electricity (${calc.pm} -> ${calc.fm} = ${calc.units}u @ Rs.${calc.rate})`, rs(calc.finalElec)],
          ['Less: Damage / Painting / Cleaning', rs(calc.dmg)],
          ['TOTAL DEDUCTIONS', rs(calc.totalDeduct)],
          [calc.net >= 0 ? 'NET REFUND TO TENANT' : 'NET COLLECT FROM TENANT', rs(Math.abs(calc.net))]
        ],
        headStyles: { fillColor: [15, 23, 42] }
      });
      doc.save(`Settlement_Room_${r.roomNo}_${$('coDate').value || localToday()}.pdf`);
    }

    /* ── FEATURE 5: TENANT PAYMENT PROOFS & APPROVALS ──────────────────── */
    function getPaymentProofs() {
      const list = STATE.settings && STATE.settings.extra && Array.isArray(STATE.settings.extra.paymentProofs)
        ? STATE.settings.extra.paymentProofs : [];
      return list;
    }
    function setProofPhoto(dataUrl) {
      STATE.proofShot = dataUrl || null;
      const img = $('tpPrfPreview'), clr = $('tpPrfClear');
      if (img) { img.src = STATE.proofShot || ''; img.classList.toggle('hidden', !STATE.proofShot); }
      if (clr) clr.classList.toggle('hidden', !STATE.proofShot);
    }
    async function submitTenantProof(billId, billMonth) {
      const elecAmt = Math.max(0, num($('tpPrfElec').value));
      const rentAmt = Math.max(0, num($('tpPrfRent').value));
      const utr = ($('tpPrfUtr').value || '').trim();
      const payDate = ($('tpPrfDate').value || localToday());
      const note = ($('tpPrfNote').value || '').trim();
      const total = Math.round((elecAmt + rentAmt) * 100) / 100;
      if (total <= 0) { $('tpPrfErr').textContent = 'Bijli ya Rent paid amount enter karein.'; return; }
      if (!utr) { $('tpPrfErr').textContent = 'UTR / Reference number required.'; return; }
      $('tpPrfBtn').disabled = true; $('tpPrfErr').textContent = '';
      try {
        if (STATE.tenantServerMode && SUPABASE_URL && SUPABASE_ANON) {
          const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/rent_tenant_submit_proof', {
            method: 'POST',
            headers: SUPABASE_ANON.split('.').length === 3
              ? { 'Content-Type': 'application/json', apikey: SUPABASE_ANON, Authorization: 'Bearer ' + SUPABASE_ANON }
              : { 'Content-Type': 'application/json', apikey: SUPABASE_ANON },
            body: JSON.stringify({
              p_room_no: STATE.tenantRoomNo, p_password: STATE.tenantSessionPass,
              p_bill_id: billId, p_bill_month: billMonth,
              p_elec_amt: elecAmt, p_rent_amt: rentAmt,
              p_utr: utr, p_pay_date: payDate,
              p_screenshot: STATE.proofShot, p_note: note
            })
          });
          const d = await r.json().catch(() => null);
          if (!r.ok || !d || !d.success) throw new Error((d && d.error) || 'Submit failed');
          const extra = Object.assign({}, STATE.settings.extra || {});
          extra.paymentProofs = [d.proof].concat(getPaymentProofs());
          STATE.settings = Object.assign({}, STATE.settings, { extra });
        } else {
          const tr = STATE.rooms.find(x => x.id === STATE.tenantRoomId);
          const prf = {
            id: 'prf-' + Date.now(), roomId: STATE.tenantRoomId, roomNo: tr ? tr.roomNo : '',
            tenantName: tr ? tr.tenantName : '', billId, billMonth,
            elecAmount: elecAmt, rentAmount: rentAmt, amount: total,
            utr, payDate, screenshot: STATE.proofShot, note, status: 'PENDING', createdAt: new Date().toISOString()
          };
          const extra = Object.assign({}, STATE.settings.extra || {});
          extra.paymentProofs = [prf].concat(getPaymentProofs());
          const next = Object.assign({}, STATE.settings, { extra });
          if (!STATE.nomig && !STATE.offline) await rpc('rent_settings_save', { p_row: next });
          STATE.settings = next;
          saveOfflineSnapshot();
        }
        STATE.proofShot = null;
        toast('Payment proof submitted for Owner approval!');
        renderTenantPortal();
      } catch (e) { $('tpPrfErr').textContent = e.message; }
      finally { $('tpPrfBtn').disabled = false; }
    }
    function openProofsModal() {
      const list = getPaymentProofs();
      $('proofsList').innerHTML = list.length ? list.map(p => `
        <div class="card" style="background:var(--bg2);display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            ${p.screenshot ? `<a href="${esc(p.screenshot)}" target="_blank"><img src="${esc(p.screenshot)}" class="thumb" alt="UPI Proof"></a>` : ''}
            <div style="font-size:12px;">
              <div><strong>Room ${esc(p.roomNo)} — ${esc(p.tenantName || 'TENANT')}</strong> <span class="badge ${p.status==='APPROVED'?'b-paid':p.status==='REJECTED'?'b-over':'b-due'}">${esc(p.status)}</span></div>
              <div><b>${money(p.amount)}</b> (Bijli: ${money(p.elecAmount)} + Rent: ${money(p.rentAmount)}) · ${esc(p.billMonth)}</div>
              <div style="color:var(--mut);">UTR: <b>${esc(p.utr || '-')}</b> · Date: ${esc(dmy(p.payDate))} ${p.note ? '· ' + esc(p.note) : ''}</div>
            </div>
          </div>
          ${p.status === 'PENDING' ? `<div style="display:flex;gap:6px;">
            <button type="button" onclick="approvePaymentProof('${esc(p.id)}')" class="btn grn sm"><i class="fa-solid fa-check"></i> Approve</button>
            <button type="button" onclick="rejectPaymentProof('${esc(p.id)}')" class="btn red sm">Reject</button>
          </div>` : ''}
        </div>`).join('') : `<div style="text-align:center;color:var(--mut);font-weight:700;padding:24px;">No tenant payment proofs submitted yet.</div>`;
      $('proofsModal').classList.remove('hidden');
    }
    async function approvePaymentProof(proofId) {
      const list = getPaymentProofs().slice();
      const prf = list.find(x => x.id === proofId);
      if (!prf || prf.status !== 'PENDING') return;
      const b = STATE.bills.find(x => x.id === prf.billId || (x.roomId === prf.roomId && x.billMonth === prf.billMonth));
      if (!b) { toast('Matching bill not found for this proof!', true); return; }
      const payments = (b.payments || []).concat([{
        amount: num(prf.amount), elecAmount: num(prf.elecAmount), rentAmount: num(prf.rentAmount),
        mode: 'UPI', date: prf.payDate || localToday(), note: `UTR: ${prf.utr || 'PROOF'}`
      }]);
      const sp = billSplitBreakdown(b);
      await persistBill(Object.assign({}, b, { prevArrears: sp.prevTotal, payments }));
      prf.status = 'APPROVED';
      const extra = Object.assign({}, STATE.settings.extra || {}, { paymentProofs: list });
      const next = Object.assign({}, STATE.settings, { extra });
      if (!STATE.nomig && !STATE.offline) await rpc('rent_settings_save', { p_row: next });
      STATE.settings = next;
      saveOfflineSnapshot();
      toast(`Approved! ${money(prf.amount)} recorded for Room ${prf.roomNo}.`);
      openProofsModal(); renderAll();
    }
    async function rejectPaymentProof(proofId) {
      if (!confirm('Reject this payment proof?')) return;
      const list = getPaymentProofs().slice();
      const prf = list.find(x => x.id === proofId);
      if (!prf) return;
      prf.status = 'REJECTED';
      const extra = Object.assign({}, STATE.settings.extra || {}, { paymentProofs: list });
      const next = Object.assign({}, STATE.settings, { extra });
      if (!STATE.nomig && !STATE.offline) await rpc('rent_settings_save', { p_row: next });
      STATE.settings = next;
      saveOfflineSnapshot();
      toast('Proof rejected');
      openProofsModal(); renderAll();
    }

    /* ── FEATURE 6: 11-MONTH AGREEMENT RENEWAL & RENT INCREMENT ────────── */
    function roomRenewalInfo(r) {
      if (!r || !r.occupied) return { due: false, reason: '' };
      const expDays = roomExpiringDays(r);
      if (expDays !== null && expDays <= 30) {
        return { due: true, reason: expDays < 0 ? `Agreement expired ${Math.abs(expDays)}d ago` : `Agreement expires in ${expDays}d` };
      }
      if (r.checkInDate && /^\d{4}-\d{2}-\d{2}$/.test(String(r.checkInDate).slice(0, 10))) {
        const ci = new Date(r.checkInDate + 'T00:00:00');
        const now = new Date(localToday() + 'T00:00:00');
        const months = (now.getFullYear() - ci.getFullYear()) * 12 + (now.getMonth() - ci.getMonth());
        if (months >= 11) return { due: true, reason: `${months} months completed` };
      }
      return { due: false, reason: '' };
    }
    function renderRoomRenewals() {
      const box = $('roomRenewalBox');
      if (!box) return;
      const list = STATE.rooms.map(r => ({ r, info: roomRenewalInfo(r) })).filter(x => x.info.due);
      if (!list.length) { box.className = 'hidden'; box.innerHTML = ''; return; }
      box.className = 'card';
      box.style.borderColor = '#A5B4FC';
      box.innerHTML = `
        <strong style="font-size:13px;color:var(--indigo);display:block;margin-bottom:8px;"><i class="fa-solid fa-arrow-trend-up"></i> Agreement Renewal / Rent Increment Due (${list.length})</strong>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${list.map(({ r, info }) => {
            const p5 = Math.round(num(r.baseRent) * 1.05);
            const p10 = Math.round(num(r.baseRent) * 1.10);
            return `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:7px 10px;border-radius:12px;background:var(--bg2);border:1px solid var(--line);font-size:12px;">
              <span><b>Room ${esc(r.roomNo)} (${esc(r.tenantName)})</b> — ${esc(info.reason)} · Current: <b>${money(r.baseRent)}</b></span>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" onclick="applyRentIncrement('${esc(r.id)}', 5)" class="btn sm">+5% (${money(p5)})</button>
                <button type="button" onclick="applyRentIncrement('${esc(r.id)}', 10)" class="btn pri sm">+10% (${money(p10)})</button>
              </div>
            </div>`;
          }).join('')}
        </div>`;
    }
    async function applyRentIncrement(roomId, pct) {
      const r = STATE.rooms.find(x => x.id === roomId);
      if (!r) return;
      const newRent = Math.round(num(r.baseRent) * (1 + pct / 100));
      const exp = new Date();
      exp.setMonth(exp.getMonth() + 11);
      const newExp = exp.getFullYear() + '-' + String(exp.getMonth() + 1).padStart(2, '0') + '-' + String(exp.getDate()).padStart(2, '0');
      if (!confirm(`Increase Room ${r.roomNo} rent by +${pct}% (${money(r.baseRent)} → ${money(newRent)}) and renew agreement until ${dmy(newExp)}?`)) return;
      const updated = Object.assign({}, r, { baseRent: newRent, agreementExpiry: newExp });
      if (!STATE.nomig && !STATE.offline) {
        const d = await rpc('rent_room_save', { p_row: updated });
        if (d.row) Object.assign(updated, d.row);
      }
      const idx = STATE.rooms.findIndex(x => x.id === r.id);
      if (idx >= 0) STATE.rooms[idx] = updated;
      saveOfflineSnapshot();
      toast(`Room ${r.roomNo} rent updated to ${money(newRent)}!`);
      renderAll();
    }

    /* ── FEATURE 7: FY REPORT (APR–MAR) + 1-TAP OWNER WHATSAPP SUMMARY ─── */
    function openFyReportModal() {
      const sel = $('fySelect');
      const curY = new Date().getFullYear();
      const years = [curY - 2, curY - 1, curY, curY + 1];
      const defStart = (new Date().getMonth() >= 3) ? curY : curY - 1;
      sel.innerHTML = years.map(y => `<option value="${y}" ${y === defStart ? 'selected' : ''}>FY ${y}-${String(y + 1).slice(2)}</option>`).join('');
      renderFyReport();
      $('fyReportModal').classList.remove('hidden');
    }
    function buildFyRows(startYear) {
      const months = [];
      for (let i = 0; i < 12; i++) {
        const d = new Date(startYear, 3 + i, 1);
        const ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        const bs = STATE.bills.filter(b => b.billMonth === ym);
        const es = STATE.expenses.filter(e => String(e.expDate || '').slice(0, 7) === ym);
        const billed = bs.reduce((t, b) => t + billSplitBreakdown(b).totalDue, 0);
        const collected = bs.reduce((t, b) => t + billSplitBreakdown(b).paidTotal, 0);
        const elec = bs.reduce((t, b) => t + num(b.elecAmount), 0);
        const exp = es.reduce((t, e) => t + num(e.amount), 0);
        months.push({ ym, billed, collected, elec, exp, profit: Math.round((collected - exp) * 100) / 100 });
      }
      return months;
    }
    function renderFyReport() {
      const startY = parseInt($('fySelect').value, 10) || new Date().getFullYear();
      const rows = buildFyRows(startY);
      const totB = rows.reduce((t, r) => t + r.billed, 0);
      const totC = rows.reduce((t, r) => t + r.collected, 0);
      const totE = rows.reduce((t, r) => t + r.exp, 0);
      const totP = totC - totE;
      $('fySummaryKpis').innerHTML = `
        <div class="kpi"><div class="kpi-lbl">Annual Billed</div><div class="kpi-val">${money(totB)}</div></div>
        <div class="kpi grn"><div class="kpi-lbl">Annual Collected</div><div class="kpi-val" style="color:var(--green)">${money(totC)}</div></div>
        <div class="kpi red"><div class="kpi-lbl">Annual Expenses</div><div class="kpi-val" style="color:var(--red)">${money(totE)}</div></div>
        <div class="kpi ind"><div class="kpi-lbl">Annual Net Profit</div><div class="kpi-val" style="color:${totP>=0?'var(--indigo)':'var(--red)'}">${money(totP)}</div></div>`;
      $('fyTbody').innerHTML = rows.map(r => `<tr>
        <td><b>${esc(r.ym)}</b></td><td>${money(r.billed)}</td><td style="color:var(--green);font-weight:700;">${money(r.collected)}</td>
        <td>${money(r.elec)}</td><td style="color:var(--red);">${money(r.exp)}</td>
        <td style="font-weight:900;color:${r.profit>=0?'var(--indigo)':'var(--red)'};">${money(r.profit)}</td>
      </tr>`).join('') + `<tr style="background:var(--bg2);font-weight:900;"><td>TOTAL</td><td>${money(totB)}</td><td>${money(totC)}</td><td>${money(rows.reduce((t,r)=>t+r.elec,0))}</td><td>${money(totE)}</td><td>${money(totP)}</td></tr>`;
    }
    function exportFyCsv() {
      const startY = parseInt($('fySelect').value, 10) || new Date().getFullYear();
      const rows = buildFyRows(startY);
      const lines = ['Month,Billed,Collected,Electricity,Expenses,Net Profit']
        .concat(rows.map(r => `${r.ym},${r.billed},${r.collected},${r.elec},${r.exp},${r.profit}`));
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `FY_${startY}-${String(startY+1).slice(2)}_REPORT.csv`; a.click();
    }
    async function downloadFyPdf() {
      const startY = parseInt($('fySelect').value, 10) || new Date().getFullYear();
      const rows = buildFyRows(startY);
      const loadScript = (src, chk) => chk() ? Promise.resolve(true) : new Promise(res => { const s = document.createElement('script'); s.src = src; s.onload = () => res(chk()); s.onerror = () => res(false); document.head.appendChild(s); });
      const ok1 = await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', () => !!(window.jspdf && window.jspdf.jsPDF));
      const ok2 = ok1 && await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js', () => !!(window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API && window.jspdf.jsPDF.API.autoTable));
      if (!ok2) { toast('PDF library failed', true); return; }
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      const rs = v => 'Rs. ' + num(v).toFixed(2);
      doc.setFontSize(15); doc.setFont('helvetica', 'bold');
      doc.text(`${STATE.settings.buildingName || 'ANITA GODOWN'} — FY ${startY}-${String(startY+1).slice(2)} REPORT`, 14, 16);
      doc.autoTable({
        startY: 22, margin: { left: 14, right: 14 }, theme: 'grid',
        head: [['Month', 'Billed', 'Collected', 'Electricity', 'Expenses', 'Net Profit']],
        body: rows.map(r => [r.ym, rs(r.billed), rs(r.collected), rs(r.elec), rs(r.exp), rs(r.profit)])
          .concat([['TOTAL', rs(rows.reduce((t,r)=>t+r.billed,0)), rs(rows.reduce((t,r)=>t+r.collected,0)), rs(rows.reduce((t,r)=>t+r.elec,0)), rs(rows.reduce((t,r)=>t+r.exp,0)), rs(rows.reduce((t,r)=>t+r.profit,0))]]),
        headStyles: { fillColor: [0, 122, 255] }
      });
      doc.save(`FY_${startY}-${String(startY+1).slice(2)}_REPORT.pdf`);
    }
    function shareOwnerMonthlySummary() {
      const ym = STATE.activeMonth;
      const bills = STATE.bills.filter(b => b.billMonth === ym);
      const exps = STATE.expenses.filter(e => String(e.expDate || '').slice(0, 7) === ym);
      const billed = bills.reduce((t, b) => t + billSplitBreakdown(b).totalDue, 0);
      const prevPaidMonth = Math.round(getPrevPayments(null).filter(p => String(p.date || '').slice(0, 7) === ym).reduce((t, p) => t + num(p.amount), 0) * 100) / 100;
      const collected = Math.round((bills.reduce((t, b) => t + billSplitBreakdown(b).paidTotal, 0) + prevPaidMonth) * 100) / 100;
      const expTot = exps.reduce((t, e) => t + num(e.amount), 0);
      const pendingLines = STATE.rooms.filter(r => r.occupied).map(r => {
        const b = bills.find(x => x.roomId === r.id);
        const bal = b ? billSplitBreakdown(b).balTotal : calcRoomPendingSplit(r.id, ym).totalPrev;
        return bal > 0 ? `• Room ${r.roomNo} (${r.tenantName}): ${money(bal)}${b ? '' : ' [Unbilled Prev]'}` : null;
      }).filter(Boolean);
      const totalPending = STATE.rooms.filter(r => r.occupied).reduce((t, r) => {
        const b = bills.find(x => x.roomId === r.id);
        return t + (b ? billSplitBreakdown(b).balTotal : calcRoomPendingSplit(r.id, ym).totalPrev);
      }, 0);
      const nextU = getNextUnpaidUhbvnBill();
      const lines = [
        `*📊 ${STATE.settings.buildingName || 'ANITA GODOWN'} — MONTHLY SUMMARY (${ym})*`,
        `Total Billed: *${money(billed)}*`,
        `Collected: *${money(collected)}*`,
        `Total Pending Due: *${money(totalPending)}*`,
        `Expenses: *${money(expTot)}*`,
        `Net Profit: *${money(collected - expTot)}*`,
        pendingLines.length ? `\n*Pending Rooms:*\n${pendingLines.join('\n')}` : `\n✅ All rooms clear!`,
        nextU ? `\n⚡ UHBVN Due: ${money(nextU.amount)} on *${dmy(nextU.dueDate)}* (${daysUntilIso(nextU.dueDate)}d left)` : ''
      ].filter(Boolean).join('\n');
      const digits = String(STATE.settings.ownerPhone || '').replace(/\D/g, '');
      const phone = digits.length === 10 ? ('91' + digits) : digits;
      const mode = STATE.settings.waMode || 'app';
      const url = mode === 'web'
        ? (phone ? `https://wa.me/${phone}?text=${encodeURIComponent(lines)}` : `https://web.whatsapp.com/`)
        : (phone ? `whatsapp://send?phone=${phone}&text=${encodeURIComponent(lines)}` : `whatsapp://send?text=${encodeURIComponent(lines)}`);
      window.open(url, '_blank', 'noopener');
    }

