import { authServer } from './config.js';
import { cdnBase, imagePath, imageExtension, maxImageBytes, validateAssets, managedImages, normalizeBusinessCategory, getBusinessAction } from '../shared/model.js?v=banner-app-links-1';

const element = id => document.getElementById(id);
const state = { businessDraftUploads: new Map(), businessDraftVersion: 0, businessDraftBusy: false, section: 'banner', view: 'list', assets: null, head: '', files: [], uploads: new Map(), deletions: new Set(), dirty: false, busy: false, editing: null, preview: null };
const labels = { active: '노출 중', scheduled: '노출 예정', expired: '노출 종료' };
let session = sessionStorage.getItem('ads-session') || '';
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.has('session')) {
  session = fragment.get('session');
  sessionStorage.setItem('ads-session', session);
  history.replaceState(null, '', location.pathname + location.search);
}

function notice(message, error = false) {
  element('notice').textContent = message;
  element('notice').classList.toggle('error', error);
  element('notice').hidden = false;
}

function dirty() {
  state.dirty = true;
  element('save').disabled = false;
  element('save').textContent = '변경 사항 저장 ·';
}

async function api(path, body) {
  const response = await fetch(`${authServer.replace(/\/$/, '')}${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${session}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'omit' });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) { sessionStorage.removeItem('ads-session'); session = ''; element('login').hidden = false; element('workspace').hidden = true; element('section-nav').hidden = true; }
    throw new Error(result.error || '요청에 실패했습니다.');
  }
  return result;
}

function today() { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date()).replaceAll('-', ''); }
function status(banner) { const date = today(); return banner.startDate > date ? 'scheduled' : banner.endDate < date ? 'expired' : 'active'; }
function dateInput(value) { return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`; }
function node(tag, className, text) { const result = document.createElement(tag); if (className) result.className = className; if (text !== undefined) result.textContent = text; return result; }
function button(text, action, options = {}) { const result = node('button', options.className, text); result.type = 'button'; result.disabled = Boolean(options.disabled); if (options.label) result.setAttribute('aria-label', options.label); result.addEventListener('click', action); return result; }
function preview(url) { const path = imagePath(url); if (path && state.businessDraftUploads.has(path)) return state.businessDraftUploads.get(path).preview; if (path && state.uploads.has(path)) return state.uploads.get(path).preview; if (path && state.head) return `https://raw.githubusercontent.com/ssmind96/isungsan-ads/${state.head}/${path}`; return url; }
function image(url, title) { const result = node('img', 'card-preview'); result.src = preview(url); result.alt = title; result.loading = 'lazy'; result.referrerPolicy = 'no-referrer'; return result; }

function render() {
  const banners = state.assets.banners;
  element('total').textContent = banners.length;
  for (const name of Object.keys(labels)) element(name).textContent = banners.filter(banner => status(banner) === name).length;
  element('banners').replaceChildren();
  banners.forEach((banner, index) => {
    const currentStatus = status(banner);
    if (!banner.title.toLowerCase().includes(element('search').value.toLowerCase()) || (element('filter').value !== 'all' && element('filter').value !== currentStatus)) return;
    const card = node('article', 'card');
    const thumbnail = image(banner.image, banner.title); thumbnail.style.backgroundColor = banner.bgColor; card.append(thumbnail);
    const content = node('div', 'card-content');
    content.append(node('span', 'order', `BANNER ${String(banner.order).padStart(2, '0')}`));
    const top = node('div', 'card-top'); top.append(node('h3', '', banner.title), node('span', `badge ${currentStatus}`, labels[currentStatus])); content.append(top);
    content.append(node('p', '', `${dateInput(banner.startDate)} — ${dateInput(banner.endDate)}`));
    const actions = node('div', 'card-actions');
    actions.append(button('↑', () => move(index, -1), { disabled: index === 0, label: `${banner.title} 순서 올리기` }), button('↓', () => move(index, 1), { disabled: index === banners.length - 1, label: `${banner.title} 순서 내리기` }), node('span', 'spacer'), button('수정', () => edit(index)), button('삭제', () => {
      if (!confirm(`‘${banner.title}’ 배너를 목록에서 삭제할까요? 이미지는 보관함에 남습니다.`)) return;
      banners.splice(index, 1); renumber(); dirty(); render();
    }, { className: 'danger' }));
    content.append(actions); card.append(content); element('banners').append(card);
  });
  if (!element('banners').childElementCount) element('banners').append(node('div', 'empty', '표시할 배너가 없습니다. 새 소식을 추가해 보세요.'));
  renderBusinesses();
  renderImages();
  const { businesses, ...bannerAssets } = state.assets;
  element('json').textContent = JSON.stringify({ 'assets.json': bannerAssets, 'businesses.json': { businesses } }, null, 2);
}

function renderImages() {
  const files = [...state.files, ...Array.from(state.uploads, ([path]) => ({ path }))];
  const used = new Set(managedImages(state.assets).map(imagePath));
  for (const [folder, containerId] of [['banners/', 'banner-images'], ['businesses/', 'business-images']]) {
    const container = element(containerId); container.replaceChildren();
    for (const file of files) {
      if (!file.path.startsWith(folder) || !imagePath(cdnBase + file.path) || state.deletions.has(file.path)) continue;
      const card = node('article', 'card'); card.append(image(cdnBase + file.path, file.path));
      const content = node('div', 'card-content'); content.append(node('h3', '', file.path.split('/').pop()), node('p', '', used.has(file.path) ? '광고에서 사용 중' : '사용하지 않는 이미지'));
      content.append(button('이미지 삭제', () => {
        if (!confirm(`${file.path} 이미지를 삭제할까요? 저장 후에는 Git 이력에서 복구할 수 있습니다.`)) return;
        const upload = state.uploads.get(file.path);
        if (upload) { URL.revokeObjectURL(upload.preview); state.uploads.delete(file.path); } else state.deletions.add(file.path);
        dirty(); renderImages();
      }, { disabled: used.has(file.path), className: 'danger' }));
      card.append(content); container.append(card);
    }
    if (!container.childElementCount) container.append(node('div', 'empty', '보관 중인 이미지가 없습니다.'));
  }
}

function renumber() { state.assets.banners.forEach((banner, index) => { banner.order = index + 1; }); }
function move(index, direction) { const banners = state.assets.banners; [banners[index], banners[index + direction]] = [banners[index + direction], banners[index]]; renumber(); dirty(); render(); }

function edit(index = null) {
  if (state.busy) return;
  state.editing = index;
  const form = element('banner-form'); form.reset();
  const banner = index === null ? { title: '', image: '', startDate: today(), endDate: today(), link: '', bgColor: '#eeeeee' } : state.assets.banners[index];
  for (const field of ['title', 'image', 'link', 'bgColor']) form.elements.namedItem(field).value = banner[field];
  for (const field of ['startDate', 'endDate']) form.elements.namedItem(field).value = dateInput(banner[field]);
  element('editor-title').textContent = index === null ? '배너 추가' : '배너 수정';
  updatePreview(); element('editor').showModal();
}

function updatePreview() {
  if (state.preview) URL.revokeObjectURL(state.preview);
  const form = element('banner-form');
  const file = form.elements.namedItem('file').files[0];
  state.preview = file ? URL.createObjectURL(file) : null;
  const url = state.preview || preview(form.elements.namedItem('image').value);
  element('editor-preview').hidden = !url;
  if (url) element('editor-preview').src = url;
}

element('banner-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]'); submit.disabled = true;
  try {
    const banner = state.editing === null ? {} : { ...state.assets.banners[state.editing] };
    for (const field of ['title', 'image', 'link', 'bgColor']) banner[field] = form.elements.namedItem(field).value.trim();
    for (const field of ['startDate', 'endDate']) banner[field] = form.elements.namedItem(field).value.replaceAll('-', '');
    banner.order = state.editing === null ? state.assets.banners.length + 1 : banner.order;
    const file = form.elements.namedItem('file').files[0];
    let upload;
    if (file) {
      if (file.size > maxImageBytes) throw new Error('이미지는 최대 5MB까지 올릴 수 있습니다.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const extension = imageExtension(bytes);
      const path = `banners/${crypto.randomUUID()}.${extension}`;
      const encoded = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.onerror = () => reject(new Error('이미지를 읽을 수 없습니다.')); reader.readAsDataURL(file); });
      upload = { path, content: encoded, preview: URL.createObjectURL(file), size: file.size };
      banner.image = cdnBase + path;
    }
    const next = structuredClone(state.assets);
    if (state.editing === null) next.banners.push(banner); else next.banners[state.editing] = banner;
    try { validateAssets(next); } catch (error) { if (upload) URL.revokeObjectURL(upload.preview); throw error; }
    if (upload) state.uploads.set(upload.path, upload);
    state.assets = next; dirty(); render(); element('editor').close();
  } catch (error) { notice(error.message, true); } finally { submit.disabled = false; }
});

