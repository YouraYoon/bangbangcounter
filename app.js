(() => {
  'use strict';

  const STORAGE_KEY = 'bangbang_counter_web_v1';
  const CIRCLE_RADIUS = 106;
  const CIRCLE_CIRCUMFERENCE = 2 * Math.PI * CIRCLE_RADIUS;

  const DEFAULT_SETTINGS = {
    durationSec: 300,       // 5분
    maxPlayers: 1,          // 기본 1명씩 탑승 (관리자 설정에서 변경 가능)
    soundStyle: 'custom_mp3', // 첨부 알림 음원 기본
    migratedAlarmMp3: true,
    migratedDefaultOnePlayer: true,
    voice: '',
    volume: 1.0,
    rate: 1.0,
    startTemplate: '{names} 어린이, 방방이 입장해 주세요!',
    autoStartNext: true,
    countdownTicks: true
  };

  const state = {
    settings: { ...DEFAULT_SETTINGS },
    status: 'idle', // 'idle' | 'announcing' | 'running' | 'paused' | 'auto_idle'
    autoLoopActive: false,
    roundNumber: 1,
    currentGroup: null, // { id, names: string[], createdAt }
    queue: [],          // Array<{ id, names: string[], createdAt }>
    history: [],        // Array<{ round, names: string[], finishedAt }>
    remainingMs: DEFAULT_SETTINGS.durationSec * 1000,
    endTimestamp: null,
    inputMode: 'single', // 'single' | 'bulk'
    activeTab: 'queue', // 'queue' | 'history'
    displayMode: false,
    editingGroupId: null
  };

  let tickTimerId = null;
  let lastCountdownSecondBeeped = null;
  let activeSequenceId = 0;
  let toastTimeoutId = null;
  let wakeLockSentinel = null;
  let lastNonZeroVolume = 1.0;
  let isTestingAlarmSound = false;

  // DOM refs
  const el = {
    workspace: document.getElementById('workspace'),
    stagePanel: document.getElementById('stagePanel'),
    headerRuleSummary: document.getElementById('headerRuleSummary'),
    singleHelperHint: document.getElementById('singleHelperHint'),
    singleSlotBadge: document.getElementById('singleSlotBadge'),
    bulkHelperHint: document.getElementById('bulkHelperHint'),
    statusText: document.getElementById('statusText'),
    autoLoopBadge: document.getElementById('autoLoopBadge'),
    roundBadge: document.getElementById('roundBadge'),
    timerProgress: document.getElementById('timerProgress'),
    timerDigits: document.getElementById('timerDigits'),
    timerSubtext: document.getElementById('timerSubtext'),
    announcementBanner: document.getElementById('announcementBanner'),
    announcementText: document.getElementById('announcementText'),
    currentCountLabel: document.getElementById('currentCountLabel'),
    currentRidersGrid: document.getElementById('currentRidersGrid'),
    btnAutoLoop: document.getElementById('btnAutoLoop'),
    btnMainAction: document.getElementById('btnMainAction'),
    btnReannounce: document.getElementById('btnReannounce'),
    btnNextNow: document.getElementById('btnNextNow'),
    btnAddMinute: document.getElementById('btnAddMinute'),
    btnReset: document.getElementById('btnReset'),
    nextUpQueueCount: document.getElementById('nextUpQueueCount'),

    reservationForm: document.getElementById('reservationForm'),
    btnToggleInputMode: document.getElementById('btnToggleInputMode'),
    singleInputContainer: document.getElementById('singleInputContainer'),
    singleNameInput: document.getElementById('singleNameInput'),
    bulkInputContainer: document.getElementById('bulkInputContainer'),
    bulkNamesInput: document.getElementById('bulkNamesInput'),
    btnClearForm: document.getElementById('btnClearForm'),

    tabQueue: document.getElementById('tabQueue'),
    tabHistory: document.getElementById('tabHistory'),
    queueTabCount: document.getElementById('queueTabCount'),
    historyTabCount: document.getElementById('historyTabCount'),
    queueList: document.getElementById('queueList'),
    historyList: document.getElementById('historyList'),
    historyFooter: document.getElementById('historyFooter'),
    btnClearHistory: document.getElementById('btnClearHistory'),

    btnMuteToggle: document.getElementById('btnMuteToggle'),
    headerVolumeSlider: document.getElementById('headerVolumeSlider'),
    headerVolumePct: document.getElementById('headerVolumePct'),
    btnSoundTest: document.getElementById('btnSoundTest'),
    btnDisplayMode: document.getElementById('btnDisplayMode'),
    btnFullscreen: document.getElementById('btnFullscreen'),
    btnOpenSettings: document.getElementById('btnOpenSettings'),

    settingsModal: document.getElementById('settingsModal'),
    btnCloseSettings: document.getElementById('btnCloseSettings'),
    settingMaxPlayers: document.getElementById('settingMaxPlayers'),
    btnPlayersMinus: document.getElementById('btnPlayersMinus'),
    btnPlayersPlus: document.getElementById('btnPlayersPlus'),
    settingMinutes: document.getElementById('settingMinutes'),
    settingSeconds: document.getElementById('settingSeconds'),
    settingSoundStyle: document.getElementById('settingSoundStyle'),
    settingVoice: document.getElementById('settingVoice'),
    settingVolume: document.getElementById('settingVolume'),
    volumeValueLabel: document.getElementById('volumeValueLabel'),
    settingRate: document.getElementById('settingRate'),
    rateValueLabel: document.getElementById('rateValueLabel'),
    settingStartTemplate: document.getElementById('settingStartTemplate'),
    settingAutoStartNext: document.getElementById('settingAutoStartNext'),
    settingCountdownTicks: document.getElementById('settingCountdownTicks'),
    soundTestSection: document.getElementById('soundTestSection'),
    btnTestAlarm: document.getElementById('btnTestAlarm'),
    btnTestVoice: document.getElementById('btnTestVoice'),
    btnTestStop: document.getElementById('btnTestStop'),
    btnResetSettings: document.getElementById('btnResetSettings'),
    btnSaveSettings: document.getElementById('btnSaveSettings'),

    editGroupModal: document.getElementById('editGroupModal'),
    editSlotsGrid: document.getElementById('editSlotsGrid'),
    btnCloseEditModal: document.getElementById('btnCloseEditModal'),
    btnCancelEdit: document.getElementById('btnCancelEdit'),
    btnSaveEdit: document.getElementById('btnSaveEdit'),

    toast: document.getElementById('toast')
  };

  function uid() {
    return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    clearTimeout(toastTimeoutId);
    toastTimeoutId = setTimeout(() => {
      el.toast.classList.remove('show');
    }, 2400);
  }

  function formatTime(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatDurationLabel(sec) {
    if (sec >= 60 && sec % 60 === 0) {
      return `${sec / 60}분`;
    }
    if (sec > 60) {
      return `${Math.floor(sec / 60)}분 ${sec % 60}초`;
    }
    return `${sec}초`;
  }

  function formatClockTime(ts) {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function buildAnnouncementText(names) {
    const joined = names.join(', ');
    const template = (state.settings.startTemplate || DEFAULT_SETTINGS.startTemplate).trim();
    if (template.includes('{names}')) {
      return template.replace(/\{names\}/g, joined);
    }
    return `${joined} ${template}`;
  }

  // Screen Wake Lock API (keeps laptop/tablet awake during countdown)
  async function setKeepAwake(enabled) {
    if (!('wakeLock' in navigator)) return;
    try {
      if (enabled) {
        if (!wakeLockSentinel) {
          wakeLockSentinel = await navigator.wakeLock.request('screen');
          wakeLockSentinel.addEventListener('release', () => {
            wakeLockSentinel = null;
          });
        }
      } else if (wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
      }
    } catch (_) {
      // Ignore browser permissions/visibility errors
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.status === 'running') {
      setKeepAwake(true);
    }
  });

  function saveState() {
    try {
      const payload = {
        settings: state.settings,
        roundNumber: state.roundNumber,
        currentGroup: state.currentGroup,
        queue: state.queue,
        history: state.history.slice(0, 60)
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {}
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed.settings) {
        state.settings = { ...DEFAULT_SETTINGS, ...parsed.settings };
        // One-time upgrade so previously saved browsers adopt the newly uploaded default alarm MP3
        if (!parsed.settings.migratedAlarmMp3) {
          state.settings.soundStyle = 'custom_mp3';
          state.settings.migratedAlarmMp3 = true;
        }
        if (!parsed.settings.migratedDefaultOnePlayer) {
          state.settings.maxPlayers = 1;
          state.settings.migratedDefaultOnePlayer = true;
        }
      }
      if (typeof parsed.roundNumber === 'number' && parsed.roundNumber >= 1) {
        state.roundNumber = parsed.roundNumber;
      }
      if (parsed.currentGroup && Array.isArray(parsed.currentGroup.names)) {
        state.currentGroup = parsed.currentGroup;
      }
      if (Array.isArray(parsed.queue)) {
        state.queue = parsed.queue.filter((g) => g && Array.isArray(g.names) && g.names.length > 0);
      }
      if (Array.isArray(parsed.history)) {
        state.history = parsed.history;
      }
      state.remainingMs = state.settings.durationSec * 1000;
    } catch (_) {}
  }

  function renderVolumeUI() {
    const vol = Math.max(0, Math.min(1, typeof state.settings.volume === 'number' ? state.settings.volume : 1.0));
    const pct = Math.round(vol * 100);
    if (el.headerVolumeSlider) el.headerVolumeSlider.value = String(vol);
    if (el.headerVolumePct) el.headerVolumePct.textContent = `${pct}%`;
    if (el.btnMuteToggle) {
      el.btnMuteToggle.textContent = vol === 0 ? '🔇' : (vol < 0.45 ? '🔉' : '🔊');
      el.btnMuteToggle.title = vol === 0 ? '음소거 해제' : '음소거';
    }
    if (el.settingVolume) el.settingVolume.value = String(vol);
    if (el.volumeValueLabel) el.volumeValueLabel.textContent = `${pct}%`;
  }

  function setVolumeLive(newVolume, { save = true } = {}) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(newVolume) ? newVolume : 1.0));
    if (clamped > 0) lastNonZeroVolume = clamped;
    state.settings.volume = clamped;
    syncSoundEngine();
    renderVolumeUI();
    if (save) saveState();
  }

  function syncSoundEngine() {
    window.soundEngine.configure({
      volume: state.settings.volume,
      rate: state.settings.rate,
      voice: state.settings.voice,
      soundStyle: state.settings.soundStyle
    });
  }

  function showAnnouncementBanner(text) {
    if (!text) {
      el.announcementBanner.classList.remove('visible');
      el.announcementText.textContent = '';
      return;
    }
    el.announcementText.textContent = text;
    el.announcementBanner.classList.add('visible');
  }

  function cancelActiveSequence() {
    activeSequenceId += 1;
    isTestingAlarmSound = false;
    if (el.btnSoundTest) {
      el.btnSoundTest.classList.remove('active');
      el.btnSoundTest.textContent = '🎵 소리 테스트';
    }
    window.soundEngine.stopAll();
    showAnnouncementBanner('');
  }

  function stopTickInterval() {
    if (tickTimerId) {
      clearInterval(tickTimerId);
      tickTimerId = null;
    }
    setKeepAwake(false);
  }

  function renderInputAreaMeta() {
    const max = state.settings.maxPlayers;
    const lastGroup = state.queue.length > 0 ? state.queue[state.queue.length - 1] : null;
    const fillingCount = lastGroup && lastGroup.names.length < max ? lastGroup.names.length : 0;
    const nextSlotNum = fillingCount + 1;

    if (el.singleSlotBadge) {
      el.singleSlotBadge.textContent = max === 1 ? '👤' : String(nextSlotNum);
    }
    if (el.singleHelperHint) {
      if (max === 1) {
        el.singleHelperHint.textContent = '1명씩 이름 입력 후 Enter로 바로 등록 (인원 변경은 관리자 설정)';
      } else if (fillingCount > 0) {
        el.singleHelperHint.textContent = `대기 ${state.queue.length}번째 팀 채우는 중 (${fillingCount}/${max}명) · Enter로 바로 등록`;
      } else {
        el.singleHelperHint.textContent = `1명씩 이름 입력 후 Enter · ${max}명씩 자동으로 팀이 묶입니다`;
      }
    }
    if (el.bulkHelperHint) {
      el.bulkHelperHint.textContent = max === 1
        ? '쉼표/줄바꿈으로 입력하면 1명씩 순서대로 대기열 등록'
        : `설정 인원(${max}명) 단위로 자동 팀 분할 등록`;
    }
  }

  function renderCurrentRiders() {
    const max = state.settings.maxPlayers;
    const names = state.currentGroup ? state.currentGroup.names : [];
    const displaySlots = Math.max(max, names.length);

    el.currentCountLabel.textContent = `${names.length} / ${max}명`;

    const cols = displaySlots <= 5 ? displaySlots : 5;
    el.currentRidersGrid.style.gridTemplateColumns = `repeat(${Math.max(1, cols)}, minmax(0, 1fr))`;
    el.currentRidersGrid.classList.toggle('compact', displaySlots > 5);
    el.currentRidersGrid.classList.toggle('single-rider', displaySlots === 1);
    el.currentRidersGrid.innerHTML = '';

    for (let i = 0; i < displaySlots; i += 1) {
      const card = document.createElement('div');
      const name = names[i];
      card.className = `rider-card ${name ? 'filled' : 'empty'}`;

      const num = document.createElement('span');
      num.className = 'rider-num';
      num.textContent = String(i + 1);

      const label = document.createElement('div');
      label.className = 'rider-name';
      label.textContent = name || '빈 자리';

      card.appendChild(num);
      card.appendChild(label);
      el.currentRidersGrid.appendChild(card);
    }
  }

  function renderTimer() {
    const totalMs = state.settings.durationSec * 1000;
    const clampedMs = Math.max(0, state.remainingMs);
    const ratio = totalMs > 0 ? Math.min(1, clampedMs / totalMs) : 0;
    const offset = CIRCLE_CIRCUMFERENCE * (1 - ratio);

    el.timerProgress.style.strokeDasharray = String(CIRCLE_CIRCUMFERENCE);
    el.timerProgress.style.strokeDashoffset = String(offset);
    el.timerDigits.textContent = formatTime(clampedMs);

    el.stagePanel.classList.remove(
      'state-idle',
      'state-announcing',
      'state-running',
      'state-warning',
      'state-urgent',
      'state-paused',
      'state-auto-idle'
    );

    const secLeft = Math.ceil(clampedMs / 1000);
    if (state.status === 'announcing') {
      el.stagePanel.classList.add('state-announcing');
      el.statusText.textContent = '알림 · 이름 호명 중';
      el.timerSubtext.textContent = '알림 종료 후 자동 시작';
    } else if (state.status === 'running') {
      if (secLeft <= 10) {
        el.stagePanel.classList.add('state-urgent');
        el.statusText.textContent = '곧 종료됩니다!';
      } else if (secLeft <= 30) {
        el.stagePanel.classList.add('state-warning');
        el.statusText.textContent = '종료 30초 전';
      } else {
        el.stagePanel.classList.add('state-running');
        el.statusText.textContent = '방방이 이용 중';
      }
      el.timerSubtext.textContent = `${state.currentGroup ? state.currentGroup.names.length : 0}명 이용 중`;
    } else if (state.status === 'paused') {
      el.stagePanel.classList.add('state-paused');
      el.statusText.textContent = '일시정지';
      el.timerSubtext.textContent = '일시정지됨';
    } else if (state.status === 'auto_idle') {
      el.stagePanel.classList.add('state-auto-idle');
      el.statusText.textContent = '다음 예약자 대기 중';
      el.timerSubtext.textContent = '등록 시 자동 시작';
    } else {
      el.stagePanel.classList.add('state-idle');
      el.statusText.textContent = '대기 중';
      if (state.currentGroup) {
        el.timerSubtext.textContent = '시작 버튼 대기 중';
      } else if (state.queue.length > 0) {
        el.timerSubtext.textContent = `예약 ${state.queue.length}팀 대기 중`;
      } else {
        el.timerSubtext.textContent = '예약자를 입력해 주세요';
      }
    }

    if (state.status === 'running') {
      document.title = `[${formatTime(clampedMs)}] 꿈꾸는 방방이`;
    } else if (state.status === 'announcing') {
      document.title = '[알림 중] 꿈꾸는 방방이';
    } else if (state.status === 'paused') {
      document.title = '[일시정지] 꿈꾸는 방방이';
    } else {
      document.title = '꿈꾸는 방방이';
    }
  }

  function renderControls() {
    const durLabel = formatDurationLabel(state.settings.durationSec);
    el.headerRuleSummary.textContent = `${state.settings.maxPlayers}명 · ${durLabel}`;
    el.roundBadge.textContent = state.status === 'idle' && !state.currentGroup
      ? `준비 · 제 ${state.roundNumber}회차`
      : `제 ${state.roundNumber}회차`;

    const hasTargetGroup = Boolean(state.currentGroup) || state.queue.length > 0;

    // Auto Loop Toggle Button (자동 <-> 멈춤)
    el.autoLoopBadge.classList.toggle('hidden', !state.autoLoopActive);
    el.btnAutoLoop.classList.toggle('is-running', state.autoLoopActive);
    if (state.autoLoopActive) {
      el.btnAutoLoop.textContent = '⏹ 멈춤';
      el.btnAutoLoop.disabled = false;
    } else {
      el.btnAutoLoop.textContent = '🔁 자동';
      el.btnAutoLoop.disabled = !hasTargetGroup && state.status === 'idle';
    }

    el.btnMainAction.classList.remove('pause-mode');
    if (state.status === 'announcing') {
      el.btnMainAction.textContent = '🎵 알림 재생 중...';
      el.btnMainAction.disabled = true;
    } else if (state.status === 'running') {
      el.btnMainAction.textContent = '⏸ 일시정지';
      el.btnMainAction.classList.add('pause-mode');
      el.btnMainAction.disabled = false;
    } else if (state.status === 'paused') {
      el.btnMainAction.textContent = '▶ 계속하기';
      el.btnMainAction.disabled = false;
    } else if (state.status === 'auto_idle') {
      el.btnMainAction.textContent = '⏳ 예약자 대기 중';
      el.btnMainAction.disabled = true;
    } else {
      el.btnMainAction.textContent = `▶ ${durLabel} 시작`;
      el.btnMainAction.disabled = !hasTargetGroup;
    }

    el.btnReannounce.disabled = !state.currentGroup || state.status === 'announcing';
    el.btnNextNow.textContent = state.status === 'announcing' ? '▶ 알림 건너뛰기' : '⏭ 바로 교대';
    el.btnNextNow.disabled = !state.currentGroup && state.queue.length === 0;
    el.btnAddMinute.disabled = state.status !== 'running' && state.status !== 'paused';
    el.btnReset.disabled = state.status === 'idle'
      && !state.currentGroup
      && state.queue.length === 0
      && state.history.length === 0
      && !state.autoLoopActive;

    if (state.queue.length > 0) {
      const totalWaiting = state.queue.reduce((s, g) => s + g.names.length, 0);
      el.nextUpQueueCount.textContent = state.settings.maxPlayers === 1
        ? `대기 ${totalWaiting}명`
        : `대기 ${state.queue.length}팀 (${totalWaiting}명)`;
    } else {
      el.nextUpQueueCount.textContent = state.settings.maxPlayers === 1 ? '대기 0명' : '대기 0팀';
    }
  }

  function renderQueue() {
    el.queueTabCount.textContent = String(state.queue.length);
    el.historyTabCount.textContent = String(state.history.length);

    el.queueList.innerHTML = '';
    if (state.queue.length === 0) {
      el.queueList.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🎈</div>
          <div class="empty-title">예약 대기열이 비어 있어요</div>
          <div class="empty-desc">위 입력창에 어린이 이름을 1명씩 입력하고<br/>Enter 또는 [+ 예약 등록]을 눌러 주세요.</div>
        </div>
      `;
    } else {
      state.queue.forEach((group, idx) => {
        const item = document.createElement('div');
        item.className = `queue-item ${idx === 0 ? 'is-next' : ''}`;

        const head = document.createElement('div');
        head.className = 'queue-item-head';

        const label = document.createElement('div');
        label.className = 'queue-item-label';
        const showCount = state.settings.maxPlayers > 1 || group.names.length > 1;
        const countSuffix = showCount ? ` (${group.names.length}명)` : '';
        label.textContent = idx === 0
          ? `⭐ 다음 순서${countSuffix}`
          : `대기 ${idx + 1}번째${countSuffix}`;

        const actions = document.createElement('div');
        actions.className = 'queue-item-actions';

        const btnUp = document.createElement('button');
        btnUp.type = 'button';
        btnUp.className = 'icon-mini-btn';
        btnUp.title = '위로 이동';
        btnUp.textContent = '▲';
        btnUp.disabled = idx === 0;
        btnUp.addEventListener('click', () => moveQueueItem(idx, -1));

        const btnDown = document.createElement('button');
        btnDown.type = 'button';
        btnDown.className = 'icon-mini-btn';
        btnDown.title = '아래로 이동';
        btnDown.textContent = '▼';
        btnDown.disabled = idx === state.queue.length - 1;
        btnDown.addEventListener('click', () => moveQueueItem(idx, 1));

        const btnEdit = document.createElement('button');
        btnEdit.type = 'button';
        btnEdit.className = 'icon-mini-btn';
        btnEdit.title = '이름 수정';
        btnEdit.textContent = '✏️';
        btnEdit.addEventListener('click', () => openEditGroupModal(group.id));

        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'icon-mini-btn danger';
        btnDel.title = '삭제';
        btnDel.textContent = '✕';
        btnDel.addEventListener('click', () => removeQueueItem(group.id));

        actions.append(btnUp, btnDown, btnEdit, btnDel);
        head.append(label, actions);

        const rows = document.createElement('div');
        rows.className = 'member-rows';
        group.names.forEach((name, memberIdx) => {
          const row = document.createElement('div');
          row.className = 'member-row-item';

          const num = document.createElement('span');
          num.className = 'member-row-num';
          num.textContent = String(memberIdx + 1);

          const nameSpan = document.createElement('span');
          nameSpan.className = 'member-row-name';
          nameSpan.textContent = name;

          row.append(num, nameSpan);
          rows.appendChild(row);
        });

        item.append(head, rows);
        el.queueList.appendChild(item);
      });
    }

    el.historyList.innerHTML = '';
    if (state.history.length === 0) {
      el.historyList.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📋</div>
          <div class="empty-title">아직 완료된 회차가 없습니다</div>
          <div class="empty-desc">이용 시간이 끝나면 이곳에 자동으로 기록됩니다.</div>
        </div>
      `;
    } else {
      state.history.forEach((entry) => {
        const item = document.createElement('div');
        item.className = 'history-item';

        const meta = document.createElement('div');
        meta.className = 'history-meta';
        meta.innerHTML = `<span>제 ${entry.round}회차 완료 (${entry.names.length}명)</span><span>${formatClockTime(entry.finishedAt)}</span>`;

        const chips = document.createElement('div');
        chips.className = 'member-chips';
        entry.names.forEach((name) => {
          const chip = document.createElement('span');
          chip.className = 'member-chip';
          chip.textContent = name;
          chips.appendChild(chip);
        });

        item.append(meta, chips);
        el.historyList.appendChild(item);
      });
    }

    el.historyFooter.classList.toggle('hidden', state.activeTab !== 'history' || state.history.length === 0);
  }

  function renderAll() {
    renderTimer();
    renderCurrentRiders();
    renderControls();
    renderQueue();
    renderInputAreaMeta();
  }

  // Queue operations
  function registerFromForm(e) {
    e.preventDefault();
    window.soundEngine.unlockAudio();

    const max = state.settings.maxPlayers;
    let names = [];

    if (state.inputMode === 'single') {
      names = el.singleNameInput.value
        .split(/[\n,\/]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      names = el.bulkNamesInput.value
        .split(/[\n,\/]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }

    if (names.length === 0) {
      showToast('예약자 이름을 입력해 주세요.');
      return;
    }

    // Fill the last non-full team up to maxPlayers, then create new teams automatically
    for (const name of names) {
      const lastGroup = state.queue.length > 0 ? state.queue[state.queue.length - 1] : null;
      if (lastGroup && lastGroup.names.length < max) {
        lastGroup.names.push(name);
      } else {
        state.queue.push({
          id: uid(),
          names: [name],
          createdAt: Date.now()
        });
      }
    }

    clearInputForm();
    window.soundEngine.playClickSound();
    saveState();
    renderAll();

    const lastTeam = state.queue[state.queue.length - 1];
    if (names.length === 1) {
      showToast(
        max === 1
          ? `${names[0]} 예약 등록 완료! (대기 ${state.queue.length}번째)`
          : `${names[0]} 등록 완료! (대기 ${state.queue.length}팀 · ${lastTeam.names.length}/${max}명)`
      );
    } else {
      showToast(`총 ${names.length}명이 대기열에 등록되었습니다!`);
    }

    // If Auto Loop is waiting for a team and the next team is ready (full), start automatically
    if (
      state.autoLoopActive &&
      state.status === 'auto_idle' &&
      state.queue.length > 0 &&
      state.queue[0].names.length >= max
    ) {
      beginNextAutoTeamFromAutoIdle();
    }
  }

  function clearInputForm() {
    if (el.singleNameInput) el.singleNameInput.value = '';
    if (el.bulkNamesInput) el.bulkNamesInput.value = '';
    if (state.inputMode === 'single') {
      if (el.singleNameInput) el.singleNameInput.focus();
    } else if (el.bulkNamesInput) {
      el.bulkNamesInput.focus();
    }
  }

  function moveQueueItem(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= state.queue.length) return;
    const temp = state.queue[index];
    state.queue[index] = state.queue[target];
    state.queue[target] = temp;
    saveState();
    renderAll();
  }

  function removeQueueItem(id) {
    state.queue = state.queue.filter((g) => g.id !== id);
    saveState();
    renderAll();
    showToast('대기 팀이 삭제되었습니다.');
  }

  // Core Auto-Loop & Timer Workflow
  function startCountdownLoop() {
    stopTickInterval();
    state.status = 'running';
    state.endTimestamp = Date.now() + state.remainingMs;
    lastCountdownSecondBeeped = null;
    setKeepAwake(true);
    showAnnouncementBanner('');
    renderAll();

    tickTimerId = setInterval(() => {
      const now = Date.now();
      state.remainingMs = Math.max(0, state.endTimestamp - now);
      const secLeft = Math.ceil(state.remainingMs / 1000);

      if (
        state.settings.countdownTicks &&
        secLeft >= 1 &&
        secLeft <= 3 &&
        lastCountdownSecondBeeped !== secLeft
      ) {
        lastCountdownSecondBeeped = secLeft;
        window.soundEngine.playCountdownTick(secLeft);
      }

      renderTimer();

      if (state.remainingMs <= 0) {
        stopTickInterval();
        handleRoundComplete();
      }
    }, 100);
  }

  /**
   * 알림 음원 재생(~10.5초) -> 어린이 이름 호명 2회 (타이머는 이 동안 정지 상태 유지)
   */
  async function playAlarmThenAnnounceTwice(names, seqId) {
    // 1. 기본 알림 음원 재생 (약 10.5초)
    showAnnouncementBanner('🎵 알림 음원 재생 중... (타이머 일시 정지)');
    await window.soundEngine.playAlarmSound();
    if (seqId !== activeSequenceId) return false;

    // 2. 알림 후 어린이 이름 2회 호명
    const speech = buildAnnouncementText(names);

    showAnnouncementBanner(`📢 [1/2회 호명] ${speech}`);
    await window.soundEngine.speak(speech);
    if (seqId !== activeSequenceId) return false;

    await window.soundEngine.wait(650);
    if (seqId !== activeSequenceId) return false;

    showAnnouncementBanner(`📢 [2/2회 호명] ${speech}`);
    await window.soundEngine.speak(`다시 한번 안내합니다. ${speech}`);
    if (seqId !== activeSequenceId) return false;

    await window.soundEngine.wait(250);
    if (seqId !== activeSequenceId) return false;

    return true;
  }

  /**
   * 첫 시작: 알림 음원 -> 어린이 이름 2회 호명 -> 5분 타이머 시작
   */
  async function startSessionFromIdle() {
    window.soundEngine.unlockAudio();

    if (!state.currentGroup) {
      if (state.queue.length === 0) {
        showToast('먼저 예약자 이름을 등록해 주세요.');
        return;
      }
      state.currentGroup = state.queue.shift();
    }

    state.remainingMs = state.settings.durationSec * 1000;
    state.status = 'announcing';
    saveState();
    renderAll();

    const seqId = ++activeSequenceId;
    const ok = await playAlarmThenAnnounceTwice(state.currentGroup.names, seqId);
    if (!ok) return;

    startCountdownLoop();
  }

  async function beginNextAutoTeamFromAutoIdle() {
    if (state.queue.length === 0) return;
    const seqId = ++activeSequenceId;
    state.currentGroup = state.queue.shift();
    state.remainingMs = state.settings.durationSec * 1000;
    state.status = 'announcing';
    saveState();
    renderAll();

    const ok = await playAlarmThenAnnounceTwice(state.currentGroup.names, seqId);
    if (!ok) return;

    startCountdownLoop();
  }

  /**
   * 5분 종료 -> 타이머 정지 -> 알림 음원 재생 -> 다음 어린이 이름 2회 호명 -> 자동이면 다시 5분 타이머 시작 (무한 루프)
   */
  async function handleRoundComplete() {
    cancelActiveSequence();
    const seqId = ++activeSequenceId;
    state.status = 'announcing';
    state.remainingMs = 0;

    if (state.currentGroup) {
      state.history.unshift({
        round: state.roundNumber,
        names: [...state.currentGroup.names],
        finishedAt: Date.now()
      });
    }

    // 다음 팀 준비
    let targetGroup = null;
    if (state.queue.length > 0) {
      state.roundNumber += 1;
      state.currentGroup = state.queue.shift();
      targetGroup = state.currentGroup;
    } else if (state.autoLoopActive && state.currentGroup) {
      // 자동 무한 루프 중 대기열이 비어 있으면 현재 팀으로 계속 순환
      state.roundNumber += 1;
      targetGroup = state.currentGroup;
    }

    if (targetGroup) {
      state.remainingMs = state.settings.durationSec * 1000;
      saveState();
      renderAll();

      // 알림 음원(약 10.5초) -> 어린이 이름 호명 2회 (이 동안 타이머 멈춤 상태 유지)
      const ok = await playAlarmThenAnnounceTwice(targetGroup.names, seqId);
      if (!ok) return;

      const shouldAutoContinue = state.autoLoopActive || state.settings.autoStartNext;
      if (shouldAutoContinue) {
        startCountdownLoop();
      } else {
        showAnnouncementBanner('');
        state.status = 'idle';
        renderAll();
        showToast('알림 및 호명 완료! 시작 버튼을 누르면 타이머가 시작됩니다.');
      }
      return;
    }

    // 대기열도 없고 자동 루프도 아닌 경우
    state.roundNumber += 1;
    state.currentGroup = null;
    state.remainingMs = state.settings.durationSec * 1000;
    saveState();
    renderAll();

    showAnnouncementBanner('🎵 알림 음원 재생 중... 이용 시간이 종료되었습니다.');
    await window.soundEngine.playAlarmSound();
    if (seqId !== activeSequenceId) return;

    state.status = state.autoLoopActive ? 'auto_idle' : 'idle';
    renderAll();

    showAnnouncementBanner('ℹ️ 다음 예약자가 없습니다. 새 예약자를 입력해 주세요.');
    await window.soundEngine.speak('이용 시간이 종료되었습니다. 다음 예약자가 없습니다.');
    if (seqId !== activeSequenceId) return;
    setTimeout(() => {
      if (seqId === activeSequenceId && state.status !== 'running') {
        showAnnouncementBanner('');
      }
    }, 2800);
  }

  /**
   * 🔁 자동 <-> ⏹ 멈춤 토글 버튼
   */
  function handleAutoLoopToggle() {
    window.soundEngine.unlockAudio();

    if (state.autoLoopActive) {
      state.autoLoopActive = false;
      stopTickInterval();
      if (state.status === 'announcing') {
        cancelActiveSequence();
        state.status = 'idle';
        state.remainingMs = state.settings.durationSec * 1000;
      } else if (state.status === 'running') {
        state.status = 'paused';
      } else if (state.status === 'auto_idle') {
        state.status = 'idle';
        showAnnouncementBanner('');
      }
      renderAll();
      showToast('자동 루프가 멈췄습니다.');
      return;
    }

    if (!state.currentGroup && state.queue.length === 0) {
      showToast('먼저 예약자 이름을 1팀 이상 등록해 주세요.');
      return;
    }

    state.autoLoopActive = true;
    showToast(`자동 루프 시작! (${formatDurationLabel(state.settings.durationSec)} 타이머 → 알림 음원 → 이름 2회 호명 무한 반복)`);

    if (state.status === 'idle') {
      startSessionFromIdle();
    } else if (state.status === 'paused') {
      startCountdownLoop();
    } else {
      renderAll();
    }
  }

  function handleMainAction() {
    window.soundEngine.unlockAudio();
    if (state.status === 'idle') {
      startSessionFromIdle();
    } else if (state.status === 'running') {
      stopTickInterval();
      state.status = 'paused';
      renderAll();
    } else if (state.status === 'paused') {
      startCountdownLoop();
    }
  }

  async function handleReannounce() {
    if (!state.currentGroup || state.status === 'announcing') return;
    window.soundEngine.unlockAudio();
    const seqId = ++activeSequenceId;
    const speechText = buildAnnouncementText(state.currentGroup.names);
    showAnnouncementBanner(`📢 [다시 부르기] ${speechText}`);
    await window.soundEngine.speak(speechText);
    if (seqId !== activeSequenceId) return;
    showAnnouncementBanner('');
  }

  function handleNextNow() {
    window.soundEngine.unlockAudio();
    if (state.status === 'announcing') {
      // 알림/호명 건너뛰고 바로 5분 타이머 시작
      cancelActiveSequence();
      if (state.currentGroup) {
        state.remainingMs = state.settings.durationSec * 1000;
        startCountdownLoop();
      }
      return;
    }
    stopTickInterval();
    if (!state.currentGroup && state.queue.length > 0) {
      startSessionFromIdle();
      return;
    }
    handleRoundComplete();
  }

  function handleAddMinute() {
    if (state.status !== 'running' && state.status !== 'paused') return;
    state.remainingMs += 60 * 1000;
    if (state.status === 'running' && state.endTimestamp) {
      state.endTimestamp += 60 * 1000;
    }
    renderTimer();
    showToast('+1분이 추가되었습니다.');
  }

  function handleReset() {
    state.autoLoopActive = false;
    stopTickInterval();
    cancelActiveSequence();
    state.currentGroup = null;
    state.queue = [];
    state.history = [];
    state.roundNumber = 1;
    state.status = 'idle';
    state.remainingMs = state.settings.durationSec * 1000;
    saveState();
    renderAll();
    showToast('카운터와 예약 대기열이 모두 초기화되었습니다.');
  }

  // Edit Group Modal
  function openEditGroupModal(groupId) {
    const group = state.queue.find((g) => g.id === groupId);
    if (!group) return;
    state.editingGroupId = groupId;

    const slots = Math.max(state.settings.maxPlayers, group.names.length);
    el.editSlotsGrid.innerHTML = '';
    for (let i = 0; i < slots; i += 1) {
      const wrap = document.createElement('div');
      wrap.className = 'slot-input-wrap';
      if (slots % 2 === 1 && i === slots - 1) wrap.classList.add('span-full');

      const badge = document.createElement('span');
      badge.className = 'slot-badge';
      badge.textContent = String(i + 1);

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'slot-input';
      input.placeholder = `${i + 1}번 어린이 이름`;
      input.maxLength = 20;
      input.lang = 'ko';
      input.value = group.names[i] || '';

      wrap.append(badge, input);
      el.editSlotsGrid.appendChild(wrap);
    }

    el.editGroupModal.classList.add('open');
  }

  function closeEditGroupModal() {
    state.editingGroupId = null;
    el.editGroupModal.classList.remove('open');
  }

  function saveEditedGroup() {
    if (!state.editingGroupId) return;
    const group = state.queue.find((g) => g.id === state.editingGroupId);
    if (!group) {
      closeEditGroupModal();
      return;
    }
    const updatedNames = Array.from(el.editSlotsGrid.querySelectorAll('input'))
      .map((i) => i.value.trim())
      .filter(Boolean);

    if (updatedNames.length === 0) {
      showToast('최소 1명의 이름을 입력해 주세요.');
      return;
    }

    group.names = updatedNames;
    saveState();
    renderAll();
    closeEditGroupModal();
    showToast('예약자 이름이 수정되었습니다.');
  }

  // Admin Settings Modal
  function populateVoiceSelect(voicesList) {
    const voices = Array.isArray(voicesList) ? voicesList : window.soundEngine.getKoreanVoices();
    const current = el.settingVoice.value || state.settings.voice || '';
    el.settingVoice.innerHTML = '<option value="">브라우저 기본 한국어 음성</option>';
    for (const v of voices) {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      el.settingVoice.appendChild(opt);
    }
    el.settingVoice.value = voices.some((v) => v.name === current) ? current : '';
  }

  function setModalDurationFields(totalSeconds) {
    const clamped = Math.max(5, Math.min(3600, totalSeconds));
    el.settingMinutes.value = String(Math.floor(clamped / 60));
    el.settingSeconds.value = String(clamped % 60);
  }

  function getModalDurationSeconds() {
    const mins = Math.max(0, Math.min(60, parseInt(el.settingMinutes.value, 10) || 0));
    const secs = Math.max(0, Math.min(59, parseInt(el.settingSeconds.value, 10) || 0));
    const total = mins * 60 + secs;
    return Math.max(5, Math.min(3600, total));
  }

  function openSettingsModal(focusSoundTest = false) {
    el.settingMaxPlayers.value = String(state.settings.maxPlayers);
    setModalDurationFields(state.settings.durationSec);
    el.settingSoundStyle.value = state.settings.soundStyle;
    el.settingVolume.value = String(state.settings.volume);
    el.volumeValueLabel.textContent = `${Math.round(state.settings.volume * 100)}%`;
    el.settingRate.value = String(state.settings.rate);
    el.rateValueLabel.textContent = `${state.settings.rate.toFixed(2)}x`;
    el.settingStartTemplate.value = state.settings.startTemplate;
    el.settingAutoStartNext.checked = Boolean(state.settings.autoStartNext);
    el.settingCountdownTicks.checked = Boolean(state.settings.countdownTicks);

    populateVoiceSelect();
    el.settingsModal.classList.add('open');

    if (focusSoundTest && el.soundTestSection) {
      setTimeout(() => {
        el.soundTestSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    }
  }

  function closeSettingsModal() {
    el.settingsModal.classList.remove('open');
  }

  function applySettingsFromModal() {
    const durationSec = getModalDurationSeconds();
    const maxPlayers = Math.max(1, Math.min(20, parseInt(el.settingMaxPlayers.value, 10) || 1));

    const durationChanged = state.settings.durationSec !== durationSec;
    const maxPlayersChanged = state.settings.maxPlayers !== maxPlayers;

    state.settings = {
      durationSec,
      maxPlayers,
      soundStyle: el.settingSoundStyle.value || 'custom_mp3',
      migratedAlarmMp3: true,
      migratedDefaultOnePlayer: true,
      voice: el.settingVoice.value || '',
      volume: Number.isFinite(parseFloat(el.settingVolume.value)) ? parseFloat(el.settingVolume.value) : 1.0,
      rate: parseFloat(el.settingRate.value) || 1.0,
      startTemplate: el.settingStartTemplate.value.trim() || DEFAULT_SETTINGS.startTemplate,
      autoStartNext: el.settingAutoStartNext.checked,
      countdownTicks: el.settingCountdownTicks.checked
    };

    syncSoundEngine();

    if (durationChanged && state.status === 'idle') {
      state.remainingMs = state.settings.durationSec * 1000;
    }
    if (maxPlayersChanged) {
      renderInputAreaMeta();
    }

    saveState();
    renderVolumeUI();
    renderAll();
    closeSettingsModal();
    showToast(`관리자 설정 저장 완료 (${maxPlayers}명 · ${formatDurationLabel(durationSec)})`);
  }

  function bindEvents() {
    el.reservationForm.addEventListener('submit', registerFromForm);
    el.btnClearForm.addEventListener('click', clearInputForm);

    // Guard Korean IME composition on Enter inside the single large name input
    el.singleNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) {
        e.preventDefault();
      }
    });

    el.btnToggleInputMode.addEventListener('click', () => {
      state.inputMode = state.inputMode === 'single' ? 'bulk' : 'single';
      el.singleInputContainer.classList.toggle('hidden', state.inputMode !== 'single');
      el.bulkInputContainer.classList.toggle('hidden', state.inputMode !== 'bulk');
      el.btnToggleInputMode.textContent = state.inputMode === 'single'
        ? '⚡ 여러 명 한 번에'
        : '👤 1명씩 크게 입력';
      if (state.inputMode === 'bulk') {
        el.bulkNamesInput.focus();
      } else {
        el.singleNameInput.focus();
      }
    });

    el.tabQueue.addEventListener('click', () => {
      state.activeTab = 'queue';
      el.tabQueue.classList.add('active');
      el.tabHistory.classList.remove('active');
      el.queueList.classList.remove('hidden');
      el.historyList.classList.add('hidden');
      el.historyFooter.classList.add('hidden');
    });

    el.tabHistory.addEventListener('click', () => {
      state.activeTab = 'history';
      el.tabHistory.classList.add('active');
      el.tabQueue.classList.remove('active');
      el.historyList.classList.remove('hidden');
      el.queueList.classList.add('hidden');
      el.historyFooter.classList.toggle('hidden', state.history.length === 0);
    });

    el.btnClearHistory.addEventListener('click', () => {
      state.history = [];
      state.roundNumber = 1;
      saveState();
      renderAll();
      showToast('완료 기록이 비워졌습니다.');
    });

    el.btnAutoLoop.addEventListener('click', handleAutoLoopToggle);
    el.btnMainAction.addEventListener('click', handleMainAction);
    el.btnReannounce.addEventListener('click', handleReannounce);
    el.btnNextNow.addEventListener('click', handleNextNow);
    el.btnAddMinute.addEventListener('click', handleAddMinute);
    el.btnReset.addEventListener('click', handleReset);

    el.btnDisplayMode.addEventListener('click', () => {
      state.displayMode = !state.displayMode;
      el.workspace.classList.toggle('display-mode', state.displayMode);
      el.btnDisplayMode.classList.toggle('active', state.displayMode);
      el.btnDisplayMode.textContent = state.displayMode ? '📋 관리 화면 보기' : '📺 전광판 모드';
    });

    el.btnFullscreen.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {
          showToast('이 브라우저에서는 전체화면 전환이 제한되어 있습니다.');
        });
      } else {
        document.exitFullscreen().catch(() => {});
      }
    });

    // Top Header Volume Bar
    el.headerVolumeSlider.addEventListener('input', () => {
      window.soundEngine.unlockAudio();
      setVolumeLive(parseFloat(el.headerVolumeSlider.value), { save: true });
    });
    el.headerVolumeSlider.addEventListener('change', () => {
      if (state.settings.volume > 0) {
        window.soundEngine.playClickSound();
      }
    });
    el.btnMuteToggle.addEventListener('click', () => {
      window.soundEngine.unlockAudio();
      if (state.settings.volume > 0) {
        lastNonZeroVolume = state.settings.volume;
        setVolumeLive(0, { save: true });
        showToast('음소거되었습니다.');
      } else {
        setVolumeLive(lastNonZeroVolume || 1.0, { save: true });
        window.soundEngine.playClickSound();
        showToast(`음량 ${Math.round(state.settings.volume * 100)}%로 복원되었습니다.`);
      }
    });

    // Top Header Sound Test: plays/stops alarm sound directly without opening settings
    el.btnSoundTest.addEventListener('click', async () => {
      window.soundEngine.unlockAudio();
      if (isTestingAlarmSound) {
        isTestingAlarmSound = false;
        window.soundEngine.stopAllSounds();
        el.btnSoundTest.classList.remove('active');
        el.btnSoundTest.textContent = '🎵 소리 테스트';
        return;
      }

      isTestingAlarmSound = true;
      el.btnSoundTest.classList.add('active');
      el.btnSoundTest.textContent = '⏹ 소리 중지';
      syncSoundEngine();
      await window.soundEngine.playAlarmSound();

      if (isTestingAlarmSound) {
        isTestingAlarmSound = false;
        el.btnSoundTest.classList.remove('active');
        el.btnSoundTest.textContent = '🎵 소리 테스트';
      }
    });

    el.btnOpenSettings.addEventListener('click', () => openSettingsModal(false));
    el.btnCloseSettings.addEventListener('click', closeSettingsModal);
    el.settingsModal.addEventListener('click', (e) => {
      if (e.target === el.settingsModal) closeSettingsModal();
    });

    el.btnPlayersMinus.addEventListener('click', () => {
      const cur = parseInt(el.settingMaxPlayers.value, 10) || 1;
      el.settingMaxPlayers.value = String(Math.max(1, cur - 1));
    });
    el.btnPlayersPlus.addEventListener('click', () => {
      const cur = parseInt(el.settingMaxPlayers.value, 10) || 1;
      el.settingMaxPlayers.value = String(Math.min(20, cur + 1));
    });

    el.settingsModal.querySelectorAll('.player-preset').forEach((btn) => {
      btn.addEventListener('click', () => {
        el.settingMaxPlayers.value = btn.dataset.players;
      });
    });

    el.settingsModal.querySelectorAll('.time-preset').forEach((btn) => {
      btn.addEventListener('click', () => {
        setModalDurationFields(parseInt(btn.dataset.seconds, 10));
      });
    });

    el.settingVolume.addEventListener('input', () => {
      setVolumeLive(parseFloat(el.settingVolume.value), { save: false });
    });
    el.settingRate.addEventListener('input', () => {
      el.rateValueLabel.textContent = `${parseFloat(el.settingRate.value).toFixed(2)}x`;
    });

    el.btnTestAlarm.addEventListener('click', () => {
      window.soundEngine.unlockAudio();
      window.soundEngine.stopAll();
      window.soundEngine.configure({
        volume: parseFloat(el.settingVolume.value),
        soundStyle: el.settingSoundStyle.value
      });
      window.soundEngine.playAlarmSound();
    });

    el.btnTestVoice.addEventListener('click', async () => {
      window.soundEngine.unlockAudio();
      window.soundEngine.stopAll();
      window.soundEngine.configure({
        volume: parseFloat(el.settingVolume.value),
        rate: parseFloat(el.settingRate.value),
        voice: el.settingVoice.value
      });
      const sample = (el.settingStartTemplate.value || DEFAULT_SETTINGS.startTemplate)
        .replace(/\{names\}/g, '김민준, 이서연, 박도윤, 최하윤, 정시우');
      await window.soundEngine.speak(sample);
      await window.soundEngine.wait(500);
      await window.soundEngine.speak(`다시 한번 안내합니다. ${sample}`);
    });

    el.btnTestStop.addEventListener('click', () => {
      window.soundEngine.stopAll();
    });

    el.btnResetSettings.addEventListener('click', () => {
      state.settings = { ...DEFAULT_SETTINGS };
      syncSoundEngine();
      renderVolumeUI();
      if (state.status === 'idle') {
        state.remainingMs = state.settings.durationSec * 1000;
      }
      renderInputAreaMeta();
      saveState();
      renderAll();
      openSettingsModal(false);
      showToast('기본 설정(1명 · 5분 · 기본 알림 멜로디)으로 복원되었습니다.');
    });

    el.btnSaveSettings.addEventListener('click', applySettingsFromModal);

    // Edit group modal
    el.btnCloseEditModal.addEventListener('click', closeEditGroupModal);
    el.btnCancelEdit.addEventListener('click', closeEditGroupModal);
    el.btnSaveEdit.addEventListener('click', saveEditedGroup);
    el.editGroupModal.addEventListener('click', (e) => {
      if (e.target === el.editGroupModal) closeEditGroupModal();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      const tag = document.activeElement ? document.activeElement.tagName : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (el.settingsModal.classList.contains('open') || el.editGroupModal.classList.contains('open')) {
        if (e.key === 'Escape') {
          closeSettingsModal();
          closeEditGroupModal();
        }
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (!el.btnMainAction.disabled) {
          handleMainAction();
        }
      }
    });

    // Refresh voice dropdown automatically when browser finishes loading TTS voices
    window.soundEngine.onVoicesChanged((voices) => {
      if (el.settingsModal.classList.contains('open')) {
        populateVoiceSelect(voices);
      }
    });
  }

  function init() {
    loadState();
    if (state.settings.volume > 0) lastNonZeroVolume = state.settings.volume;
    syncSoundEngine();
    renderVolumeUI();
    bindEvents();
    renderAll();
  }

  init();
})();
