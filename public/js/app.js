// Chick-fil-A Catering Portal & Kitchen Fulfillment System (KDS) Client
(function() {
  'use strict';

  // State
  let currentView = 'desk'; // 'desk' or 'kitchen'
  let currentFilter = 'all'; // 'all', 'today', 'due_soon', 'prep', 'ready', 'completed'
  let searchQuery = '';
  let archiveMonthFilter = 'all';
  let archiveTypeFilter = 'all';
  let focusedOrderId = null;
  let orders = [];
  let sseSource = null;
  let audioEnabled = true;
  let audioCtx = null;
  let selectedOrderIdForMod = null;
  let activeQuickItem = null;

  // DOM Elements
  const deskViewBtn = document.getElementById('view-desk-btn');
  const kitchenViewBtn = document.getElementById('view-kitchen-btn');
  const prepViewBtn = document.getElementById('view-prep-btn');
  const adminViewBtn = document.getElementById('view-admin-btn');
  const headerSubbar = document.getElementById('header-subbar');
  const prepBoardPanel = document.getElementById('prep-board-panel');
  const prepBoardGrid = document.getElementById('prep-board-grid');
  const prepBoardSummary = document.getElementById('prep-board-summary');
  const adminPanel = document.getElementById('admin-panel');
  let prepBoardShowCompleted = false;
  const audioToggleBtn = document.getElementById('audio-toggle-btn');
  const ordersGrid = document.getElementById('orders-grid');
  const emptyState = document.getElementById('empty-state');
  const quickModModal = document.getElementById('quick-mod-modal');
  const newOrderModal = document.getElementById('new-order-modal');
  const historyModal = document.getElementById('history-modal');
  const toastContainer = document.getElementById('toast-container');
  const localIpBanner = document.getElementById('local-ip-banner');
  const orderSearchInput = document.getElementById('order-search-input');
  const focusBackdrop = document.getElementById('focus-backdrop');
  const archiveOutreachBar = document.getElementById('archive-outreach-bar');
  const archiveMonthSelect = document.getElementById('archive-month-filter');
  const archiveTypeSelect = document.getElementById('archive-type-filter');

  let activeStaffUser = null;
  try {
    const rawStaff = localStorage.getItem('cfa_kds_active_staff');
    if (rawStaff) activeStaffUser = JSON.parse(rawStaff);
  } catch (e) {}
  let enteredPin = '';
  let pendingAdminAfterLogin = false;

  function getActiveActorName() {
    if (activeStaffUser && activeStaffUser.name) {
      return activeStaffUser.name;
    }
    return currentView === 'kitchen' ? 'Kitchen Display' : 'Order Desk';
  }

  function updateStaffHeaderPill() {
    const btn = document.getElementById('staff-login-btn');
    const lbl = document.getElementById('staff-login-label');
    if (!btn || !lbl) return;
    if (activeStaffUser && activeStaffUser.name) {
      const roleTag = activeStaffUser.role === 'admin' ? 'Admin' : activeStaffUser.role === 'manager' ? 'Mgr' : 'Kitchen';
      lbl.textContent = `👤 ${activeStaffUser.name} (${roleTag})`;
      btn.classList.add('signed-in');
    } else {
      lbl.textContent = '👤 Sign In (PIN)';
      btn.classList.remove('signed-in');
    }
  }

  function renderPinDots() {
    const dotsEl = document.getElementById('pin-dots');
    if (!dotsEl) return;
    const count = Math.max(4, enteredPin.length);
    let html = '';
    for (let i = 0; i < count; i++) {
      html += `<span class="pin-dot ${i < enteredPin.length ? 'filled' : ''}"></span>`;
    }
    dotsEl.innerHTML = html;
  }

  function openPinModal(reasonMsg = '') {
    const modal = document.getElementById('pin-login-modal');
    const subtitle = document.getElementById('pin-modal-subtitle');
    const errEl = document.getElementById('pin-error');
    const signoutBtn = document.getElementById('pin-signout-btn');
    if (!modal) return;
    enteredPin = '';
    renderPinDots();
    if (errEl) errEl.style.display = 'none';
    if (subtitle) {
      subtitle.textContent = reasonMsg || (activeStaffUser
        ? `Signed in as ${activeStaffUser.name}. Enter another PIN to switch users.`
        : 'Enter your 4-6 digit PIN so your actions are logged by name.');
    }
    if (signoutBtn) {
      signoutBtn.style.display = activeStaffUser ? 'inline-flex' : 'none';
    }
    modal.classList.add('open');
  }

  function pressPinDigit(d) {
    if (enteredPin.length >= 6) return;
    enteredPin += String(d);
    const errEl = document.getElementById('pin-error');
    if (errEl) errEl.style.display = 'none';
    renderPinDots();
    if (enteredPin.length === 4 && !pendingAdminAfterLogin) {
      // Allow 4-digit auto-submit or pressing Sign In (we auto-submit cleanly via explicit button too)
    }
  }

  function backspacePinDigit() {
    enteredPin = enteredPin.slice(0, -1);
    renderPinDots();
  }

  function clearPinEntry() {
    enteredPin = '';
    renderPinDots();
  }

  async function submitPinLogin() {
    const errEl = document.getElementById('pin-error');
    if (enteredPin.length < 4) {
      if (errEl) {
        errEl.textContent = 'Enter at least 4 digits.';
        errEl.style.display = 'block';
      }
      return;
    }
    try {
      const res = await fetch('/api/staff/verify-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: enteredPin })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        enteredPin = '';
        renderPinDots();
        if (errEl) {
          errEl.textContent = data.error || 'Invalid PIN. Please try again.';
          errEl.style.display = 'block';
        }
        return;
      }
      activeStaffUser = data.user;
      localStorage.setItem('cfa_kds_active_staff', JSON.stringify(activeStaffUser));
      updateStaffHeaderPill();
      const modal = document.getElementById('pin-login-modal');
      if (modal) modal.classList.remove('open');
      showToast(`✓ Signed in as ${activeStaffUser.name} (${activeStaffUser.role})`);
      if (pendingAdminAfterLogin) {
        pendingAdminAfterLogin = false;
        if (activeStaffUser.role === 'admin') {
          switchView('admin');
        } else {
          showToast('Admin access requires an Administrator PIN.', true);
        }
      }
    } catch (err) {
      if (errEl) {
        errEl.textContent = 'Network error verifying PIN.';
        errEl.style.display = 'block';
      }
    }
  }

  function signOutStaff() {
    activeStaffUser = null;
    localStorage.removeItem('cfa_kds_active_staff');
    updateStaffHeaderPill();
    const modal = document.getElementById('pin-login-modal');
    if (modal) modal.classList.remove('open');
    showToast('Signed out');
    if (currentView === 'admin') {
      switchView('desk');
    }
  }

  async function loadStaffList() {
    const listEl = document.getElementById('admin-staff-list');
    if (!listEl) return;
    try {
      const res = await fetch('/api/staff');
      if (!res.ok) return;
      const staff = await res.json();
      if (!Array.isArray(staff) || staff.length === 0) {
        listEl.innerHTML = '<div style="font-size:0.84rem; color:#64748B;">No staff accounts yet.</div>';
        return;
      }
      listEl.innerHTML = staff.map(u => {
        const badgeCls = u.role === 'admin' ? 'role-admin' : u.role === 'manager' ? 'role-manager' : 'role-kitchen';
        const roleLabel = u.role === 'admin' ? 'Admin' : u.role === 'manager' ? 'Manager' : 'Kitchen';
        return `
          <div class="admin-staff-row">
            <div class="admin-staff-info">
              <strong>${escapeHtml(u.name)}</strong>
              <span class="staff-role-badge ${badgeCls}">${roleLabel}</span>
            </div>
            <button type="button" class="btn-card-action admin-staff-del" onclick="window.CFA_APP.removeStaffUser('${u.id}', '${escapeHtml(u.name).replace(/'/g, "\\'")}')">Remove</button>
          </div>
        `;
      }).join('');
    } catch (e) {
      listEl.innerHTML = '<div style="font-size:0.84rem; color:#DC2626;">Could not load staff list.</div>';
    }
  }

  async function submitNewStaff(event) {
    if (event) event.preventDefault();
    const nameEl = document.getElementById('staff-new-name');
    const pinEl = document.getElementById('staff-new-pin');
    const roleEl = document.getElementById('staff-new-role');
    const name = (nameEl?.value || '').trim();
    const pin = (pinEl?.value || '').trim();
    const role = roleEl?.value || 'kitchen';
    try {
      const res = await fetch('/api/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, pin, role })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        alert(data.error || 'Could not add staff member.');
        return;
      }
      nameEl.value = '';
      pinEl.value = '';
      showToast(`✓ Added ${data.user.name} (${data.user.role})`);
      loadStaffList();
    } catch (e) {
      alert('Network error adding staff member.');
    }
  }

  async function removeStaffUser(userId, userName) {
    if (!window.confirm(`Remove staff member "${userName}"?`)) return;
    try {
      const res = await fetch(`/api/staff/${encodeURIComponent(userId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        alert(data.error || 'Could not remove staff member.');
        return;
      }
      showToast(`Removed ${userName}`);
      loadStaffList();
    } catch (e) {
      alert('Network error removing staff member.');
    }
  }

  // --- AUDIO SYNTHESIZER (Web Audio API) ---
  // Generates a crisp, warm Chick-fil-A kitchen notification bell/chime
  function initAudio() {
    if (!audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) {
        audioCtx = new AudioContext();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
  }

  function playAlertChime(urgency = 'urgent') {
    if (!audioEnabled) return;
    try {
      initAudio();
      if (!audioCtx) return;

      const now = audioCtx.currentTime;

      if (urgency === 'urgent') {
        // High priority 3-tone urgent alert chime
        const notes = [659.25, 783.99, 1046.50]; // E5, G5, C6
        notes.forEach((freq, idx) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();

          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + idx * 0.12);

          gain.gain.setValueAtTime(0, now + idx * 0.12);
          gain.gain.linearRampToValueAtTime(0.3, now + idx * 0.12 + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.4);

          osc.connect(gain);
          gain.connect(audioCtx.destination);

          osc.start(now + idx * 0.12);
          osc.stop(now + idx * 0.12 + 0.45);
        });
      } else {
        // Standard single bell ding
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now); // A5

        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.2, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

        osc.connect(gain);
        gain.connect(audioCtx.destination);

        osc.start(now);
        osc.stop(now + 0.65);
      }
    } catch (e) {
      console.warn('Audio playback error:', e);
    }
  }

  // --- TOAST NOTIFICATIONS ---
  function showToast(message, isUrgent = false) {
    const toast = document.createElement('div');
    toast.className = `toast ${isUrgent ? 'urgent' : ''}`;
    toast.innerHTML = `
      <span style="font-size: 1.2rem;">${isUrgent ? '⚡' : 'ℹ️'}</span>
      <span>${escapeHtml(message)}</span>
    `;
    toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 4500);
  }

  // --- TIME FORMATTING & COUNTDOWN HELPERS ---
  function isSameCalendarDay(d1, d2) {
    return (
      d1.getFullYear() === d2.getFullYear() &&
      d1.getMonth() === d2.getMonth() &&
      d1.getDate() === d2.getDate()
    );
  }

  function formatPickupTime(isoString) {
    if (!isoString) return 'Not set';
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return String(isoString);
    const now = new Date();
    const timePart = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (isSameCalendarDay(d, now)) {
      return `Today • ${timePart}`;
    }
    const datePart = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return `${datePart} • ${timePart}`;
  }

  // Concise countdown pill (no duplicate date/time string)
  function getCountdownStatus(isoString) {
    if (!isoString) return { text: '', cls: 'due-later' };
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return { text: String(isoString), cls: 'due-later' };

    const now = new Date();
    const diffMs = d - now;
    const diffMins = Math.round(diffMs / 60000);
    const isSameDay = isSameCalendarDay(d, now);

    // Calendar day difference for future dates
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((startOfTarget - startOfToday) / 86400000);

    if (diffMins < 0) {
      return {
        text: isSameDay ? '⚠️ Past Due Today' : `⚠️ Past Due (${d.getMonth() + 1}/${d.getDate()})`,
        cls: 'due-soon'
      };
    } else if (diffMins <= 60) {
      return {
        text: `🔥 DUE IN ${diffMins}m`,
        cls: 'due-soon'
      };
    } else if (isSameDay) {
      const hours = Math.floor(diffMins / 60);
      const mins = diffMins % 60;
      const dur = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
      return {
        text: `⏰ Due in ${dur}`,
        cls: 'due-later'
      };
    } else if (diffDays === 1) {
      return {
        text: '📅 Tomorrow',
        cls: 'due-later'
      };
    } else {
      return {
        text: `📅 In ${diffDays} Days`,
        cls: 'due-later'
      };
    }
  }

  function getOrderDateGroupKey(isoString) {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '9999-99-99';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function formatDateSectionTitle(isoString, count) {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return { label: 'Unscheduled Orders', badge: `${count} Order${count === 1 ? '' : 's'}`, isToday: false };
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((startOfTarget - startOfToday) / 86400000);

    const fullDate = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    if (diffDays === 0) {
      return { label: `📌 TODAY — ${fullDate}`, badge: `${count} Order${count === 1 ? '' : 's'} Today`, isToday: true };
    }
    if (diffDays === 1) {
      return { label: `📅 TOMORROW — ${fullDate}`, badge: `${count} Order${count === 1 ? '' : 's'}`, isToday: false };
    }
    if (diffDays < 0) {
      return { label: `⏳ EARLIER UNFULFILLED — ${fullDate}`, badge: `${count} Order${count === 1 ? '' : 's'}`, isToday: false };
    }
    return { label: `📅 UPCOMING — ${fullDate}`, badge: `${count} Order${count === 1 ? '' : 's'}`, isToday: false };
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  // --- FETCH ORDERS & RENDER ---
  async function fetchOrders() {
    try {
      const res = await fetch('/api/orders');
      if (!res.ok) throw new Error('Failed to load orders');
      orders = await res.json();
      if (currentView === 'kitchen' && currentFilter === 'today') {
        const now = new Date();
        const activeOrders = orders.filter(o => o.status !== 'completed');
        const todayOrders = activeOrders.filter(o => isSameCalendarDay(new Date(o.pickup_time), now));
        if (todayOrders.length === 0 && activeOrders.length > 0) {
          setActiveFilterTab('all');
        }
      }
      renderOrders();
    } catch (err) {
      console.error('Error fetching orders:', err);
    }
  }

  function updateFilterTabCounts() {
    const now = new Date();
    const activeOrders = orders.filter(o => o.status !== 'completed');
    const todayOrders = activeOrders.filter(o => isSameCalendarDay(new Date(o.pickup_time), now));
    const dueSoonOrders = activeOrders.filter(o => {
      const diffMs = new Date(o.pickup_time) - now;
      return diffMs > -600000 && diffMs <= 60 * 60000;
    });
    const prepOrders = orders.filter(o => o.status === 'new' || o.status === 'in_prep' || o.status === 'packing');
    const inProgressOrders = orders.filter(o => isOrderInProgress(o));
    const readyOrders = orders.filter(o => o.status === 'ready');
    const completedOrders = orders.filter(o => o.status === 'completed');

    const setEl = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    setEl('count-all', activeOrders.length);
    setEl('count-today', todayOrders.length);
    setEl('count-due_soon', dueSoonOrders.length);
    const dueSoonTab = document.querySelector('.filter-tab[data-filter="due_soon"]');
    if (dueSoonTab) {
      dueSoonTab.classList.toggle('has-due-soon', dueSoonOrders.length > 0);
    }
    setEl('count-prep', prepOrders.length);
    setEl('count-in_progress', inProgressOrders.length);
    setEl('count-ready', readyOrders.length);
    setEl('count-completed', completedOrders.length);
  }

  function getItemReadyQty(item) {
    const total = Math.max(1, Number(item.quantity) || 1);
    if (item.is_verified === 1) return total;
    return Math.max(0, Math.min(total, Number(item.quantity_ready) || 0));
  }

  function isOrderInProgress(order) {
    if (!order || order.status === 'completed' || order.status === 'cancelled' || order.status === 'error') return false;
    const items = Array.isArray(order.items) ? order.items : [];
    if (items.length === 0) return false;
    const anyStarted = items.some(i => getItemReadyQty(i) > 0);
    const anyRemaining = items.some(i => getItemReadyQty(i) < Math.max(1, Number(i.quantity) || 1));
    return (anyStarted && anyRemaining) || order.status === 'packing';
  }

  function populateArchiveMonthFilter() {
    if (!archiveMonthSelect) return;
    const completedOrders = orders.filter(o => o.status === 'completed');
    const monthCounts = new Map();
    completedOrders.forEach(o => {
      const d = new Date(o.pickup_time);
      if (isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString([], { month: 'long', year: 'numeric' });
      const prev = monthCounts.get(key) || { label, count: 0 };
      prev.count++;
      monthCounts.set(key, prev);
    });

    const currentVal = archiveMonthFilter;
    let html = `<option value="all">All Event Months (${completedOrders.length})</option>`;
    Array.from(monthCounts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .forEach(([key, info]) => {
        html += `<option value="${key}" ${key === currentVal ? 'selected' : ''}>${escapeHtml(info.label)} (${info.count})</option>`;
      });
    archiveMonthSelect.innerHTML = html;
  }

  function getFilteredOrders() {
    const now = new Date();
    const q = searchQuery.trim().toLowerCase();

    return orders.filter(order => {
      if (q) {
        const matchGuest = (order.customer_name || '').toLowerCase().includes(q);
        const matchNum = (order.order_number || '').toLowerCase().includes(q);
        const matchOrg = (order.organization || '').toLowerCase().includes(q);
        const matchPhone = (order.customer_phone || '').toLowerCase().includes(q);
        const matchNotes = (order.special_notes || '').toLowerCase().includes(q);
        const matchItem = Array.isArray(order.items) && order.items.some(i => (i.name || '').toLowerCase().includes(q));
        if (!matchGuest && !matchNum && !matchOrg && !matchPhone && !matchNotes && !matchItem) {
          return false;
        }
      }

      if (currentFilter === 'all') return order.status !== 'completed';
      if (currentFilter === 'today') {
        return order.status !== 'completed' && isSameCalendarDay(new Date(order.pickup_time), now);
      }
      if (currentFilter === 'due_soon') {
        const diffMs = new Date(order.pickup_time) - now;
        return order.status !== 'completed' && diffMs > -600000 && diffMs <= 60 * 60000;
      }
      if (currentFilter === 'prep') return order.status === 'new' || order.status === 'in_prep' || order.status === 'packing';
      if (currentFilter === 'in_progress') return isOrderInProgress(order);
      if (currentFilter === 'ready') return order.status === 'ready';
      if (currentFilter === 'completed') {
        if (order.status !== 'completed') return false;
        if (archiveMonthFilter !== 'all') {
          const d = new Date(order.pickup_time);
          const mKey = !isNaN(d.getTime())
            ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
            : '';
          if (mKey !== archiveMonthFilter) return false;
        }
        if (archiveTypeFilter !== 'all' && (order.order_type || '').toLowerCase() !== archiveTypeFilter.toLowerCase()) {
          return false;
        }
        return true;
      }
      return true;
    });
  }

  function setPrepBoardFilter(showCompleted) {
    prepBoardShowCompleted = Boolean(showCompleted);
    const remBtn = document.getElementById('prep-filter-remaining');
    const allBtn = document.getElementById('prep-filter-all');
    if (remBtn) remBtn.classList.toggle('active', !prepBoardShowCompleted);
    if (allBtn) allBtn.classList.toggle('active', prepBoardShowCompleted);
    renderPrepBoard();
  }

  let prepBoardGroupMap = new Map();
  const ungroupedPrepKeys = new Set();

  function togglePrepGroupSplit(groupKey, event) {
    if (event) event.stopPropagation();
    if (ungroupedPrepKeys.has(groupKey)) {
      ungroupedPrepKeys.delete(groupKey);
    } else {
      ungroupedPrepKeys.add(groupKey);
    }
    renderPrepBoard();
  }

  async function updateGroupProgress(groupKey, body = {}, event) {
    if (event) event.stopPropagation();
    const grp = prepBoardGroupMap.get(groupKey);
    if (!grp) return;
    initAudio();

    const currentReady = grp.items.reduce((sum, it) => sum + getItemReadyQty(it), 0);
    let targetReady = currentReady;
    if (body.quantity_ready !== undefined && body.quantity_ready !== null) {
      targetReady = Math.round(Number(body.quantity_ready));
    } else if (body.delta !== undefined) {
      targetReady = currentReady + Math.round(Number(body.delta));
    }
    if (isNaN(targetReady)) return;
    targetReady = Math.max(0, Math.min(grp.totalQty, targetReady));

    // Distribute targetReady sequentially across the underlying line items
    let remainingToAssign = targetReady;
    const updatedBy = getActiveActorName();
    let latestOrder = null;

    for (const it of grp.items) {
      const itTotal = Math.max(1, Number(it.quantity) || 1);
      const itCurrent = getItemReadyQty(it);
      const itNext = Math.max(0, Math.min(itTotal, remainingToAssign));
      remainingToAssign -= itNext;

      if (itNext === itCurrent) continue;
      try {
        const res = await fetch(`/api/items/${it.id}/progress`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ quantity_ready: itNext, updated_by: updatedBy })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.order) latestOrder = data.order;
        }
      } catch (err) {
        console.error('Error updating grouped item progress:', err);
      }
    }

    if (latestOrder) {
      updateOrderInList(latestOrder);
    }
  }

  function promptGroupProgress(groupKey, event) {
    if (event) event.stopPropagation();
    const grp = prepBoardGroupMap.get(groupKey);
    if (!grp) return;
    const raw = window.prompt(
      `How many "${grp.name}" are ready for ${grp.order.customer_name}?\n(Enter 0 to ${grp.totalQty})`,
      String(grp.readyQty)
    );
    if (raw === null) return;
    const val = parseInt(raw.trim(), 10);
    if (isNaN(val)) return;
    updateGroupProgress(groupKey, { quantity_ready: Math.max(0, Math.min(grp.totalQty, val)) });
  }

  function renderPrepBoard() {
    if (!prepBoardGrid) return;
    const groupMap = new Map();

    for (const order of orders) {
      if (['completed', 'cancelled', 'error'].includes(order.status)) continue;
      const items = Array.isArray(order.items) ? order.items : [];
      for (const item of items) {
        const cleanName = (item.name || '').trim();
        if (!cleanName) continue;
        const key = `${order.id}|${cleanName.toLowerCase()}`;
        const qty = Math.max(1, Number(item.quantity) || 1);
        const ready = getItemReadyQty(item);
        if (!groupMap.has(key)) {
          groupMap.set(key, {
            key,
            order,
            name: cleanName,
            items: [],
            totalQty: 0,
            readyQty: 0,
            verifiedBySet: new Set()
          });
        }
        const g = groupMap.get(key);
        g.items.push(item);
        g.totalQty += qty;
        g.readyQty += ready;
        if (item.is_verified && item.verified_by) g.verifiedBySet.add(item.verified_by);
      }
    }

    prepBoardGroupMap = groupMap;
    const entries = [];
    const splitExtras = [];
    for (const g of groupMap.values()) {
      const isSplit = g.items.length > 1 && ungroupedPrepKeys.has(g.key);
      if (isSplit) {
        g.items.forEach((it, idx) => {
          const itQty = Math.max(1, Number(it.quantity) || 1);
          const itReady = getItemReadyQty(it);
          const itPartial = itReady > 0 && itReady < itQty;
          if (!prepBoardShowCompleted && itReady >= itQty) return;
          const splitKey = `${g.key}|__split_${it.id}`;
          entries.push({
            key: splitKey,
            parentGroupKey: g.key,
            splitIndex: idx + 1,
            splitTotal: g.items.length,
            order: g.order,
            name: g.name,
            items: [it],
            totalQty: itQty,
            readyQty: itReady,
            remainingQty: Math.max(0, itQty - itReady),
            isPartial: itPartial,
            isSplitCard: true,
            verifiedBySet: new Set(it.is_verified && it.verified_by ? [it.verified_by] : [])
          });
          splitExtras.push([splitKey, {
            key: splitKey,
            order: g.order,
            name: g.name,
            items: [it],
            totalQty: itQty,
            readyQty: itReady
          }]);
        });
        continue;
      }

      const isPartial = g.readyQty > 0 && g.readyQty < g.totalQty;
      if (g.totalQty < 10 && !isPartial) continue;
      if (!prepBoardShowCompleted && g.readyQty >= g.totalQty) continue;
      entries.push({
        ...g,
        remainingQty: Math.max(0, g.totalQty - g.readyQty),
        isPartial,
        isSplitCard: false
      });
    }
    for (const [k, v] of splitExtras) {
      groupMap.set(k, v);
    }

    entries.sort((a, b) => {
      const ta = new Date(a.order.pickup_time).getTime() || 0;
      const tb = new Date(b.order.pickup_time).getTime() || 0;
      if (ta !== tb) return ta - tb;
      return (a.name || '').localeCompare(b.name || '');
    });

    const totalRemainingBatches = entries.filter(e => e.remainingQty > 0).length;
    const totalRemainingUnits = entries.reduce((sum, e) => sum + e.remainingQty, 0);
    if (prepBoardSummary) {
      prepBoardSummary.textContent = totalRemainingBatches > 0
        ? `${totalRemainingBatches} batch${totalRemainingBatches === 1 ? '' : 'es'} • ${totalRemainingUnits} total units left to make (auto-grouped per order)`
        : 'All 10+ batch items are complete!';
    }

    if (entries.length === 0) {
      prepBoardGrid.innerHTML = `
        <div class="prep-board-empty">
          <div style="font-size:2.4rem; margin-bottom:8px;">✅</div>
          <h3>${prepBoardShowCompleted ? 'No 10+ Batch Items on Active Orders' : 'All Batch Prep Caught Up!'}</h3>
          <p>${prepBoardShowCompleted ? 'Sync or add an order with 10+ count items to see it here.' : 'Switch to "Show Completed" above to review finished batches.'}</p>
        </div>
      `;
      return;
    }

    prepBoardGrid.innerHTML = entries.map((g) => {
      const pct = Math.round((g.readyQty / g.totalQty) * 100);
      const isDone = g.readyQty >= g.totalQty;
      const steps = g.totalQty >= 100 ? [25, 50, 100] : [1, 5, 10];
      const undoStep = g.totalQty >= 100 ? -25 : -5;
      const timing = getCountdownStatus(g.order.pickup_time);
      const safeKey = g.key.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const safeParentKey = (g.parentGroupKey || g.key).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const readyByNames = Array.from(g.verifiedBySet).join(', ');
      const groupedNote = g.isSplitCard
        ? `<button type="button" class="prep-grouped-badge prep-grouped-btn split" onclick="window.CFA_APP.togglePrepGroupSplit('${safeParentKey}', event)" title="Click to combine back into one card">↺ Combine (${g.splitTotal}) • Group ${g.splitIndex}/${g.splitTotal}</button>`
        : g.items.length > 1
        ? `<button type="button" class="prep-grouped-badge prep-grouped-btn" onclick="window.CFA_APP.togglePrepGroupSplit('${safeKey}', event)" title="Click to ungroup into separate line items">${g.items.length} groups combined ▾</button>`
        : '';

      return `
        <div class="prep-board-card ${isDone ? 'is-done' : g.isPartial ? 'is-partial' : ''}">
          <div class="prep-board-card-top">
            <div class="prep-board-title-wrap">
              <div class="prep-board-item-name">${escapeHtml(g.name)}</div>
              <div class="prep-board-order-meta">
                <strong>${escapeHtml(g.order.customer_name)}</strong>
                <span>•</span>
                <code>${escapeHtml(g.order.order_number)}</code>
                ${groupedNote}
                ${isDone && readyByNames ? `<span>• Ready by ${escapeHtml(readyByNames)}</span>` : ''}
              </div>
            </div>
            <div class="prep-board-right">
              <div class="prep-board-time">${formatPickupTime(g.order.pickup_time)}</div>
              <div class="prep-board-countdown ${timing.cls}">${timing.text}</div>
            </div>
          </div>

          <div class="prep-board-progress-row">
            <div class="prep-board-qty-pill ${isDone ? 'done' : g.isPartial ? 'partial' : ''}"
                 onclick="window.CFA_APP.promptGroupProgress('${safeKey}', event)"
                 title="Tap to enter exact count">
              ${g.readyQty} / ${g.totalQty}
            </div>
            <span class="prep-board-left-label">${isDone ? '✓ Complete' : `${g.remainingQty} left • ${pct}%`}</span>
          </div>

          <div class="item-prep-track prep-board-track">
            <div class="item-prep-fill ${isDone ? 'complete' : g.isPartial ? 'partial' : ''}" style="width: ${pct}%;"></div>
          </div>

          <div class="item-prep-controls prep-board-controls">
            ${g.readyQty > 0 ? `<button type="button" class="prep-bump-btn undo" onclick="window.CFA_APP.updateGroupProgress('${safeKey}', { delta: ${undoStep} }, event)">${undoStep}</button>` : ''}
            ${steps.map(s => `<button type="button" class="prep-bump-btn" ${isDone ? 'disabled' : ''} onclick="window.CFA_APP.updateGroupProgress('${safeKey}', { delta: ${s} }, event)">+${s}</button>`).join('')}
            <button type="button" class="prep-bump-btn set" onclick="window.CFA_APP.promptGroupProgress('${safeKey}', event)">Set #</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderOrders() {
    if (currentView === 'prep') {
      renderPrepBoard();
      return;
    }
    ordersGrid.innerHTML = '';
    updateFilterTabCounts();
    populateArchiveMonthFilter();

    if (archiveOutreachBar) {
      archiveOutreachBar.style.display = currentFilter === 'completed' ? 'flex' : 'none';
    }

    const filtered = getFilteredOrders();

    if (filtered.length === 0) {
      emptyState.style.display = 'block';
    } else {
      emptyState.style.display = 'none';

      // Always sort chronologically so Today is guaranteed at the top and each day runs earliest-to-latest
      filtered.sort((a, b) => {
        const ta = new Date(a.pickup_time).getTime();
        const tb = new Date(b.pickup_time).getTime();
        const va = isNaN(ta) ? Number.MAX_SAFE_INTEGER : ta;
        const vb = isNaN(tb) ? Number.MAX_SAFE_INTEGER : tb;
        return va - vb;
      });

      // Group filtered orders by date so Today, Tomorrow, and Future dates have clear section headers
      const groups = new Map();
      filtered.forEach(order => {
        const key = getOrderDateGroupKey(order.pickup_time);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(order);
      });

      const sortedGroupEntries = Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));

      sortedGroupEntries.forEach(([, groupOrders]) => {
        const secInfo = formatDateSectionTitle(groupOrders[0].pickup_time, groupOrders.length);
        const divider = document.createElement('div');
        divider.className = `date-section-divider ${secInfo.isToday ? 'is-today' : ''}`;
        divider.innerHTML = `
          <span class="date-section-title">${escapeHtml(secInfo.label)}</span>
          <span class="date-section-badge">${escapeHtml(secInfo.badge)}</span>
        `;
        ordersGrid.appendChild(divider);

        groupOrders.forEach(order => {
          const card = createOrderCardElement(order);
          ordersGrid.appendChild(card);
        });
      });
    }
    syncFocusBackdrop();
  }

  function getStatusMeta(status, paymentStatus = '') {
    if (status === 'cancelled' || /\b(cancell?ed|void)\b/i.test(paymentStatus)) {
      return { label: '🚫 CANCELLED', cls: 'status-cancelled' };
    }
    if (status === 'error' || /\b(error|failed|declined)\b/i.test(paymentStatus)) {
      return { label: '⚠️ PAYMENT ERROR', cls: 'status-error' };
    }
    if (status === 'in_prep') return { label: '👨‍🍳 IN PREP', cls: 'status-in_prep' };
    if (status === 'packing') return { label: '📦 PACKING', cls: 'status-packing' };
    if (status === 'ready') return { label: '✅ READY', cls: 'status-ready' };
    if (status === 'completed') return { label: '✓ FULFILLED', cls: 'status-completed' };
    return null;
  }

  function syncFocusBackdrop() {
    if (!focusBackdrop) return;
    const hasFocusedInDom = Boolean(focusedOrderId && document.querySelector(`.order-card[data-order-id="${focusedOrderId}"]`));
    if (!hasFocusedInDom) {
      focusedOrderId = null;
    }
    focusBackdrop.classList.toggle('open', Boolean(focusedOrderId));
    document.body.classList.toggle('has-focused-order', Boolean(focusedOrderId));
  }

  function toggleFocusOrder(orderId, event) {
    if (event) event.stopPropagation();
    const targetOrder = orders.find(o => o.id === orderId);
    if (targetOrder && targetOrder.is_new_unseen === 1) {
      touchOrder(orderId);
    }
    if (!orderId || focusedOrderId === orderId) {
      focusedOrderId = null;
    } else {
      focusedOrderId = orderId;
    }
    renderOrders();
  }

  // Create Order Card Component
  function createOrderCardElement(order) {
    const card = document.createElement('div');
    const hasAlert = order.has_unacknowledged_change === 1;
    const isFocused = focusedOrderId === order.id;
    const isCancelled = order.status === 'cancelled' || /\b(cancell?ed|void)\b/i.test(order.payment_status || '');
    const isError = !isCancelled && (order.status === 'error' || /\b(error|failed|declined)\b/i.test(order.payment_status || ''));
    const isNewUnseen = !isCancelled && !isError && !hasAlert && order.is_new_unseen === 1;

    card.className = [
      'order-card',
      `status-card-${order.status || 'new'}`,
      hasAlert ? 'has-alert' : '',
      isCancelled ? 'is-cancelled-order' : '',
      isError ? 'is-error-order' : '',
      isNewUnseen ? 'is-new-unseen' : '',
      isFocused ? 'focused-card' : ''
    ].filter(Boolean).join(' ');
    card.setAttribute('data-order-id', order.id);

    // If this is a newly arrived Bright Green order, touching anywhere on the card clears the green highlight!
    if (isNewUnseen) {
      card.addEventListener('click', () => {
        touchOrder(order.id);
      }, { once: true });
    }

    const timing = getCountdownStatus(order.pickup_time);
    const statusMeta = getStatusMeta(order.status, order.payment_status);
    const orderItems = Array.isArray(order.items) ? order.items : [];
    const totalCount = orderItems.length;
    const verifiedCount = orderItems.filter(i => i.is_verified === 1).length;
    const totalUnits = orderItems.reduce((sum, i) => sum + Math.max(1, Number(i.quantity) || 1), 0);
    const readyUnits = orderItems.reduce((sum, i) => sum + getItemReadyQty(i), 0);
    const progressPercent = totalUnits > 0 ? Math.round((readyUnits / totalUnits) * 100) : 0;
    const allPacked = totalCount > 0 && verifiedCount === totalCount;
    const hasPartialPrep = orderItems.some(i => {
      const q = Math.max(1, Number(i.quantity) || 1);
      const r = getItemReadyQty(i);
      return r > 0 && r < q;
    });
    const packedLabel = totalCount === 0
      ? 'No Items Yet'
      : allPacked
      ? `✅ All ${totalCount} Ready`
      : hasPartialPrep
      ? `🔄 ${progressPercent}% • ${readyUnits}/${totalUnits} Ready`
      : `📦 ${verifiedCount} / ${totalCount} Packed`;

    // 4-step Prep Journey stage (hidden on completed/cancelled/error orders)
    let journeyHtml = '';
    if (!['completed', 'cancelled', 'error'].includes(order.status) && totalCount > 0) {
      const stageIdx = order.status === 'ready' || allPacked
        ? 3
        : order.status === 'packing' || progressPercent >= 75
        ? 2
        : (order.status === 'in_prep' || readyUnits > 0)
        ? 1
        : 0;
      const stages = [
        { label: 'Queued', status: 'new' },
        { label: 'In Prep', status: 'in_prep' },
        { label: 'Packing', status: 'packing' },
        { label: 'Ready', status: 'ready' }
      ];
      journeyHtml = `
        <div class="prep-journey-bar" title="Tap any stage to update the order status">
          ${stages.map((st, idx) => `
            <button type="button"
                    class="journey-step journey-step-btn ${idx < stageIdx ? 'done' : idx === stageIdx ? 'active' : ''}"
                    onclick="event.stopPropagation(); window.CFA_APP.setOrderStatus('${order.id}', '${st.status}')"
                    title="Move order to ${st.label}">
              <span class="journey-dot">${idx < stageIdx ? '✓' : idx + 1}</span>
              <span class="journey-label">${st.label}</span>
            </button>
          `).join('<div class="journey-line"></div>')}
        </div>
      `;
    }

    let itemsHtml = '';
    if (orderItems.length > 0) {
      itemsHtml = orderItems.map(item => {
        const totalQty = Math.max(1, Number(item.quantity) || 1);
        const readyQty = getItemReadyQty(item);
        const remainingQty = Math.max(0, totalQty - readyQty);
        const pct = Math.round((readyQty / totalQty) * 100);
        const showStepper = totalQty >= 10 || (readyQty > 0 && readyQty < totalQty);
        const isPartial = readyQty > 0 && readyQty < totalQty;
        const steps = totalQty >= 100 ? [25, 50, 100] : [1, 5, 10];
        const undoStep = totalQty >= 100 ? -25 : -5;

        return `
        <div class="item-row ${item.is_verified ? 'verified' : ''} ${isPartial ? 'partial-prep' : ''} ${item.is_recently_added ? 'recently-added' : ''}"
             data-item-id="${item.id}"
             onclick="window.CFA_APP.toggleItemVerify('${item.id}', event)">
          <div class="item-main-line">
            <div class="item-left">
              <div class="touch-checkbox" title="Tap to mark all done">
                ${item.is_verified ? '✓' : isPartial ? '◔' : ''}
              </div>
              <div class="item-info">
                <div class="item-name">
                  ${escapeHtml(item.name)}
                  ${item.is_recently_added ? '<span class="new-badge">⚡ NEW ADDITION</span>' : ''}
                </div>
                <div class="item-meta">
                  ${escapeHtml(item.category || 'General')}
                  ${isPartial ? ` • <strong class="partial-left-text">${remainingQty} left to prep</strong>` : ''}
                  ${item.is_verified && item.verified_by ? ` • Ready by ${escapeHtml(item.verified_by)}` : ''}
                  ${item.notes ? ` • <em>${escapeHtml(item.notes)}</em>` : ''}
                </div>
              </div>
            </div>
            <div class="item-qty-badge ${isPartial ? 'partial' : ''}"
                 title="${showStepper ? 'Tap to enter exact count ready' : ''}"
                 ${showStepper ? `onclick="window.CFA_APP.promptItemProgress('${item.id}', ${totalQty}, ${readyQty}, '${escapeHtml(item.name).replace(/'/g, "\\'")}', event)"` : ''}>
              ${showStepper ? `${readyQty} / ${totalQty}` : `${item.quantity} ${escapeHtml(item.unit || '')}`}
            </div>
          </div>
          ${showStepper ? `
            <div class="item-prep-journey" onclick="event.stopPropagation()">
              <div class="item-prep-track">
                <div class="item-prep-fill ${item.is_verified ? 'complete' : isPartial ? 'partial' : ''}" style="width: ${pct}%;"></div>
              </div>
              <div class="item-prep-controls">
                ${readyQty > 0 ? `<button type="button" class="prep-bump-btn undo" onclick="window.CFA_APP.updateItemProgress('${item.id}', { delta: ${undoStep} }, event)">${undoStep}</button>` : ''}
                ${steps.map(s => `<button type="button" class="prep-bump-btn" ${item.is_verified ? 'disabled' : ''} onclick="window.CFA_APP.updateItemProgress('${item.id}', { delta: ${s} }, event)">+${s}</button>`).join('')}
                <button type="button" class="prep-bump-btn set" onclick="window.CFA_APP.promptItemProgress('${item.id}', ${totalQty}, ${readyQty}, '${escapeHtml(item.name).replace(/'/g, "\\'")}', event)">Set #</button>
              </div>
            </div>
          ` : ''}
        </div>
      `;
      }).join('');
    } else {
      itemsHtml = '<div style="padding: 12px; color: #94A3B8; text-align: center;">No items added yet</div>';
    }

    card.innerHTML = `
      ${isCancelled ? `
        <div class="alert-banner cancelled-banner">
          <div class="alert-banner-text">
            <span class="alert-banner-icon">🚫</span>
            <span>${escapeHtml(order.alert_message || '🚫 ORDER CANCELLED IN CMT — DO NOT PREP!')}</span>
          </div>
          <div class="alert-banner-actions">
            ${hasAlert ? `<button class="btn-acknowledge-touch" onclick="window.CFA_APP.acknowledgeAlert('${order.id}', event)">✓ SILENCE</button>` : ''}
            <button class="btn-acknowledge-touch" onclick="window.CFA_APP.deleteOrder('${order.id}', event)">🗑️ REMOVE</button>
          </div>
        </div>
      ` : isError ? `
        <div class="alert-banner error-banner">
          <div class="alert-banner-text">
            <span class="alert-banner-icon">⚠️</span>
            <span>${escapeHtml(order.alert_message || '⚠️ PAYMENT ERROR IN CMT — HOLD PREP!')}</span>
          </div>
          <div class="alert-banner-actions">
            ${hasAlert ? `<button class="btn-acknowledge-touch" onclick="window.CFA_APP.acknowledgeAlert('${order.id}', event)">✓ ACKNOWLEDGE</button>` : ''}
            <button class="btn-acknowledge-touch" onclick="window.CFA_APP.setOrderStatus('${order.id}', 'new')">✓ CLEAR ERROR</button>
          </div>
        </div>
      ` : hasAlert ? `
        <div class="alert-banner">
          <div class="alert-banner-text">
            <span class="alert-banner-icon">🔔</span>
            <span>${escapeHtml(order.alert_message || '⚡ MODIFICATION RECEIVED!')}</span>
          </div>
          <div class="alert-banner-actions">
            <button class="btn-acknowledge-touch" onclick="window.CFA_APP.acknowledgeAlert('${order.id}', event)">
              ✓ TAP TO ACKNOWLEDGE
            </button>
          </div>
        </div>
      ` : isNewUnseen ? `
        <div class="new-order-green-banner" onclick="window.CFA_APP.touchOrder('${order.id}', event)">
          <div class="alert-banner-text">
            <span>🟢</span>
            <span>NEW ORDER ARRIVED — TAP CARD TO ACKNOWLEDGE</span>
          </div>
          <button class="btn-acknowledge-green" onclick="window.CFA_APP.touchOrder('${order.id}', event)">
            ✓ GOT IT
          </button>
        </div>
      ` : ''}

      <div class="card-header" onclick="window.CFA_APP.toggleFocusOrder('${order.id}', event)" title="Tap header to toggle Full-Screen Focus View">
        <div class="card-header-top">
          <div class="order-ref">
            <span class="order-num">${escapeHtml(order.order_number)}</span>
            ${isFocused ? `<span class="focus-toggle-pill active">✕ Close Full View</span>` : ''}
          </div>
          <div class="time-val">${formatPickupTime(order.pickup_time)}</div>
        </div>
        <div class="card-header-customer">
          <span class="customer-name ${isCancelled ? 'cancelled-text' : ''}">${escapeHtml(order.customer_name)}</span>
          ${order.customer_phone ? `<span class="customer-org customer-phone">📞 ${escapeHtml(order.customer_phone)}</span>` : ''}
        </div>
        ${order.organization ? `<div class="customer-org customer-delivery">📍 Delivery: ${escapeHtml(order.organization)}</div>` : ''}
        <div class="card-header-badges">
          <div class="time-countdown ${timing.cls}">${timing.text}</div>
          <div class="packed-pill ${allPacked ? 'all-packed' : ''}">${packedLabel}</div>
          <span class="order-type-badge ${order.order_type.toLowerCase()}">${escapeHtml(order.order_type)}</span>
          ${statusMeta ? `<span class="status-pill ${statusMeta.cls}">${statusMeta.label}</span>` : ''}
        </div>
      </div>

      <div class="card-progress-bar">
        <div class="card-progress-fill" style="width: ${progressPercent}%;"></div>
      </div>

      ${journeyHtml}

      ${order.special_notes ? `
        <div class="special-notes-box">
          <span>📝</span>
          <span><strong>Special Instructions:</strong> ${escapeHtml(order.special_notes)}</span>
        </div>
      ` : ''}

      <div class="card-items">
        ${itemsHtml}
      </div>

      <div class="card-footer">
        ${order.status === 'completed' ? `
          <button class="btn-quick-mod" style="background: #EFF6FF; color: #1D4ED8; border-color: #93C5FD;" title="Re-book this customer's exact order for a future date" onclick="window.CFA_APP.rebookOrder('${order.id}')">
            🔄 Re-Book
          </button>
          <button class="btn-card-action" onclick="window.CFA_APP.viewOrderHistory('${order.id}')" title="View Audit Trail">
            📜 History
          </button>
          <button class="btn-card-action btn-delete-action" onclick="window.CFA_APP.deleteOrder('${order.id}', event)" title="Permanently Delete Order">
            🗑️ Delete
          </button>
          <button class="btn-card-action" style="color: #047857; background: #ECFDF5; border-color: #6EE7B7;" title="Move back to All Active" onclick="window.CFA_APP.setOrderStatus('${order.id}', 'new')">
            ↺ Active
          </button>
        ` : `
          <button class="btn-quick-mod" title="Add items (e.g. 50 BBQ sauces) or alert kitchen" onclick="window.CFA_APP.openQuickModModal('${order.id}')">
            ⚡ Quick Add
          </button>
          <button class="btn-card-action" onclick="window.CFA_APP.viewOrderHistory('${order.id}')" title="View Audit Trail">
            📜 History
          </button>
          <button class="btn-card-action btn-delete-action" onclick="window.CFA_APP.deleteOrder('${order.id}', event)" title="Cancel & Delete Order">
            🗑️ Delete
          </button>
          ${(order.status === 'error' || order.status === 'cancelled') ? `
            <button class="btn-card-action" style="background: #F59E0B; color: #0F172A; border-color: #F59E0B; font-weight: 800;" onclick="window.CFA_APP.setOrderStatus('${order.id}', 'new')">
              ↺ Restore
            </button>
          ` : `
            <button class="btn-card-action primary" style="background: #10B981; border-color: #10B981;" title="Mark order Fulfilled and move to Archive" onclick="window.CFA_APP.setOrderStatus('${order.id}', 'completed')">
              ✓ Fulfill
            </button>
          `}
        `}
      </div>
    `;

    return card;
  }

  // --- ACTIONS & API CALLS ---

  // Touch checklist verification toggle
  async function toggleItemVerify(itemId, event) {
    if (event) event.stopPropagation();
    initAudio();

    try {
      const chefName = getActiveActorName();
      const res = await fetch(`/api/items/${itemId}/verify`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verified_by: chefName })
      });
      if (!res.ok) throw new Error('Verification failed');
      const data = await res.json();

      // Update local item
      const itemRow = document.querySelector(`[data-item-id="${itemId}"]`);
      if (itemRow) {
        if (data.item.is_verified) {
          itemRow.classList.add('verified');
          const cb = itemRow.querySelector('.touch-checkbox');
          if (cb) cb.textContent = '✓';
        } else {
          itemRow.classList.remove('verified');
          const cb = itemRow.querySelector('.touch-checkbox');
          if (cb) cb.textContent = '';
        }
      }

      // Refresh order card silently to update progress bar
      updateOrderInList(data.order);
    } catch (err) {
      console.error('Error toggling item:', err);
    }
  }

  // Update partial Food Prep Journey count (e.g. 300 / 500 sandwiches ready)
  async function updateItemProgress(itemId, body = {}, event) {
    if (event) event.stopPropagation();
    initAudio();
    try {
      const updatedBy = getActiveActorName();
      const res = await fetch(`/api/items/${itemId}/progress`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, updated_by: updatedBy })
      });
      if (!res.ok) throw new Error('Progress update failed');
      const data = await res.json();
      if (data.order) {
        updateOrderInList(data.order);
      }
    } catch (err) {
      console.error('Error updating item progress:', err);
    }
  }

  // Prompt chef/staff for an exact ready count (e.g. type "300" on a 500-sandwich order)
  function promptItemProgress(itemId, totalQty, currentReady, itemName, event) {
    if (event) event.stopPropagation();
    const raw = window.prompt(
      `How many "${itemName}" are ready?\n(Enter 0 to ${totalQty})`,
      String(currentReady)
    );
    if (raw === null) return;
    const val = parseInt(raw.trim(), 10);
    if (isNaN(val)) return;
    updateItemProgress(itemId, { quantity_ready: Math.max(0, Math.min(totalQty, val)) });
  }

  // Acknowledge flashing red alert (silences alarm and confirms kitchen saw it)
  async function acknowledgeAlert(orderId, event) {
    if (event) event.stopPropagation();
    initAudio();

    try {
      const chefName = getActiveActorName();
      const res = await fetch(`/api/orders/${orderId}/acknowledge-alert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chef_name: chefName })
      });
      if (!res.ok) throw new Error('Failed to acknowledge alert');
      const data = await res.json();
      updateOrderInList(data.order);
      showToast('✓ Alert acknowledged. Flashing stopped.');
    } catch (err) {
      console.error('Error acknowledging alert:', err);
    }
  }

  // Touch a newly arrived Bright Green order to clear its 'is_new_unseen' highlight
  async function touchOrder(orderId, event) {
    if (event) event.stopPropagation();
    const target = orders.find(o => o.id === orderId);
    if (!target || target.is_new_unseen !== 1) return;

    // Optimistic UI update so the green glow turns normal immediately on touch
    target.is_new_unseen = 0;
    renderOrders();

    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/touch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) {
        const data = await res.json();
        if (data.order) updateOrderInList(data.order);
      }
    } catch (err) {
      console.error('Error touching order:', err);
    }
  }

  // Flag selected order in Quick-Mod modal as Payment Error or Cancelled
  async function flagSelectedOrderStatus(status) {
    const selectEl = document.getElementById('quick-mod-order-select');
    const orderId = selectEl ? selectEl.value : selectedOrderIdForMod;
    if (!orderId) return;
    await setOrderStatus(orderId, status);
    quickModModal.classList.remove('open');
    syncBodyScrollLock();
  }

  // Set Order Status
  async function setOrderStatus(orderId, status) {
    try {
      const res = await fetch(`/api/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          changed_by: getActiveActorName()
        })
      });
      if (!res.ok) throw new Error('Failed to update status');
      const data = await res.json();
      updateOrderInList(data.order);
      showToast(`Order status updated: ${status.toUpperCase()}`);
    } catch (err) {
      console.error(err);
    }
  }

  function updateOrderInList(updatedOrder) {
    const idx = orders.findIndex(o => o.id === updatedOrder.id);
    if (idx !== -1) {
      orders[idx] = updatedOrder;
    } else {
      orders.unshift(updatedOrder);
    }
    renderOrders();
  }

  // Delete / Cancel an order
  async function deleteOrder(orderId, event) {
    if (event) event.stopPropagation();
    const target = orders.find(o => o.id === orderId);
    const label = target ? `${target.order_number} (${target.customer_name})` : 'this order';
    if (!window.confirm(`Cancel and delete ${label} from the Kitchen Display?`)) {
      return;
    }

    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
        method: 'DELETE'
      });
      if (!res.ok) throw new Error('Failed to delete order');
      orders = orders.filter(o => o.id !== orderId);
      renderOrders();
      showToast(`🗑️ Deleted order ${label}`);
    } catch (err) {
      console.error('Error deleting order:', err);
      showToast('Failed to delete order', true);
    }
  }

  // Clear All Orders from KDS (Reset / Start Fresh)
  async function clearAllOrders() {
    if (!window.confirm('Are you sure you want to clear ALL catering orders from KDS and start fresh?\n\nThis will wipe existing test orders so you can re-sync cleanly.')) {
      return;
    }
    try {
      const res = await fetch('/api/orders/clear-all', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        orders = [];
        renderOrders();
        showToast(data.message || '🗑️ All orders cleared from KDS');
      } else {
        alert(data.error || 'Failed to clear orders');
      }
    } catch (err) {
      console.error('Failed to clear all orders:', err);
      alert('Network error while clearing orders.');
    }
  }

  // Load 3 Fresh Sample Demo Orders for Live Presentation
  async function seedDemoOrders() {
    try {
      const res = await fetch('/api/orders/seed-demo', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        if (Array.isArray(data.orders)) {
          orders = data.orders;
        } else {
          await fetchOrders();
        }
        setActiveFilterTab('all');
        renderOrders();
        showToast(data.message || '✨ Loaded 3 fresh sample catering orders!');
      } else {
        alert(data.error || 'Failed to load demo orders');
      }
    } catch (err) {
      console.error('Failed to seed demo orders:', err);
      alert('Network error while loading demo orders.');
    }
  }

  // --- QUICK-ADD / EMERGENCY MODIFICATION MODAL (FULL MENU PICKER + QUANTITY) ---
  let quickModActiveCategory = 'All';
  let quickModSearchTerm = '';
  let quickModSelectedKey = '0-0';

  function openQuickModModal(orderId = null) {
    initAudio();
    selectedOrderIdForMod = orderId || (orders.length > 0 ? orders[0].id : null);

    // Populate order dropdown
    const selectEl = document.getElementById('quick-mod-order-select');
    selectEl.innerHTML = orders.map(o => `
      <option value="${o.id}" ${o.id === selectedOrderIdForMod ? 'selected' : ''}>
        ${escapeHtml(o.order_number)} - ${escapeHtml(o.customer_name)} (${formatPickupTime(o.pickup_time)})
      </option>
    `).join('');

    quickModActiveCategory = 'All';
    quickModSearchTerm = '';
    const searchInput = document.getElementById('quick-mod-menu-search');
    if (searchInput) searchInput.value = '';

    // Default to first menu item
    const firstCat = window.CFA_MENU && window.CFA_MENU[0];
    const firstItem = firstCat && firstCat.items && firstCat.items[0];
    document.getElementById('quick-mod-item-name').value = firstItem ? firstItem.name : 'Chick-fil-A Chicken Biscuit';
    document.getElementById('quick-mod-qty').value = '1';
    document.getElementById('quick-mod-unit').value = firstItem ? (firstItem.unit || 'count') : 'count';
    document.getElementById('quick-mod-category').value = firstItem ? (firstItem.subCategory || firstCat.category) : 'Breakfast';
    document.getElementById('quick-mod-note').value = '';
    document.getElementById('quick-mod-urgency').checked = true;
    quickModSelectedKey = '0-0';

    renderQuickModCategoryTabs();
    renderQuickModMenuItems();

    quickModModal.classList.add('open');
  }

  function renderQuickModCategoryTabs() {
    const tabsEl = document.getElementById('quick-mod-cat-tabs');
    if (!tabsEl || !window.CFA_MENU) return;

    const allTab = `<button type="button" class="menu-cat-pill ${quickModActiveCategory === 'All' ? 'active' : ''}" onclick="window.CFA_APP.selectMenuCategory('All')">All Menu</button>`;
    const catTabs = window.CFA_MENU.map((cat, idx) => `
      <button type="button" class="menu-cat-pill ${quickModActiveCategory === cat.category ? 'active' : ''}"
              onclick="window.CFA_APP.selectMenuCategoryIndex(${idx})">
        ${cat.icon} ${escapeHtml(cat.category)}
      </button>
    `).join('');

    tabsEl.innerHTML = allTab + catTabs;
  }

  function selectMenuCategory(catName) {
    quickModActiveCategory = catName;
    renderQuickModCategoryTabs();
    renderQuickModMenuItems();
  }

  function selectMenuCategoryIndex(catIdx) {
    const cat = window.CFA_MENU && window.CFA_MENU[catIdx];
    if (!cat) return;
    quickModActiveCategory = cat.category;
    renderQuickModCategoryTabs();
    renderQuickModMenuItems();
  }

  function renderQuickModMenuItems() {
    const presetGrid = document.getElementById('quick-sauce-presets-grid');
    if (!presetGrid || !window.CFA_MENU) return;

    const q = quickModSearchTerm.trim().toLowerCase();
    const buttonsHtml = [];

    window.CFA_MENU.forEach((cat, catIdx) => {
      if (quickModActiveCategory !== 'All' && cat.category !== quickModActiveCategory) return;

      cat.items.forEach((item, itemIdx) => {
        if (q && !item.name.toLowerCase().includes(q) && !(item.subCategory || '').toLowerCase().includes(q) && !cat.category.toLowerCase().includes(q)) {
          return;
        }
        const key = `${catIdx}-${itemIdx}`;
        const isSel = quickModSelectedKey === key;
        buttonsHtml.push(`
          <button type="button" class="btn-sauce-preset ${isSel ? 'selected' : ''}"
                  onclick="window.CFA_APP.selectMenuItem(${catIdx}, ${itemIdx})">
            <span class="preset-item-name">${escapeHtml(item.name)}</span>
            <span class="preset-item-cat">${escapeHtml(item.subCategory || cat.category)}</span>
          </button>
        `);
      });
    });

    presetGrid.innerHTML = buttonsHtml.length > 0
      ? buttonsHtml.join('')
      : '<div style="grid-column: 1 / -1; padding: 12px; color: #64748B; text-align: center; font-size: 0.85rem;">No matching menu items found. You can also type a custom item name below.</div>';
  }

  function selectMenuItem(catIdx, itemIdx) {
    const cat = window.CFA_MENU && window.CFA_MENU[catIdx];
    const item = cat && cat.items && cat.items[itemIdx];
    if (!item) return;

    quickModSelectedKey = `${catIdx}-${itemIdx}`;
    document.getElementById('quick-mod-item-name').value = item.name;
    document.getElementById('quick-mod-unit').value = item.unit || 'count';
    document.getElementById('quick-mod-category').value = item.subCategory || cat.category;

    renderQuickModMenuItems();

    // Immediately focus & highlight the Quantity input so user can type the quantity
    const qtyInput = document.getElementById('quick-mod-qty');
    if (qtyInput) {
      qtyInput.focus();
      qtyInput.select();
    }
  }

  function setQuickModQty(val) {
    const qtyInput = document.getElementById('quick-mod-qty');
    if (qtyInput) {
      qtyInput.value = String(val);
      qtyInput.focus();
    }
  }

  async function submitQuickMod(event) {
    event.preventDefault();
    const orderId = document.getElementById('quick-mod-order-select').value;
    if (!orderId) {
      alert('Please select an order');
      return;
    }

    const itemName = document.getElementById('quick-mod-item-name').value.trim();
    const qty = parseInt(document.getElementById('quick-mod-qty').value, 10) || 1;
    const unit = document.getElementById('quick-mod-unit').value.trim() || 'Packets';
    const category = document.getElementById('quick-mod-category').value || 'Sauces';
    const note = document.getElementById('quick-mod-note').value.trim();
    const isUrgent = document.getElementById('quick-mod-urgency').checked;

    const payload = {
      items: [
        { name: itemName, quantity: qty, unit, category, notes: note }
      ],
      custom_note: note,
      urgency: isUrgent ? 'urgent' : 'normal',
      submitted_by: getActiveActorName()
    };

    try {
      const res = await fetch(`/api/orders/${orderId}/quick-add`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) throw new Error('Failed to submit modification');
      const data = await res.json();

      quickModModal.classList.remove('open');
      updateOrderInList(data.order);
      showToast(`⚡ Alert dispatched to Kitchen! Added ${qty}x ${itemName}`, true);
    } catch (err) {
      console.error(err);
      alert('Error submitting modification: ' + err.message);
    }
  }

  // --- NEW CATERING ORDER MODAL ---
  let newOrderSelectedItems = [];
  let newOrderActiveCategory = 'All';
  let newOrderSearchTerm = '';

  function openNewOrderModal() {
    initAudio();
    // Default pickup time 1 hour from now
    const d = new Date(Date.now() + 60 * 60 * 1000);
    // Format YYYY-MM-DDTHH:mm
    const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    document.getElementById('new-order-time').value = localIso;

    newOrderActiveCategory = 'All';
    newOrderSearchTerm = '';
    const searchEl = document.getElementById('new-order-menu-search');
    if (searchEl) searchEl.value = '';

    renderNewOrderCategoryTabs();
    renderNewOrderMenuPicker();
    renderNewOrderItemsList();
    newOrderModal.classList.add('open');
  }

  // Re-book a past/fulfilled order for a future date (1-click repeat order for next year!)
  function rebookOrder(orderId) {
    const src = orders.find(o => o.id === orderId);
    if (!src) return;

    openNewOrderModal();
    document.getElementById('new-order-customer').value = src.customer_name || '';
    document.getElementById('new-order-phone').value = src.customer_phone || '';
    document.getElementById('new-order-org').value = src.organization || '';
    document.getElementById('new-order-type').value = src.order_type || 'Pickup';
    document.getElementById('new-order-guests').value = src.guest_count || 10;
    document.getElementById('new-order-notes').value = src.special_notes || '';

    // Default pickup date to 1 year after their original event date (or 1 hour from now if already in the future)
    const origDate = new Date(src.pickup_time);
    if (!isNaN(origDate.getTime())) {
      const nextYearDate = new Date(origDate);
      if (nextYearDate <= new Date()) {
        nextYearDate.setFullYear(new Date().getFullYear() + 1);
      }
      const localIso = new Date(nextYearDate.getTime() - nextYearDate.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      document.getElementById('new-order-time').value = localIso;
    }

    newOrderSelectedItems = Array.isArray(src.items)
      ? src.items.map(it => ({
          name: it.name,
          category: it.category || 'Food & Menu',
          quantity: Number(it.quantity) || 1,
          unit: it.unit || 'count'
        }))
      : [];
    renderNewOrderItemsList();
    showToast(`🔄 Loaded ${src.customer_name}'s order (${newOrderSelectedItems.length} items) — choose new date & click Create!`);
  }

  // Export Fulfilled / Archived orders as CSV for annual customer outreach
  function exportFulfilledCsv() {
    const list = getFilteredOrders();
    if (list.length === 0) {
      showToast('No fulfilled orders match the current filter.', true);
      return;
    }

    const csvEscape = val => `"${String(val || '').replace(/"/g, '""')}"`;
    const headers = ['Event Date & Time', 'Order Number', 'Customer Name', 'Phone Number', 'Order Type', 'Delivery Address / Organization', 'Special Instructions', 'Items Ordered'];
    const rows = list.map(o => {
      const dateStr = formatPickupTime(o.pickup_time);
      const itemsSummary = Array.isArray(o.items)
        ? o.items.map(i => `${i.quantity}x ${i.name}`).join('; ')
        : '';
      return [
        csvEscape(dateStr),
        csvEscape(o.order_number),
        csvEscape(o.customer_name),
        csvEscape(o.customer_phone),
        csvEscape(o.order_type),
        csvEscape(o.organization),
        csvEscape(o.special_notes),
        csvEscape(itemsSummary)
      ].join(',');
    });

    const csvContent = [headers.map(csvEscape).join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cfa-catering-customer-archive-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`📊 Exported ${list.length} fulfilled orders to CSV!`);
  }

  function renderNewOrderCategoryTabs() {
    const tabsEl = document.getElementById('new-order-cat-tabs');
    if (!tabsEl || !window.CFA_MENU) return;

    const allTab = `<button type="button" class="menu-cat-pill ${newOrderActiveCategory === 'All' ? 'active' : ''}" onclick="window.CFA_APP.selectNewOrderCategory('All')">All Menu</button>`;
    const catTabs = window.CFA_MENU.map((cat, idx) => `
      <button type="button" class="menu-cat-pill ${newOrderActiveCategory === cat.category ? 'active' : ''}"
              onclick="window.CFA_APP.selectNewOrderCategoryIndex(${idx})">
        ${cat.icon} ${escapeHtml(cat.category)}
      </button>
    `).join('');

    tabsEl.innerHTML = allTab + catTabs;
  }

  function selectNewOrderCategory(catName) {
    newOrderActiveCategory = catName;
    renderNewOrderCategoryTabs();
    renderNewOrderMenuPicker();
  }

  function selectNewOrderCategoryIndex(catIdx) {
    const cat = window.CFA_MENU && window.CFA_MENU[catIdx];
    if (!cat) return;
    newOrderActiveCategory = cat.category;
    renderNewOrderCategoryTabs();
    renderNewOrderMenuPicker();
  }

  function renderNewOrderMenuPicker() {
    const container = document.getElementById('new-order-menu-container');
    if (!container || !window.CFA_MENU) return;

    const q = newOrderSearchTerm.trim().toLowerCase();
    const buttonsHtml = [];

    window.CFA_MENU.forEach((cat, catIdx) => {
      if (newOrderActiveCategory !== 'All' && cat.category !== newOrderActiveCategory) return;

      cat.items.forEach((item, itemIdx) => {
        if (q && !item.name.toLowerCase().includes(q) && !(item.subCategory || '').toLowerCase().includes(q) && !cat.category.toLowerCase().includes(q)) {
          return;
        }
        const alreadyAdded = newOrderSelectedItems.find(i => i.name === item.name);
        buttonsHtml.push(`
          <button type="button" class="btn-sauce-preset ${alreadyAdded ? 'selected' : ''}"
                  onclick="window.CFA_APP.addMenuItemByIndex(${catIdx}, ${itemIdx})">
            <span class="preset-item-name">${escapeHtml(item.name)}</span>
            <span class="preset-item-cat">${alreadyAdded ? `✓ Added (Qty: ${alreadyAdded.quantity})` : escapeHtml(item.subCategory || cat.category)}</span>
          </button>
        `);
      });
    });

    container.innerHTML = buttonsHtml.length > 0
      ? buttonsHtml.join('')
      : '<div style="grid-column: 1 / -1; padding: 12px; color: #64748B; text-align: center; font-size: 0.85rem;">No matching menu items found.</div>';
  }

  function addMenuItemByIndex(catIdx, itemIdx) {
    const cat = window.CFA_MENU && window.CFA_MENU[catIdx];
    const item = cat && cat.items && cat.items[itemIdx];
    if (!item) return;
    addItemToNewOrder(item.name, 1, item.unit || 'count', item.subCategory || cat.category);
  }

  function addItemToNewOrder(name, quantity, unit, category) {
    let targetIdx = newOrderSelectedItems.findIndex(i => i.name === name);
    if (targetIdx === -1) {
      newOrderSelectedItems.push({ name, quantity: Number(quantity) || 1, unit: unit || 'count', category: category || 'Food & Menu' });
      targetIdx = newOrderSelectedItems.length - 1;
    }
    renderNewOrderMenuPicker();
    renderNewOrderItemsList(targetIdx);
  }

  function updateNewOrderItemQty(idx, val) {
    if (!newOrderSelectedItems[idx]) return;
    const parsed = parseInt(val, 10);
    newOrderSelectedItems[idx].quantity = isNaN(parsed) || parsed < 1 ? 1 : parsed;
    renderNewOrderMenuPicker();
  }

  function renderNewOrderItemsList(focusIdx = null) {
    const listEl = document.getElementById('new-order-selected-items');
    if (newOrderSelectedItems.length === 0) {
      listEl.innerHTML = '<div style="color: #94A3B8; font-size: 0.85rem; padding: 8px; text-align: center;">No items selected yet. Click any menu item above to add it and enter its quantity.</div>';
      return;
    }
    listEl.innerHTML = newOrderSelectedItems.map((item, idx) => `
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 10px; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 8px; margin-bottom: 6px;">
        <div style="display: flex; flex-direction: column; flex: 1; min-width: 0;">
          <span style="font-weight: 700; font-size: 0.9rem; color: #0F172A;">${escapeHtml(item.name)}</span>
          <span style="font-size: 0.72rem; color: #64748B;">${escapeHtml(item.category || 'Food & Menu')}</span>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <label style="font-size: 0.78rem; font-weight: 700; color: #475569;">Qty:</label>
          <input type="number" id="new-order-item-qty-${idx}" min="1" value="${item.quantity}"
                 style="width: 76px; padding: 5px 8px; border: 1.5px solid #CBD5E1; border-radius: 6px; font-weight: 800; font-size: 0.95rem; text-align: center;"
                 oninput="window.CFA_APP.updateNewOrderItemQty(${idx}, this.value)" />
          <button type="button" title="Remove item" style="border:none; background:#FEF2F2; color:#DC2626; width:28px; height:28px; border-radius:6px; font-weight:800; cursor:pointer;" onclick="window.CFA_APP.removeItemFromNewOrder(${idx})">✕</button>
        </div>
      </div>
    `).join('');

    if (focusIdx !== null) {
      const qtyEl = document.getElementById(`new-order-item-qty-${focusIdx}`);
      if (qtyEl) {
        qtyEl.focus();
        qtyEl.select();
      }
    }
  }

  function removeItemFromNewOrder(idx) {
    newOrderSelectedItems.splice(idx, 1);
    renderNewOrderMenuPicker();
    renderNewOrderItemsList();
  }

  async function submitNewOrder(event) {
    event.preventDefault();
    const customer_name = document.getElementById('new-order-customer').value.trim();
    const customer_phone = document.getElementById('new-order-phone').value.trim();
    const organization = document.getElementById('new-order-org').value.trim();
    const pickup_time = document.getElementById('new-order-time').value;
    const order_type = document.getElementById('new-order-type').value;
    const guest_count = parseInt(document.getElementById('new-order-guests').value, 10) || 10;
    const special_notes = document.getElementById('new-order-notes').value.trim();

    if (newOrderSelectedItems.length === 0) {
      if (!confirm('No catering items selected. Create empty order anyway?')) {
        return;
      }
    }

    const payload = {
      customer_name,
      customer_phone,
      organization,
      pickup_time,
      order_type,
      guest_count,
      special_notes,
      items: newOrderSelectedItems,
      created_by: getActiveActorName()
    };

    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error('Failed to create order');
      const created = await res.json();

      newOrderSelectedItems = [];
      newOrderModal.classList.remove('open');
      updateOrderInList(created);
      showToast(`✓ Order booked for ${customer_name}!`);
    } catch (err) {
      alert('Error creating order: ' + err.message);
    }
  }

  // --- ORDER AUDIT TRAIL / HISTORY ---
  async function viewOrderHistory(orderId) {
    try {
      const res = await fetch(`/api/orders/${orderId}`);
      if (!res.ok) throw new Error('Failed to load order');
      const order = await res.json();

      document.getElementById('history-modal-title').textContent = `Order History: ${order.order_number}`;
      const listEl = document.getElementById('history-log-list');

      if (!order.logs || order.logs.length === 0) {
        listEl.innerHTML = '<div style="color: #94A3B8; padding: 12px;">No activity logged yet.</div>';
      } else {
        listEl.innerHTML = order.logs.map(log => {
          const isUrgent = log.action === 'urgent_modification';
          const isAck = log.action === 'alert_acknowledged';
          const time = new Date(log.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          return `
            <div class="log-item ${isUrgent ? 'urgent' : ''} ${isAck ? 'acknowledged' : ''}">
              <div class="log-meta">
                <span><strong>${escapeHtml(log.performed_by)}</strong></span>
                <span>${time}</span>
              </div>
              <div class="log-desc">${escapeHtml(log.description)}</div>
            </div>
          `;
        }).join('');
      }

      historyModal.classList.add('open');
    } catch (err) {
      console.error(err);
    }
  }

  // --- SERVER-SENT EVENTS (SSE) REAL-TIME LISTENER ---
  function setupSSE() {
    if (sseSource) sseSource.close();

    sseSource = new EventSource('/api/events');

    sseSource.addEventListener('kitchen_alert', e => {
      const data = JSON.parse(e.data);
      console.log('⚡ Incoming Kitchen Alert:', data);

      // Play urgent sound chime!
      playAlertChime('urgent');

      // Urgent toast notification
      showToast(`⚡ KITCHEN ALERT: ${data.orderNumber} - ${data.alertMessage}`, true);

      // Update order and flash red
      if (data.updatedOrder) {
        updateOrderInList(data.updatedOrder);
      } else {
        fetchOrders();
      }
    });

    sseSource.addEventListener('alert_acknowledged', e => {
      const data = JSON.parse(e.data);
      showToast(`✓ Alert Acknowledged by ${data.chefName}`);
      if (data.updatedOrder) {
        updateOrderInList(data.updatedOrder);
      }
    });

    sseSource.addEventListener('item_verified', e => {
      const data = JSON.parse(e.data);
      if (data.updatedOrder) {
        updateOrderInList(data.updatedOrder);
      }
    });

    sseSource.addEventListener('item_progress', e => {
      const data = JSON.parse(e.data);
      if (data.updatedOrder) {
        updateOrderInList(data.updatedOrder);
      }
    });

    sseSource.addEventListener('order_created', e => {
      const data = JSON.parse(e.data);
      playAlertChime('normal');
      showToast(data.summary || 'New Catering Order Booked');
      if (data.order) {
        updateOrderInList(data.order);
      } else {
        fetchOrders();
      }
    });

    sseSource.addEventListener('status_changed', e => {
      const data = JSON.parse(e.data);
      if (data.updatedOrder) {
        updateOrderInList(data.updatedOrder);
      }
    });

    sseSource.addEventListener('order_deleted', e => {
      const data = JSON.parse(e.data);
      if (data.orderId) {
        orders = orders.filter(o => o.id !== data.orderId);
        renderOrders();
        showToast(`🗑️ Order ${data.orderNumber || ''} (${data.customerName || ''}) canceled/deleted`);
      }
    });

    sseSource.addEventListener('orders_cleared', e => {
      const data = JSON.parse(e.data);
      orders = [];
      renderOrders();
      showToast(data.summary || '🗑️ All orders cleared from KDS');
    });

    sseSource.onerror = err => {
      console.warn('SSE connection interrupted, retrying in 3s...');
    };
  }

  // --- VIEW SWITCHING ---
  function setActiveFilterTab(filterName) {
    currentFilter = filterName;
    document.querySelectorAll('.filter-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.filter === filterName);
    });
  }

  function switchView(view) {
    currentView = view;
    const now = new Date();
    const hasTodayOrders = orders.some(o => o.status !== 'completed' && isSameCalendarDay(new Date(o.pickup_time), now));
    deskViewBtn.classList.remove('active');
    kitchenViewBtn.classList.remove('active', 'kitchen-active');
    if (prepViewBtn) prepViewBtn.classList.remove('active', 'kitchen-active');
    if (adminViewBtn) adminViewBtn.classList.remove('active');

    if (view === 'prep') {
      document.body.classList.add('kitchen-mode');
      if (prepViewBtn) prepViewBtn.classList.add('active', 'kitchen-active');
      if (headerSubbar) headerSubbar.style.display = 'none';
      if (ordersGrid) ordersGrid.style.display = 'none';
      if (emptyState) emptyState.style.display = 'none';
      if (archiveOutreachBar) archiveOutreachBar.style.display = 'none';
      if (adminPanel) adminPanel.style.display = 'none';
      if (prepBoardPanel) prepBoardPanel.style.display = 'block';
      document.title = '🔥 Batch Prep Board — Kitchen KDS';
      renderPrepBoard();
      return;
    }

    if (view === 'admin') {
      if (!activeStaffUser || activeStaffUser.role !== 'admin') {
        pendingAdminAfterLogin = true;
        openPinModal('Enter an Administrator PIN to open Admin settings.');
        return;
      }
      document.body.classList.remove('kitchen-mode');
      if (adminViewBtn) adminViewBtn.classList.add('active');
      if (headerSubbar) headerSubbar.style.display = 'none';
      if (ordersGrid) ordersGrid.style.display = 'none';
      if (emptyState) emptyState.style.display = 'none';
      if (archiveOutreachBar) archiveOutreachBar.style.display = 'none';
      if (prepBoardPanel) prepBoardPanel.style.display = 'none';
      if (adminPanel) adminPanel.style.display = 'block';
      document.title = '⚙️ Admin — Catering Portal';
      loadStaffList();
      return;
    }

    if (headerSubbar) headerSubbar.style.display = '';
    if (ordersGrid) ordersGrid.style.display = '';
    if (prepBoardPanel) prepBoardPanel.style.display = 'none';
    if (adminPanel) adminPanel.style.display = 'none';

    if (view === 'kitchen') {
      document.body.classList.add('kitchen-mode');
      kitchenViewBtn.classList.add('active', 'kitchen-active');
      document.title = '🍳 Kitchen Touch Display (KDS)';
      setActiveFilterTab(hasTodayOrders ? 'today' : 'all');
    } else {
      document.body.classList.remove('kitchen-mode');
      deskViewBtn.classList.add('active');
      document.title = '📋 Catering Portal & Order Desk';
      setActiveFilterTab('all');
    }
    renderOrders();
  }

  let currentKitchenUrl = `${window.location.origin}?view=kitchen`;

  async function copyKitchenUrl() {
    try {
      await navigator.clipboard.writeText(currentKitchenUrl);
      showToast('✓ Copied Kitchen Tablet URL!');
    } catch {
      window.prompt('Copy this Kitchen Tablet URL:', currentKitchenUrl);
    }
  }

  // --- IP / NETWORK DISCOVERY ---
  async function loadNetworkInfo() {
    try {
      const ipTextEl = document.getElementById('local-ip-text');
      const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      if (!isLocalhost) {
        currentKitchenUrl = `${window.location.origin}?view=kitchen`;
        if (ipTextEl) {
          ipTextEl.innerHTML = `<code>${escapeHtml(currentKitchenUrl)}</code>`;
        }
        return;
      }
      const res = await fetch('/api/network-info');
      if (!res.ok) return;
      const data = await res.json();
      if (data.localAddresses && data.localAddresses.length > 0) {
        currentKitchenUrl = `http://${data.localAddresses[0].address}:${data.port}?view=kitchen`;
        if (ipTextEl) {
          ipTextEl.innerHTML = `<code>${escapeHtml(currentKitchenUrl)}</code>`;
        }
      }
    } catch {}
  }

  // --- INIT & EVENT LISTENERS ---
  function init() {
    // Check URL parameters for view
    const urlParams = new URLSearchParams(window.location.search);
    const viewParam = urlParams.get('view');
    if (viewParam === 'kitchen' || window.location.pathname === '/kds') {
      switchView('kitchen');
    } else if (viewParam === 'prep') {
      switchView('prep');
    } else if (viewParam === 'admin') {
      switchView('admin');
    } else {
      switchView('desk');
    }

    // View button listeners
    deskViewBtn.addEventListener('click', () => switchView('desk'));
    kitchenViewBtn.addEventListener('click', () => switchView('kitchen'));
    if (prepViewBtn) prepViewBtn.addEventListener('click', () => switchView('prep'));
    if (adminViewBtn) adminViewBtn.addEventListener('click', () => switchView('admin'));

    // Audio toggle
    audioToggleBtn.addEventListener('click', () => {
      initAudio();
      audioEnabled = !audioEnabled;
      audioToggleBtn.innerHTML = audioEnabled
        ? '<span>🔔</span>'
        : '<span>🔕</span>';
      audioToggleBtn.title = audioEnabled ? 'Sound Alert: ON (click to mute)' : 'Sound Alert: OFF (click to enable)';
      audioToggleBtn.setAttribute('aria-label', audioEnabled ? 'Sound Alert: ON' : 'Sound Alert: OFF');
      audioToggleBtn.classList.toggle('muted', !audioEnabled);
      if (audioEnabled) {
        playAlertChime('normal');
      }
    });

    // Filter tabs
    document.querySelectorAll('.filter-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        currentFilter = tab.dataset.filter;
        renderOrders();
      });
    });

    // Quick search input
    if (orderSearchInput) {
      orderSearchInput.addEventListener('input', () => {
        searchQuery = orderSearchInput.value || '';
        renderOrders();
      });
    }

    // Archive Month & Type filters (inside 📦 Fulfilled tab)
    if (archiveMonthSelect) {
      archiveMonthSelect.addEventListener('change', () => {
        archiveMonthFilter = archiveMonthSelect.value || 'all';
        renderOrders();
      });
    }
    if (archiveTypeSelect) {
      archiveTypeSelect.addEventListener('change', () => {
        archiveTypeFilter = archiveTypeSelect.value || 'all';
        renderOrders();
      });
    }

    // Menu search inside Quick Modification modal
    const quickModMenuSearch = document.getElementById('quick-mod-menu-search');
    if (quickModMenuSearch) {
      quickModMenuSearch.addEventListener('input', () => {
        quickModSearchTerm = quickModMenuSearch.value || '';
        renderQuickModMenuItems();
      });
    }

    // Menu search inside New Catering Order modal
    const newOrderMenuSearch = document.getElementById('new-order-menu-search');
    if (newOrderMenuSearch) {
      newOrderMenuSearch.addEventListener('input', () => {
        newOrderSearchTerm = newOrderMenuSearch.value || '';
        renderNewOrderMenuPicker();
      });
    }

    // Modal Close buttons
    document.querySelectorAll('.modal-overlay').forEach(modal => {
      modal.addEventListener('click', e => {
        if (e.target === modal) modal.classList.remove('open');
      });
    });
    document.querySelectorAll('.btn-close-modal').forEach(btn => {
      btn.addEventListener('click', () => {
        btn.closest('.modal-overlay').classList.remove('open');
      });
    });

    // Form submit handlers
    document.getElementById('quick-mod-form').addEventListener('submit', submitQuickMod);
    document.getElementById('new-order-form').addEventListener('submit', submitNewOrder);

    // Initial Fetch & SSE Setup
    updateStaffHeaderPill();
    document.addEventListener('keydown', (e) => {
      const pinModal = document.getElementById('pin-login-modal');
      if (!pinModal || !pinModal.classList.contains('open')) return;
      if (/^[0-9]$/.test(e.key)) {
        pressPinDigit(e.key);
      } else if (e.key === 'Backspace') {
        backspacePinDigit();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        submitPinLogin();
      } else if (e.key === 'Escape') {
        pinModal.classList.remove('open');
        pendingAdminAfterLogin = false;
      }
    });
    fetchOrders();
    setupSSE();
    loadNetworkInfo();

    // Auto-refresh times every 30 seconds
    setInterval(renderOrders, 30000);
  }

  // Expose global app API for inline button handlers
  window.CFA_APP = {
    toggleItemVerify,
    updateItemProgress,
    promptItemProgress,
    acknowledgeAlert,
    touchOrder,
    flagSelectedOrderStatus,
    rebookOrder,
    exportFulfilledCsv,
    setOrderStatus,
    deleteOrder,
    clearAllOrders,
    seedDemoOrders,
    copyKitchenUrl,
    openPinModal,
    pressPinDigit,
    backspacePinDigit,
    clearPinEntry,
    submitPinLogin,
    signOutStaff,
    submitNewStaff,
    removeStaffUser,
    setPrepBoardFilter,
    updateGroupProgress,
    promptGroupProgress,
    togglePrepGroupSplit,
    toggleFocusOrder,
    openQuickModModal,
    openNewOrderModal,
    viewOrderHistory,
    selectMenuCategory,
    selectMenuCategoryIndex,
    selectMenuItem,
    setQuickModQty,
    selectNewOrderCategory,
    selectNewOrderCategoryIndex,
    addMenuItemByIndex,
    addItemToNewOrder,
    updateNewOrderItemQty,
    removeItemFromNewOrder
  };

  // Run on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