async function load() {
  const result = await api('/api/assets');
  for (const upload of state.uploads.values()) URL.revokeObjectURL(upload.preview);
  state.assets = result.assets; state.assets.businesses ||= []; state.assets.businesses.forEach(row => { row.category = normalizeBusinessCategory(row.category, row.id); }); state.assets.businesses.sort((a, b) => a.order - b.order); state.assets.banners.sort((first, second) => first.order - second.order);
  state.head = result.head; state.files = result.files; state.uploads.clear(); state.deletions.clear(); state.dirty = false;
  element('save').disabled = true; element('save').textContent = '변경 사항 저장'; render();
}

async function start() {
  if (!authServer) { element('setup').hidden = false; element('login-button').disabled = true; return; }
  if (!session) return;
  try {
    const user = await api('/api/session');
    await load();
    const avatar = node('img'); avatar.src = user.avatar; avatar.alt = '';
    element('account').replaceChildren(avatar, node('span', '', user.login), button('로그아웃', () => {
      if (state.dirty && !confirm('저장하지 않은 변경 사항이 사라집니다. 로그아웃할까요?')) return;
      sessionStorage.removeItem('ads-session'); location.reload();
    }));
    element('login').hidden = true; element('workspace').hidden = false; element('section-nav').hidden = false;
  } catch (error) { notice(error.message, true); }
}

