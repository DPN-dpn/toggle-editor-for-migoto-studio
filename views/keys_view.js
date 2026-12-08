/**
 * views/keys_view.js
 * [키 설정] 탭 뷰 - [Key...] 섹션 목록, 단축키 바인딩 및 순환 변수/상태값 관리
 */
import { toElement, getSectionDisplayName, getFullSectionName } from '../core/utils.js';
import { buildToggleSnippet } from '../core/parser.js';

export function createKeysView({ context, state, actions }) {
  const keysSplit = context.ui.createSplitView({
    direction: 'horizontal',
    initialSize: 320,
    minFirstSize: 220,
    minSecondSize: 300,
    resizable: true,
    storageKey: 'xxmi_toggle_mgr_split_keys',
  });

  if (keysSplit.container) {
    keysSplit.container.style.cssText += '; flex: 1 1 0; min-height: 0; height: 100%; width: 100%; overflow: hidden;';
  }

  const keysLeft = keysSplit.firstPane;
  const keysRight = keysSplit.secondPane;
  keysLeft.style.cssText += '; display: flex; flex-direction: column; overflow: hidden; min-height: 0; height: 100%; padding-right: 6px; box-sizing: border-box;';
  keysRight.style.cssText += '; display: flex; flex-direction: column; overflow: hidden; min-height: 0; height: 100%; padding-left: 6px; box-sizing: border-box;';

  let keysSearchQuery = '';

  function getAvailableVariables() {
    const vars = new Set();
    if (Array.isArray(state.constantVars)) {
      state.constantVars.forEach(v => {
        if (v.name) vars.add(v.name);
      });
    }
    if (Array.isArray(state.toggles)) {
      state.toggles.forEach(t => {
        if (t.variableName) vars.add(t.variableName);
      });
    }
    return Array.from(vars);
  }

  function getVarStatesList(varName) {
    if (!varName) return ['0', '1'];
    const cv = (state.constantVars || []).find(v => v.name.toLowerCase() === varName.toLowerCase());
    if (cv && Array.isArray(cv.states) && cv.states.length > 0) {
      return cv.states;
    }
    const tg = (state.toggles || []).find(t => (t.variableName || '').toLowerCase() === varName.toLowerCase());
    if (tg && Array.isArray(tg.states) && tg.states.length > 0) {
      return tg.states;
    }
    return ['0', '1'];
  }

  const keysSearch = context.ui.createSearchInput({
    placeholder: '토글 키 검색…',
    debounceMs: 150,
    onSearch: (q) => {
      keysSearchQuery = q.toLowerCase();
      updateKeysList();
    },
    onClear: () => {
      keysSearchQuery = '';
      updateKeysList();
    },
  });

  const btnAddToggle = context.ui.createButton({
    text: '+ 새 토글 키 추가',
    variant: 'primary',
    onClick: () => {
      const idx = (state.toggles || []).length + 1;
      const availableVars = getAvailableVariables();
      const nextVar = availableVars[0] || '$outfit';
      const initialStates = getVarStatesList(nextVar).map(String);

      const newToggle = {
        id: `toggle_${Date.now()}`,
        sectionName: `KeyToggleOutfit${idx}`,
        comment: '',
        key: 'no_modifiers VK_UP',
        type: 'cycle',
        variableName: nextVar,
        states: initialStates,
        condition: '$active == 1',
        _isNew: true,
        _dirty: true,
      };
      state.toggles.push(newToggle);
      state.selectedToggleId = newToggle.id;
      context.logger?.info(`새 토글 키 추가: [${newToggle.sectionName}]`);
      updateKeysList();
      updateKeysDetail();
      actions.onKeysChanged?.();
    },
  });

  if (toElement(keysSearch)) keysLeft.append(toElement(keysSearch));
  keysLeft.append(toElement(btnAddToggle));

  const keysListScroll = context.ui.createScrollContainer({ direction: 'vertical' });
  keysLeft.append(keysListScroll.container);

  const keysRightScroll = context.ui.createScrollContainer({ direction: 'vertical' });
  keysRight.append(keysRightScroll.container);

  function updateKeysList() {
    keysListScroll.clear();
    const filtered = (state.toggles || []).filter(t => {
      if (!keysSearchQuery) return true;
      const sName = (t.sectionName || '').toLowerCase();
      const vName = (t.variableName || '').toLowerCase();
      const kVal = (t.key || '').toLowerCase();
      return sName.includes(keysSearchQuery) || vName.includes(keysSearchQuery) || kVal.includes(keysSearchQuery);
    });

    if (filtered.length === 0) {
      const emptyDiv = document.createElement('div');
      emptyDiv.style.cssText = 'color: var(--text-muted, #888); font-size: 12px; padding: 16px; text-align: center;';
      emptyDiv.textContent = (state.toggles || []).length === 0 ? '등록된 토글 키가 없습니다. 키보드 단축키가 필요한 경우 [+ 새 토글 키 추가]를 누르세요.' : '검색 결과가 없습니다.';
      keysListScroll.append(emptyDiv);
      return;
    }

    filtered.forEach(t => {
      const isSelected = t.id === state.selectedToggleId;
      const dispKey = context.ini?.formatDisplayKey
        ? context.ini.formatDisplayKey(t.key || '')
        : (t.key || '미설정');
      const statesCount = Array.isArray(t.states) ? t.states.length : 2;
      const item = context.ui.createListItem({
        title: t.sectionName,
        subtitle: `${t.variableName || '$var'} (${statesCount}단계) | ${dispKey}`,
        badge: t.type || 'cycle',
        selected: isSelected,
        onClick: () => {
          state.selectedToggleId = t.id;
          updateKeysList();
          updateKeysDetail();
        },
      });
      keysListScroll.append(toElement(item));
    });
  }

  function updateKeysDetail() {
    keysRightScroll.clear();
    const curToggle = (state.toggles || []).find(t => t.id === state.selectedToggleId) || (state.toggles || [])[0];
    if (!curToggle) {
      const notice = document.createElement('div');
      notice.style.cssText = 'color: var(--text-muted, #888); text-align: center; margin-top: 50px;';
      notice.textContent = '좌측에서 토글 키를 선택하거나 [+ 새 토글 키 추가]를 클릭하세요.';
      keysRightScroll.append(notice);
      return;
    }

    const toggle = curToggle;

    const btnDelete = context.ui.createButton({
      text: '토글 키 삭제',
      variant: 'danger',
      onClick: async () => {
        const ok = await context.ui.confirm({
          title: '토글 키 삭제',
          message: `정말 '[${toggle.sectionName}]' 토글 키를 매니저에서 삭제하시겠습니까?\n(상단 [적용]을 누르면 INI 파일에 최종 반영됩니다)`,
          confirmText: '삭제',
          cancelText: '취소',
        });
        if (!ok) return;

        if (!toggle._isNew) {
          state.deletedToggleSections = state.deletedToggleSections || new Set();
          state.deletedToggleSections.add(toggle._originalSectionName || toggle.sectionName);
        }

        state.toggles = state.toggles.filter(t => t.id !== toggle.id);
        state.selectedToggleId = state.toggles.length > 0 ? state.toggles[0].id : null;
        updateKeysList();
        updateKeysDetail();
        actions.onKeysChanged?.();
        context.logger?.info(`매니저에서 토글 키 섹션 삭제: [${toggle.sectionName}]`);
        context.ui.showToast(`'[${toggle.sectionName}]' 토글 키가 매니저에서 삭제되었습니다. 상단 [적용]을 눌러 파일에 반영하세요.`, 'info');
      },
    });

    function validateSection(val) {
      const trimmed = (val || '').trim();
      if (!trimmed) {
        inputSection.setError?.('섹션 이름을 입력해야 합니다.');
        return false;
      }
      const full = getFullSectionName(trimmed).toLowerCase();
      const conflict = (state.toggles || []).some(t => t.id !== toggle.id && t.sectionName.toLowerCase() === full);
      if (conflict) {
        inputSection.setError?.('이미 존재하는 섹션 이름입니다.');
        return false;
      }
      inputSection.clearError?.();
      return true;
    }

    const inputSection = context.ui.createInput({
      label: '섹션 이름',
      value: getSectionDisplayName(toggle.sectionName),
      placeholder: 'ToggleDress',
      onInput: (val) => {
        validateSection(val);
        toggle.sectionName = getFullSectionName(val);
        toggle._dirty = true;
        updateKeysList();
        updatePreview();
      },
    });

    const keyInput = context.ui.createKeyInput({
      label: '발동 단축키',
      value: toggle.key || 'no_modifiers VK_UP',
      hideDetect: true,
      showDetect: false,
      hideDetectButton: true,
      description: '[키 도우미] 버튼을 눌러 실시간 키 감지 및 3DMigoto 가상키를 설정할 수 있습니다.',
      onChange: (val) => {
        toggle.key = val;
        toggle._dirty = true;
        updateKeysList();
        updatePreview();
      },
    });

    const keyInputEl = toElement(keyInput);
    if (keyInputEl) {
      // 키 감지는 키 도우미 창에서 동작하므로 인라인 키 감지 버튼 제거
      const buttons = Array.from(keyInputEl.querySelectorAll('button'));
      const detectBtn = buttons.find(b => {
        const text = (b.textContent || '').trim();
        const title = (b.title || '').trim();
        const aria = (b.getAttribute('aria-label') || '').trim();
        const cls = (b.className || '').trim();
        const isHelper = text.includes('도우미') || title.includes('도우미') || aria.includes('도우미') || cls.includes('helper');
        if (isHelper) return false;
        return (
          text.includes('감지') ||
          title.includes('감지') ||
          aria.includes('감지') ||
          cls.includes('detect')
        );
      });
      if (detectBtn) {
        detectBtn.remove();
      }
    }

    const selectType = context.ui.createSelect({
      label: '토글 모드',
      value: toggle.type || 'cycle',
      options: [
        { value: 'cycle', label: '순환 토글 (cycle)' },
        { value: 'hold', label: '누르고 있을 때만 (hold)' },
      ],
      onChange: (val) => {
        toggle.type = val;
        toggle._dirty = true;
        updateKeysList();
        updatePreview();
      },
    });

    const availableVars = getAvailableVariables();
    const varOptions = availableVars.map(v => ({ value: v, label: v }));
    varOptions.push({ value: '__custom__', label: '(직접 입력…)' });

    let isCustomVar = toggle.isCustomVar !== undefined
      ? toggle.isCustomVar
      : (!availableVars.includes(toggle.variableName));

    if (toggle.customVarLine === undefined) {
      toggle.customVarLine = toggle.variableName
        ? `${toggle.variableName} = ${Array.isArray(toggle.states) ? toggle.states.join(', ') : (toggle.states || '0, 1')}`
        : '';
    }

    let selectVarWidget = null;
    let customVarInputEl = null;
    let inputStatesEl = null;

    const inputCustomLine = context.ui.createInput({
      label: '직접 입력 구문',
      value: toggle.customVarLine || (toggle.variableName ? `${toggle.variableName} = ${Array.isArray(toggle.states) ? toggle.states.join(', ') : (toggle.states || '0, 1')}` : ''),
      placeholder: '예: $dress = 0, 1',
      description: '변수명과 순환할 상태값 구문(예: $var = 0, 1)을 직접 작성하세요.',
      onInput: (val) => {
        toggle.customVarLine = val;
        toggle._dirty = true;
        const trimmed = val.trim();
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx !== -1) {
          let vName = trimmed.slice(0, eqIdx).trim();
          if (vName && !vName.startsWith('$')) vName = '$' + vName;
          toggle.variableName = vName;
          const valPart = trimmed.slice(eqIdx + 1).trim();
          const parts = valPart.split(',').map(s => s.trim()).filter(Boolean);
          toggle.states = parts.length > 0 ? parts : ['0', '1'];
        } else {
          let vName = trimmed;
          if (vName && !vName.startsWith('$') && vName !== '') vName = '$' + vName;
          toggle.variableName = vName;
        }
        updateKeysList();
        updatePreview();
        actions.onKeysChanged?.();
      },
    });
    customVarInputEl = toElement(inputCustomLine);
    if (customVarInputEl?.style) {
      customVarInputEl.style.display = isCustomVar ? 'block' : 'none';
    }

    const inputStates = context.ui.createInput({
      label: '상태값',
      value: Array.isArray(toggle.states) ? toggle.states.join(', ') : toggle.states,
      placeholder: '0, 1 또는 0, 1, 2, 3',
      description: '단축키를 누를 때마다 순환할 상태값들을 쉼표로 구분하여 작성하세요.',
      onInput: (val) => {
        const parts = val.split(',').map(s => s.trim()).filter(Boolean);
        toggle.states = parts.length > 0 ? parts : ['0', '1'];
        toggle._dirty = true;
        updateKeysList();
        updatePreview();
        actions.onKeysChanged?.();
      },
    });
    inputStatesEl = toElement(inputStates);
    if (inputStatesEl?.style) {
      inputStatesEl.style.display = isCustomVar ? 'none' : 'block';
    }

    selectVarWidget = context.ui.createSelect({
      label: '타겟 변수',
      value: isCustomVar ? '__custom__' : (toggle.variableName || availableVars[0]),
      options: varOptions,
      description: '[변수 설정] 탭에 등록된 변수를 선택하거나 직접 구문을 작성합니다.',
      onChange: (val) => {
        toggle._dirty = true;
        if (val === '__custom__') {
          isCustomVar = true;
          toggle.isCustomVar = true;
          if (!toggle.customVarLine) {
            toggle.customVarLine = toggle.variableName
              ? `${toggle.variableName} = ${Array.isArray(toggle.states) ? toggle.states.join(', ') : (toggle.states || '0, 1')}`
              : '$var = 0, 1';
          }
          inputCustomLine.setValue?.(toggle.customVarLine);
          if (customVarInputEl) customVarInputEl.style.display = 'block';
          if (inputStatesEl) inputStatesEl.style.display = 'none';
          updateKeysList();
          updatePreview();
          actions.onKeysChanged?.();
        } else {
          isCustomVar = false;
          toggle.isCustomVar = false;
          if (customVarInputEl) customVarInputEl.style.display = 'none';
          if (inputStatesEl) inputStatesEl.style.display = 'block';
          toggle.variableName = val;
          const vStates = getVarStatesList(val);
          toggle.states = vStates.map(String);
          inputStates.setValue?.(toggle.states.join(', '));
          updateKeysList();
          updatePreview();
          actions.onKeysChanged?.();
        }
      },
    });

    let previewBlock = null;
    let fallbackPre = null;

    if (typeof context.ui.createCodeBlock === 'function') {
      previewBlock = context.ui.createCodeBlock({
        code: '',
        language: 'ini',
        copyable: true,
      });
    } else {
      fallbackPre = document.createElement('pre');
      fallbackPre.style.cssText = 'margin: 0; padding: 12px; background: var(--code-bg, #111); color: var(--code-fg, #7ee787); border-radius: 6px; font-family: monospace; font-size: 12px;';
    }

    function updatePreview() {
      const code = buildToggleSnippet(toggle);
      if (previewBlock && typeof previewBlock.setCode === 'function') {
        previewBlock.setCode(code);
      } else if (fallbackPre) {
        fallbackPre.textContent = code;
      }
    }

    const col = context.ui.createColumn({
      gap: 12,
      children: [
        toElement(inputSection),
        toElement(keyInput),
        toElement(selectType),
        toElement(selectVarWidget),
        customVarInputEl,
        inputStatesEl,
      ].filter(Boolean),
    });

    const card = context.ui.createCard({
      title: `[${toggle.sectionName}] 토글 키 설정`,
      subtitle: `단축키: ${toggle.key || '미설정'} | 변수: ${toggle.variableName || '미설정'}`,
      content: col,
      actions: [btnDelete].filter(Boolean),
    });

    const previewCard = context.ui.createCard({
      title: 'INI 섹션 코드 미리보기',
      content: toElement(previewBlock) || fallbackPre,
    });

    keysRightScroll.append(toElement(card) || card, toElement(previewCard) || previewCard);
    updatePreview();
  }

  return {
    container: keysSplit.container,
    updateList: updateKeysList,
    updateDetail: updateKeysDetail,
  };
}
