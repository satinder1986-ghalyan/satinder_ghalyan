    /* ── THIRD APP: OK CREDIT CLONE (DIGITAL KHATA + ANDROID CONTACTS) ── */
    const OKC_COLORS = ['#059669','#2563EB','#7C3AED','#DC2626','#D97706','#0891B2','#DB2777','#4F46E5'];
    function _okcColor(str) {
      let h = 0; const s = String(str || 'K');
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
      return OKC_COLORS[h % OKC_COLORS.length];
    }
    function _okcInitials(name) {
      const p = String(name || '?').trim().split(/\s+/).filter(Boolean);
      return p.length >= 2 ? (p[0][0] + p[1][0]).toUpperCase() : String(p[0] || '?').slice(0, 2).toUpperCase();
    }
    function _okcPhone10(raw) {
      const d = String(raw || '').replace(/\D/g, '');
      if (d.length >= 10) return d.slice(-10);
      return d;
    }
    function _okcWaPhone(raw) {
      const d = String(raw || '').replace(/\D/g, '');
      if (!d) return '';
      return d.length === 10 ? ('91' + d) : d;
    }
    function _okcRelDate(iso) {
      if (!iso) return '';
      const today = localToday();
      if (iso === today) return 'Today';
      const t = new Date(today + 'T00:00:00'), d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
      const diff = Math.round((t - d) / 86400000);
      if (diff === 1) return 'Yesterday';
      if (diff > 1 && diff <= 6) return diff + 'd ago';
      return dmy(iso);
    }
    function _okcNowTime() {
      const d = new Date();
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }
    function _okcFmtTime12(hm) {
      const m = /^(\d{1,2}):(\d{2})/.exec(String(hm || ''));
      if (!m) return '';
      let h = parseInt(m[1], 10);
      const ap = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      return `${h}:${m[2]} ${ap}`;
    }

    function getOkCreditData() {
      const raw = (STATE.settings && STATE.settings.extra && STATE.settings.extra.okCredit) || {};
      const books = Array.isArray(raw.books) && raw.books.length
        ? raw.books
        : [{ id: 'book-default', name: 'MY KHATA', upiId: '', phone: '' }];
      const activeBookId = books.some(b => b.id === (STATE.okcBookId || raw.activeBookId))
        ? (STATE.okcBookId || raw.activeBookId)
        : books[0].id;
      STATE.okcBookId = activeBookId;
      return {
        books,
        activeBookId,
        customers: Array.isArray(raw.customers) ? raw.customers : [],
        txns: Array.isArray(raw.txns) ? raw.txns : [],
        deals: Array.isArray(raw.deals) ? raw.deals : []
      };
    }
    function getActiveOkcBook() {
      const d = getOkCreditData();
      return d.books.find(b => b.id === d.activeBookId) || d.books[0];
    }
    async function _optimizeOkCreditAssets(okc) {
      if (!okc) return okc;
      const customers = [];
      for (const c of (okc.customers || [])) {
        const nc = Object.assign({}, c);
        if (nc.photo && /^data:image\//i.test(nc.photo)) nc.photo = await _uploadToVaultStorage(nc.photo, 'okc_c');
        customers.push(nc);
      }
      const txns = [];
      for (const t of (okc.txns || [])) {
        const nt = Object.assign({}, t);
        if (nt.photo && /^data:image\//i.test(nt.photo)) nt.photo = await _uploadToVaultStorage(nt.photo, 'okc_t');
        txns.push(nt);
      }
      const deals = [];
      for (const d of (okc.deals || [])) {
        const nd = Object.assign({}, d);
        if (nd.photo && /^data:image\//i.test(nd.photo)) nd.photo = await _uploadToVaultStorage(nd.photo, 'deal');
        const pays = [];
        for (const p of (nd.payments || [])) {
          const np = Object.assign({}, p);
          if (np.photo && /^data:image\//i.test(np.photo)) np.photo = await _uploadToVaultStorage(np.photo, 'dealp');
          pays.push(np);
        }
        nd.payments = pays;
        deals.push(nd);
      }
      return {
        books: okc.books || [],
        activeBookId: okc.activeBookId || 'book-default',
        customers,
        txns,
        deals
      };
    }
    function saveOkCreditDataBg(nextOkc) {
      const prev = getOkCreditData();
      const merged = {
        books: nextOkc.books != null ? nextOkc.books : prev.books,
        activeBookId: nextOkc.activeBookId != null ? nextOkc.activeBookId : prev.activeBookId,
        customers: nextOkc.customers != null ? nextOkc.customers : prev.customers,
        txns: nextOkc.txns != null ? nextOkc.txns : prev.txns,
        deals: nextOkc.deals != null ? nextOkc.deals : prev.deals
      };
      const extra = Object.assign({}, STATE.settings.extra || {}, { okCredit: merged });
      STATE.settings = Object.assign({}, STATE.settings, { extra });
      saveOfflineSnapshot();
      _bgSyncPending++;
      _runBgDocsSync();
    }

    function calcOkcCustStats(custId, txnsOpt) {
      const txns = (txnsOpt || getOkCreditData().txns).filter(t => t.customerId === custId);
      let totalGave = 0, totalGot = 0, lastDate = '', lastTs = '', lastTx = null;
      txns.forEach(t => {
        const a = num(t.amount);
        if (t.type === 'GAVE') totalGave += a;
        else totalGot += a;
        const key = (t.date || '') + 'T' + (t.time || '00:00') + '_' + (t.createdAt || '');
        if (key >= lastTs) { lastTs = key; lastDate = t.date || ''; lastTx = t; }
      });
      const bal = Math.round((totalGave - totalGot) * 100) / 100;
      return { totalGave: num(totalGave), totalGot: num(totalGot), bal, count: txns.length, lastDate, lastTx };
    }
    function calcOkcSummary(bookId) {
      const okc = getOkCreditData();
      const bid = bookId || okc.activeBookId;
      const custs = okc.customers.filter(c => (c.bookId || 'book-default') === bid);
      const txns = okc.txns.filter(t => (t.bookId || 'book-default') === bid);
      let totalGet = 0, totalGive = 0, dueTodayCount = 0;
      const today = localToday();
      custs.forEach(c => {
        const st = calcOkcCustStats(c.id, txns);
        if (st.bal > 0) totalGet += st.bal;
        else if (st.bal < 0) totalGive += Math.abs(st.bal);
        if (st.bal > 0 && c.dueDate && c.dueDate <= today) dueTodayCount++;
      });
      return {
        custCount: custs.length,
        totalGet: num(totalGet),
        totalGive: num(totalGive),
        net: num(totalGet - totalGive),
        dueTodayCount
      };
    }

    function switchOkcTab(tab) {
      STATE.okcTab = tab === 'deals' ? 'deals' : 'khata';
      if (STATE.okcTab === 'khata') STATE.okcDealId = null;
      else STATE.okcCustId = null;
      $('okcTabKhata').classList.toggle('active', STATE.okcTab === 'khata');
      $('okcTabDeals').classList.toggle('active', STATE.okcTab === 'deals');
      renderOkCreditApp();
    }

    function renderOkCreditApp() {
      const book = getActiveOkcBook();
      if ($('okcBookTitle')) $('okcBookTitle').textContent = book ? book.name : 'MY KHATA';
      const tab = STATE.okcTab === 'deals' ? 'deals' : 'khata';
      $('okcTabKhata').classList.toggle('active', tab === 'khata');
      $('okcTabDeals').classList.toggle('active', tab === 'deals');
      const inLedger = tab === 'khata' && !!STATE.okcCustId;
      const inDealDetail = tab === 'deals' && !!STATE.okcDealId;
      $('okcSubNavWrap').classList.toggle('hidden', inLedger || inDealDetail);
      $('okcHomeView').classList.toggle('hidden', !(tab === 'khata' && !inLedger));
      $('okcLedgerView').classList.toggle('hidden', !inLedger);
      $('okcDealsView').classList.toggle('hidden', !(tab === 'deals' && !inDealDetail));
      $('okcDealDetailView').classList.toggle('hidden', !inDealDetail);
      if (inLedger) renderOkcLedgerView();
      else if (inDealDetail) renderOkcDealDetailView();
      else if (tab === 'deals') {
        renderOkcDealsKpis();
        renderOkcDealsList();
      } else {
        renderOkcHeroAndAlerts();
        renderOkcCustomerList();
      }
      if (typeof paintLauncherStats === 'function') paintLauncherStats();
    }
    function renderOkcHeroAndAlerts() {
      const okc = getOkCreditData();
      const s = calcOkcSummary(okc.activeBookId);
      $('okcHeroStats').innerHTML = `
        <div class="okc-stat get">
          <div class="kpi-lbl" style="color:#15803D;"><i class="fa-solid fa-arrow-down"></i> You'll Get (Lena)</div>
          <div class="kpi-val" style="color:#16A34A;">${money(s.totalGet)}</div>
          <div class="kpi-sub">Total receivable</div>
        </div>
        <div class="okc-stat give">
          <div class="kpi-lbl" style="color:#B91C1C;"><i class="fa-solid fa-arrow-up"></i> You'll Give (Dena)</div>
          <div class="kpi-val" style="color:#DC2626;">${money(s.totalGive)}</div>
          <div class="kpi-sub">Total payable</div>
        </div>
        <div class="okc-stat net">
          <div>
            <div class="kpi-lbl" style="color:var(--blue);">Net Balance</div>
            <div class="kpi-sub">${s.custCount} Parties in Khata</div>
          </div>
          <div class="kpi-val" style="color:${s.net >= 0 ? '#16A34A' : '#DC2626'};">${money(Math.abs(s.net))} <span style="font-size:11px;font-weight:800;">${s.net > 0 ? 'GET' : s.net < 0 ? 'GIVE' : 'OK'}</span></div>
        </div>`;

      const banner = $('okcDueBanner');
      if (s.dueTodayCount > 0) {
        banner.className = 'alert-strip';
        banner.style.marginBottom = '0';
        banner.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;width:100%;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:12px;color:#B91C1C;"><i class="fa-solid fa-bell"></i> ${s.dueTodayCount} Customer${s.dueTodayCount > 1 ? 's' : ''} ka Payment Aaj / Overdue hai!</strong>
          <button type="button" onclick="setOkcFilter('DUE')" class="btn red sm">Show Due List</button>
        </div>`;
      } else {
        banner.className = 'hidden';
        banner.innerHTML = '';
      }
    }
    function setOkcFilter(f) {
      STATE.okcFilter = f || 'ALL';
      STATE.okcCustId = null;
      document.querySelectorAll('#okcFilterPills .pill').forEach(p => p.classList.toggle('active', p.dataset.f === STATE.okcFilter));
      renderOkCreditApp();
    }
    function renderOkcCustomerList() {
      const okc = getOkCreditData();
      const bid = okc.activeBookId;
      const q = ($('okcSearch') ? $('okcSearch').value : '').trim().toLowerCase();
      const today = localToday();
      const txns = okc.txns.filter(t => (t.bookId || 'book-default') === bid);

      let rows = okc.customers
        .filter(c => (c.bookId || 'book-default') === bid)
        .map(c => ({ c, st: calcOkcCustStats(c.id, txns) }));

      if (q) rows = rows.filter(({ c }) => [c.name, c.phone, c.address, c.email].join(' ').toLowerCase().includes(q));
      const f = STATE.okcFilter || 'ALL';
      if (f === 'GET') rows = rows.filter(x => x.st.bal > 0);
      else if (f === 'GIVE') rows = rows.filter(x => x.st.bal < 0);
      else if (f === 'SETTLED') rows = rows.filter(x => x.st.bal === 0);
      else if (f === 'SUPPLIER') rows = rows.filter(x => x.c.type === 'SUPPLIER');
      else if (f === 'DUE') rows = rows.filter(x => x.st.bal > 0 && x.c.dueDate && x.c.dueDate <= today);

      const sort = STATE.okcSort || 'latest';
      if (sort === 'high') rows.sort((a, b) => Math.abs(b.st.bal) - Math.abs(a.st.bal));
      else if (sort === 'name') rows.sort((a, b) => String(a.c.name || '').localeCompare(String(b.c.name || '')));
      else if (sort === 'due') rows.sort((a, b) => String(a.c.dueDate || '9999-99-99').localeCompare(String(b.c.dueDate || '9999-99-99')));
      else rows.sort((a, b) => String(b.st.lastDate || b.c.updatedAt || '').localeCompare(String(a.st.lastDate || a.c.updatedAt || '')));

      if (!rows.length) {
        $('okcCustList').innerHTML = `<div class="card" style="text-align:center;padding:34px 18px;">
          <div style="font-size:34px;color:#059669;margin-bottom:8px;"><i class="fa-solid fa-book-open"></i></div>
          <div style="font-size:15px;font-weight:900;margin-bottom:4px;">Koi customer nahi mila</div>
          <div style="font-size:12px;color:var(--mut);margin-bottom:14px;">Phone Contacts se direct import karein ya naya customer add karein!</div>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
            <button type="button" onclick="importBulkAndroidContacts()" class="btn grn"><i class="fa-solid fa-address-book"></i> Import Phone Contacts</button>
            <button type="button" onclick="openOkcCustModal()" class="btn pri"><i class="fa-solid fa-user-plus"></i> Add Customer</button>
          </div>
        </div>`;
        return;
      }

      $('okcCustList').innerHTML = rows.map(({ c, st }) => {
        const av = c.photo
          ? `<img src="${esc(c.photo)}" class="okc-avatar" alt="${esc(c.name)}">`
          : `<div class="okc-avatar" style="background:${_okcColor(c.name)};">${esc(_okcInitials(c.name))}</div>`;
        const balColor = st.bal > 0 ? '#16A34A' : st.bal < 0 ? '#DC2626' : 'var(--mut)';
        const balLbl = st.bal > 0 ? "You'll Get" : st.bal < 0 ? "You'll Give" : 'Settled';
        const lastSnippet = st.lastTx
          ? `${st.lastTx.type === 'GAVE' ? 'Gave' : 'Got'} ${money(st.lastTx.amount)} · ${_okcRelDate(st.lastDate)}`
          : (c.phone || 'Tap to add entry');
        let dueBadge = '';
        if (st.bal > 0 && c.dueDate) {
          const dl = daysUntilIso(c.dueDate);
          if (dl < 0) dueBadge = `<span class="badge b-over">Overdue ${Math.abs(dl)}d</span>`;
          else if (dl === 0) dueBadge = `<span class="badge b-over">Due Today</span>`;
          else if (dl <= 3) dueBadge = `<span class="badge b-due">Due ${dl}d</span>`;
          else dueBadge = `<span class="badge b-part">Due ${dmy(c.dueDate)}</span>`;
        }
        return `<div class="okc-cust-row" onclick="openOkcLedger('${esc(c.id)}')">
          <div style="display:flex;align-items:center;gap:11px;min-width:0;flex:1;">
            ${av}
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span style="font-size:14.5px;font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c.name)}</span>
                ${c.type === 'SUPPLIER' ? `<span class="badge b-part">Supplier</span>` : ''}
                ${dueBadge}
              </div>
              <div style="font-size:11.5px;color:var(--mut);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;">${esc(lastSnippet)}</div>
            </div>
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div style="font-size:16px;font-weight:900;color:${balColor};font-variant-numeric:tabular-nums;">${money(Math.abs(st.bal))}</div>
            <div style="font-size:10.5px;font-weight:800;color:${balColor};">${balLbl}</div>
          </div>
        </div>`;
      }).join('');
    }

    function openOkcLedger(custId) {
      STATE.okcCustId = custId;
      renderOkCreditApp();
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    function closeOkcLedger() {
      STATE.okcCustId = null;
      renderOkCreditApp();
    }
    function renderOkcLedgerView() {
      const okc = getOkCreditData();
      const c = okc.customers.find(x => x.id === STATE.okcCustId);
      if (!c) { STATE.okcCustId = null; renderOkCreditApp(); return; }
      const txns = okc.txns
        .filter(t => t.customerId === c.id)
        .slice()
        .sort((a, b) => {
          const ka = (a.date || '') + 'T' + (a.time || '00:00') + '_' + (a.createdAt || '');
          const kb = (b.date || '') + 'T' + (b.time || '00:00') + '_' + (b.createdAt || '');
          return ka.localeCompare(kb);
        });
      const st = calcOkcCustStats(c.id, txns);
      const av = c.photo
        ? `<img src="${esc(c.photo)}" class="okc-avatar" alt="${esc(c.name)}">`
        : `<div class="okc-avatar" style="background:${_okcColor(c.name)};">${esc(_okcInitials(c.name))}</div>`;

      $('okcLedgerHdr').innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <button type="button" onclick="closeOkcLedger()" class="btn sm"><i class="fa-solid fa-arrow-left"></i></button>
          ${av}
          <div style="min-width:0;">
            <div style="font-size:15.5px;font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c.name)}</div>
            <div style="font-size:11.5px;color:var(--mut);font-weight:700;">${c.phone ? esc(c.phone) : 'No phone'} ${c.type === 'SUPPLIER' ? '· Supplier' : ''}</div>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${c.phone ? `<a href="tel:${esc(_okcPhone10(c.phone))}" class="ico-btn sky" title="Call"><i class="fa-solid fa-phone"></i></a>` : ''}
          <button type="button" onclick="openOkcCustModal('${esc(c.id)}')" class="btn sm" title="Edit"><i class="fa-solid fa-pen"></i></button>
          <button type="button" onclick="downloadOkcCustomerPdf(false)" class="btn amb sm" title="PDF Statement"><i class="fa-solid fa-file-pdf"></i> PDF</button>
          <button type="button" onclick="downloadOkcCustomerPdf(true)" class="btn grn sm" title="Share PDF"><i class="fa-solid fa-share-nodes"></i></button>
        </div>
      </div>`;

      const balColor = st.bal > 0 ? '#16A34A' : st.bal < 0 ? '#DC2626' : 'var(--mut)';
      const balTitle = st.bal > 0 ? "You'll Get (Lena Hai)" : st.bal < 0 ? "You'll Give (Dena Hai)" : 'Account Settled (₹0)';
      $('okcLedgerBalCard').innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div>
          <div style="font-size:11px;font-weight:800;color:var(--mut);text-transform:uppercase;">${balTitle}</div>
          <div style="font-size:24px;font-weight:900;color:${balColor};">${money(Math.abs(st.bal))}</div>
          <div style="font-size:11px;font-weight:700;color:var(--mut);">Total Gave: <b style="color:#DC2626;">${money(st.totalGave)}</b> · Total Got: <b style="color:#16A34A;">${money(st.totalGot)}</b></div>
          ${c.dueDate && st.bal > 0 ? `<div style="font-size:11px;font-weight:800;color:#D97706;margin-top:2px;"><i class="fa-solid fa-bell"></i> Collection Date: ${dmy(c.dueDate)} ${c.dueNote ? '— ' + esc(c.dueNote) : ''}</div>` : ''}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" onclick="openOkcRemModal()" class="btn amb sm"><i class="fa-solid fa-bell"></i> Due Date</button>
          <button type="button" onclick="openOkcQrModal()" class="btn sm" style="border-color:#059669;color:#059669;"><i class="fa-solid fa-qrcode"></i> QR</button>
          <button type="button" onclick="sendOkcCustomerReminder('wa_text')" class="btn grn sm" title="Open customer WhatsApp chat directly"><i class="fa-brands fa-whatsapp"></i> Remind</button>
          <button type="button" onclick="sendOkcCustomerReminder('wa')" class="btn amb sm" title="Share Reminder Card Image with Scanner"><i class="fa-solid fa-image"></i> Card</button>
          <button type="button" onclick="sendOkcCustomerReminder('sms')" class="btn sm"><i class="fa-solid fa-comment-sms"></i> SMS</button>
        </div>
      </div>`;

      if (!txns.length) {
        $('okcThread').innerHTML = `<div class="card" style="text-align:center;padding:28px;color:var(--mut);font-weight:700;">
          Abhi koi entry nahi hai.<br>Neeche <b style="color:#DC2626;">YOU GAVE ₹</b> ya <b style="color:#16A34A;">YOU GOT ₹</b> button tap karke entry add karein!
        </div>`;
        return;
      }

      let running = 0, lastDt = '';
      const html = [];
      txns.forEach(t => {
        if (t.date !== lastDt) {
          lastDt = t.date;
          html.push(`<div class="okc-date-chip">${esc(dmy(t.date) || t.date)}</div>`);
        }
        const amt = num(t.amount);
        running = Math.round((running + (t.type === 'GAVE' ? amt : -amt)) * 100) / 100;
        const isGave = t.type === 'GAVE';
        const runTxt = running > 0 ? `${money(running)} Get` : running < 0 ? `${money(Math.abs(running))} Give` : 'Settled';
        html.push(`<div class="okc-bubble-wrap ${isGave ? 'gave' : 'got'}">
          <div class="okc-bubble ${isGave ? 'gave' : 'got'}" onclick="openOkcTxModal('${isGave ? 'GAVE' : 'GOT'}','${esc(t.id)}')">
            <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;">
              <span style="font-size:18px;font-weight:900;font-variant-numeric:tabular-nums;">${money(amt)}</span>
              <span style="font-size:10px;font-weight:800;opacity:0.8;">${isGave ? 'YOU GAVE' : 'YOU GOT'}</span>
            </div>
            ${t.note ? `<div style="font-size:12px;font-weight:700;margin-top:3px;">${esc(t.note)}</div>` : ''}
            ${t.photo ? `<img src="${esc(t.photo)}" onclick="event.stopPropagation();zoomImage(this.src,'Bill Photo')" style="width:120px;max-height:90px;object-fit:cover;border-radius:10px;margin-top:6px;border:1px solid rgba(0,0,0,0.12);" alt="Bill">` : ''}
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:10px;font-weight:700;opacity:0.75;margin-top:5px;">
              <span>${esc(_okcFmtTime12(t.time) || '')} ${t.mode ? '· ' + esc(t.mode) : ''}</span>
              <span><i class="fa-solid fa-pen" style="font-size:9px;"></i></span>
            </div>
          </div>
          <div style="font-size:10px;font-weight:800;color:var(--mut);padding:0 4px;">Bal: ${runTxt}</div>
        </div>`);
      });
      $('okcThread').innerHTML = html.join('');
    }

    /* ── OKC CUSTOMER CRUD ─────────────────────────────────────────────── */
    function setOkcCustPhoto(d) {
      STATE.okcCustPhoto = d || null;
      $('okcCustPhotoPreview').src = STATE.okcCustPhoto || '';
      $('okcCustPhotoPreview').classList.toggle('hidden', !STATE.okcCustPhoto);
      $('okcCustPhotoClear').classList.toggle('hidden', !STATE.okcCustPhoto);
    }
    function openOkcCustModal(custId) {
      const okc = getOkCreditData();
      const c = custId ? okc.customers.find(x => x.id === custId) : null;
      $('okcCustId').value = c ? c.id : '';
      $('okcCustModalTitle').textContent = c ? 'EDIT CUSTOMER / SUPPLIER' : 'ADD CUSTOMER / SUPPLIER';
      $('okcCustName').value = c ? (c.name || '') : '';
      $('okcCustPhone').value = c ? (c.phone || '') : '';
      $('okcCustType').value = c ? (c.type || 'CUSTOMER') : 'CUSTOMER';
      $('okcCustEmail').value = c ? (c.email || '') : '';
      $('okcCustAddr').value = c ? (c.address || '') : '';
      setOkcCustPhoto(c ? c.photo : null);
      $('okcCustDelBtn').classList.toggle('hidden', !c);
      $('okcCustErr').textContent = '';
      $('okcCustModal').classList.remove('hidden');
    }
    function saveOkcCustomer() {
      const name = $('okcCustName').value.trim();
      if (!name) { $('okcCustErr').textContent = 'Customer name enter karein.'; return; }
      const phone = $('okcCustPhone').value.trim();
      const okc = getOkCreditData();
      const id = $('okcCustId').value || ('okcc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
      const existing = okc.customers.find(x => x.id === id);
      const entry = {
        id,
        bookId: existing ? (existing.bookId || okc.activeBookId) : okc.activeBookId,
        name,
        phone,
        email: $('okcCustEmail').value.trim(),
        type: $('okcCustType').value === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER',
        address: $('okcCustAddr').value.trim(),
        photo: STATE.okcCustPhoto,
        dueDate: existing ? (existing.dueDate || '') : '',
        dueNote: existing ? (existing.dueNote || '') : '',
        createdAt: existing ? existing.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      const customers = [entry].concat(okc.customers.filter(x => x.id !== id));
      saveOkCreditDataBg({ customers });
      closeModal('okcCustModal');
      toast(`${name} saved!`);
      if (!existing && !STATE.okcCustId) STATE.okcCustId = id;
      renderOkCreditApp();
    }
    function deleteOkcCustomer() {
      const id = $('okcCustId').value;
      if (!id) return;
      if (!confirm('Is customer aur iske saare transactions delete kar dein?')) return;
      const okc = getOkCreditData();
      saveOkCreditDataBg({
        customers: okc.customers.filter(c => c.id !== id),
        txns: okc.txns.filter(t => t.customerId !== id)
      });
      if (STATE.okcCustId === id) STATE.okcCustId = null;
      closeModal('okcCustModal');
      toast('Customer deleted');
      renderOkCreditApp();
    }

    /* ── ANDROID PHONE CONTACTS ACCESS (W3C Contact Picker + .VCF Fallback) ── */
    let _okcImpContacts = [];
    function _hasContactPicker() {
      return !!(navigator.contacts && typeof navigator.contacts.select === 'function');
    }
    async function pickSingleAndroidContact() {
      if (!_hasContactPicker()) {
        toast('Live Phone Contacts sirf Android Chrome (HTTPS) me chalta hai — .VCF file import use karein!', true);
        return;
      }
      try {
        const picked = await navigator.contacts.select(['name', 'tel', 'email'], { multiple: false });
        if (!picked || !picked.length) return;
        const p = picked[0];
        const nm = (Array.isArray(p.name) ? p.name[0] : p.name) || '';
        const tel = (Array.isArray(p.tel) ? p.tel[0] : p.tel) || '';
        const em = (Array.isArray(p.email) ? p.email[0] : p.email) || '';
        if (nm) $('okcCustName').value = nm.trim();
        if (tel) $('okcCustPhone').value = _okcPhone10(tel) || tel.trim();
        if (em) $('okcCustEmail').value = em.trim();
        toast('Contact loaded!');
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        toast('Contacts access denied ya unavailable: ' + (e.message || 'Error'), true);
      }
    }
    async function importBulkAndroidContacts() {
      if (!_hasContactPicker()) {
        alert(
          'Live Phone Contacts Picker sirf Android Chrome / Edge (HTTPS URL ya Installed App) par supported hai.\n\n' +
          'Is device par contacts import karne ke liye:\n' +
          '1) Phone ke Contacts app -> Settings -> Export -> ".vcf" file save karein.\n' +
          '2) Yahan ".VCF" button dabakar woh file select karein — saare contacts 1 click me aa jayenge!'
        );
        return;
      }
      try {
        const picked = await navigator.contacts.select(['name', 'tel', 'email'], { multiple: true });
        if (!picked || !picked.length) return;
        const parsed = picked.map(p => ({
          name: ((Array.isArray(p.name) ? p.name[0] : p.name) || '').trim(),
          phone: ((Array.isArray(p.tel) ? p.tel[0] : p.tel) || '').trim(),
          email: ((Array.isArray(p.email) ? p.email[0] : p.email) || '').trim()
        })).filter(x => x.name || x.phone);
        openOkcContactImportModal(parsed);
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        toast('Contacts access failed: ' + (e.message || 'Error'), true);
      }
    }
    function _parseVcfText(vcfText) {
      const blocks = String(vcfText || '').replace(/\r?\n[ \t]/g, '').split(/BEGIN:VCARD/i).slice(1);
      const out = [];
      for (const blk of blocks) {
        const fnM = blk.match(/^FN[^:\n]*:(.*)$/im);
        const nM = blk.match(/^N[^:\n]*:(.*)$/im);
        const telM = blk.match(/^TEL[^:\n]*:(.*)$/im);
        const emM = blk.match(/^EMAIL[^:\n]*:(.*)$/im);
        let name = fnM ? fnM[1].trim() : '';
        if (!name && nM) {
          const parts = nM[1].split(';').map(s => s.trim()).filter(Boolean);
          name = [parts[1], parts[0]].filter(Boolean).join(' ').trim();
        }
        const phone = telM ? telM[1].trim() : '';
        const email = emM ? emM[1].trim() : '';
        if (name || phone) out.push({ name: name || phone, phone, email });
      }
      return out;
    }
    function importContactsFromVcf(ev) {
      const f = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        const parsed = _parseVcfText(rd.result);
        if (!parsed.length) { toast('Is .VCF file me koi contact nahi mila.', true); return; }
        openOkcContactImportModal(parsed);
      };
      rd.readAsText(f);
    }
    function openOkcContactImportModal(contacts) {
      const okc = getOkCreditData();
      const existingPhones = new Set(okc.customers.filter(c => (c.bookId || 'book-default') === okc.activeBookId).map(c => _okcPhone10(c.phone)).filter(Boolean));
      const seenInBatch = new Set();
      _okcImpContacts = contacts.map((c, idx) => {
        const p10 = _okcPhone10(c.phone);
        const isDup = !!(p10 && (existingPhones.has(p10) || seenInBatch.has(p10)));
        if (p10) seenInBatch.add(p10);
        return {
          idx,
          name: c.name || p10 || 'Contact',
          phone: p10 || c.phone || '',
          email: c.email || '',
          dup: isDup,
          selected: !isDup
        };
      });
      renderOkcImpList();
      $('okcContactImportModal').classList.remove('hidden');
    }
    function renderOkcImpList() {
      const selCount = _okcImpContacts.filter(x => x.selected).length;
      const dupCount = _okcImpContacts.filter(x => x.dup).length;
      $('okcImpSummary').textContent = `${selCount} / ${_okcImpContacts.length} Selected${dupCount ? ` (${dupCount} already in Khata)` : ''}`;
      $('okcImpList').innerHTML = _okcImpContacts.map(x => `
        <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border-radius:12px;border:1.5px solid ${x.selected ? '#059669' : 'var(--line)'};background:${x.dup ? 'var(--bg2)' : 'var(--card)'};cursor:pointer;opacity:${x.dup ? '0.68' : '1'};">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <input type="checkbox" ${x.selected ? 'checked' : ''} onchange="_okcImpContacts[${x.idx}].selected=this.checked;renderOkcImpList()" style="width:17px;height:17px;">
            <div style="min-width:0;">
              <div style="font-size:13px;font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(x.name)}</div>
              <div style="font-size:11px;color:var(--mut);font-weight:700;">${esc(x.phone || 'No number')}${x.email ? ' · ' + esc(x.email) : ''}</div>
            </div>
          </div>
          ${x.dup ? `<span class="badge b-due">Already Added</span>` : `<span class="badge b-paid">New</span>`}
        </label>`).join('');
    }
    function toggleAllOkcImport(selAll) {
      _okcImpContacts.forEach(x => { x.selected = selAll ? !x.dup : false; });
      renderOkcImpList();
    }
    function confirmOkcContactImport() {
      const picked = _okcImpContacts.filter(x => x.selected);
      if (!picked.length) { toast('Kam se kam 1 contact select karein.', true); return; }
      const okc = getOkCreditData();
      const now = new Date().toISOString();
      const newCusts = picked.map((x, i) => ({
        id: 'okcc-' + Date.now() + '-' + i + '-' + Math.random().toString(36).slice(2, 5),
        bookId: okc.activeBookId,
        name: x.name,
        phone: x.phone,
        email: x.email,
        type: 'CUSTOMER',
        address: '',
        photo: null,
        dueDate: '',
        dueNote: '',
        createdAt: now,
        updatedAt: now
      }));
      saveOkCreditDataBg({ customers: newCusts.concat(okc.customers) });
      closeModal('okcContactImportModal');
      toast(`${newCusts.length} contacts imported to Khata!`);
      renderOkCreditApp();
    }

    /* ── OKC TRANSACTION CRUD ──────────────────────────────────────────── */
    function setOkcTxType(tp) {
      STATE.okcTxType = tp === 'GOT' ? 'GOT' : 'GAVE';
      $('okcSegGave').className = 'okc-seg-btn' + (STATE.okcTxType === 'GAVE' ? ' active-gave' : '');
      $('okcSegGot').className = 'okc-seg-btn' + (STATE.okcTxType === 'GOT' ? ' active-got' : '');
      const okc = getOkCreditData();
      const c = okc.customers.find(x => x.id === STATE.okcCustId);
      const st = c ? calcOkcCustStats(c.id, okc.txns) : { bal: 0 };
      const fillBtn = $('okcFillFullBtn');
      if (fillBtn) fillBtn.classList.toggle('hidden', !(Math.abs(st.bal) > 0));
    }
    function addOkcQuickAmt(v) {
      const cur = num($('okcTxAmt').value);
      $('okcTxAmt').value = String(num(cur + v));
    }
    function fillOkcFullBalance() {
      const okc = getOkCreditData();
      const st = calcOkcCustStats(STATE.okcCustId, okc.txns);
      if (Math.abs(st.bal) > 0) $('okcTxAmt').value = String(Math.abs(st.bal));
    }
    function setOkcTxPhoto(d) {
      STATE.okcTxPhoto = d || null;
      $('okcTxPhotoPreview').src = STATE.okcTxPhoto || '';
      $('okcTxPhotoPreview').classList.toggle('hidden', !STATE.okcTxPhoto);
      $('okcTxPhotoClear').classList.toggle('hidden', !STATE.okcTxPhoto);
    }
    function openOkcTxModal(defaultType, txId) {
      if (!STATE.okcCustId) return;
      const okc = getOkCreditData();
      const t = txId ? okc.txns.find(x => x.id === txId) : null;
      $('okcTxId').value = t ? t.id : '';
      $('okcTxModalTitle').textContent = t ? 'EDIT ENTRY' : 'NEW ENTRY';
      setOkcTxType(t ? t.type : (defaultType || 'GAVE'));
      $('okcTxAmt').value = t ? String(t.amount) : '';
      $('okcTxDate').value = t ? (t.date || localToday()) : localToday();
      $('okcTxTime').value = t ? (t.time || _okcNowTime()) : _okcNowTime();
      $('okcTxMode').value = t ? (t.mode || 'CASH') : 'CASH';
      $('okcTxNote').value = t ? (t.note || '') : '';
      $('okcTxSendWa').checked = false;
      setOkcTxPhoto(t ? t.photo : null);
      $('okcTxDelBtn').classList.toggle('hidden', !t);
      $('okcTxWaBtn').classList.toggle('hidden', !t);
      $('okcTxErr').textContent = '';
      $('okcTxModal').classList.remove('hidden');
      setTimeout(() => { try { $('okcTxAmt').focus(); } catch (e) {} }, 120);
    }
    function saveOkcTx() {
      const amt = num($('okcTxAmt').value);
      if (!(amt > 0)) { $('okcTxErr').textContent = 'Valid amount enter karein.'; return; }
      const date = $('okcTxDate').value || localToday();
      const okc = getOkCreditData();
      const c = okc.customers.find(x => x.id === STATE.okcCustId);
      if (!c) return;
      const id = $('okcTxId').value || ('okct-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
      const existing = okc.txns.find(x => x.id === id);
      const entry = {
        id,
        bookId: c.bookId || okc.activeBookId,
        customerId: c.id,
        type: STATE.okcTxType === 'GOT' ? 'GOT' : 'GAVE',
        amount: amt,
        date,
        time: $('okcTxTime').value || _okcNowTime(),
        mode: $('okcTxMode').value || 'CASH',
        note: $('okcTxNote').value.trim(),
        photo: STATE.okcTxPhoto,
        createdAt: existing ? existing.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      const txns = okc.txns.filter(x => x.id !== id).concat([entry]);
      saveOkCreditDataBg({ txns });
      const sendWa = $('okcTxSendWa').checked;
      closeModal('okcTxModal');
      toast(`${entry.type === 'GAVE' ? 'You Gave' : 'You Got'} ${money(amt)} saved!`);
      renderOkCreditApp();
      if (sendWa) shareOkcTxWhatsApp(entry);
    }
    function deleteOkcTx() {
      const id = $('okcTxId').value;
      if (!id) return;
      if (!confirm('Is entry ko delete kar dein?')) return;
      const okc = getOkCreditData();
      saveOkCreditDataBg({ txns: okc.txns.filter(x => x.id !== id) });
      closeModal('okcTxModal');
      toast('Entry deleted');
      renderOkCreditApp();
    }

    /* ── REMINDERS, WHATSAPP, SMS & DYNAMIC UPI QR ─────────────────────── */
    function openOkcRemModal() {
      const okc = getOkCreditData();
      const c = okc.customers.find(x => x.id === STATE.okcCustId);
      if (!c) return;
      const st = calcOkcCustStats(c.id, okc.txns);
      $('okcRemInfo').textContent = `${c.name} — Current Balance: ${money(Math.abs(st.bal))} (${st.bal > 0 ? "You'll Get" : st.bal < 0 ? "You'll Give" : 'Settled'})`;
      $('okcRemDate').value = c.dueDate || '';
      $('okcRemNote').value = c.dueNote || '';
      $('okcRemModal').classList.remove('hidden');
    }
    function saveOkcReminder() {
      const okc = getOkCreditData();
      const customers = okc.customers.map(c => c.id === STATE.okcCustId
        ? Object.assign({}, c, { dueDate: $('okcRemDate').value || '', dueNote: $('okcRemNote').value.trim(), updatedAt: new Date().toISOString() })
        : c);
      saveOkCreditDataBg({ customers });
      closeModal('okcRemModal');
      toast('Collection reminder saved!');
      renderOkCreditApp();
    }
    function clearOkcReminder() {
      const okc = getOkCreditData();
      const customers = okc.customers.map(c => c.id === STATE.okcCustId
        ? Object.assign({}, c, { dueDate: '', dueNote: '', updatedAt: new Date().toISOString() })
        : c);
      saveOkCreditDataBg({ customers });
      closeModal('okcRemModal');
      toast('Reminder cleared');
      renderOkCreditApp();
    }
    const OWNER_NAME_DEFAULT = 'SATINDER GHALYAN';
    const OWNER_PHONE_DEFAULT = '9416600143';
    const OWNER_UPI_DEFAULT = '919416600143@wahdfcbank';
    const OWNER_SCANNER_PATH = 'icons/upi-scanner-satinder.jpg?v=upi1';

    function _timeGreeting(hourOpt) {
      const h = typeof hourOpt === 'number' ? hourOpt : new Date().getHours();
      if (h >= 5 && h < 12) return 'GOOD MORNING';
      if (h >= 12 && h < 17) return 'GOOD AFTERNOON';
      if (h >= 17 && h < 21) return 'GOOD EVENING';
      return 'HELLO';
    }
    function _ownerScannerFullUrl() {
      try {
        if (/^https?:$/i.test(location.protocol)) return new URL(OWNER_SCANNER_PATH, location.href).href;
      } catch (e) {}
      return OWNER_SCANNER_PATH;
    }
    function _okcActiveUpi() {
      const book = getActiveOkcBook();
      return (book && book.upiId) || (STATE.settings && STATE.settings.upiId) || OWNER_UPI_DEFAULT;
    }
    function buildPaymentReminderMsg(partyName, pendingAmt, upiOverride, forImageCaption) {
      const upi = upiOverride || _okcActiveUpi() || OWNER_UPI_DEFAULT;
      const ownerName = OWNER_NAME_DEFAULT;
      const ownerPhone = OWNER_PHONE_DEFAULT;
      const scannerLine = forImageCaption
        ? '4. SCANNER : (Image attached above)'
        : `4. SCANNER : ${_ownerScannerFullUrl()}`;
      return [
        _timeGreeting(),
        '',
        'PAYMENT GENTLE REMINDER',
        `1. NAME : ${String(partyName || '-').toUpperCase()}`,
        `2. PENDING BALANCE : ${money(Math.abs(num(pendingAmt)))}`,
        `3. UPI ID : ${upi}`,
        scannerLine,
        '',
        'PLEASE PAY AS EARLY AS POSSIBLE',
        '',
        'THANKS',
        ownerName.toUpperCase(),
        ownerPhone
      ].join('\n');
    }
    function _okcOpenMsg(phoneRaw, text, channel) {
      const waPh = _okcWaPhone(phoneRaw);
      if (channel === 'sms') {
        const p10 = _okcPhone10(phoneRaw);
        window.open(`sms:${p10}?body=${encodeURIComponent(text)}`, '_blank', 'noopener');
        return;
      }
      const mode = (STATE.settings && STATE.settings.waMode) || 'app';
      const url = mode === 'web'
        ? (waPh ? `https://wa.me/${waPh}?text=${encodeURIComponent(text)}` : `https://web.whatsapp.com/`)
        : (waPh ? `whatsapp://send?phone=${waPh}&text=${encodeURIComponent(text)}` : `whatsapp://send?text=${encodeURIComponent(text)}`);
      window.open(url, '_blank', 'noopener');
    }
    let _remCardBlob = null;
    let _remCardFile = null;
    let _remCardText = '';
    let _remCardCaption = '';
    let _remCardPhone = '';
    let _remCardObjUrl = null;

    function _loadScannerImage() {
      return new Promise(resolve => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = OWNER_SCANNER_PATH;
      });
    }
    async function _buildPaymentReminderCardBlob(partyName, pendingAmt, upiOverride) {
      const upi = upiOverride || _okcActiveUpi() || OWNER_UPI_DEFAULT;
      const amt = Math.abs(num(pendingAmt));
      const greeting = _timeGreeting();
      const W = 900, H = 1360;
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const ctx = c.getContext('2d');

      // White crisp card background
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, W, H);

      // Outer border
      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 10;
      ctx.strokeRect(18, 18, W - 36, H - 36);

      // Top emerald header banner
      const grad = ctx.createLinearGradient(0, 0, W, 185);
      grad.addColorStop(0, '#047857');
      grad.addColorStop(1, '#10B981');
      ctx.fillStyle = grad;
      ctx.fillRect(22, 22, W - 44, 168);

      ctx.fillStyle = '#D1FAE5';
      ctx.font = 'bold 28px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(greeting, W / 2, 78);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 42px Arial, sans-serif';
      ctx.fillText('PAYMENT GENTLE REMINDER', W / 2, 138);

      // Details box
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(54, 214, W - 108, 226);
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 3;
      ctx.strokeRect(54, 214, W - 108, 226);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 28px Arial, sans-serif';
      const nm = String(partyName || '-').toUpperCase();
      ctx.fillText(`1. NAME : ${nm.length > 26 ? nm.slice(0, 26) + '...' : nm}`, 82, 268);

      ctx.fillStyle = '#DC2626';
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.fillText(`2. PENDING BALANCE : ${money(amt)}`, 82, 326);

      ctx.fillStyle = '#047857';
      ctx.font = 'bold 26px Arial, sans-serif';
      ctx.fillText(`3. UPI ID : ${upi}`, 82, 380);

      ctx.fillStyle = '#334155';
      ctx.font = 'bold 25px Arial, sans-serif';
      ctx.fillText('4. SCANNER : Scan below to pay via any UPI app', 82, 422);

      // Embed ACTUAL uploaded SATINDER GHALYAN scanner image (cropped neatly to remove bottom black margin)
      const scannerImg = await _loadScannerImage();
      const boxX = 110, boxY = 462, boxW = W - 220, boxH = 665;
      if (scannerImg) {
        ctx.fillStyle = '#0B1215';
        ctx.fillRect(boxX - 10, boxY - 10, boxW + 20, boxH + 20);
        // Crop off the bottom ~20% blank black space of the screenshot so the QR appears huge & sharp
        const sy = 0;
        const sh = Math.round(scannerImg.naturalHeight * 0.80);
        const sw = scannerImg.naturalWidth;
        const sc = Math.min(boxW / sw, boxH / sh);
        const dw = sw * sc, dh = sh * sc;
        ctx.drawImage(scannerImg, 0, sy, sw, sh, boxX + (boxW - dw) / 2, boxY + (boxH - dh) / 2, dw, dh);
      } else if (window.SarvQR && await SarvQR.ready()) {
        // Fallback live QR if scanner file not uploaded yet
        const tmp = document.createElement('div');
        const uri = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(OWNER_NAME_DEFAULT)}&am=${amt.toFixed(2)}&cu=INR`;
        SarvQR.draw(tmp, uri, 520);
        const qrCanvas = tmp.querySelector('canvas');
        if (qrCanvas) ctx.drawImage(qrCanvas, (W - 520) / 2, boxY + 60, 520, 520);
      }

      // Bottom footer signature
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 28px Arial, sans-serif';
      ctx.fillText('PLEASE PAY AS EARLY AS POSSIBLE', W / 2, 1188);

      ctx.fillStyle = '#64748B';
      ctx.font = 'bold 24px Arial, sans-serif';
      ctx.fillText('THANKS', W / 2, 1236);

      ctx.fillStyle = '#047857';
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.fillText(OWNER_NAME_DEFAULT, W / 2, 1278);

      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 29px Arial, sans-serif';
      ctx.fillText(OWNER_PHONE_DEFAULT, W / 2, 1316);

      return new Promise(resolve => c.toBlob(b => resolve(b), 'image/png'));
    }
    async function sendPaymentReminderWithScanner(phoneRaw, text, channel, meta) {
      if (channel === 'sms' || channel === 'wa_text') {
        _okcOpenMsg(phoneRaw, text, channel === 'sms' ? 'sms' : 'wa');
        return;
      }
      _remCardPhone = phoneRaw || '';
      _remCardText = text || '';
      const nm = (meta && meta.name) || 'CUSTOMER';
      const amt = meta && meta.amount != null ? meta.amount : 0;
      const upi = (meta && meta.upi) || _okcActiveUpi();
      _remCardCaption = buildPaymentReminderMsg(nm, amt, upi, true);

      $('okcRemCardStatus').textContent = 'Scanner Reminder Card ban raha hai...';
      $('okcRemCardPreview').classList.add('hidden');
      $('okcRemCardShareBtn').disabled = true;
      $('okcRemCardModal').classList.remove('hidden');

      const blob = await _buildPaymentReminderCardBlob(nm, amt, upi);
      if (!blob) {
        closeModal('okcRemCardModal');
        _okcOpenMsg(phoneRaw, text, 'wa');
        return;
      }
      _remCardBlob = blob;
      const safeName = String(nm).replace(/[^a-z0-9]+/gi, '_').slice(0, 28) || 'Customer';
      const fileName = `Reminder_${safeName}.png`;
      _remCardFile = new File([blob], fileName, { type: 'image/png' });
      if (_remCardObjUrl) { try { URL.revokeObjectURL(_remCardObjUrl); } catch (e) {} }
      _remCardObjUrl = URL.createObjectURL(blob);
      $('okcRemCardPreview').src = _remCardObjUrl;
      $('okcRemCardPreview').classList.remove('hidden');
      $('okcRemCardDl').href = _remCardObjUrl;
      $('okcRemCardDl').download = fileName;
      $('okcRemCardShareBtn').disabled = false;

      const canShareFiles = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [_remCardFile] }));
      $('okcRemCardStatus').textContent = canShareFiles
        ? 'Ready! Neeche "Send Image to WhatsApp" dabayein — Scanner Image + Details seedha WhatsApp me jayenge.'
        : 'Ready! Desktop par "Copy Image" dabakar WhatsApp chat me Ctrl+V paste karein (ya Save Image bhejein).';
      $('okcRemCardHint').textContent = canShareFiles
        ? 'Mobile share sheet khulegi -> WhatsApp select karein -> Customer ko send karein!'
        : 'Browser policy ki wajah se desktop WhatsApp link directly image attach nahi kar sakta — 1 click me image copy karke paste karein!';
    }
    async function shareRemCardNow() {
      // Call navigator.share() IMMEDIATELY as first action to preserve user gesture token on Android!
      if (_remCardFile && navigator.share && navigator.canShare && navigator.canShare({ files: [_remCardFile] })) {
        try {
          await navigator.share({
            title: 'Payment Gentle Reminder',
            text: _remCardCaption,
            files: [_remCardFile]
          });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      // Desktop fallback: copy actual image to clipboard AND open WhatsApp chat
      await copyRemCardImage(true);
      _okcOpenMsg(_remCardPhone, _remCardCaption, 'wa');
      toast('Image copied! WhatsApp chat me Ctrl+V dabake Scanner Image bhej dein!');
    }
    async function copyRemCardImage(silent) {
      if (!_remCardBlob) return;
      try {
        if (navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': _remCardBlob })]);
          if (!silent) toast('Reminder Card image copied! WhatsApp me Ctrl+V paste karein.');
          return;
        }
      } catch (e) {}
      if (!silent) toast('Copy supported nahi — "Save Image" button use karein.', true);
    }
    function openRemCardTextChat() {
      _okcOpenMsg(_remCardPhone, _remCardText, 'wa');
    }
    function sendOkcCustomerReminder(channel) {
      const okc = getOkCreditData();
      const c = okc.customers.find(x => x.id === STATE.okcCustId);
      if (!c) return;
      const st = calcOkcCustStats(c.id, okc.txns);
      const upi = _okcActiveUpi();
      const text = buildPaymentReminderMsg(c.name, st.bal, upi);
      sendPaymentReminderWithScanner(c.phone, text, channel || 'wa', { name: c.name, amount: st.bal, upi });
    }
    function shareOkcTxWhatsApp(txOverride) {
      const okc = getOkCreditData();
      const c = okc.customers.find(x => x.id === STATE.okcCustId);
      if (!c) return;
      const t = txOverride || okc.txns.find(x => x.id === $('okcTxId').value);
      if (!t) return;
      const book = getActiveOkcBook();
      const st = calcOkcCustStats(c.id, okc.txns);
      const upi = _okcActiveUpi();
      const lines = [
        _timeGreeting(),
        `*${book.name}* — Khata Entry`,
        `1. NAME : *${c.name.toUpperCase()}*`,
        `Date: ${dmy(t.date)} ${_okcFmtTime12(t.time) || ''}`,
        t.type === 'GAVE' ? `Entry: *Udhaar / Given ${money(t.amount)}*` : `Entry: *Payment Received ${money(t.amount)}*`,
        t.note ? `Note: ${t.note}` : null,
        `2. PENDING BALANCE : *${money(Math.abs(st.bal))}* (${st.bal > 0 ? 'Pending' : st.bal < 0 ? 'Advance' : 'Settled'})`,
        st.bal > 0 ? `3. UPI ID : ${upi}` : null,
        st.bal > 0 ? `4. SCANNER : ${_ownerScannerFullUrl()}` : null,
        '',
        'THANKS',
        OWNER_NAME_DEFAULT,
        OWNER_PHONE_DEFAULT
      ].filter(x => x !== null).join('\n');
      // Always open the exact customer's WhatsApp chat directly (never lose phone number)!
      _okcOpenMsg(c.phone, lines, 'wa');
    }
    function switchOkcQrTab(tab) {
      const showScanner = tab !== 'dynamic';
      $('okcQrTabScanner').classList.toggle('active', showScanner);
      $('okcQrTabDynamic').classList.toggle('active', !showScanner);
      $('okcScannerImg').classList.toggle('hidden', !showScanner);
      $('okcQrBox').classList.toggle('hidden', showScanner);
    }
    async function openOkcQrModal() {
      const okc = getOkCreditData();
      const c = okc.customers.find(x => x.id === STATE.okcCustId);
      if (!c) return;
      const book = getActiveOkcBook();
      const st = calcOkcCustStats(c.id, okc.txns);
      const upi = _okcActiveUpi();
      const box = $('okcQrBox');
      box.innerHTML = '';
      $('okcQrTitle').textContent = `${OWNER_NAME_DEFAULT} — ${c.name}`;
      $('okcQrAmt').textContent = st.bal > 0 ? money(st.bal) : 'Open Amount';
      $('okcQrMeta').textContent = `UPI ID: ${upi}`;
      switchOkcQrTab('scanner');
      $('okcQrModal').classList.remove('hidden');
      const amtPart = st.bal > 0 ? `&am=${num(st.bal).toFixed(2)}` : '';
      const uri = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(book.name || OWNER_NAME_DEFAULT)}${amtPart}&cu=INR&tn=${encodeURIComponent('Khata ' + c.name)}`;
      if (window.SarvQR && await SarvQR.ready()) SarvQR.draw(box, uri, 175);
      else box.innerHTML = `<div style="font-size:11px;color:#64748B;">QR unavailable offline</div>`;
    }
    function copyOkcUpi() {
      const upi = _okcActiveUpi();
      if (!upi) { toast('No UPI ID set', true); return; }
      navigator.clipboard && navigator.clipboard.writeText(upi).then(() => toast('UPI ID copied!')).catch(() => toast(upi));
    }

    /* ── MULTIPLE KHATAS / BUSINESS SWITCHER ───────────────────────────── */
    function openOkcBookModal() {
      const okc = getOkCreditData();
      $('okcBookList').innerHTML = okc.books.map(b => {
        const s = calcOkcSummary(b.id);
        const active = b.id === okc.activeBookId;
        return `<div onclick="switchOkcBook('${esc(b.id)}')" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 13px;border-radius:14px;border:2px solid ${active ? '#059669' : 'var(--line)'};background:${active ? 'var(--bg2)' : 'var(--card)'};cursor:pointer;">
          <div>
            <div style="font-size:14px;font-weight:900;">${esc(b.name)} ${active ? '<span class="badge b-paid">Active</span>' : ''}</div>
            <div style="font-size:11px;color:var(--mut);font-weight:700;">${s.custCount} Parties · Get ${money(s.totalGet)} · Give ${money(s.totalGive)}</div>
          </div>
          ${okc.books.length > 1 ? `<button type="button" onclick="event.stopPropagation();deleteOkcBook('${esc(b.id)}')" class="btn red sm"><i class="fa-solid fa-trash"></i></button>` : ''}
        </div>`;
      }).join('');
      $('okcNewBookName').value = '';
      $('okcNewBookUpi').value = '';
      $('okcBookModal').classList.remove('hidden');
    }
    function switchOkcBook(bookId) {
      STATE.okcBookId = bookId;
      STATE.okcCustId = null;
      saveOkCreditDataBg({ activeBookId: bookId });
      closeModal('okcBookModal');
      renderOkCreditApp();
    }
    function createOkcBook() {
      const name = $('okcNewBookName').value.trim().toUpperCase();
      if (!name) { toast('Khata ka naam likhein', true); return; }
      const okc = getOkCreditData();
      const nb = { id: 'book-' + Date.now(), name, upiId: $('okcNewBookUpi').value.trim(), phone: '' };
      STATE.okcBookId = nb.id;
      STATE.okcCustId = null;
      saveOkCreditDataBg({ books: okc.books.concat([nb]), activeBookId: nb.id });
      closeModal('okcBookModal');
      toast(`"${name}" khata created!`);
      renderOkCreditApp();
    }
    function deleteOkcBook(bookId) {
      const okc = getOkCreditData();
      if (okc.books.length <= 1) return;
      const b = okc.books.find(x => x.id === bookId);
      if (!confirm(`"${b ? b.name : 'Khata'}" aur uske sabhi customers delete karein?`)) return;
      const books = okc.books.filter(x => x.id !== bookId);
      const nextActive = books[0].id;
      STATE.okcBookId = nextActive;
      STATE.okcCustId = null;
      saveOkCreditDataBg({
        books,
        activeBookId: nextActive,
        customers: okc.customers.filter(c => (c.bookId || 'book-default') !== bookId),
        txns: okc.txns.filter(t => (t.bookId || 'book-default') !== bookId)
      });
      openOkcBookModal();
      renderOkCreditApp();
    }

    /* ── OKC PDF STATEMENTS & BUSINESS REPORT ──────────────────────────── */
    async function _loadJsPdfAutoTable() {
      const loadScript = (src, chk) => chk() ? Promise.resolve(true) : new Promise(res => { const s = document.createElement('script'); s.src = src; s.onload = () => res(chk()); s.onerror = () => res(false); document.head.appendChild(s); });
      const ok1 = await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', () => !!(window.jspdf && window.jspdf.jsPDF));
      return ok1 && await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js', () => !!(window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API && window.jspdf.jsPDF.API.autoTable));
    }
    async function downloadOkcCustomerPdf(shouldShare) {
      const okc = getOkCreditData();
      const c = okc.customers.find(x => x.id === STATE.okcCustId);
      if (!c) return;
      toast('Building Statement PDF...');
      const ok = await _loadJsPdfAutoTable();
      if (!ok) { toast('PDF library failed (check internet)', true); return; }
      const book = getActiveOkcBook();
      const txns = okc.txns.filter(t => t.customerId === c.id).slice().sort((a, b) => ((a.date || '') + (a.time || '')).localeCompare((b.date || '') + (b.time || '')));
      const st = calcOkcCustStats(c.id, txns);
      const rs = v => 'Rs. ' + num(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      pdf.setFillColor(5, 150, 105); pdf.rect(0, 0, 210, 24, 'F');
      pdf.setTextColor(255, 255, 255); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(16);
      pdf.text(`${book.name} — ACCOUNT STATEMENT`, 14, 15);
      pdf.setTextColor(15, 23, 42); pdf.setFontSize(11);
      pdf.text(`Party: ${c.name}${c.phone ? '  |  Phone: ' + c.phone : ''}`, 14, 33);
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9.5);
      pdf.text(`Generated: ${dmy(localToday())}   |   Total Gave: ${rs(st.totalGave)}   |   Total Got: ${rs(st.totalGot)}   |   Balance: ${rs(Math.abs(st.bal))} (${st.bal > 0 ? "You'll Get" : st.bal < 0 ? "You'll Give" : 'Settled'})`, 14, 40);
      let run = 0;
      const body = txns.map(t => {
        run = Math.round((run + (t.type === 'GAVE' ? num(t.amount) : -num(t.amount))) * 100) / 100;
        return [dmy(t.date), t.note || '-', t.mode || '', t.type === 'GAVE' ? rs(t.amount) : '', t.type === 'GOT' ? rs(t.amount) : '', `${rs(Math.abs(run))} ${run > 0 ? 'Get' : run < 0 ? 'Give' : ''}`];
      });
      pdf.autoTable({
        startY: 46, margin: { left: 14, right: 14 }, theme: 'grid',
        head: [['Date', 'Details / Note', 'Mode', 'You Gave', 'You Got', 'Balance']],
        body: body.length ? body : [['-', 'No entries', '-', '-', '-', 'Rs. 0']],
        headStyles: { fillColor: [5, 150, 105] },
        styles: { fontSize: 9 }
      });
      const fname = `${c.name}_Khata_Statement.pdf`.replace(/[^a-z0-9_.-]+/gi, '_');
      await shareOrDownloadPdf(pdf, fname, !!shouldShare, `${book.name} — ${c.name} Statement`);
    }
    function openOkcReportModal() {
      setOkcRepPreset('all');
      $('okcReportModal').classList.remove('hidden');
    }
    function setOkcRepPreset(p) {
      const td = localToday();
      const ym = td.slice(0, 7);
      if (p === 'today') { $('okcRepFrom').value = td; $('okcRepTo').value = td; }
      else if (p === 'month') { $('okcRepFrom').value = ym + '-01'; $('okcRepTo').value = ym + '-' + String(daysInYm(ym)).padStart(2, '0'); }
      else if (p === 'last') {
        const [y, m] = ym.split('-').map(Number);
        const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1;
        const lym = `${ly}-${String(lm).padStart(2, '0')}`;
        $('okcRepFrom').value = lym + '-01'; $('okcRepTo').value = lym + '-' + String(daysInYm(lym)).padStart(2, '0');
      } else { $('okcRepFrom').value = ''; $('okcRepTo').value = ''; }
      renderOkcReport();
    }
    function _getOkcReportRows() {
      const okc = getOkCreditData();
      const from = $('okcRepFrom').value || '', to = $('okcRepTo').value || '';
      const txns = okc.txns.filter(t => (t.bookId || 'book-default') === okc.activeBookId && (!from || t.date >= from) && (!to || t.date <= to));
      return okc.customers
        .filter(c => (c.bookId || 'book-default') === okc.activeBookId)
        .map(c => ({ c, st: calcOkcCustStats(c.id, txns) }))
        .sort((a, b) => Math.abs(b.st.bal) - Math.abs(a.st.bal));
    }
    function renderOkcReport() {
      const rows = _getOkcReportRows();
      const gave = rows.reduce((t, r) => t + r.st.totalGave, 0);
      const got = rows.reduce((t, r) => t + r.st.totalGot, 0);
      const net = num(gave - got);
      $('okcRepKpis').innerHTML = `
        <div class="kpi red"><div class="kpi-lbl">Total Gave</div><div class="kpi-val">${money(gave)}</div></div>
        <div class="kpi grn"><div class="kpi-lbl">Total Got</div><div class="kpi-val">${money(got)}</div></div>
        <div class="kpi"><div class="kpi-lbl">Net Balance</div><div class="kpi-val" style="color:${net >= 0 ? '#16A34A' : '#DC2626'};">${money(Math.abs(net))}</div></div>`;
      $('okcRepTbody').innerHTML = rows.map(r => `<tr>
        <td><b>${esc(r.c.name)}</b><div style="font-size:10.5px;color:var(--mut);">${esc(r.c.phone || '')}</div></td>
        <td>${esc(r.c.type)}</td>
        <td style="color:#DC2626;font-weight:700;">${money(r.st.totalGave)}</td>
        <td style="color:#16A34A;font-weight:700;">${money(r.st.totalGot)}</td>
        <td style="font-weight:900;color:${r.st.bal > 0 ? '#16A34A' : r.st.bal < 0 ? '#DC2626' : 'var(--mut)'};">${money(Math.abs(r.st.bal))} ${r.st.bal > 0 ? 'Get' : r.st.bal < 0 ? 'Give' : ''}</td>
      </tr>`).join('') || `<tr><td colspan="5" style="text-align:center;color:var(--mut);">No records</td></tr>`;
    }
    function exportOkcReportCsv() {
      const rows = _getOkcReportRows();
      const lines = ['Name,Phone,Type,Total Gave,Total Got,Balance,Status']
        .concat(rows.map(r => `"${(r.c.name || '').replace(/"/g,'""')}","${r.c.phone || ''}",${r.c.type},${r.st.totalGave},${r.st.totalGot},${Math.abs(r.st.bal)},${r.st.bal > 0 ? 'GET' : r.st.bal < 0 ? 'GIVE' : 'SETTLED'}`));
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${getActiveOkcBook().name.replace(/\s+/g,'_')}_KHATA_REPORT.csv`; a.click();
    }
    async function downloadOkcReportPdf(shouldShare) {
      const ok = await _loadJsPdfAutoTable();
      if (!ok) { toast('PDF library failed', true); return; }
      const book = getActiveOkcBook();
      const rows = _getOkcReportRows();
      const rs = v => 'Rs. ' + num(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      pdf.setFillColor(5, 150, 105); pdf.rect(0, 0, 210, 22, 'F');
      pdf.setTextColor(255, 255, 255); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(15);
      pdf.text(`${book.name} — SUMMARY REPORT`, 14, 14);
      const from = $('okcRepFrom').value, to = $('okcRepTo').value;
      pdf.setTextColor(15, 23, 42); pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9.5);
      pdf.text(`Period: ${from ? dmy(from) : 'Start'} to ${to ? dmy(to) : dmy(localToday())}   |   Generated: ${dmy(localToday())}`, 14, 30);
      pdf.autoTable({
        startY: 36, margin: { left: 14, right: 14 }, theme: 'grid',
        head: [['Customer', 'Phone', 'Type', 'Gave', 'Got', 'Balance']],
        body: rows.map(r => [r.c.name, r.c.phone || '-', r.c.type, rs(r.st.totalGave), rs(r.st.totalGot), `${rs(Math.abs(r.st.bal))} ${r.st.bal > 0 ? 'Get' : r.st.bal < 0 ? 'Give' : 'OK'}`]),
        headStyles: { fillColor: [5, 150, 105] },
        styles: { fontSize: 9 }
      });
      const fname = `${book.name}_Summary_Report.pdf`.replace(/[^a-z0-9_.-]+/gi, '_');
      await shareOrDownloadPdf(pdf, fname, !!shouldShare, `${book.name} Summary Report`);
    }

    /* ── PROPERTY & GAADI DEALS (RATE × YARD + RANDOM-DATE PART PAYMENTS) ── */
    function _dealCatMeta(cat) {
      const map = {
        PROPERTY: { label: 'Property / Plot', icon: 'fa-building-columns', cls: 'b-part' },
        VEHICLE: { label: 'Gaadi / Vehicle', icon: 'fa-car-side', cls: 'b-due' },
        GOLD: { label: 'Gold / Jewellery', icon: 'fa-gem', cls: 'b-due' },
        MACHINE: { label: 'Machine / Equip.', icon: 'fa-gears', cls: 'b-part' },
        OTHER: { label: 'Other Asset', icon: 'fa-box', cls: 'b-vac' }
      };
      return map[String(cat || '').toUpperCase()] || map.OTHER;
    }
    function calcOkcDealStats(d) {
      const base = num(d && d.baseAmount);
      const extra = num(d && d.extraCharges);
      const grandTotal = num(base + extra);
      const payments = Array.isArray(d && d.payments) ? d.payments : [];
      const paid = num(payments.reduce((t, p) => t + num(p.amount), 0));
      const remaining = Math.max(0, Math.round((grandTotal - paid) * 100) / 100);
      const pct = grandTotal > 0 ? Math.min(100, Math.round((paid / grandTotal) * 100)) : 0;
      const completed = grandTotal > 0 && remaining <= 0.01;
      return { base, extra, grandTotal, paid, remaining, pct, completed, payCount: payments.length };
    }
    function calcOkcDealsSummary() {
      const okc = getOkCreditData();
      const deals = okc.deals || [];
      let totalValue = 0, totalPaid = 0, totalPending = 0, completedCount = 0, dueTodayCount = 0;
      const today = localToday();
      deals.forEach(d => {
        const s = calcOkcDealStats(d);
        totalValue += s.grandTotal;
        totalPaid += s.paid;
        totalPending += s.remaining;
        if (s.completed) completedCount++;
        if (!s.completed && d.dueDate && d.dueDate <= today) dueTodayCount++;
      });
      return { count: deals.length, totalValue: num(totalValue), totalPaid: num(totalPaid), totalPending: num(totalPending), completedCount, activeCount: deals.length - completedCount, dueTodayCount };
    }
    function setOkcDealFilter(f) {
      STATE.okcDealFilter = f || 'ALL';
      STATE.okcDealId = null;
      document.querySelectorAll('#okcDealFilterPills .pill').forEach(p => p.classList.toggle('active', p.dataset.df === STATE.okcDealFilter));
      renderOkCreditApp();
    }
    function renderOkcDealsKpis() {
      const s = calcOkcDealsSummary();
      $('okcDealsKpis').innerHTML = `
        <div class="okc-stat net"><div class="kpi-lbl" style="color:var(--blue);"><i class="fa-solid fa-file-contract"></i> Total Deals Value</div><div class="kpi-val">${money(s.totalValue)}</div><div class="kpi-sub">${s.activeCount} Active · ${s.completedCount} Completed</div></div>
        <div class="okc-stat get"><div class="kpi-lbl" style="color:#15803D;"><i class="fa-solid fa-circle-check"></i> Total Paid</div><div class="kpi-val" style="color:#16A34A;">${money(s.totalPaid)}</div><div class="kpi-sub">${s.totalValue > 0 ? Math.min(100, Math.round((s.totalPaid / s.totalValue) * 100)) : 0}% completed</div></div>
        <div class="okc-stat give"><div class="kpi-lbl" style="color:#B91C1C;"><i class="fa-solid fa-hourglass-half"></i> Remaining Payable</div><div class="kpi-val" style="color:#DC2626;">${money(s.totalPending)}</div><div class="kpi-sub">Total baki dena hai</div></div>`;
      const b = $('okcDealsDueBanner');
      if (s.dueTodayCount > 0) {
        b.className = 'alert-strip'; b.style.marginBottom = '0';
        b.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;width:100%;gap:8px;flex-wrap:wrap;"><strong style="font-size:12px;color:#B91C1C;"><i class="fa-solid fa-bell"></i> ${s.dueTodayCount} Deal${s.dueTodayCount > 1 ? 's' : ''} ki Payment Date Aaj / Overdue hai!</strong><button type="button" onclick="setOkcDealFilter('PENDING')" class="btn red sm">Show Pending</button></div>`;
      } else { b.className = 'hidden'; b.innerHTML = ''; }
    }
    function renderOkcDealsList() {
      const okc = getOkCreditData();
      const q = ($('okcDealSearch') ? $('okcDealSearch').value : '').trim().toLowerCase();
      const f = STATE.okcDealFilter || 'ALL';
      let list = (okc.deals || []).map(d => ({ d, s: calcOkcDealStats(d) }));
      if (q) list = list.filter(({ d }) => [d.title, d.sellerName, d.sellerPhone, d.refNo, d.notes, d.category].join(' ').toLowerCase().includes(q));
      if (f === 'PENDING') list = list.filter(x => !x.s.completed);
      else if (f === 'COMPLETED') list = list.filter(x => x.s.completed);
      else if (f === 'PROPERTY') list = list.filter(x => x.d.category === 'PROPERTY');
      else if (f === 'VEHICLE') list = list.filter(x => x.d.category === 'VEHICLE');
      else if (f === 'OTHER') list = list.filter(x => !['PROPERTY', 'VEHICLE'].includes(x.d.category));
      list.sort((a, b) => String(b.d.updatedAt || b.d.dealDate || '').localeCompare(String(a.d.updatedAt || a.d.dealDate || '')));
      if (!list.length) {
        $('okcDealsGrid').innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;padding:34px 18px;"><div style="font-size:36px;color:#059669;margin-bottom:8px;"><i class="fa-solid fa-house-circle-check"></i></div><div style="font-size:15px;font-weight:900;margin-bottom:4px;">Abhi koi Property / Gaadi Deal nahi hai</div><div style="font-size:12px;color:var(--mut);margin-bottom:14px;">Plot (Yard × Rate), Car/Bike, Registry/Extra charges &amp; random-date part payments yahan manage karein!</div><button type="button" onclick="openOkcDealModal()" class="btn pri"><i class="fa-solid fa-plus"></i> Add First Deal</button></div>`;
        return;
      }
      $('okcDealsGrid').innerHTML = list.map(({ d, s }) => {
        const cm = _dealCatMeta(d.category);
        const dl = d.dueDate ? daysUntilIso(d.dueDate) : null;
        const dueBadge = s.completed ? `<span class="badge b-paid">Completed</span>` : (dl !== null && dl < 0 ? `<span class="badge b-over">Overdue ${Math.abs(dl)}d</span>` : dl === 0 ? `<span class="badge b-over">Due Today</span>` : dl !== null && dl <= 7 ? `<span class="badge b-due">Due ${dl}d</span>` : `<span class="badge b-due">Pending</span>`);
        const calcLine = num(d.qty) > 0 && num(d.rate) > 0 ? `${num(d.qty)} ${esc(d.unit || 'Yard')} × ${money(d.rate)} = ${money(s.base)}` : `Base Amount: ${money(s.base)}`;
        return `<div class="room-card" style="cursor:pointer;" onclick="openOkcDealDetail('${esc(d.id)}')"><div class="room-top"><span class="room-no" style="font-size:13.5px;"><i class="fa-solid ${cm.icon}" style="color:#059669;"></i> ${esc(d.title)}</span>${dueBadge}</div><div class="room-body"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;"><span style="font-size:12px;font-weight:800;">${esc(d.sellerName || 'Seller')} ${d.sellerPhone ? `· ${esc(d.sellerPhone)}` : ''}</span><span class="badge ${cm.cls}">${esc(cm.label)}</span></div>${d.refNo ? `<div style="font-size:11px;color:var(--mut);font-weight:700;"><i class="fa-solid fa-hashtag"></i> ${esc(d.refNo)}</div>` : ''}<div style="font-size:11.5px;font-weight:700;color:var(--mut);">${calcLine}${s.extra > 0 ? ` + ${money(s.extra)} (${esc(d.extraLabel || 'Extra')})` : ''}</div><div><div style="display:flex;justify-content:space-between;font-size:10.5px;font-weight:800;"><span style="color:#16A34A;">Paid: ${money(s.paid)} (${s.pct}%)</span><span style="color:#DC2626;">Baki: ${money(s.remaining)}</span></div><div class="prog-track"><div class="prog-fill" style="width:${s.pct}%;"></div></div></div><div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;font-weight:800;"><span>Total: ${money(s.grandTotal)}</span><span style="color:var(--mut);">${s.payCount} payment${s.payCount === 1 ? '' : 's'}</span></div></div><div class="room-acts" onclick="event.stopPropagation()"><button type="button" onclick="openOkcDealDetail('${esc(d.id)}');openOkcDealPayModal()" class="btn grn sm"><i class="fa-solid fa-plus"></i> Pay Part</button><button type="button" onclick="openOkcDealDetail('${esc(d.id)}')" class="btn pri sm"><i class="fa-solid fa-eye"></i> Open</button><button type="button" onclick="openOkcDealModal('${esc(d.id)}')" class="btn sm"><i class="fa-solid fa-pen"></i></button></div></div>`;
      }).join('');
    }
    function openOkcDealDetail(dealId) { STATE.okcDealId = dealId; renderOkCreditApp(); window.scrollTo({ top: 0, behavior: 'instant' }); }
    function closeOkcDealDetail() { STATE.okcDealId = null; renderOkCreditApp(); }
    function renderOkcDealDetailView() {
      const okc = getOkCreditData();
      const d = (okc.deals || []).find(x => x.id === STATE.okcDealId);
      if (!d) { STATE.okcDealId = null; renderOkCreditApp(); return; }
      const s = calcOkcDealStats(d);
      const cm = _dealCatMeta(d.category);
      $('okcDealDetailHdr').innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;"><div style="display:flex;align-items:center;gap:10px;min-width:0;"><button type="button" onclick="closeOkcDealDetail()" class="btn sm"><i class="fa-solid fa-arrow-left"></i></button><div style="min-width:0;"><div style="font-size:16px;font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><i class="fa-solid ${cm.icon}" style="color:#059669;"></i> ${esc(d.title)}</div><div style="font-size:11.5px;color:var(--mut);font-weight:700;">${esc(d.sellerName || 'Seller')} ${d.sellerPhone ? '· ' + esc(d.sellerPhone) : ''} ${d.refNo ? '· ' + esc(d.refNo) : ''}</div></div></div><div style="display:flex;gap:6px;flex-wrap:wrap;">${d.sellerPhone ? `<a href="tel:${esc(_okcPhone10(d.sellerPhone))}" class="ico-btn sky" title="Call Seller"><i class="fa-solid fa-phone"></i></a>` : ''}<button type="button" onclick="openOkcDealModal('${esc(d.id)}')" class="btn sm" title="Edit Deal"><i class="fa-solid fa-pen"></i></button><button type="button" onclick="downloadOkcDealPdf(false)" class="btn amb sm"><i class="fa-solid fa-file-pdf"></i> PDF</button><button type="button" onclick="downloadOkcDealPdf(true)" class="btn grn sm"><i class="fa-solid fa-share-nodes"></i></button></div></div>`;
      const calcTxt = num(d.qty) > 0 && num(d.rate) > 0 ? `${num(d.qty)} ${esc(d.unit || 'Yard')} × ${money(d.rate)} = ${money(s.base)}` : money(s.base);
      $('okcDealSummaryCard').innerHTML = `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;"><div style="flex:1;min-width:220px;display:flex;flex-direction:column;gap:5px;font-size:12.5px;"><div style="display:flex;justify-content:space-between;"><span style="color:var(--mut);font-weight:700;">Deal Date:</span><b>${dmy(d.dealDate) || '-'}</b></div><div style="display:flex;justify-content:space-between;"><span style="color:var(--mut);font-weight:700;">Base Cost:</span><b>${calcTxt}</b></div>${s.extra > 0 ? `<div style="display:flex;justify-content:space-between;"><span style="color:var(--mut);font-weight:700;">${esc(d.extraLabel || 'Extra Charges')}:</span><b>+ ${money(s.extra)}</b></div>` : ''}<div style="display:flex;justify-content:space-between;padding-top:5px;border-top:1px dashed var(--line);font-size:14px;"><b>GRAND TOTAL:</b><b>${money(s.grandTotal)}</b></div><div style="display:flex;justify-content:space-between;color:#16A34A;"><b>Total Paid (${s.pct}%):</b><b>${money(s.paid)}</b></div><div style="display:flex;justify-content:space-between;color:${s.completed ? '#16A34A' : '#DC2626'};font-size:16px;"><b>${s.completed ? 'STATUS:' : 'REMAINING TO PAY:'}</b><b>${s.completed ? 'COMPLETED ✓' : money(s.remaining)}</b></div>${d.dueDate && !s.completed ? `<div style="font-size:11.5px;font-weight:800;color:#D97706;margin-top:3px;"><i class="fa-solid fa-bell"></i> Next Payment Due: ${dmy(d.dueDate)}</div>` : ''}${d.notes ? `<div style="font-size:11.5px;color:var(--mut);margin-top:2px;">Note: ${esc(d.notes)}</div>` : ''}</div>${d.photo ? `<img src="${esc(d.photo)}" onclick="zoomImage(this.src,'${esc(d.title)} Document')" style="width:120px;height:96px;object-fit:cover;border-radius:12px;border:1.5px solid var(--line);cursor:pointer;" alt="Deal Doc">` : ''}</div><div class="prog-track" style="height:12px;margin-top:12px;"><div class="prog-fill" style="width:${s.pct}%;"></div></div>`;
      const sortedPays = (d.payments || []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      if (!sortedPays.length) { $('okcDealPaymentsList').innerHTML = `<div style="text-align:center;padding:22px;color:var(--mut);font-weight:700;font-size:12.5px;">Abhi koi part payment entry nahi hai. Neeche <b>ADD PART PAYMENT ₹</b> button tap karein!</div>`; return; }
      let rem = s.grandTotal;
      $('okcDealPaymentsList').innerHTML = sortedPays.map((p, idx) => { rem = Math.max(0, Math.round((rem - num(p.amount)) * 100) / 100); return `<div onclick="openOkcDealPayModal('${esc(p.id)}')" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:14px;border:1.5px solid var(--line);background:var(--bg2);cursor:pointer;"><div style="display:flex;align-items:center;gap:10px;min-width:0;"><div style="width:28px;height:28px;border-radius:999px;background:#DCFCE7;color:#166534;font-weight:900;font-size:12px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">${idx + 1}</div><div style="min-width:0;"><div style="font-size:14px;font-weight:900;color:#16A34A;">${money(p.amount)} <span class="badge b-paid" style="font-size:9px;">${esc(p.mode || 'CASH')}</span></div><div style="font-size:11px;font-weight:700;color:var(--mut);">${dmy(p.date) || p.date}${p.refNo ? ' · Ref: ' + esc(p.refNo) : ''}${p.note ? ' · ' + esc(p.note) : ''}</div></div></div><div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">${p.photo ? `<img src="${esc(p.photo)}" onclick="event.stopPropagation();zoomImage(this.src,'Receipt')" style="width:38px;height:38px;border-radius:8px;object-fit:cover;border:1px solid var(--line);" alt="Receipt">` : ''}<div style="text-align:right;"><div style="font-size:10px;font-weight:800;color:var(--mut);">Baki</div><div style="font-size:12px;font-weight:900;color:${rem <= 0 ? '#16A34A' : '#DC2626'};">${money(rem)}</div></div></div></div>`; }).join('');
    }
    function recalcOkcDealTotal() {
      const unit = $('okcDealUnit').value, qty = num($('okcDealQty').value), rate = num($('okcDealRate').value);
      if (unit !== 'Fixed' && qty > 0 && rate > 0) $('okcDealBase').value = String(num(qty * rate));
      recalcOkcDealGrand();
    }
    function recalcOkcDealGrand() { $('okcDealGrandPreview').textContent = money(num(num($('okcDealBase').value) + num($('okcDealExtra').value))); }
    function setOkcDealPhoto(d) {
      STATE.okcDealPhoto = d || null;
      $('okcDealPhotoPreview').src = STATE.okcDealPhoto || '';
      $('okcDealPhotoPreview').classList.toggle('hidden', !STATE.okcDealPhoto);
      $('okcDealPhotoClear').classList.toggle('hidden', !STATE.okcDealPhoto);
    }
    async function pickAndroidContactForDeal() {
      if (!_hasContactPicker()) { toast('Live Phone Contacts sirf Android Chrome (HTTPS) me chalta hai.', true); return; }
      try {
        const picked = await navigator.contacts.select(['name', 'tel'], { multiple: false });
        if (!picked || !picked.length) return;
        const p = picked[0];
        if (p.name && p.name[0]) $('okcDealSeller').value = p.name[0].trim();
        if (p.tel && p.tel[0]) $('okcDealPhone').value = _okcPhone10(p.tel[0]) || p.tel[0].trim();
        toast('Seller contact loaded!');
      } catch (e) { if (!e || e.name !== 'AbortError') toast('Contacts unavailable', true); }
    }
    function openOkcDealModal(dealId) {
      const okc = getOkCreditData();
      const d = dealId ? (okc.deals || []).find(x => x.id === dealId) : null;
      $('okcDealId').value = d ? d.id : '';
      $('okcDealModalTitle').textContent = d ? 'EDIT PROPERTY / GAADI DEAL' : 'NEW PROPERTY / GAADI DEAL';
      $('okcDealCat').value = d ? (d.category || 'PROPERTY') : 'PROPERTY';
      $('okcDealTitle').value = d ? (d.title || '') : '';
      $('okcDealSeller').value = d ? (d.sellerName || '') : '';
      $('okcDealPhone').value = d ? (d.sellerPhone || '') : '';
      $('okcDealDate').value = d ? (d.dealDate || localToday()) : localToday();
      $('okcDealRef').value = d ? (d.refNo || '') : '';
      $('okcDealQty').value = d && d.qty ? String(d.qty) : '';
      $('okcDealUnit').value = d ? (d.unit || 'Yard') : 'Yard';
      $('okcDealRate').value = d && d.rate ? String(d.rate) : '';
      $('okcDealBase').value = d ? String(d.baseAmount || 0) : '';
      $('okcDealExtra').value = d && d.extraCharges ? String(d.extraCharges) : '';
      $('okcDealExtraLbl').value = d ? (d.extraLabel || '') : '';
      $('okcDealDueDate').value = d ? (d.dueDate || '') : '';
      $('okcDealNotes').value = d ? (d.notes || '') : '';
      $('okcDealInitAmt').value = ''; $('okcDealInitNote').value = '';
      $('okcDealInitWrap').classList.toggle('hidden', !!d);
      setOkcDealPhoto(d ? d.photo : null);
      $('okcDealDelBtn').classList.toggle('hidden', !d);
      $('okcDealErr').textContent = '';
      recalcOkcDealGrand();
      $('okcDealModal').classList.remove('hidden');
    }
    function saveOkcDeal() {
      const title = $('okcDealTitle').value.trim(), baseAmount = num($('okcDealBase').value);
      if (!title) { $('okcDealErr').textContent = 'Deal title enter karein.'; return; }
      if (!(baseAmount > 0)) { $('okcDealErr').textContent = 'Area × Rate ya Base Amount enter karein.'; return; }
      const okc = getOkCreditData();
      const id = $('okcDealId').value || ('deal-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
      const existing = (okc.deals || []).find(x => x.id === id);
      let payments = existing && Array.isArray(existing.payments) ? existing.payments.slice() : [];
      if (!existing) {
        const initAmt = num($('okcDealInitAmt').value);
        if (initAmt > 0) payments.push({ id: 'dp-' + Date.now() + '-1', amount: initAmt, date: $('okcDealDate').value || localToday(), mode: $('okcDealInitMode').value || 'CASH', refNo: '', note: $('okcDealInitNote').value.trim() || 'Token / Down Payment', photo: null, createdAt: new Date().toISOString() });
      }
      const entry = { id, category: $('okcDealCat').value || 'PROPERTY', title, sellerName: $('okcDealSeller').value.trim(), sellerPhone: $('okcDealPhone').value.trim(), dealDate: $('okcDealDate').value || localToday(), refNo: $('okcDealRef').value.trim(), qty: num($('okcDealQty').value), unit: $('okcDealUnit').value || 'Yard', rate: num($('okcDealRate').value), baseAmount, extraCharges: num($('okcDealExtra').value), extraLabel: $('okcDealExtraLbl').value.trim(), dueDate: $('okcDealDueDate').value || '', notes: $('okcDealNotes').value.trim(), photo: STATE.okcDealPhoto, payments, createdAt: existing ? existing.createdAt : new Date().toISOString(), updatedAt: new Date().toISOString() };
      saveOkCreditDataBg({ deals: [entry].concat((okc.deals || []).filter(x => x.id !== id)) });
      closeModal('okcDealModal'); toast(`Deal "${title}" saved!`);
      STATE.okcTab = 'deals'; STATE.okcDealId = id; renderOkCreditApp();
    }
    function deleteOkcDeal() {
      const id = $('okcDealId').value;
      if (!id || !confirm('Is deal aur uske saare part payments delete kar dein?')) return;
      const okc = getOkCreditData();
      saveOkCreditDataBg({ deals: (okc.deals || []).filter(d => d.id !== id) });
      if (STATE.okcDealId === id) STATE.okcDealId = null;
      closeModal('okcDealModal'); toast('Deal deleted'); renderOkCreditApp();
    }
    function setOkcDealPayPhoto(d) {
      STATE.okcDealPayPhoto = d || null;
      $('okcDealPayPhotoPreview').src = STATE.okcDealPayPhoto || '';
      $('okcDealPayPhotoPreview').classList.toggle('hidden', !STATE.okcDealPayPhoto);
      $('okcDealPayPhotoClear').classList.toggle('hidden', !STATE.okcDealPayPhoto);
    }
    function addOkcDealQuickAmt(v) { $('okcDealPayAmt').value = String(num(num($('okcDealPayAmt').value) + v)); }
    function fillOkcDealRemaining() {
      const d = (getOkCreditData().deals || []).find(x => x.id === STATE.okcDealId); if (!d) return;
      const s = calcOkcDealStats(d), editId = $('okcDealPayId').value;
      const oldAmt = editId ? num(((d.payments || []).find(p => p.id === editId) || {}).amount) : 0;
      $('okcDealPayAmt').value = String(num(s.remaining + oldAmt));
    }
    function openOkcDealPayModal(payId) {
      const d = (getOkCreditData().deals || []).find(x => x.id === STATE.okcDealId); if (!d) return;
      const s = calcOkcDealStats(d), p = payId ? (d.payments || []).find(x => x.id === payId) : null;
      $('okcDealPayId').value = p ? p.id : '';
      $('okcDealPayModalTitle').textContent = p ? 'EDIT PART PAYMENT' : 'ADD PART PAYMENT';
      $('okcDealPayInfo').textContent = `${d.title} · Remaining: ${money(s.remaining)} / ${money(s.grandTotal)}`;
      $('okcDealPayAmt').value = p ? String(p.amount) : '';
      $('okcDealPayDate').value = p ? (p.date || localToday()) : localToday();
      $('okcDealPayMode').value = p ? (p.mode || 'CASH') : 'CASH';
      $('okcDealPayRef').value = p ? (p.refNo || '') : '';
      $('okcDealPayNote').value = p ? (p.note || '') : '';
      $('okcDealPaySendWa').checked = false;
      setOkcDealPayPhoto(p ? p.photo : null);
      $('okcDealPayDelBtn').classList.toggle('hidden', !p);
      $('okcDealPayWaBtn').classList.toggle('hidden', !p);
      $('okcDealPayErr').textContent = '';
      $('okcDealPayModal').classList.remove('hidden');
      setTimeout(() => { try { $('okcDealPayAmt').focus(); } catch (e) {} }, 120);
    }
    function saveOkcDealPayment() {
      const amt = num($('okcDealPayAmt').value);
      if (!(amt > 0)) { $('okcDealPayErr').textContent = 'Valid amount enter karein.'; return; }
      const okc = getOkCreditData(), d = (okc.deals || []).find(x => x.id === STATE.okcDealId); if (!d) return;
      const pid = $('okcDealPayId').value || ('dp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
      const existing = (d.payments || []).find(x => x.id === pid);
      const entry = { id: pid, amount: amt, date: $('okcDealPayDate').value || localToday(), mode: $('okcDealPayMode').value || 'CASH', refNo: $('okcDealPayRef').value.trim(), note: $('okcDealPayNote').value.trim(), photo: STATE.okcDealPayPhoto, createdAt: existing ? existing.createdAt : new Date().toISOString() };
      const deals = (okc.deals || []).map(x => x.id === d.id ? Object.assign({}, d, { payments: (d.payments || []).filter(p => p.id !== pid).concat([entry]), updatedAt: new Date().toISOString() }) : x);
      saveOkCreditDataBg({ deals });
      const sendWa = $('okcDealPaySendWa').checked;
      closeModal('okcDealPayModal'); toast(`Part payment ${money(amt)} saved!`); renderOkCreditApp();
      if (sendWa) shareOkcDealPaymentWa(entry);
    }
    function deleteOkcDealPayment() {
      const pid = $('okcDealPayId').value;
      if (!pid || !confirm('Is payment entry ko delete kar dein?')) return;
      const okc = getOkCreditData();
      saveOkCreditDataBg({ deals: (okc.deals || []).map(d => d.id === STATE.okcDealId ? Object.assign({}, d, { payments: (d.payments || []).filter(p => p.id !== pid), updatedAt: new Date().toISOString() }) : d) });
      closeModal('okcDealPayModal'); toast('Payment deleted'); renderOkCreditApp();
    }
    function shareOkcDealPaymentWa(payOverride) {
      const okc = getOkCreditData(), d = (okc.deals || []).find(x => x.id === STATE.okcDealId); if (!d) return;
      const p = payOverride || (d.payments || []).find(x => x.id === $('okcDealPayId').value); if (!p) return;
      const s = calcOkcDealStats(d);
      const lines = [`*${d.title}* — Part Payment Receipt`, d.sellerName ? `Party: *${d.sellerName}*` : null, `Date: *${dmy(p.date)}*`, `Paid Now: *${money(p.amount)}* (${p.mode || 'CASH'})`, p.refNo ? `Ref/UTR: ${p.refNo}` : null, p.note ? `Note: ${p.note}` : null, `Total Deal: ${money(s.grandTotal)}`, `Total Paid: *${money(s.paid)}* (${s.pct}%)`, `Remaining Balance: *${money(s.remaining)}*`].filter(Boolean).join('\n');
      _okcOpenMsg(d.sellerPhone, lines, 'wa');
    }
    function shareOkcDealWhatsApp() {
      const okc = getOkCreditData(), d = (okc.deals || []).find(x => x.id === STATE.okcDealId); if (!d) return;
      const s = calcOkcDealStats(d);
      const sorted = (d.payments || []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
      const lines = [`*${d.title}* — Payment Summary`, d.sellerName ? `Seller: *${d.sellerName}*` : null, d.refNo ? `Ref/No: ${d.refNo}` : null, num(d.qty) > 0 && num(d.rate) > 0 ? `Calc: ${num(d.qty)} ${d.unit} × ${money(d.rate)} = ${money(s.base)}` : null, s.extra > 0 ? `${d.extraLabel || 'Extra'}: +${money(s.extra)}` : null, `Grand Total: *${money(s.grandTotal)}*`, `Total Paid: *${money(s.paid)}* (${s.pct}%)`, `Remaining Balance: *${money(s.remaining)}*`, sorted.length ? `\n*Payments:*\n` + sorted.map((p, i) => `${i + 1}) ${dmy(p.date)} — ${money(p.amount)} (${p.mode || 'CASH'})${p.note ? ' [' + p.note + ']' : ''}`).join('\n') : null].filter(Boolean).join('\n');
      _okcOpenMsg(d.sellerPhone, lines, 'wa');
    }
    async function downloadOkcDealPdf(shouldShare) {
      const d = (getOkCreditData().deals || []).find(x => x.id === STATE.okcDealId); if (!d) return;
      toast('Building Deal PDF...');
      const ok = await _loadJsPdfAutoTable(); if (!ok) { toast('PDF library failed (check internet)', true); return; }
      const s = calcOkcDealStats(d), rs = v => 'Rs. ' + num(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      pdf.setFillColor(15, 23, 42); pdf.rect(0, 0, 210, 24, 'F');
      pdf.setTextColor(255, 255, 255); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(15);
      pdf.text(`${d.title.toUpperCase()} — DEAL STATEMENT`, 14, 15);
      pdf.setTextColor(15, 23, 42); pdf.setFontSize(10); pdf.setFont('helvetica', 'normal');
      const calcTxt = num(d.qty) > 0 && num(d.rate) > 0 ? `${num(d.qty)} ${d.unit} x ${rs(d.rate)} = ${rs(s.base)}` : rs(s.base);
      pdf.text(`Category: ${_dealCatMeta(d.category).label}   |   Seller: ${d.sellerName || '-'}${d.sellerPhone ? ' (' + d.sellerPhone + ')' : ''}${d.refNo ? '   |   Ref: ' + d.refNo : ''}`, 14, 32);
      pdf.text(`Deal Date: ${dmy(d.dealDate) || '-'}   |   Base: ${calcTxt}${s.extra > 0 ? '   |   ' + (d.extraLabel || 'Extra') + ': ' + rs(s.extra) : ''}`, 14, 38);
      pdf.setFont('helvetica', 'bold');
      pdf.text(`Grand Total: ${rs(s.grandTotal)}   |   Total Paid: ${rs(s.paid)} (${s.pct}%)   |   Remaining: ${rs(s.remaining)}`, 14, 45);
      const sorted = (d.payments || []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
      let rem = s.grandTotal;
      const body = sorted.map((p, i) => { rem = Math.max(0, Math.round((rem - num(p.amount)) * 100) / 100); return [String(i + 1), dmy(p.date) || p.date, p.mode || 'CASH', p.refNo || '-', p.note || '-', rs(p.amount), rs(rem)]; });
      pdf.autoTable({ startY: 51, margin: { left: 14, right: 14 }, theme: 'grid', head: [['#', 'Date', 'Mode', 'Ref / UTR', 'Note', 'Paid (Rs.)', 'Remaining']], body: body.length ? body : [['-', '-', '-', '-', 'No payments recorded yet', 'Rs. 0', rs(s.grandTotal)]], headStyles: { fillColor: [5, 150, 105] }, styles: { fontSize: 9 } });
      await shareOrDownloadPdf(pdf, `${d.title}_Deal_Statement.pdf`.replace(/[^a-z0-9_.-]+/gi, '_'), !!shouldShare, `${d.title} — Deal Statement`);
    }