element('save').addEventListener('click', async () => {
  if (!state.dirty || state.busy) return;
  try {
    validateAssets(state.assets);
    const used = new Set(managedImages(state.assets).map(imagePath));
    const uploads = Array.from(state.uploads.values()).filter(upload => used.has(upload.path));
    if (uploads.reduce((sum, upload) => sum + upload.size, 0) > 20 * 1024 * 1024) throw new Error('한 번에 저장할 이미지는 총 20MB 이하여야 합니다.');
    state.busy = true;
    element('workspace').inert = true; element('section-nav').inert = true;
    element('save').textContent = '저장 중…';
    const result = await api('/api/save', { head: state.head, assets: state.assets, uploads: uploads.map(({ path, content }) => ({ path, content })), deletions: [...state.deletions] });
    state.head = result.head; state.dirty = false;
    notice('저장했습니다. 앱 반영까지 CDN 갱신 시간이 걸릴 수 있습니다.');
    try { await load(); } catch { element('save').disabled = true; element('save').textContent = '저장 완료'; notice('저장은 완료되었습니다. 최신 목록을 가져오지 못했습니다. 새로고침해 주세요.', true); }
  } catch (error) { notice(error.message, true); element('save').textContent = '변경 사항 저장 ·'; }
  finally { state.busy = false; element('workspace').inert = false; element('section-nav').inert = false; }
});

element('login-button').addEventListener('click', () => { location.href = `${authServer.replace(/\/$/, '')}/auth/login`; });
element('reload').addEventListener('click', async () => { if (state.dirty && !confirm('저장하지 않은 변경 사항을 버리고 다시 불러올까요?')) return; try { await load(); notice('최신 목록을 불러왔습니다.'); } catch (error) { notice(error.message, true); } });
element('add').addEventListener('click', () => edit());
for (const id of ['close', 'cancel']) element(id).addEventListener('click', () => element('editor').close());
element('editor').addEventListener('close', () => { if (state.preview) { URL.revokeObjectURL(state.preview); state.preview = null; } });
for (const field of ['file', 'image']) element('banner-form').elements.namedItem(field).addEventListener('change', updatePreview);
for (const id of ['search', 'filter']) element(id).addEventListener('input', render);
function selectView(section, view) {
  state.section = section; state.view = view;
  for (const name of ['banner', 'business']) {
    const active = name === section;
    element(`${name}-tab`).classList.toggle('selected', active);
    element(`${name}-tab`).setAttribute('aria-pressed', String(active));
    element(`${name}-panel`).hidden = !active || view !== 'list';
    element(`${name}-image-panel`).hidden = !active || view !== 'image';
  }
  for (const name of ['list', 'image']) {
    element(`${name}-tab`).classList.toggle('selected', name === view);
    element(`${name}-tab`).setAttribute('aria-pressed', String(name === view));
  }
}
for (const section of ['banner', 'business']) element(`${section}-tab`).addEventListener('click', () => selectView(section, 'list'));
for (const view of ['list', 'image']) element(`${view}-tab`).addEventListener('click', () => selectView(state.section, view));
window.addEventListener('beforeunload', event => { if (state.dirty || state.busy) { event.preventDefault(); event.returnValue = ''; } });


