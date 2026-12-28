/* ── FOURTH APP: STAFF ATTENDANCE & SALARY MANAGER (PAGARBOOK) ────── */
function getStaffData() {
  const raw = (STATE.settings && STATE.settings.extra && STATE.settings.extra.staffApp) || {};
  return {
    staff: Array.isArray(raw.staff) ? raw.staff : [],
    attendance: raw.attendance && typeof raw.attendance === 'object' ? raw.attendance : {},
    otHours: raw.otHours && typeof raw.otHours === 'object' ? raw.otHours : {},
    advances: Array.isArray(raw.advances) ? raw.advances : [],
    paidMonths: raw.paidMonths && typeof raw.paidMonths === 'object' ? raw.paidMonths : {}
  };
}
async function _optimizeStaffAssets(stf) {
  if (!stf) return stf;
  const staff = [];
  for (const s of (stf.staff || [])) {
    const ns = Object.assign({}, s);
    if (ns.photo && /^data:image\//i.test(ns.photo)) ns.photo = await _uploadToVaultStorage(ns.photo, 'stf');
    staff.push(ns);
  }
  return Object.assign({}, stf, { staff });
}
function saveStaffDataBg(next) {
  const prev = getStaffData();
  const merged = Object.assign({}, prev, next);
  const extra = Object.assign({}, STATE.settings.extra || {}, { staffApp: merged });
  STATE.settings = Object.assign({}, STATE.settings, { extra });
  saveOfflineSnapshot();
  _bgSyncPending++;
  _runBgDocsSync();
}
function calcStaffMonthSalary(member, ym, stfOpt) {
  const stf = stfOpt || getStaffData();
  const dim = daysInYm(ym);
  const mAtt = (stf.attendance[ym] && stf.attendance[ym][member.id]) || {};
  const mOt = (stf.otHours[ym] && stf.otHours[ym][member.id]) || {};
  let P = 0, A = 0, H = 0, L = 0, otHrs = 0;
  for (let d = 1; d <= dim; d++) {
    const dd = String(d).padStart(2, '0');
    const st = mAtt[dd];
    if (st === 'P') P++;
    else if (st === 'A') A++;
    else if (st === 'H') H++;
    else if (st === 'L') L++;
    otHrs += num(mOt[dd]);
  }
  const effDays = P + L + H * 0.5;
  const rate = num(member.salaryRate);
  const gross = member.salaryType === 'DAILY' ? num(effDays * rate) : num((rate / dim) * effDays);
  const otPay = num(otHrs * num(member.otRate));
  const monthAdvs = (stf.advances || []).filter(a => a.staffId === member.id && String(a.date || '').slice(0, 7) === ym);
  const advance = num(monthAdvs.filter(a => a.type === 'ADVANCE').reduce((t, a) => t + num(a.amount), 0));
  const deduction = num(monthAdvs.filter(a => a.type === 'DEDUCTION').reduce((t, a) => t + num(a.amount), 0));
  const bonus = num(monthAdvs.filter(a => a.type === 'BONUS').reduce((t, a) => t + num(a.amount), 0));
  const net = Math.round((gross + otPay + bonus - advance - deduction) * 100) / 100;
  const paidInfo = (stf.paidMonths[ym] && stf.paidMonths[ym][member.id]) || null;
  return { P, A, H, L, effDays, otHrs: num(otHrs), gross, otPay, bonus, advance, deduction, net, dim, paidInfo };
}
function switchStfTab(tab) {
  STATE.staffTab = tab === 'sal' ? 'sal' : 'att';
  renderStaffApp();
}
function renderStaffApp() {
  const ym = STATE.staffMonth || curYm();
  const dt = STATE.staffDate || localToday();
  $('stfMonthPick').value = ym;
  $('stfAttDate').value = dt;
  $('stfTabAtt').classList.toggle('active', STATE.staffTab !== 'sal');
  $('stfTabSal').classList.toggle('active', STATE.staffTab === 'sal');
  $('stfAttView').classList.toggle('hidden', STATE.staffTab === 'sal');
  $('stfSalView').classList.toggle('hidden', STATE.staffTab !== 'sal');

  const stf = getStaffData();
  const dtYm = dt.slice(0, 7), dtDay = dt.slice(8, 10);
  const dayMap = stf.attendance[dtYm] || {};
  const presToday = stf.staff.filter(m => dayMap[m.id] && (dayMap[m.id][dtDay] === 'P' || dayMap[m.id][dtDay] === 'H')).length;
  const totAdv = stf.staff.reduce((t, m) => t + calcStaffMonthSalary(m, ym, stf).advance, 0);
  const totNet = stf.staff.reduce((t, m) => t + Math.max(0, calcStaffMonthSalary(m, ym, stf).net), 0);

  $('stfKpis').innerHTML = `
    <div class="kpi"><div class="kpi-lbl">Total Staff</div><div class="kpi-val">${stf.staff.length}</div><div class="kpi-sub">Active members</div></div>
    <div class="kpi grn"><div class="kpi-lbl">Present (${dmy(dt).slice(0,5)})</div><div class="kpi-val">${presToday}/${stf.staff.length}</div><div class="kpi-sub">P / Half-Day</div></div>
    <div class="kpi amb"><div class="kpi-lbl">Advance (${ym})</div><div class="kpi-val">${money(totAdv)}</div><div class="kpi-sub">Total given</div></div>
    <div class="kpi red"><div class="kpi-lbl">Net Payable</div><div class="kpi-val">${money(totNet)}</div><div class="kpi-sub">${ym} salary</div></div>`;

  if (!stf.staff.length) {
    const empty = `<div class="card" style="grid-column:1/-1;text-align:center;padding:34px 18px;">
      <div style="font-size:34px;color:#EA580C;margin-bottom:8px;"><i class="fa-solid fa-users"></i></div>
      <div style="font-size:15px;font-weight:900;margin-bottom:6px;">Abhi koi staff add nahi hai</div>
      <button type="button" onclick="openStfModal()" class="btn pri"><i class="fa-solid fa-user-plus"></i> Add First Staff</button>
    </div>`;
    $('stfAttView').innerHTML = empty;
    $('stfSalView').innerHTML = empty;
    return;
  }

  if (STATE.staffTab !== 'sal') {
    $('stfAttView').innerHTML = stf.staff.map(m => {
      const cur = (dayMap[m.id] && dayMap[m.id][dtDay]) || '';
      const otVal = (stf.otHours[dtYm] && stf.otHours[dtYm][m.id] && stf.otHours[dtYm][m.id][dtDay]) || '';
      const av = m.photo
        ? `<img src="${esc(m.photo)}" class="okc-avatar" alt="${esc(m.name)}">`
        : `<div class="okc-avatar" style="background:#EA580C;">${esc(_okcInitials(m.name))}</div>`;
      return `<div class="room-card">
        <div class="room-top">
          <div style="display:flex;align-items:center;gap:9px;min-width:0;">${av}<div style="min-width:0;"><div style="font-size:14px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(m.name)}</div><div style="font-size:11px;color:var(--mut);font-weight:700;">${esc(m.role || 'Staff')} · ${money(m.salaryRate)}/${m.salaryType === 'DAILY' ? 'day' : 'mo'}</div></div></div>
          ${m.phone ? `<a href="tel:${esc(_okcPhone10(m.phone))}" class="ico-btn sky" style="width:34px;height:34px;"><i class="fa-solid fa-phone"></i></a>` : ''}
        </div>
        <div class="room-body">
          <div class="att-bar">
            <button type="button" onclick="markStaffAtt('${esc(m.id)}','${dt}','P')" class="att-btn ${cur==='P'?'on-P':''}">P<div style="font-size:9px;font-weight:700;">Present</div></button>
            <button type="button" onclick="markStaffAtt('${esc(m.id)}','${dt}','A')" class="att-btn ${cur==='A'?'on-A':''}">A<div style="font-size:9px;font-weight:700;">Absent</div></button>
            <button type="button" onclick="markStaffAtt('${esc(m.id)}','${dt}','H')" class="att-btn ${cur==='H'?'on-H':''}">H<div style="font-size:9px;font-weight:700;">Half</div></button>
            <button type="button" onclick="markStaffAtt('${esc(m.id)}','${dt}','L')" class="att-btn ${cur==='L'?'on-L':''}">L<div style="font-size:9px;font-weight:700;">Leave</div></button>
          </div>
          <div style="display:flex;align-items:center;gap:8px;justify-content:space-between;">
            <span style="font-size:11px;font-weight:800;color:var(--mut);">Overtime Hours (${dmy(dt).slice(0,5)}):</span>
            <input type="number" min="0" max="24" step="0.5" value="${otVal}" onchange="setStaffOt('${esc(m.id)}','${dt}',this.value)" class="fx font-bold" placeholder="0" style="width:78px;padding:5px 8px;">
          </div>
        </div>
        <div class="room-acts">
          <button type="button" onclick="openStfAdvModal('${esc(m.id)}')" class="btn amb sm"><i class="fa-solid fa-indian-rupee-sign"></i> Advance</button>
          <button type="button" onclick="openStfCalModal('${esc(m.id)}')" class="btn sm"><i class="fa-solid fa-calendar-days"></i> Month</button>
          <button type="button" onclick="openStfModal('${esc(m.id)}')" class="btn sm"><i class="fa-solid fa-pen"></i></button>
        </div>
      </div>`;
    }).join('');
  } else {
    $('stfSalView').innerHTML = stf.staff.map(m => {
      const s = calcStaffMonthSalary(m, ym, stf);
      return `<div class="room-card">
        <div class="room-top">
          <span class="room-no" style="font-size:14px;">${esc(m.name)} <span style="font-size:11px;font-weight:700;color:var(--mut);">(${esc(m.role || 'Staff')})</span></span>
          <span class="badge ${s.paidInfo ? 'b-paid' : 'b-due'}">${s.paidInfo ? 'PAID ✓' : 'PENDING'}</span>
        </div>
        <div class="room-body" style="font-size:12px;gap:4px;">
          <div class="meta-row"><span class="chip">P: ${s.P}</span><span class="chip">H: ${s.H}</span><span class="chip">L: ${s.L}</span><span class="chip">A: ${s.A}</span>${s.otHrs > 0 ? `<span class="chip">OT: ${s.otHrs}h</span>` : ''}</div>
          <div style="display:flex;justify-content:space-between;"><span>Earned (${s.effDays}d):</span><b>${money(s.gross)}</b></div>
          ${s.otPay > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Overtime:</span><b>+ ${money(s.otPay)}</b></div>` : ''}
          ${s.bonus > 0 ? `<div style="display:flex;justify-content:space-between;color:#16A34A;"><span>Bonus:</span><b>+ ${money(s.bonus)}</b></div>` : ''}
          ${s.advance > 0 ? `<div style="display:flex;justify-content:space-between;color:#D97706;"><span>Advance:</span><b>- ${money(s.advance)}</b></div>` : ''}
          ${s.deduction > 0 ? `<div style="display:flex;justify-content:space-between;color:#DC2626;"><span>Deduction:</span><b>- ${money(s.deduction)}</b></div>` : ''}
          <div style="display:flex;justify-content:space-between;padding-top:5px;border-top:1px dashed var(--line);font-size:15px;"><b>Net Payable:</b><b style="color:${s.net >= 0 ? '#16A34A' : '#DC2626'};">${money(s.net)}</b></div>
        </div>
        <div class="room-acts">
          <button type="button" onclick="toggleStaffSalaryPaid('${esc(m.id)}','${ym}',${s.net})" class="btn ${s.paidInfo ? 'red' : 'grn'} sm">${s.paidInfo ? 'Mark Unpaid' : 'Mark Paid'}</button>
          <button type="button" onclick="openStfAdvModal('${esc(m.id)}')" class="btn amb sm">Adv / Bonus</button>
          <button type="button" onclick="downloadStaffSlipPdf('${esc(m.id)}','${ym}',false)" class="btn pri sm"><i class="fa-solid fa-file-pdf"></i> Slip</button>
          <button type="button" onclick="downloadStaffSlipPdf('${esc(m.id)}','${ym}',true)" class="btn grn sm"><i class="fa-solid fa-share-nodes"></i></button>
        </div>
      </div>`;
    }).join('');
  }
  if (typeof paintLauncherStats === 'function') paintLauncherStats();
}
function markStaffAtt(staffId, isoDate, status) {
  const stf = getStaffData();
  const ym = isoDate.slice(0, 7), dd = isoDate.slice(8, 10);
  const att = Object.assign({}, stf.attendance);
  att[ym] = Object.assign({}, att[ym]);
  att[ym][staffId] = Object.assign({}, att[ym][staffId]);
  if (att[ym][staffId][dd] === status) delete att[ym][staffId][dd];
  else att[ym][staffId][dd] = status;
  saveStaffDataBg({ attendance: att });
  renderStaffApp();
}
function setStaffOt(staffId, isoDate, hrs) {
  const stf = getStaffData();
  const ym = isoDate.slice(0, 7), dd = isoDate.slice(8, 10);
  const ot = Object.assign({}, stf.otHours);
  ot[ym] = Object.assign({}, ot[ym]);
  ot[ym][staffId] = Object.assign({}, ot[ym][staffId]);
  const v = num(hrs);
  if (v > 0) ot[ym][staffId][dd] = v; else delete ot[ym][staffId][dd];
  saveStaffDataBg({ otHours: ot });
  renderStaffApp();
}
function toggleStaffSalaryPaid(staffId, ym, amt) {
  const stf = getStaffData();
  const pm = Object.assign({}, stf.paidMonths);
  pm[ym] = Object.assign({}, pm[ym]);
  if (pm[ym][staffId]) delete pm[ym][staffId];
  else pm[ym][staffId] = { paid: true, date: localToday(), amount: amt };
  saveStaffDataBg({ paidMonths: pm });
  toast(pm[ym][staffId] ? 'Salary marked Paid ✓' : 'Marked Pending');
  renderStaffApp();
}
function setStfPhoto(d) {
  STATE.staffPhoto = d || null;
  $('stfPhotoPreview').src = STATE.staffPhoto || '';
  $('stfPhotoPreview').classList.toggle('hidden', !STATE.staffPhoto);
  $('stfPhotoClear').classList.toggle('hidden', !STATE.staffPhoto);
}
async function pickContactForStaff() {
  if (!_hasContactPicker()) { toast('Live Phone Contacts sirf Android Chrome (HTTPS) me chalta hai.', true); return; }
  try {
    const picked = await navigator.contacts.select(['name', 'tel'], { multiple: false });
    if (!picked || !picked.length) return;
    const p = picked[0];
    if (p.name && p.name[0]) $('stfName').value = p.name[0].trim();
    if (p.tel && p.tel[0]) $('stfPhone').value = _okcPhone10(p.tel[0]) || p.tel[0].trim();
  } catch (e) {}
}
function openStfModal(id) {
  const stf = getStaffData();
  const m = id ? stf.staff.find(x => x.id === id) : null;
  $('stfId').value = m ? m.id : '';
  $('stfModalTitle').textContent = m ? 'EDIT STAFF MEMBER' : 'ADD STAFF MEMBER';
  $('stfName').value = m ? (m.name || '') : '';
  $('stfPhone').value = m ? (m.phone || '') : '';
  $('stfRole').value = m ? (m.role || '') : '';
  $('stfJoin').value = m ? (m.joinDate || localToday()) : localToday();
  $('stfSalType').value = m ? (m.salaryType || 'MONTHLY') : 'MONTHLY';
  $('stfRate').value = m ? String(m.salaryRate || '') : '';
  $('stfOtRate').value = m && m.otRate ? String(m.otRate) : '';
  $('stfNotes').value = m ? (m.notes || '') : '';
  setStfPhoto(m ? m.photo : null);
  $('stfDelBtn').classList.toggle('hidden', !m);
  $('stfErr').textContent = '';
  $('stfModal').classList.remove('hidden');
}
function saveStaffMember() {
  const name = $('stfName').value.trim();
  const salaryRate = num($('stfRate').value);
  if (!name) { $('stfErr').textContent = 'Staff name enter karein.'; return; }
  if (!(salaryRate > 0)) { $('stfErr').textContent = 'Valid salary / daily rate enter karein.'; return; }
  const stf = getStaffData();
  const id = $('stfId').value || ('stf-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
  const entry = {
    id, name, phone: $('stfPhone').value.trim(), role: $('stfRole').value.trim(),
    joinDate: $('stfJoin').value || localToday(),
    salaryType: $('stfSalType').value === 'DAILY' ? 'DAILY' : 'MONTHLY',
    salaryRate, otRate: num($('stfOtRate').value), notes: $('stfNotes').value.trim(),
    photo: STATE.staffPhoto, updatedAt: new Date().toISOString()
  };
  saveStaffDataBg({ staff: [entry].concat(stf.staff.filter(x => x.id !== id)) });
  closeModal('stfModal');
  toast(`${name} saved!`);
  renderStaffApp();
}
function deleteStaffMember() {
  const id = $('stfId').value;
  if (!id || !confirm('Is staff member ko delete kar dein?')) return;
  const stf = getStaffData();
  saveStaffDataBg({ staff: stf.staff.filter(x => x.id !== id), advances: stf.advances.filter(a => a.staffId !== id) });
  closeModal('stfModal');
  toast('Staff deleted');
  renderStaffApp();
}
let _activeStfCalId = null;
function openStfCalModal(staffId) {
  _activeStfCalId = staffId;
  renderStfCalGrid();
  $('stfCalModal').classList.remove('hidden');
}
function cycleStfCalDay(iso) {
  const order = ['', 'P', 'A', 'H', 'L'];
  const stf = getStaffData();
  const ym = iso.slice(0, 7), dd = iso.slice(8, 10);
  const cur = (stf.attendance[ym] && stf.attendance[ym][_activeStfCalId] && stf.attendance[ym][_activeStfCalId][dd]) || '';
  const next = order[(order.indexOf(cur) + 1) % order.length];
  const att = Object.assign({}, stf.attendance);
  att[ym] = Object.assign({}, att[ym]);
  att[ym][_activeStfCalId] = Object.assign({}, att[ym][_activeStfCalId]);
  if (!next) delete att[ym][_activeStfCalId][dd]; else att[ym][_activeStfCalId][dd] = next;
  saveStaffDataBg({ attendance: att });
  renderStfCalGrid();
  renderStaffApp();
}
function renderStfCalGrid() {
  const stf = getStaffData();
  const m = stf.staff.find(x => x.id === _activeStfCalId);
  if (!m) return;
  const ym = STATE.staffMonth || curYm();
  const s = calcStaffMonthSalary(m, ym, stf);
  $('stfCalTitle').textContent = `${m.name} — ${ym}`;
  $('stfCalSummary').textContent = `P: ${s.P} · H: ${s.H} · L: ${s.L} · A: ${s.A} · Earned: ${money(s.gross)} · Net: ${money(s.net)}`;
  const mAtt = (stf.attendance[ym] && stf.attendance[ym][m.id]) || {};
  const cells = [];
  for (let d = 1; d <= s.dim; d++) {
    const dd = String(d).padStart(2, '0');
    const st = mAtt[dd] || '';
    cells.push(`<div onclick="cycleStfCalDay('${ym}-${dd}')" class="stf-cal-day ${st ? 'st-' + st : ''}"><div>${d}</div><div style="font-size:10px;opacity:0.85;">${st || '-'}</div></div>`);
  }
  $('stfCalGrid').innerHTML = cells.join('');
}
let _activeStfAdvId = null;
function openStfAdvModal(staffId) {
  _activeStfAdvId = staffId;
  $('stfAdvAmt').value = ''; $('stfAdvDate').value = localToday(); $('stfAdvNote').value = '';
  renderStfAdvList();
  $('stfAdvModal').classList.remove('hidden');
}
function saveStfAdvance() {
  const amount = num($('stfAdvAmt').value);
  if (!(amount > 0)) { toast('Valid amount enter karein', true); return; }
  const stf = getStaffData();
  const entry = {
    id: 'sa-' + Date.now(), staffId: _activeStfAdvId,
    type: $('stfAdvType').value || 'ADVANCE', amount,
    date: $('stfAdvDate').value || localToday(),
    mode: $('stfAdvMode').value || 'CASH',
    note: $('stfAdvNote').value.trim(), createdAt: new Date().toISOString()
  };
  saveStaffDataBg({ advances: [entry].concat(stf.advances) });
  $('stfAdvAmt').value = ''; $('stfAdvNote').value = '';
  toast('Entry added!');
  renderStfAdvList(); renderStaffApp();
}
function deleteStfAdvance(id) {
  if (!confirm('Delete entry?')) return;
  const stf = getStaffData();
  saveStaffDataBg({ advances: stf.advances.filter(a => a.id !== id) });
  renderStfAdvList(); renderStaffApp();
}
function renderStfAdvList() {
  const stf = getStaffData();
  const m = stf.staff.find(x => x.id === _activeStfAdvId);
  $('stfAdvTitle').textContent = m ? `${m.name} — ADVANCE / BONUS` : 'ADVANCE / BONUS';
  const list = stf.advances.filter(a => a.staffId === _activeStfAdvId);
  $('stfAdvList').innerHTML = list.map(a => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:10px;background:var(--bg2);border:1px solid var(--line);font-size:12px;">
    <div><b>${esc(a.type)}: ${money(a.amount)}</b> (${esc(a.mode)})<div style="font-size:10.5px;color:var(--mut);">${dmy(a.date)}${a.note ? ' · ' + esc(a.note) : ''}</div></div>
    <button type="button" onclick="deleteStfAdvance('${esc(a.id)}')" class="btn red sm"><i class="fa-solid fa-trash"></i></button>
  </div>`).join('') || `<div style="font-size:12px;color:var(--mut);text-align:center;padding:10px;">No entries yet</div>`;
}
async function downloadStaffSlipPdf(staffId, ym, shouldShare) {
  const stf = getStaffData();
  const m = stf.staff.find(x => x.id === staffId);
  if (!m) return;
  const ok = await _loadJsPdfAutoTable();
  if (!ok) { toast('PDF library failed', true); return; }
  const s = calcStaffMonthSalary(m, ym, stf);
  const rs = v => 'Rs. ' + num(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
  pdf.setFillColor(234, 88, 12); pdf.rect(0, 0, 210, 24, 'F');
  pdf.setTextColor(255, 255, 255); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(16);
  pdf.text(`SALARY SLIP — ${ym}`, 14, 15);
  pdf.setTextColor(15, 23, 42); pdf.setFontSize(11);
  pdf.text(`Staff: ${m.name} (${m.role || 'Staff'})   |   Phone: ${m.phone || '-'}`, 14, 34);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9.5);
  pdf.text(`Salary Rate: ${rs(m.salaryRate)} / ${m.salaryType === 'DAILY' ? 'day' : 'month'}   |   Present: ${s.P}  Half: ${s.H}  Leave: ${s.L}  Absent: ${s.A}  OT: ${s.otHrs}h`, 14, 41);
  pdf.autoTable({
    startY: 48, margin: { left: 14, right: 14 }, theme: 'grid',
    head: [['Description', 'Amount (Rs.)']],
    body: [
      [`Earned Salary (${s.effDays} days)`, rs(s.gross)],
      ['Overtime Pay', rs(s.otPay)],
      ['Bonus / Incentive', rs(s.bonus)],
      ['Less: Advance Taken', '- ' + rs(s.advance)],
      ['Less: Deductions', '- ' + rs(s.deduction)],
      ['NET PAYABLE SALARY', rs(s.net)]
    ],
    headStyles: { fillColor: [234, 88, 12] }
  });
  await shareOrDownloadPdf(pdf, `${m.name}_Salary_Slip_${ym}.pdf`.replace(/[^a-z0-9_.-]+/gi, '_'), !!shouldShare, `${m.name} Salary Slip (${ym})`);
}

/* ── FIFTH APP: PASSWORD, BANK & LOCKER SAFE (AES-256-GCM ENCRYPTED) ── */
let _vltCryptoKey = null;
let _vltDecryptedCache = [];
let _vltRevealed = new Set();
let _vltAutoLockTimer = null;

function getVaultRaw() {
  const r = (STATE.settings && STATE.settings.extra && STATE.settings.extra.secretVault) || {};
  return { salt: r.salt || '', verifier: r.verifier || null, items: Array.isArray(r.items) ? r.items : [] };
}
function saveVaultRawBg(nextVault) {
  const extra = Object.assign({}, STATE.settings.extra || {}, { secretVault: nextVault });
  STATE.settings = Object.assign({}, STATE.settings, { extra });
  saveOfflineSnapshot();
  _bgSyncPending++;
  _runBgDocsSync();
}
function _b64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function _unb64(b64) {
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}
async function _deriveVaultKey(pass, saltBytes) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}
async function _vltEncryptObj(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const pt = new TextEncoder().encode(JSON.stringify(obj));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt);
  return { iv: _b64(iv), ct: _b64(ct) };
}
async function _vltDecryptObj(key, ivB64, ctB64) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: _unb64(ivB64) }, key, _unb64(ctB64));
  return JSON.parse(new TextDecoder().decode(pt));
}
function _resetVaultAutoLock() {
  clearTimeout(_vltAutoLockTimer);
  if (_vltCryptoKey) _vltAutoLockTimer = setTimeout(() => { lockSafeVault(); toast('Safe auto-locked (5 min idle)'); }, 300000);
}
function lockSafeVault() {
  _vltCryptoKey = null;
  _vltDecryptedCache = [];
  _vltRevealed.clear();
  clearTimeout(_vltAutoLockTimer);
  if ($('vltMasterInput')) $('vltMasterInput').value = '';
  if ($('vltMasterConfirm')) $('vltMasterConfirm').value = '';
  if ($('vaultApp') && !$('vaultApp').classList.contains('hidden')) renderVaultApp();
}
function renderVaultApp() {
  const vlt = getVaultRaw();
  const isSetup = !vlt.salt || !vlt.verifier;
  const unlocked = !!_vltCryptoKey;
  $('vltLockScreen').classList.toggle('hidden', unlocked);
  $('vltUnlockedView').classList.toggle('hidden', !unlocked);
  $('vltChangePinBtn').classList.toggle('hidden', !unlocked);
  $('vltExportBtn').classList.toggle('hidden', !unlocked);
  $('vltLockBtn').classList.toggle('hidden', !unlocked);
  if (!unlocked) {
    $('vltLockTitle').textContent = isSetup ? 'CREATE MASTER PIN' : 'UNLOCK SAFE VAULT';
    $('vltLockSub').textContent = isSetup
      ? 'Pehli baar Safe setup: apna alag Master PIN / Password banayein (AES-256 encryption ke liye).'
      : 'Apna Master PIN / Password enter karein. Data encrypted form me Supabase me safe hai.';
    $('vltMasterConfirmWrap').classList.toggle('hidden', !isSetup);
    $('vltUnlockBtn').innerHTML = isSetup ? '<i class="fa-solid fa-shield-halved"></i> Create Encrypted Safe' : '<i class="fa-solid fa-lock-open"></i> Unlock Safe';
    $('vltLockErr').textContent = (!window.crypto || !crypto.subtle) ? 'HTTPS URL (GitHub Pages) par hi encryption chalta hai!' : '';
  } else {
    _resetVaultAutoLock();
    renderVaultList();
  }
  if (typeof paintLauncherStats === 'function') paintLauncherStats();
}
async function submitVaultUnlock() {
  if (!window.crypto || !crypto.subtle) { $('vltLockErr').textContent = 'Web Crypto requires HTTPS.'; return; }
  const p1 = $('vltMasterInput').value;
  if (!p1 || p1.length < 4) { $('vltLockErr').textContent = 'Kam se kam 4 character ka Master PIN enter karein.'; return; }
  const vlt = getVaultRaw();
  try {
    if (!vlt.salt || !vlt.verifier) {
      const p2 = $('vltMasterConfirm').value;
      if (p1 !== p2) { $('vltLockErr').textContent = 'Dono Master PIN match nahi kar rahe.'; return; }
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await _deriveVaultKey(p1, salt);
      const verifier = await _vltEncryptObj(key, { ok: 'SAFE_V1' });
      saveVaultRawBg({ salt: _b64(salt), verifier, items: [] });
      _vltCryptoKey = key; _vltDecryptedCache = [];
      toast('Encrypted Safe Vault created!');
      renderVaultApp();
    } else {
      const key = await _deriveVaultKey(p1, _unb64(vlt.salt));
      const ver = await _vltDecryptObj(key, vlt.verifier.iv, vlt.verifier.ct);
      if (!ver || ver.ok !== 'SAFE_V1') throw new Error('BAD');
      const dec = [];
      for (const it of (vlt.items || [])) {
        try {
          const data = await _vltDecryptObj(key, it.iv, it.ct);
          dec.push(Object.assign({ id: it.id, category: it.category, title: it.title, updatedAt: it.updatedAt }, data));
        } catch (e) {}
      }
      _vltCryptoKey = key;
      _vltDecryptedCache = dec;
      $('vltMasterInput').value = '';
      $('vltLockErr').textContent = '';
      renderVaultApp();
    }
  } catch (e) {
    $('vltLockErr').textContent = 'Wrong Master PIN! Try again.';
  }
}
function setVaultCat(cat) {
  STATE.vaultCat = cat || 'ALL';
  document.querySelectorAll('#vltCatPills .pill').forEach(p => p.classList.toggle('active', p.dataset.vc === STATE.vaultCat));
  renderVaultList();
}
function toggleVaultReveal(id) {
  if (_vltRevealed.has(id)) _vltRevealed.delete(id); else _vltRevealed.add(id);
  _resetVaultAutoLock();
  renderVaultList();
}
function copyVaultVal(val, lbl) {
  navigator.clipboard && navigator.clipboard.writeText(val).then(() => toast(`${lbl || 'Value'} copied!`)).catch(() => toast(val));
  _resetVaultAutoLock();
}
function _vltCatLabel(c) {
  return { BANK: 'Bank Account', CARD: 'ATM / Card', LOGIN: 'App / Web Login', LIC: 'LIC / FD', LOCKER: 'Locker / Secret' }[c] || 'Secret';
}
function renderVaultList() {
  const q = ($('vltSearch') ? $('vltSearch').value : '').trim().toLowerCase();
  const cat = STATE.vaultCat || 'ALL';
  let list = _vltDecryptedCache.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  if (cat !== 'ALL') list = list.filter(x => x.category === cat);
  if (q) list = list.filter(x => [x.title, x.username, x.accountNo, x.ifsc, x.notes, x.category].join(' ').toLowerCase().includes(q));
  if (!list.length) {
    $('vltItemsGrid').innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;padding:34px 18px;">
      <div style="font-size:34px;color:#D97706;margin-bottom:8px;"><i class="fa-solid fa-vault"></i></div>
      <div style="font-size:15px;font-weight:900;margin-bottom:6px;">No secrets saved yet</div>
      <button type="button" onclick="openVltItemModal()" class="btn pri"><i class="fa-solid fa-plus"></i> Add First Secret</button>
    </div>`;
    return;
  }
  $('vltItemsGrid').innerHTML = list.map(x => {
    const rev = _vltRevealed.has(x.id);
    const mask = v => rev ? esc(v) : '••••••••';
    return `<div class="vault-item-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
        <strong style="font-size:14.5px;"><i class="fa-solid fa-shield-halved" style="color:#D97706;"></i> ${esc(x.title)}</strong>
        <span class="badge b-due">${esc(_vltCatLabel(x.category))}</span>
      </div>
      ${x.accountNo ? `<div class="vault-secret-row"><span style="font-family:monospace;font-weight:800;">${mask(x.accountNo)}</span><button type="button" onclick="copyVaultVal('${esc(x.accountNo)}','Number')" class="btn sm" style="padding:3px 7px;"><i class="fa-regular fa-copy"></i></button></div>` : ''}
      ${x.ifsc ? `<div style="font-size:11px;font-weight:700;color:var(--mut);">IFSC/Exp: <b>${esc(x.ifsc)}</b></div>` : ''}
      ${x.username ? `<div class="vault-secret-row"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(x.username)}</span><button type="button" onclick="copyVaultVal('${esc(x.username)}','Username')" class="btn sm" style="padding:3px 7px;"><i class="fa-regular fa-copy"></i></button></div>` : ''}
      ${x.secret ? `<div class="vault-secret-row"><span style="font-family:monospace;font-weight:800;">${mask(x.secret)}</span><button type="button" onclick="copyVaultVal('${esc(x.secret)}','Password')" class="btn sm" style="padding:3px 7px;"><i class="fa-regular fa-copy"></i></button></div>` : ''}
      ${x.pin ? `<div class="vault-secret-row"><span>PIN/CVV: <b style="font-family:monospace;">${mask(x.pin)}</b></span><button type="button" onclick="copyVaultVal('${esc(x.pin)}','PIN')" class="btn sm" style="padding:3px 7px;"><i class="fa-regular fa-copy"></i></button></div>` : ''}
      ${x.notes && rev ? `<div style="font-size:11.5px;color:var(--mut);white-space:pre-wrap;">${esc(x.notes)}</div>` : ''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
        <button type="button" onclick="toggleVaultReveal('${esc(x.id)}')" class="btn sm"><i class="fa-solid ${rev ? 'fa-eye-slash' : 'fa-eye'}"></i> ${rev ? 'Hide' : 'Show'}</button>
        <button type="button" onclick="openVltItemModal('${esc(x.id)}')" class="btn sm"><i class="fa-solid fa-pen"></i> Edit</button>
      </div>
    </div>`;
  }).join('');
}
function syncVltFormFields() {
  const cat = $('vltCat').value;
  $('vltAcctWrap').classList.toggle('hidden', cat === 'LOGIN');
  $('vltIfscWrap').classList.toggle('hidden', !['BANK', 'CARD'].includes(cat));
}
function genStrongVaultPwd() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*';
  const arr = new Uint8Array(14);
  crypto.getRandomValues(arr);
  $('vltSecret').value = Array.from(arr, b => chars[b % chars.length]).join('');
  toast('Strong 14-char password generated!');
}
function openVltItemModal(id) {
  if (!_vltCryptoKey) return;
  _resetVaultAutoLock();
  const x = id ? _vltDecryptedCache.find(it => it.id === id) : null;
  $('vltItemId').value = x ? x.id : '';
  $('vltItemTitle').textContent = x ? 'EDIT SECRET' : 'ADD ENCRYPTED SECRET';
  $('vltCat').value = x ? (x.category || 'BANK') : 'BANK';
  $('vltTitle').value = x ? (x.title || '') : '';
  $('vltUser').value = x ? (x.username || '') : '';
  $('vltAcct').value = x ? (x.accountNo || '') : '';
  $('vltIfsc').value = x ? (x.ifsc || '') : '';
  $('vltPin').value = x ? (x.pin || '') : '';
  $('vltSecret').value = x ? (x.secret || '') : '';
  $('vltNotes').value = x ? (x.notes || '') : '';
  $('vltItemDelBtn').classList.toggle('hidden', !x);
  $('vltItemErr').textContent = '';
  syncVltFormFields();
  $('vltItemModal').classList.remove('hidden');
}
async function saveVaultItem() {
  if (!_vltCryptoKey) return;
  const title = $('vltTitle').value.trim();
  if (!title) { $('vltItemErr').textContent = 'Title enter karein.'; return; }
  const id = $('vltItemId').value || ('vlt-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
  const category = $('vltCat').value || 'BANK';
  const payload = {
    username: $('vltUser').value.trim(),
    accountNo: $('vltAcct').value.trim(),
    ifsc: $('vltIfsc').value.trim(),
    pin: $('vltPin').value.trim(),
    secret: $('vltSecret').value,
    notes: $('vltNotes').value.trim()
  };
  const enc = await _vltEncryptObj(_vltCryptoKey, payload);
  const updatedAt = new Date().toISOString();
  const vlt = getVaultRaw();
  const encItem = { id, category, title, iv: enc.iv, ct: enc.ct, updatedAt };
  saveVaultRawBg({ salt: vlt.salt, verifier: vlt.verifier, items: [encItem].concat(vlt.items.filter(i => i.id !== id)) });
  _vltDecryptedCache = [Object.assign({ id, category, title, updatedAt }, payload)].concat(_vltDecryptedCache.filter(i => i.id !== id));
  closeModal('vltItemModal');
  toast('Encrypted & saved to cloud!');
  renderVaultApp();
}
function deleteVaultItem() {
  const id = $('vltItemId').value;
  if (!id || !confirm('Is secret ko permanently delete kar dein?')) return;
  const vlt = getVaultRaw();
  saveVaultRawBg({ salt: vlt.salt, verifier: vlt.verifier, items: vlt.items.filter(i => i.id !== id) });
  _vltDecryptedCache = _vltDecryptedCache.filter(i => i.id !== id);
  closeModal('vltItemModal');
  toast('Secret deleted');
  renderVaultApp();
}
function openVltPinChangeModal() {
  $('vltNewPin1').value = ''; $('vltNewPin2').value = ''; $('vltPinErr').textContent = '';
  $('vltPinChangeModal').classList.remove('hidden');
}
async function changeVaultMasterPin() {
  const p1 = $('vltNewPin1').value, p2 = $('vltNewPin2').value;
  if (!p1 || p1.length < 4) { $('vltPinErr').textContent = 'Min 4 characters zaroori hai.'; return; }
  if (p1 !== p2) { $('vltPinErr').textContent = 'Dono PIN match nahi kar rahe.'; return; }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const newKey = await _deriveVaultKey(p1, salt);
  const verifier = await _vltEncryptObj(newKey, { ok: 'SAFE_V1' });
  const items = [];
  for (const x of _vltDecryptedCache) {
    const enc = await _vltEncryptObj(newKey, {
      username: x.username || '', accountNo: x.accountNo || '', ifsc: x.ifsc || '',
      pin: x.pin || '', secret: x.secret || '', notes: x.notes || ''
    });
    items.push({ id: x.id, category: x.category, title: x.title, iv: enc.iv, ct: enc.ct, updatedAt: x.updatedAt || new Date().toISOString() });
  }
  saveVaultRawBg({ salt: _b64(salt), verifier, items });
  _vltCryptoKey = newKey;
  closeModal('vltPinChangeModal');
  toast('Master PIN changed & all secrets re-encrypted!');
}
function exportVaultEncryptedJson() {
  const blob = new Blob([JSON.stringify(getVaultRaw(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'SAFE_VAULT_ENCRYPTED_BACKUP.json'; a.click();
}

/* ── GLOBAL SEARCH ACROSS ALL APPS (APP MENU) ──────────────────────── */
function clearLauncherGlobalSearch() {
  if ($('alGlobalSearch')) $('alGlobalSearch').value = '';
  if ($('alSearchClear')) $('alSearchClear').classList.add('hidden');
  if ($('alSearchResults')) { $('alSearchResults').classList.add('hidden'); $('alSearchResults').innerHTML = ''; }
}
function renderLauncherGlobalSearch() {
  const q = ($('alGlobalSearch') ? $('alGlobalSearch').value : '').trim().toLowerCase();
  const box = $('alSearchResults'), clr = $('alSearchClear');
  if (!box) return;
  if (clr) clr.classList.toggle('hidden', !q);
  if (!q) { box.classList.add('hidden'); box.innerHTML = ''; return; }

  const hits = [];
  // 1) Rent Manager Rooms & Tenants
  (STATE.rooms || []).forEach(r => {
    if ([r.roomNo, r.tenantName, r.tenantPhone, r.floor].join(' ').toLowerCase().includes(q)) {
      hits.push({
        badge: 'Rent', cls: 'b-part', icon: 'fa-building',
        title: `Room ${r.roomNo}${r.tenantName ? ' — ' + r.tenantName : ' (Vacant)'}`,
        sub: r.tenantPhone || (r.floor ? 'Floor: ' + r.floor : 'Tap to open Ledger'),
        act: `clearLauncherGlobalSearch();openGodownApp();STATE.ledgerRoomId='${esc(r.id)}';switchTab('ledger')`
      });
    }
  });
  // 2) Family Members, Documents & Appliances
  if (typeof getFamilyDocsData === 'function') {
    const fd = getFamilyDocsData();
    const memMap = {};
    (fd.members || []).forEach(m => {
      memMap[m.id] = m;
      if ([m.name, m.email].join(' ').toLowerCase().includes(q)) {
        hits.push({
          badge: 'Family', cls: 'b-paid', icon: 'fa-user',
          title: m.name,
          sub: m.email || 'Family Member Documents',
          act: `clearLauncherGlobalSearch();openDocsApp();STATE.docsTab='family';STATE.activeFamMemberId='${esc(m.id)}';renderDocsApp()`
        });
      }
    });
    (fd.docs || []).forEach(d => {
      const m = memMap[d.memberId];
      if ([d.docName, d.docNo, d.notes, m ? m.name : ''].join(' ').toLowerCase().includes(q)) {
        hits.push({
          badge: 'Doc', cls: 'b-due', icon: 'fa-id-card',
          title: `${d.docName}${m ? ' — ' + m.name : ''}`,
          sub: d.docNo ? `No: ${d.docNo}` : (d.expiryDate ? `Expiry: ${dmy(d.expiryDate)}` : 'Saved Document'),
          act: `clearLauncherGlobalSearch();openDocsApp();STATE.docsTab='family';STATE.activeFamMemberId='${esc(d.memberId)}';renderDocsApp()`
        });
      }
    });
    (fd.appliances || []).forEach(a => {
      if ([a.name, a.brand, a.serialNo, a.shop, a.notes].join(' ').toLowerCase().includes(q)) {
        hits.push({
          badge: 'Appliance', cls: 'b-part', icon: 'fa-plug',
          title: `${a.name}${a.brand ? ' (' + a.brand + ')' : ''}`,
          sub: a.warrantyDate ? `Warranty: ${dmy(a.warrantyDate)}` : (a.shop || 'Home Appliance Bill'),
          act: `clearLauncherGlobalSearch();openDocsApp();switchDocsTab('appliances');if($('docsSearch')){$('docsSearch').value='${esc(a.name)}';renderDocsApp();}`
        });
      }
    });
  }
  // 3) OK Credit Customers / Suppliers & Property/Gaadi Deals
  if (typeof getOkCreditData === 'function') {
    const okc = getOkCreditData();
    (okc.customers || []).forEach(c => {
      if ([c.name, c.phone, c.address, c.email].join(' ').toLowerCase().includes(q)) {
        const st = typeof calcOkcCustStats === 'function' ? calcOkcCustStats(c.id, okc.txns) : { bal: 0 };
        hits.push({
          badge: 'OK Credit', cls: 'b-paid', icon: 'fa-book-open',
          title: c.name,
          sub: `${c.phone || 'No phone'} · ${st.bal > 0 ? 'Get ' + money(st.bal) : st.bal < 0 ? 'Give ' + money(Math.abs(st.bal)) : 'Settled'}`,
          act: `clearLauncherGlobalSearch();openOkCreditApp();STATE.okcBookId='${esc(c.bookId || okc.activeBookId)}';STATE.okcTab='khata';STATE.okcCustId='${esc(c.id)}';renderOkCreditApp()`
        });
      }
    });
    (okc.deals || []).forEach(d => {
      if ([d.title, d.sellerName, d.sellerPhone, d.refNo, d.notes, d.category].join(' ').toLowerCase().includes(q)) {
        const s = typeof calcOkcDealStats === 'function' ? calcOkcDealStats(d) : { remaining: 0, pct: 0 };
        hits.push({
          badge: 'Deal', cls: 'b-over', icon: 'fa-car-side',
          title: d.title,
          sub: `${d.sellerName || 'Seller'} · Paid ${s.pct}% · Baki ${money(s.remaining)}`,
          act: `clearLauncherGlobalSearch();openOkCreditApp();STATE.okcTab='deals';STATE.okcDealId='${esc(d.id)}';renderOkCreditApp()`
        });
      }
    });
  }
  // 4) Staff & Salary
  if (typeof getStaffData === 'function') {
    (getStaffData().staff || []).forEach(s => {
      if ([s.name, s.phone, s.role].join(' ').toLowerCase().includes(q)) {
        hits.push({
          badge: 'Staff', cls: 'b-due', icon: 'fa-users',
          title: s.name,
          sub: `${s.role || 'Staff'}${s.phone ? ' · ' + s.phone : ''}`,
          act: `clearLauncherGlobalSearch();openStaffApp()`
        });
      }
    });
  }
  // 5) CamScanner Saved History
  if (typeof getScanHistory === 'function') {
    getScanHistory().forEach(h => {
      if (String(h.title || '').toLowerCase().includes(q)) {
        hits.push({
          badge: 'Scan', cls: 'b-part', icon: 'fa-file-pdf',
          title: h.title,
          sub: `${h.pages} page${h.pages === 1 ? '' : 's'} · ${dmy(h.date)}`,
          act: `clearLauncherGlobalSearch();openScannerApp()`
        });
      }
    });
  }

  box.classList.remove('hidden');
  if (!hits.length) {
    box.innerHTML = `<div style="text-align:center;padding:12px;font-size:12px;color:var(--mut);font-weight:700;">"${esc(q)}" ke liye koi result nahi mila.</div>`;
    return;
  }
  box.innerHTML = hits.slice(0, 25).map(h => `
    <div onclick="${h.act}" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 11px;border-radius:12px;background:var(--bg2);border:1px solid var(--line);cursor:pointer;">
      <div style="display:flex;align-items:center;gap:9px;min-width:0;">
        <i class="fa-solid ${h.icon}" style="color:var(--blue);font-size:14px;flex-shrink:0;"></i>
        <div style="min-width:0;">
          <div style="font-size:13px;font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(h.title)}</div>
          <div style="font-size:11px;color:var(--mut);font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(h.sub)}</div>
        </div>
      </div>
      <span class="badge ${h.cls}" style="flex-shrink:0;">${esc(h.badge)}</span>
    </div>`).join('');
}

/* ── ANDROID BACK BUTTON NAVIGATION GUARD (popstate) ───────────────── */
let _backGuardActive = false;
function _armBackGuard() {
  if (_backGuardActive) return;
  try {
    history.pushState({ agNav: 'inApp' }, '');
    _backGuardActive = true;
  } catch (e) {}
}
function handleAndroidBack() {
  // 1) Close top-most open modal first
  const openModals = Array.from(document.querySelectorAll('.modal:not(.hidden)'));
  if (openModals.length) {
    openModals[openModals.length - 1].classList.add('hidden');
    return true;
  }
  // 2) Inside OK Credit detail sub-views -> step back to list
  if (STATE.ownerApp === 'okc') {
    if (STATE.okcDealId) { STATE.okcDealId = null; renderOkCreditApp(); return true; }
    if (STATE.okcCustId) { STATE.okcCustId = null; renderOkCreditApp(); return true; }
  }
  // 3) Inside Family Docs member detail -> step back to Members grid
  if (STATE.ownerApp === 'docs' && STATE.activeFamMemberId) {
    STATE.activeFamMemberId = null;
    renderDocsApp();
    return true;
  }
  // 4) Inside any sub-app -> lock Safe Vault & return to App Menu
  if (['godown', 'docs', 'okc', 'staff', 'vault', 'scan'].includes(STATE.ownerApp)) {
    if (STATE.ownerApp === 'vault' && typeof lockSafeVault === 'function') lockSafeVault();
    openAppLauncher();
    return true;
  }
  // 5) Inside App Menu with active search -> clear search
  if (STATE.ownerApp === 'launcher' && $('alGlobalSearch') && $('alGlobalSearch').value) {
    clearLauncherGlobalSearch();
    return true;
  }
  return false;
}
window.addEventListener('popstate', () => {
  _backGuardActive = false;
  if (document.body.classList.contains('locked')) return;
  const handled = handleAndroidBack();
  if (handled) _armBackGuard();
});
// Arm guard whenever user interacts inside unlocked app
document.addEventListener('click', () => {
  if (!document.body.classList.contains('locked') && STATE.ownerApp) _armBackGuard();
}, { passive: true });

/* ── PWA: SERVICE WORKER + INSTALL PROMPT ──────────────────────────── */
let deferredInstallPrompt = null;
function setInstallButtonsVisible(show) {
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const visible = !!show && !isStandalone;
  ['pwaInstallBtn', 'pwaInstallGateBtn'].forEach(id => {
    const el = $(id);
    if (el) el.classList.toggle('hidden', !visible);
  });
}
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  setInstallButtonsVisible(true);
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  setInstallButtonsVisible(false);
  toast('App installed on your device!');
});
async function installPwa() {
  if (!deferredInstallPrompt) {
    showPwaInstallGuide();
    return;
  }
  deferredInstallPrompt.prompt();
  try {
    const res = await deferredInstallPrompt.userChoice;
    if (res && res.outcome === 'accepted') setInstallButtonsVisible(false);
  } catch (e) {}
  deferredInstallPrompt = null;
}
async function showPwaInstallGuide() {
  const isHttps = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  let swOk = false;
  try {
    const reg = ('serviceWorker' in navigator) ? await navigator.serviceWorker.getRegistration('./') : null;
    swOk = !!(reg && (reg.active || reg.installing || reg.waiting));
  } catch (e) {}
  let mfOk = false;
  try {
    const r = await fetch('./manifest.json', { cache: 'no-store' });
    mfOk = r.ok;
  } catch (e) {}
  const lines = [
    'ANITA GODOWN — APP INSTALL STATUS:',
    `${isHttps ? '✅' : '❌'} HTTPS / Secure URL: ${isHttps ? 'OK' : 'Zaroori hai (GitHub Pages URL use karein)'}`,
    `${mfOk ? '✅' : '❌'} manifest.json: ${mfOk ? 'Found OK' : 'Missing! manifest.json repo me upload karein'}`,
    `${swOk ? '✅' : '❌'} Service Worker (sw.js): ${swOk ? 'Active OK' : 'Missing / not active yet — sw.js upload karein & refresh karein'}`,
    '',
    'Mobile Chrome me asli APP install karne ke liye:',
    '1) GitHub Pages URL (https://...) kholein',
    '2) Chrome ⋮ menu -> "Install app" tap karein (agar "Create shortcut" dikhe to purana shortcut delete karke cache clear karein aur manifest.json + sw.js + icons/ upload check karein).',
    '3) iPhone Safari me: Share -> Add to Home Screen.'
  ];
  alert(lines.join('\n'));
}
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).then(reg => {
      reg.update().catch(() => {});
    }).catch(() => {});
  });
}

loadAll(false);