let editingBusiness = null;
function lines(value) { return value.split('\n').map(line => line.trim()).filter(Boolean); }
function renderBusinesses() {
  const container = element('businesses'); container.replaceChildren();
  const query = element('business-search').value.toLowerCase();
  state.assets.businesses.forEach((row, index, rows) => {
    if (element('business-category-filter').value !== 'all' && row.category !== element('business-category-filter').value) return;
    if (![row.title, row.description, row.address].join(' ').toLowerCase().includes(query)) return;
    const card = node('article', 'card');
    if (row.images[0]) card.append(image(row.images[0], row.title));
    const content = node('div', 'card-content');
    content.append(node('span', 'order', `기업 ${row.order} · ${row.category} · 이미지 ${row.images.length}장`), node('h3', '', row.title), node('p', '', row.description), node('p', '', [...row.phones, row.address, ...row.websites].filter(Boolean).join(' · ')));
    const actions = node('div', 'card-actions');
    const reorder = direction => { [rows[index], rows[index + direction]] = [rows[index + direction], rows[index]]; rows.forEach((item, i) => item.order = i + 1); dirty(); render(); };
    actions.append(button('↑', () => reorder(-1), { disabled: index === 0, label: `${row.title} 순서 올리기` }), button('↓', () => reorder(1), { disabled: index === rows.length - 1, label: `${row.title} 순서 내리기` }), node('span', 'spacer'), button('수정', () => editBusiness(index)), button('삭제', () => {
      if (!confirm(`‘${row.title}’ 기업을 삭제할까요? 이미지는 보관함에 남습니다.`)) return;
      rows.splice(index, 1); rows.forEach((item, i) => item.order = i + 1); dirty(); render();
    }, { className: 'danger' }));
    content.append(actions); card.append(content); container.append(card);
  });
  if (!container.childElementCount) container.append(node('div', 'empty', '표시할 기업이 없습니다.'));
}
function businessPreviews() {
  const container = element('business-image-rows');
  const rows = [...container.children].filter(row => row.querySelector('input').value.trim());
  element('business-previews').replaceChildren(...rows.map((row, index) => {
    const card = node('div', 'business-image-preview');
    card.append(image(row.querySelector('input').value.trim(), `기업 이미지 ${index + 1}`));
    const cover = button(index === 0 ? '대표 이미지' : '대표로 설정', () => {
      if (index === 0) return;
      container.insertBefore(row, container.firstElementChild);
      updateBusinessImageRows();
      element('business-previews').querySelector('button')?.focus();
    }, { className: 'business-cover' });
    cover.setAttribute('aria-pressed', String(index === 0));
    cover.setAttribute('aria-label', index === 0 ? `이미지 ${index + 1}, 대표 이미지` : `이미지 ${index + 1} 대표로 설정`);
    card.append(cover);
    return card;
  }));
}
function updatePhoneRows() {
  const rows = [...element('business-phones').children];
  rows.forEach((row, index) => {
    row.querySelector('input').setAttribute('aria-label', `전화번호 ${index + 1}`);
    row.querySelector('button').setAttribute('aria-label', `전화번호 ${index + 1} 삭제`);
  });
  element('business-phone-add').disabled = rows.length >= 30;
}
function addPhoneRow(value = '', focus = false) {
  if (element('business-phones').childElementCount >= 30) return;
  const row = node('div', 'phone-row');
  const input = node('input'); input.type = 'tel'; input.name = 'phones'; input.maxLength = 40; input.placeholder = '010-1234-5678'; input.autocomplete = 'tel'; input.value = value;
  const remove = button('', () => {
    const next = row.nextElementSibling?.querySelector('input') || row.previousElementSibling?.querySelector('input');
    row.remove(); updatePhoneRows(); (next || element('business-phone-add')).focus();
  }, { className: 'danger phone-delete' });
  remove.append(trashIcon());
  row.append(input, remove); element('business-phones').append(row); updatePhoneRows();
  if (focus) input.focus();
}
function trashIcon() {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('width', '18'); icon.setAttribute('height', '18'); icon.setAttribute('fill', 'none'); icon.setAttribute('stroke', 'currentColor'); icon.setAttribute('stroke-width', '1.8'); icon.setAttribute('stroke-linecap', 'round'); icon.setAttribute('stroke-linejoin', 'round'); icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6'); icon.append(path);
  return icon;
}
function businessImageUrls() {
  return [...element('business-image-rows').querySelectorAll('input')].map(input => input.value.trim()).filter(Boolean);
}
function updateBusinessImageRows() {
  const rows = [...element('business-image-rows').children];
  rows.forEach((row, index) => {
    row.querySelector('input').setAttribute('aria-label', `이미지 주소 ${index + 1}`);
    const controls = row.querySelectorAll('button');
    controls[0].disabled = index === 0; controls[0].setAttribute('aria-label', `이미지 ${index + 1} 위로`);
    controls[1].disabled = index === rows.length - 1; controls[1].setAttribute('aria-label', `이미지 ${index + 1} 아래로`);
    controls[2].disabled = rows.length >= 30; controls[2].setAttribute('aria-label', `이미지 ${index + 1} 뒤에 주소 추가`);
    controls[3].setAttribute('aria-label', `이미지 ${index + 1} 삭제`);
  });
  element('business-image-add').disabled = rows.length >= 30;
  businessPreviews();
}
function addBusinessImage(value = '', after = null, focus = false) {
  const container = element('business-image-rows');
  if (container.childElementCount >= 30) return;
  const row = node('div', 'image-row');
  const input = node('input'); input.type = 'url'; input.name = 'images'; input.maxLength = 2048; input.placeholder = 'https://…'; input.value = value;
  input.addEventListener('change', businessPreviews);
  const controls = node('div', 'image-row-actions');
  const up = button('↑', () => { if (row.previousElementSibling) container.insertBefore(row, row.previousElementSibling); updateBusinessImageRows(); up.focus(); });
  const down = button('↓', () => { if (row.nextElementSibling) container.insertBefore(row.nextElementSibling, row); updateBusinessImageRows(); down.focus(); });
  const remove = button('', () => {
    const next = row.nextElementSibling?.querySelector('input') || row.previousElementSibling?.querySelector('input');
    row.remove(); updateBusinessImageRows(); (next || element('business-image-add')).focus();
  }, { className: 'danger' }); remove.append(trashIcon());
  controls.append(up, down, button('＋', () => addBusinessImage('', row, true)), remove);
  row.append(input, controls); container.insertBefore(row, after ? after.nextSibling : null); updateBusinessImageRows();
  if (focus) input.focus();
}
function clearBusinessDraft() {
  state.businessDraftVersion++; state.businessDraftBusy = false;
  for (const upload of state.businessDraftUploads.values()) URL.revokeObjectURL(upload.preview);
  state.businessDraftUploads.clear();
  const form = element('business-form'); form.elements.namedItem('files').disabled = false; form.querySelector('[type="submit"]').disabled = false;
}
async function addBusinessFiles(event) {
  const input = event.currentTarget;
  const files = [...input.files]; input.value = '';
  if (!files.length || state.businessDraftBusy) return;
  const version = state.businessDraftVersion;
  const prepared = [];
  state.businessDraftBusy = true; input.disabled = true; element('business-form').querySelector('[type="submit"]').disabled = true;
  try {
    if (element('business-image-rows').childElementCount + files.length > 30) throw new Error('기업 이미지는 최대 30장까지 등록할 수 있습니다.');
    const usedPaths = new Set(businessImageUrls().map(imagePath));
    const stagedBytes = [...state.businessDraftUploads.values()].filter(upload => usedPaths.has(upload.path)).reduce((sum, upload) => sum + upload.size, 0);
    if (stagedBytes + files.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) throw new Error('한 번에 추가할 이미지는 총 20MB 이하여야 합니다.');
    for (const file of files) {
      if (file.size > maxImageBytes) throw new Error('이미지는 최대 5MB까지 올릴 수 있습니다.');
      const extension = imageExtension(new Uint8Array(await file.arrayBuffer()));
      const path = `businesses/${crypto.randomUUID()}.${extension}`;
      const content = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.onerror = () => reject(new Error('이미지를 읽을 수 없습니다.')); reader.readAsDataURL(file); });
      prepared.push({ path, content, preview: URL.createObjectURL(file), size: file.size });
    }
    if (version !== state.businessDraftVersion) { prepared.forEach(upload => URL.revokeObjectURL(upload.preview)); return; }
    if (element('business-image-rows').childElementCount + prepared.length > 30) throw new Error('기업 이미지는 최대 30장까지 등록할 수 있습니다.');
    for (const upload of prepared) { state.businessDraftUploads.set(upload.path, upload); addBusinessImage(cdnBase + upload.path); }
  } catch (error) {
    prepared.forEach(upload => URL.revokeObjectURL(upload.preview));
    if (version === state.businessDraftVersion) alert(error.message);
  } finally {
    if (version === state.businessDraftVersion) { state.businessDraftBusy = false; input.disabled = false; element('business-form').querySelector('[type="submit"]').disabled = false; }
  }
}
function updateBusinessActionFields() {
  const type = element('business-form').elements.namedItem('actionType').value;
  const label = type === 'purchase' ? '구매' : '예약';
  element('business-action-url-label').textContent = `${label} 페이지 주소`;
  element('business-action-url-hint').textContent = `주소를 입력하면 앱의 ‘${label}’ 버튼을 사용할 수 있습니다. 비워 두면 비활성화됩니다.`;
}
function editBusiness(index = null) {
  if (state.busy) return;
  editingBusiness = index; clearBusinessDraft();
  const form = element('business-form'); form.reset();
  const row = index === null ? { title: '', category: '쇼핑', memberName: '', memberRole: '', description: '', images: [], phones: [], websites: [], address: '', actionType: 'reservation', actionUrl: '' } : state.assets.businesses[index];
  for (const field of ['title', 'category', 'memberName', 'memberRole', 'description', 'address']) form.elements.namedItem(field).value = row[field] || '';
  const action = getBusinessAction(row);
  form.elements.namedItem('actionType').value = action.type; form.elements.namedItem('actionUrl').value = action.url; updateBusinessActionFields();
  form.elements.namedItem('websites').value = row.websites.join('\n');
  element('business-image-rows').replaceChildren();
  for (const url of row.images) addBusinessImage(url);
  updateBusinessImageRows();
  element('business-phones').replaceChildren();
  for (const phone of row.phones.length ? row.phones : ['']) addPhoneRow(phone);
  element('business-editor-title').textContent = index === null ? '기업 추가' : '기업 수정';
  businessPreviews(); element('business-editor').showModal();
}
element('business-add').addEventListener('click', () => editBusiness());
element('business-phone-add').addEventListener('click', () => addPhoneRow('', true));
element('business-search').addEventListener('input', renderBusinesses);
element('business-category-filter').addEventListener('change', renderBusinesses);
for (const id of ['business-close', 'business-cancel']) element(id).addEventListener('click', () => element('business-editor').close());
for (const radio of element('business-form').querySelectorAll('[name="actionType"]')) radio.addEventListener('change', updateBusinessActionFields);
element('business-image-add').addEventListener('click', () => addBusinessImage('', null, true));
element('business-form').elements.namedItem('files').addEventListener('change', addBusinessFiles);
element('business-editor').addEventListener('close', clearBusinessDraft);
element('business-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (state.businessDraftBusy) return;
  const form = event.currentTarget, submit = form.querySelector('[type="submit"]'); submit.disabled = true;
  try {
    const rows = state.assets.businesses;
    const row = editingBusiness === null ? { id: crypto.randomUUID(), order: 1 } : { ...rows[editingBusiness] };
    for (const field of ['title', 'category', 'memberName', 'memberRole', 'description', 'address', 'actionUrl']) row[field] = form.elements.namedItem(field).value.trim();
    row.actionType = form.elements.namedItem('actionType').value;
    row.reservationUrl = row.actionType === 'reservation' ? row.actionUrl : '';
    row.images = businessImageUrls();
    row.websites = lines(form.elements.namedItem('websites').value);
    row.phones = [...element('business-phones').querySelectorAll('input')].map(input => input.value.trim()).filter(Boolean);
    const next = structuredClone(state.assets);
    if (editingBusiness === null) {
      next.businesses.unshift(row);
      next.businesses.forEach((item, index) => { item.order = index + 1; });
    } else next.businesses[editingBusiness] = row;
    validateAssets(next);
    for (const url of row.images) {
      const path = imagePath(url);
      if (path && state.businessDraftUploads.has(path)) { state.uploads.set(path, state.businessDraftUploads.get(path)); state.businessDraftUploads.delete(path); }
    }
    state.assets = next; dirty(); render(); element('business-editor').close();
  } catch (error) { alert(error.message); }
  finally { submit.disabled = false; }
});
start();
