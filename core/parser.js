/**
 * XXMI 토글 & 메쉬 매니저 - INI 파서 및 조건문 생성 엔진 (Core 모듈)
 * 3DMigoto/XXMI 특화: 다중 drawindexed 분할 섹션, if-endif 제어 블록, 주석 및 헤더 무손실 보존
 */
import {
  isContentLine,
  isAuxiliaryPipelineSection,
  toElement,
  findConstantsCommentLineIndex,
  findSectionEndIndex,
  removeEmptySection,
  detectLineEnding,
  matchSectionHeader,
} from './utils.js';
import { ensureActivePipeline, removeActivePipeline } from './active_pipeline.js';
import * as ttl from './ttl.js';

export { toElement, ensureActivePipeline, removeActivePipeline, ttl, removeEmptySection };

/**
 * INI 텍스트에서 토글 섹션([Key...]), [Constants] 변수, 메쉬 오버라이드 섹션을 파싱합니다.
 */
export function parseIniDocument(iniText) {
  if (!iniText || typeof iniText !== 'string') {
    return { toggles: [], constants: {}, constantVars: [], meshSections: [] };
  }

  const lines = iniText.split(/\r?\n/);
  const toggles = [];
  const constants = {};
  const constantVars = [];
  const meshSections = [];

  let currentSection = null;
  let currentComments = [];
  let currentLines = [];
  let currentProps = {};

  // 1단계: 전체 라인을 스캔하며 모든 drawindexed / handling = skip / TTL 구문과 그 직전 주석, 조건문 컨텍스트 수집
  const allSectionNames = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const secMatch = trimmed.match(/^\[\s*([^\]]+)\s*\](?:\s*[;#].*)?$/);
    if (secMatch) {
      allSectionNames.push(secMatch[1].trim());
    }
  }

  const allDrawCalls = [];
  let scanSection = null;
  let scanCondition = null; // 현재 if/elif 조건식 (null이면 상시 렌더링)
  let scanPendingComments = [];
  let scanPreIfComments = [];
  let scanMatchFirstIndex = null;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // 섹션 헤더 감지
    const secMatch = trimmed.match(/^\[\s*([^\]]+)\s*\](?:\s*[;#].*)?$/);
    if (secMatch) {
      scanSection = secMatch[1].trim();
      scanCondition = null;
      scanPendingComments = [];
      scanPreIfComments = [];
      scanMatchFirstIndex = null;
      continue;
    }

    // 주석 라인 수집
    if (trimmed.startsWith(';') || trimmed.startsWith('#')) {
      const commentText = trimmed.replace(/^[;#]\s?/, '');
      scanPendingComments.push(commentText);
      continue;
    }

    // 조건문 블록 추적
    const ifMatch = trimmed.match(/^if\s+(.*?)(?:\s*[;#].*)?$/i);
    const elseIfMatch = trimmed.match(/^(?:else\s+if|elif)\s+(.*?)(?:\s*[;#].*)?$/i);
    const elseMatch = trimmed.match(/^else(?:\s*[;#].*)?$/i);
    const endifMatch = trimmed.match(/^endif(?:\s*[;#].*)?$/i);
    const mfiMatch = trimmed.match(/^match_first_index\s*=\s*(.*?)(?:\s*[;#].*)?$/i);
    const drawMatch = trimmed.match(/^drawindexed\s*=\s*(.*?)(?:\s*[;#].*)?$/i);
    const skipMatch = trimmed.match(/^handling\s*=\s*skip\b/i);

    if (mfiMatch) {
      scanMatchFirstIndex = mfiMatch[1].trim();
    } else if (ifMatch) {
      scanCondition = ifMatch[1].trim();
      if (scanPendingComments.length > 0) {
        scanPreIfComments = [...scanPendingComments];
      }
      scanPendingComments = [];
    } else if (elseIfMatch) {
      scanCondition = elseIfMatch[1].trim();
      scanPendingComments = [];
    } else if (elseMatch) {
      scanCondition = 'else';
      scanPendingComments = [];
    } else if (endifMatch) {
      scanCondition = null;
      scanPendingComments = [];
      scanPreIfComments = [];
    } else if (drawMatch) {
      // drawindexed 발견!
      const rawDrawVal = drawMatch[1] ? drawMatch[1].trim() : 'auto';
      const drawVal = rawDrawVal || 'auto';

      let commentList = scanPendingComments.length > 0 ? scanPendingComments : scanPreIfComments;
      let commentText = commentList.join('\n').trim();

      let callName = '';
      if (commentList.length > 0) {
        callName = commentList[commentList.length - 1].trim();
      } else if (scanMatchFirstIndex !== null) {
        callName = `파트 (Index: ${scanMatchFirstIndex})`;
      } else {
        callName = `drawindexed = ${drawVal}`;
      }

      allDrawCalls.push({
        id: `draw_${allDrawCalls.length}_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        sectionName: scanSection || 'Global',
        name: callName,
        comment: commentText,
        value: drawVal,
        isSkip: false,
        matchFirstIndex: scanMatchFirstIndex,
        condition: scanCondition,
        _originalCondition: scanCondition,
        _dirty: false,
        lineIndex: i,
      });

      scanPendingComments = [];
      scanPreIfComments = [];
      scanMatchFirstIndex = null;
    } else if (skipMatch) {
      let commentList = scanPendingComments.length > 0 ? scanPendingComments : scanPreIfComments;
      let commentText = commentList.join('\n').trim();

      let callName = '';
      if (commentList.length > 0) {
        callName = commentList[commentList.length - 1].trim();
      } else if (scanMatchFirstIndex !== null) {
        callName = `스킵 파트 (Index: ${scanMatchFirstIndex})`;
      } else {
        callName = '메쉬 지우기 (스킵)';
      }

      allDrawCalls.push({
        id: `draw_${allDrawCalls.length}_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        sectionName: scanSection || 'Global',
        name: callName,
        comment: commentText,
        value: 'handling = skip',
        isSkip: true,
        matchFirstIndex: scanMatchFirstIndex,
        condition: scanCondition,
        _originalCondition: scanCondition,
        _dirty: false,
        lineIndex: i,
      });

      scanPendingComments = [];
      scanPreIfComments = [];
      scanMatchFirstIndex = null;
    } else if (ttl.isTtlRunCommand(trimmed)) {
      // ZZMI TTL 드로우 구문 발견! (run = CommandList\TTL\Draw)
      const ttlCall = ttl.extractTtlBlock(lines, i, scanSection || 'Global', scanCondition);
      ttlCall._originalCondition = ttlCall.condition || null;
      ttlCall._dirty = false;
      allDrawCalls.push(ttlCall);

      scanPendingComments = [];
      scanPreIfComments = [];
      scanMatchFirstIndex = null;
    } else {
      if (!scanCondition && trimmed.includes('=') && !ttl.isTtlProperty(trimmed)) {
        scanPendingComments = [];
        scanPreIfComments = [];
      }
    }
  }

  // 2단계: 섹션별 상세 파싱 및 drawCalls를 소속 섹션별로 그룹화
  const drawCallsBySection = new Map();
  for (const call of allDrawCalls) {
    const key = call.sectionName.toLowerCase();
    if (!drawCallsBySection.has(key)) {
      drawCallsBySection.set(key, []);
    }
    drawCallsBySection.get(key).push(call);
  }

  function flushCurrentSection() {
    if (!currentSection) return;

    const lowerName = currentSection.toLowerCase();

    if (lowerName === 'constants') {
      for (const line of currentLines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) continue;
        const match = trimmed.match(/^(?:(global(?:\s+persist)?)\s+)?(\$[\w\\]+)\s*=\s*(.*?)(?:\s*[;#].*)?$/i);
        if (match) {
          const scope = match[1] ? match[1].toLowerCase() : '';
          const isPersist = scope.includes('persist');
          const varName = match[2];
          const defaultVal = match[3] !== undefined ? match[3].trim() : '0';
          constants[varName] = defaultVal;
          constantVars.push({
            id: `var_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
            name: varName,
            defaultValue: defaultVal,
            isPersist: isPersist,
            states: ['0', '1'],
            _originalName: varName,
            _originalDefaultValue: defaultVal,
            _originalIsPersist: isPersist,
            _isNew: false,
            _dirty: false,
          });
        }
      }
      for (const [k, v] of Object.entries(currentProps)) {
        if (k.startsWith('$') && !constantVars.some(cv => cv.name.toLowerCase() === k.toLowerCase())) {
          constants[k] = v;
          constantVars.push({
            id: `var_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
            name: k,
            defaultValue: v,
            isPersist: true,
            states: ['0', '1'],
            _originalName: k,
            _originalDefaultValue: v,
            _originalIsPersist: true,
            _isNew: false,
            _dirty: false,
          });
        }
      }
    } else if (lowerName.startsWith('key')) {
      const keyVal = currentProps['key'] || '';
      const typeVal = currentProps['type'] || 'cycle';
      const conditionVal = currentProps['condition'] || '';

      let varName = '';
      let states = [0, 1];
      const extraProps = {};

      for (const [propKey, propVal] of Object.entries(currentProps)) {
        if (propKey.startsWith('$')) {
          varName = propKey;
          const parsedStates = propVal.split(',').map(s => s.trim()).filter(Boolean);
          if (parsedStates.length > 0) {
            states = parsedStates;
          }
        } else if (!['key', 'type', 'condition'].includes(propKey.toLowerCase())) {
          extraProps[propKey] = propVal;
        }
      }

      toggles.push({
        id: `toggle_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        sectionName: currentSection,
        comment: currentComments.join('\n').trim(),
        key: keyVal,
        type: typeVal,
        condition: conditionVal,
        variableName: varName,
        states: states,
        extraProps: extraProps,
        _originalSectionName: currentSection,
        _originalVariableName: varName,
        _isNew: false,
        _dirty: false,
      });
    } else {
      let sectionDraws = drawCallsBySection.get(lowerName) || [];

      // 보조 파이프라인 섹션(Blend, Texcoord, Position, LimitRaise 등)은 토글 메쉬 대상에서 완전히 제외
      if (isAuxiliaryPipelineSection(currentSection, currentProps)) {
        currentSection = null;
        currentComments = [];
        currentProps = {};
        currentLines = [];
        return;
      }

      // 대상 섹션 판별:
      // 1. 메쉬 드로우 섹션 (Type 1): drawindexed = 구문이 존재하는 섹션 (대개 ib = 구문 동반)
      const hasDrawIndexed = sectionDraws.some(d => d.value !== 'handling = skip');

      // 2. 해시 스킵 섹션 (Type 2): hash = 구문이 있고, ib = 가 없으며, 실제로 handling = skip 구문이 명시된 섹션
      const hasHash = Boolean(currentProps['hash']);
      const hasNoIB = !currentProps['ib'];
      const hasExplicitSkip = sectionDraws.some(d => d.value === 'handling = skip') || currentProps['handling'] === 'skip';

      // 모드 적용전 베이스 스킵인지 판별 (대체용 ...IB, ...VB 섹션이 존재하는 경우)
      let isPreModSkip = false;
      if (!hasDrawIndexed && hasHash && hasExplicitSkip) {
        const hasCondition = sectionDraws.some(d => d.condition && d.condition.trim());
        if (!hasCondition) {
          const hasReplacement = allSectionNames.some(otherName => {
            const oLower = otherName.toLowerCase();
            if (oLower === lowerName) return false;
            return oLower.startsWith(lowerName) && (
              oLower.endsWith('ib') || 
              oLower.endsWith('vb') || 
              oLower.endsWith('draw') || 
              oLower.includes('limitraise')
            );
          });
          if (hasReplacement) isPreModSkip = true;
        }
      }

      if (hasDrawIndexed) {
        // 메쉬 드로우 섹션: 섹션 헤더에 적힌 무조건적 handling = skip은 헤더 속성으로 보존하고 drawCalls에서 제외
        const actualDrawCalls = sectionDraws.filter(d => d.value !== 'handling = skip');
        actualDrawCalls.forEach((d, idx) => { d._sectionOrdinal = idx; });
        if (actualDrawCalls.length > 0) {
          meshSections.push({
            id: `mesh_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
            sectionName: currentSection,
            comment: currentComments.join('\n').trim(),
            props: { ...currentProps },
            rawLines: [...currentLines],
            drawCalls: actualDrawCalls,
            isSkipSection: false,
          });
        }
      } else if (hasHash && hasNoIB && hasExplicitSkip && !isPreModSkip) {
        // 해시 스킵 섹션 (예: [TextureOverrideAcc], [TextureOverrideGlass])
        let skipCalls = sectionDraws.filter(d => d.value === 'handling = skip');
        const dispName = currentSection.replace(/^TextureOverride/i, '') || currentSection;
        if (skipCalls.length === 0) {
          skipCalls = [{
            id: `draw_skip_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
            sectionName: currentSection,
            name: `${dispName} (스킵)`,
            comment: currentComments.join('\n').trim(),
            value: 'handling = skip',
            isSkip: true,
            condition: null,
            _originalCondition: null,
            _dirty: false,
            _sectionOrdinal: 0,
          }];
        } else {
          skipCalls.forEach((sc, idx) => {
            sc._sectionOrdinal = idx;
            if (!sc.comment && (!sc.name || sc.name.startsWith('drawindexed') || sc.name === '메쉬 지우기 (스킵)')) {
              sc.name = `${dispName} (스킵)`;
            }
          });
        }

        meshSections.push({
          id: `mesh_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          sectionName: currentSection,
          comment: currentComments.join('\n').trim(),
          props: { ...currentProps },
          rawLines: [...currentLines],
          drawCalls: skipCalls,
          isSkipSection: true,
        });
      }
    }

    currentSection = null;
    currentComments = [];
    currentProps = {};
    currentLines = [];
  }

  let lineCommentBuffer = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) continue;

    if (trimmed.startsWith(';') || trimmed.startsWith('#')) {
      const cleanComment = trimmed.replace(/^[;#]\s?/, '');
      if (currentSection) {
        currentLines.push(raw);
      } else {
        lineCommentBuffer.push(cleanComment);
      }
      continue;
    }

    const secMatch = trimmed.match(/^\[\s*([^\]]+)\s*\](?:\s*[;#].*)?$/);
    if (secMatch) {
      flushCurrentSection();
      currentSection = secMatch[1].trim();
      currentComments = [...lineCommentBuffer];
      lineCommentBuffer = [];
      currentProps = {};
      currentLines = [raw];
      continue;
    }

    if (currentSection) {
      currentLines.push(raw);

      const eqIdx = trimmed.indexOf('=');
      if (eqIdx !== -1) {
        const propKey = trimmed.substring(0, eqIdx).trim();
        let propVal = trimmed.substring(eqIdx + 1).trim();

        // 후미 주석 제거
        const commentIdx = propVal.search(/\s+[;#]/);
        if (commentIdx !== -1) {
          propVal = propVal.substring(0, commentIdx).trim();
        }

        if (propKey) {
          currentProps[propKey] = propVal;
        }
      }
    }
  }

  flushCurrentSection();

  // toggles에 등록된 변수들의 states를 constantVars에 반영
  for (const t of toggles) {
    if (t.variableName) {
      const cv = constantVars.find(v => v.name.toLowerCase() === t.variableName.toLowerCase());
      if (cv && Array.isArray(t.states) && t.states.length > 0) {
        cv.states = [...t.states];
      }
    }
  }

  meshSections.sort((a, b) => (b.drawCalls ? b.drawCalls.length : 0) - (a.drawCalls ? a.drawCalls.length : 0));

  return { toggles, constants, constantVars, meshSections, allDrawCalls };
}

/**
 * 단일 토글 객체를 3DMigoto INI 섹션 코드로 변환합니다.
 */
export function buildToggleSnippet(toggle) {
  const lines = [];

  if (toggle.comment) {
    toggle.comment.split('\n').forEach(c => lines.push(`; ${c}`));
  }

  lines.push(`[${toggle.sectionName || 'KeyToggle'}]`);
  lines.push(`condition = ${toggle.condition || '$active == 1'}`);
  if (toggle.key) {
    lines.push(`key = ${toggle.key}`);
  }
  if (toggle.type) {
    lines.push(`type = ${toggle.type}`);
  }
  if (toggle.isCustomVar && toggle.customVarLine !== undefined) {
    if (toggle.customVarLine.trim()) {
      lines.push(toggle.customVarLine.trim());
    }
  } else if (toggle.variableName) {
    const statesStr = Array.isArray(toggle.states) ? toggle.states.join(', ') : toggle.states;
    lines.push(`${toggle.variableName} = ${statesStr}`);
  }
  if (toggle.extraProps && typeof toggle.extraProps === 'object') {
    for (const [k, v] of Object.entries(toggle.extraProps)) {
      lines.push(`${k} = ${v}`);
    }
  }

  return lines.join('\n');
}

/**
 * 인라인 주석(예: " ; comment" 또는 " # comment")을 분리하여 반환합니다.
 */
function extractTrailingComment(line) {
  const idx = line.search(/\s+[;#]/);
  return idx !== -1 ? line.slice(idx) : '';
}

/**
 * 한 단계 들여쓰기(\t 또는 최대 4칸 스페이스)를 제거합니다.
 */
function unindentOneLevel(line, minIndent = '') {
  if (!line.trim()) return line;
  if (line.startsWith(minIndent + '\t')) {
    return minIndent + line.slice(minIndent.length + 1);
  }
  const rest = line.startsWith(minIndent) ? line.slice(minIndent.length) : line;
  const unindented = rest.replace(/^(?:\t| {1,4})/, '');
  return (line.startsWith(minIndent) ? minIndent : '') + unindented;
}

/**
 * 메쉬 섹션 내의 개별 drawindexed / TTL / handling = skip 호출에 대해
 * 실제로 조건이 변경된 항목만 핀포인트로 if-endif 블록을 주입/수정/해제합니다.
 * 변경되지 않은 항목, 주석, 일반 코드, 다음 섹션 헤더 주석은 100% 원형 보존합니다.
 */
export function injectDrawIndexedConditions(fullText, sectionName, drawCalls) {
  if (!fullText || typeof fullText !== 'string' || !sectionName || !Array.isArray(drawCalls) || drawCalls.length === 0) {
    return fullText;
  }

  const eol = detectLineEnding(fullText);
  const lines = fullText.split(/\r?\n/);
  let targetStartIdx = -1;
  let targetEndIdx = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const secName = matchSectionHeader(lines[i]);
    if (secName !== null) {
      if (secName.toLowerCase() === sectionName.toLowerCase()) {
        targetStartIdx = i;
      } else if (targetStartIdx !== -1) {
        targetEndIdx = i;
        break;
      }
    }
  }

  if (targetStartIdx === -1) return fullText;

  const hasOnlySkip = drawCalls.every(d => d.value === 'handling = skip');

  // 1단계: 대상 섹션 내의 모든 if-endif 블록과 실제 drawCall 위치 수집
  const ifBlocks = [];
  const ifStack = [];
  const foundCalls = [];

  for (let i = targetStartIdx + 1; i < targetEndIdx; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) continue;

    const ifMatch = trimmed.match(/^if\s+(.*?)(?:\s*[;#].*)?$/i);
    const elseIfMatch = trimmed.match(/^(?:else\s+if|elif)\s+(.*?)(?:\s*[;#].*)?$/i);
    const elseMatch = trimmed.match(/^else(?:\s*[;#].*)?$/i);
    const endifMatch = trimmed.match(/^endif(?:\s*[;#].*)?$/i);

    if (ifMatch) {
      const block = {
        ifIdx: i,
        endifIdx: -1,
        cond: ifMatch[1].trim(),
        hasBranch: false,
      };
      ifBlocks.push(block);
      ifStack.push(block);
      continue;
    }
    if (elseIfMatch) {
      if (ifStack.length > 0) {
        ifStack[ifStack.length - 1].hasBranch = true;
        ifStack[ifStack.length - 1].activeCond = elseIfMatch[1].trim();
      }
      continue;
    }
    if (elseMatch) {
      if (ifStack.length > 0) {
        ifStack[ifStack.length - 1].hasBranch = true;
        ifStack[ifStack.length - 1].activeCond = 'else';
      }
      continue;
    }
    if (endifMatch) {
      if (ifStack.length > 0) {
        const closed = ifStack.pop();
        closed.endifIdx = i;
      }
      continue;
    }

    const currentBlock = ifStack.length > 0 ? ifStack[ifStack.length - 1] : null;
    const currentCond = currentBlock
      ? (currentBlock.hasBranch ? (currentBlock.activeCond || currentBlock.cond) : currentBlock.cond)
      : null;

    if (/^drawindexed\s*=/i.test(trimmed)) {
      if (!hasOnlySkip) {
        foundCalls.push({
          type: 'draw',
          stmtStart: i,
          stmtEnd: i,
          currentCond,
          enclosingBlock: currentBlock,
        });
      }
    } else if (/^handling\s*=\s*skip\b/i.test(trimmed)) {
      if (hasOnlySkip) {
        foundCalls.push({
          type: 'skip',
          stmtStart: i,
          stmtEnd: i,
          currentCond,
          enclosingBlock: currentBlock,
        });
      }
    } else if (ttl.isTtlRunCommand(trimmed)) {
      if (!hasOnlySkip) {
        // TTL 속성 줄만 거슬러 올라가며 블록 시작점 탐색 (일반 주석은 바깥에 유지)
        let stmtStart = i;
        let j = i - 1;
        while (j > targetStartIdx) {
          const prevTrimmed = lines[j].trim();
          if (!prevTrimmed) break;
          if (ttl.isTtlProperty(prevTrimmed) || ttl.parseCommentedDrawIndexed(prevTrimmed)) {
            stmtStart = j;
            j--;
            continue;
          }
          break;
        }
        foundCalls.push({
          type: 'ttl',
          stmtStart,
          stmtEnd: i,
          currentCond,
          enclosingBlock: currentBlock,
        });
      }
    }
  }

  // 2단계: 신규 스킵 섹션(아직 handling = skip이 없는 경우) 처리
  if (hasOnlySkip && foundCalls.length === 0) {
    const newSkipCalls = drawCalls.filter(c => c.condition && c.condition.trim());
    if (newSkipCalls.length === 0) return fullText;

    const insertIdx = findSectionEndIndex(lines, targetStartIdx);
    const toInsert = [];
    newSkipCalls.forEach(c => {
      toInsert.push(`if ${c.condition.trim()}`);
      toInsert.push('\thandling = skip');
      toInsert.push('endif');
    });
    lines.splice(insertIdx, 0, ...toInsert);
    return lines.join(eol);
  }

  // 3단계: 실제 조건이 변경된 drawCall만 추려냄
  const edits = [];
  drawCalls.forEach((call, idx) => {
    const ordinal = typeof call._sectionOrdinal === 'number' ? call._sectionOrdinal : idx;
    const found = foundCalls[ordinal];
    if (!found) return;

    const desiredCond = (call.condition && call.condition.trim()) ? call.condition.trim() : null;
    const currentCond = (found.currentCond && found.currentCond.trim()) ? found.currentCond.trim() : null;

    // 조건이 이미 동일하면 절대 건드리지 않음
    if (desiredCond === currentCond) {
      // 단, 스킵 섹션에서 사용자가 명시적으로 조건을 초기화/해제하여
      // 무조건 handling = skip을 제거하고자 한 경우에만 예외 처리
      if (!(found.type === 'skip' && desiredCond === null && call._dirty)) {
        return;
      }
    }

    edits.push({ call, found, desiredCond });
  });

  if (edits.length === 0) {
    return fullText;
  }

  // 4단계: 아래쪽 라인부터 역순으로 핀포인트 수정 (위쪽 라인 인덱스 불변 보장)
  edits.sort((a, b) => b.found.stmtStart - a.found.stmtStart);

  for (const { found, desiredCond } of edits) {
    const { stmtStart, stmtEnd, enclosingBlock, type } = found;

    // 이 drawCall이 단일 단순 if ... endif 블록의 유일한 실행 구문인지 판별
    let isSimpleWrapper = false;
    if (enclosingBlock && !enclosingBlock.hasBranch && enclosingBlock.endifIdx !== -1) {
      let hasOtherContent = false;
      for (let k = enclosingBlock.ifIdx + 1; k < enclosingBlock.endifIdx; k++) {
        if (k >= stmtStart && k <= stmtEnd) continue;
        if (isContentLine(lines[k])) {
          hasOtherContent = true;
          break;
        }
      }
      isSimpleWrapper = !hasOtherContent;
    }

    if (isSimpleWrapper) {
      const ifLine = lines[enclosingBlock.ifIdx];
      const ifIndent = (ifLine.match(/^(\s*)/) || ['', ''])[1];
      const ifComment = extractTrailingComment(ifLine);

      if (desiredCond) {
        // 기존 if 헤더의 조건식만 제자리 교체 (내부 코드/주석/들여쓰기 100% 유지)
        lines[enclosingBlock.ifIdx] = `${ifIndent}if ${desiredCond}${ifComment}`;
      } else if (type === 'skip') {
        // 스킵 섹션에서 조건 해제 시 if / handling = skip / endif만 제거 (내부 주석은 유지)
        const keptComments = [];
        for (let k = enclosingBlock.ifIdx + 1; k < enclosingBlock.endifIdx; k++) {
          if (k >= stmtStart && k <= stmtEnd) continue;
          const t = lines[k].trim();
          if (t.startsWith(';') || t.startsWith('#')) {
            keptComments.push(unindentOneLevel(lines[k], ifIndent));
          }
        }
        lines.splice(enclosingBlock.ifIdx, enclosingBlock.endifIdx - enclosingBlock.ifIdx + 1, ...keptComments);
      } else {
        // 일반 drawindexed / TTL: if, endif 줄만 제거하고 내부 라인 들여쓰기 한 단계 복원
        lines.splice(enclosingBlock.endifIdx, 1);
        for (let k = enclosingBlock.ifIdx + 1; k < enclosingBlock.endifIdx; k++) {
          lines[k] = unindentOneLevel(lines[k], ifIndent);
        }
        lines.splice(enclosingBlock.ifIdx, 1);
      }
    } else {
      if (desiredCond) {
        const baseIndent = (lines[stmtStart].match(/^(\s*)/) || ['', ''])[1];
        const wrapped = [
          `${baseIndent}if ${desiredCond}`,
          ...lines.slice(stmtStart, stmtEnd + 1).map(l => {
            if (!l.trim()) return l;
            return `${baseIndent}\t${l.startsWith(baseIndent) ? l.slice(baseIndent.length) : l.trimStart()}`;
          }),
          `${baseIndent}endif`,
        ];
        lines.splice(stmtStart, stmtEnd - stmtStart + 1, ...wrapped);
      } else if (type === 'skip') {
        lines.splice(stmtStart, stmtEnd - stmtStart + 1);
      }
    }
  }

  return lines.join(eol);
}

/**
 * [Constants] 섹션에 변수 선언이 존재하는지 확인하고 안전하게 삽입합니다.
 * ; Constants ------------------------- 주석이 있으면 해당 주석 아래에 추가합니다.
 */
export function ensureConstantVariable(fullText, varName, defaultVal = 0) {
  if (!varName || !varName.startsWith('$')) return fullText;

  const eol = detectLineEnding(fullText);
  const lines = fullText.split(/\r?\n/);
  let constStart = -1;
  let constEnd = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const secName = matchSectionHeader(lines[i]);
    if (secName !== null) {
      if (secName.toLowerCase() === 'constants') {
        constStart = i;
      } else if (constStart !== -1) {
        constEnd = i;
        break;
      }
    }
  }

  const escapedVar = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const varRegex = new RegExp(`^\\s*(?:global\\s+)?(?:persist\\s+)?${escapedVar}\\s*=`, 'i');

  // 1. [Constants] 섹션이 존재할 때: 이미 선언된 변수인지 검사
  if (constStart !== -1) {
    for (let i = constStart + 1; i < constEnd; i++) {
      if (varRegex.test(lines[i].trim())) {
        return fullText; // 이미 선언되어 있으므로 중복 추가하지 않음
      }
    }

    // 선언이 없는 경우 [Constants] 섹션의 실제 코드 끝에 추가 (다음 섹션 주석 침범 방지)
    const insertIdx = findSectionEndIndex(lines, constStart);
    lines.splice(insertIdx, 0, `global persist ${varName} = ${defaultVal}`);
    return lines.join(eol);
  }

  // 2. [Constants] 섹션이 아예 없을 때: ; Constants ------------------------- 주석 확인
  const commentIdx = findConstantsCommentLineIndex(lines);
  const newConstLines = ['[Constants]', `global persist ${varName} = ${defaultVal}`];

  if (commentIdx !== -1) {
    let insertIdx = commentIdx + 1;
    while (insertIdx < lines.length && /^\s*;\s*[-=~#*]{3,}\s*$/.test(lines[insertIdx])) {
      insertIdx++;
    }
    if (insertIdx < lines.length && lines[insertIdx].trim() === '') {
      insertIdx++;
    } else {
      newConstLines.unshift('');
    }
    newConstLines.push('');
    lines.splice(insertIdx, 0, ...newConstLines);
    return lines.join(eol);
  }

  return `[Constants]${eol}global persist ${varName} = ${defaultVal}${eol}${eol}` + fullText;
}

/**
 * [Constants] 섹션에 변수를 추가하거나 기존 변수 선언(값/persist 여부/이름)을 갱신합니다.
 * 기존 라인 수정 시 들여쓰기와 후미 인라인 주석을 보존합니다.
 */
export function upsertConstantVariable(fullText, varName, defaultVal = 0, isPersist = true, oldVarName = null) {
  if (!varName || !varName.startsWith('$')) return fullText;

  const eol = detectLineEnding(fullText);
  const lines = fullText.split(/\r?\n/);
  let constStart = -1;
  let constEnd = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const secName = matchSectionHeader(lines[i]);
    if (secName !== null) {
      if (secName.toLowerCase() === 'constants') {
        constStart = i;
      } else if (constStart !== -1) {
        constEnd = i;
        break;
      }
    }
  }

  const prefix = isPersist ? 'global persist' : 'global';
  const targetLine = `${prefix} ${varName} = ${defaultVal}`;

  if (constStart === -1) {
    // [Constants] 섹션이 없을 때: ; Constants 주석 아래에 추가
    const commentIdx = findConstantsCommentLineIndex(lines);
    const newConstLines = ['[Constants]', targetLine];

    if (commentIdx !== -1) {
      let insertIdx = commentIdx + 1;
      while (insertIdx < lines.length && /^\s*;\s*[-=~#*]{3,}\s*$/.test(lines[insertIdx])) {
        insertIdx++;
      }
      if (insertIdx < lines.length && lines[insertIdx].trim() === '') {
        insertIdx++;
      } else {
        newConstLines.unshift('');
      }
      newConstLines.push('');
      lines.splice(insertIdx, 0, ...newConstLines);
      return lines.join(eol);
    }

    return `[Constants]${eol}${targetLine}${eol}${eol}` + fullText;
  }

  const searchName = (oldVarName && oldVarName.startsWith('$') && oldVarName.toLowerCase() !== varName.toLowerCase())
    ? oldVarName
    : varName;
  const escapedSearch = searchName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const searchRegex = new RegExp(`^\\s*(?:global\\s+)?(?:persist\\s+)?${escapedSearch}\\s*=`, 'i');
  const escapedVar = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exactRegex = new RegExp(`^\\s*(?:global\\s+)?(?:persist\\s+)?${escapedVar}\\s*=`, 'i');

  let foundLineIdx = -1;
  for (let i = constStart + 1; i < constEnd; i++) {
    const trimmed = lines[i].trim();
    if (searchRegex.test(trimmed) || exactRegex.test(trimmed)) {
      foundLineIdx = i;
      break;
    }
  }

  if (foundLineIdx !== -1) {
    const origLine = lines[foundLineIdx];
    const indent = (origLine.match(/^(\s*)/) || ['', ''])[1];
    const inlineComment = extractTrailingComment(origLine);
    lines[foundLineIdx] = `${indent}${targetLine}${inlineComment}`;
  } else {
    const insertIdx = findSectionEndIndex(lines, constStart);
    lines.splice(insertIdx, 0, targetLine);
  }

  return lines.join(eol);
}

/**
 * [Constants] 섹션에서 특정 변수 선언 라인을 안전하게 제거합니다.
 */
export function removeConstantVariable(fullText, varName) {
  if (!varName) return fullText;
  const eol = detectLineEnding(fullText);
  const lines = fullText.split(/\r?\n/);
  let constStart = -1;
  let constEnd = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const secName = matchSectionHeader(lines[i]);
    if (secName !== null) {
      if (secName.toLowerCase() === 'constants') {
        constStart = i;
      } else if (constStart !== -1) {
        constEnd = i;
        break;
      }
    }
  }

  if (constStart === -1) return fullText;

  const escapedVar = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`^\\s*(?:global\\s+)?(?:persist\\s+)?${escapedVar}\\s*=`, 'i');
  const filtered = [];

  for (let i = 0; i < lines.length; i++) {
    if (i > constStart && i < constEnd && regex.test(lines[i].trim())) {
      continue;
    }
    filtered.push(lines[i]);
  }

  const result = filtered.join(eol);
  return removeEmptySection(result, 'Constants');
}

/**
 * 지정된 섹션에 키-값 쌍들을 업서트(제자리 갱신 또는 추가)합니다.
 * 기존 섹션 수정 시 섹션 내 주석, 인라인 주석, extraProps, 다음 섹션 헤더 주석을 100% 보존합니다.
 */
export function injectSectionProps(fullText, sectionName, props, options = {}) {
  const eol = detectLineEnding(fullText);
  const lines = fullText.split(/\r?\n/);
  let startIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const secName = matchSectionHeader(lines[i]);
    if (secName !== null && secName.toLowerCase() === sectionName.toLowerCase()) {
      startIdx = i;
      break;
    }
  }

  if (startIdx !== -1) {
    // 기존 섹션 헤더 이름 변경 지원 (인라인 주석 보존)
    if (options.newSectionName && options.newSectionName !== sectionName) {
      const headerIndent = (lines[startIdx].match(/^(\s*)/) || ['', ''])[1];
      const headerComment = extractTrailingComment(lines[startIdx]);
      lines[startIdx] = `${headerIndent}[${options.newSectionName}]${headerComment}`;
    }

    let sectionEnd = findSectionEndIndex(lines, startIdx);

    // 제거 대상 키(예: 토글의 타겟 변수가 변경된 경우 이전 변수 키) 삭제
    const removeKeySet = new Set((options.removeKeys || []).map(k => k.toLowerCase()));
    if (removeKeySet.size > 0) {
      for (let i = sectionEnd - 1; i > startIdx; i--) {
        const trimmed = lines[i].trim();
        if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx !== -1) {
          const propKey = trimmed.slice(0, eqIdx).trim().toLowerCase();
          if (removeKeySet.has(propKey)) {
            lines.splice(i, 1);
            sectionEnd--;
          }
        }
      }
    }

    // 기존 프로퍼티 제자리 갱신 (인라인 주석 및 들여쓰기 보존)
    const remainingKeys = new Map();
    for (const [k, v] of Object.entries(props)) {
      remainingKeys.set(k.toLowerCase(), { key: k, val: v });
    }

    for (let i = startIdx + 1; i < sectionEnd; i++) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) continue;

      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;

      const propKey = trimmed.slice(0, eqIdx).trim();
      const lowerKey = propKey.toLowerCase();
      if (remainingKeys.has(lowerKey)) {
        const { key, val } = remainingKeys.get(lowerKey);
        const indent = (raw.match(/^(\s*)/) || ['', ''])[1];
        const inlineComment = extractTrailingComment(raw);
        lines[i] = `${indent}${key} = ${val}${inlineComment}`;
        remainingKeys.delete(lowerKey);
      }
    }

    // 기존 섹션에 없던 새 프로퍼티만 섹션 끝에 추가
    if (remainingKeys.size > 0) {
      const toAppend = [];
      for (const { key, val } of remainingKeys.values()) {
        toAppend.push(`${key} = ${val}`);
      }
      lines.splice(sectionEnd, 0, ...toAppend);
    }

    return lines.join(eol);
  }

  const targetSecName = options.newSectionName || sectionName;
  const newSectionLines = [`[${targetSecName}]`];
  for (const [k, v] of Object.entries(props)) {
    newSectionLines.push(`${k} = ${v}`);
  }

  // 새 섹션 삽입 위치 계산:
  const isKeySection = /^Key/i.test(targetSecName);

  // 1. 기존 [Key...] 섹션들이 이미 있는 경우: 마지막 [Key...] 섹션 바로 뒤에 배치
  let lastKeyEnd = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\[Key/i.test(lines[i].trim())) {
      lastKeyEnd = findSectionEndIndex(lines, i);
    }
  }

  if (lastKeyEnd !== -1 && isKeySection) {
    lines.splice(lastKeyEnd, 0, '', ...newSectionLines);
    return lines.join(eol);
  }

  // 2. [Present] 섹션이 있는 경우: [Present] 섹션 바로 뒤에 배치
  if (isKeySection) {
    let presentStart = -1;
    for (let i = 0; i < lines.length; i++) {
      if (/^\[Presents?\]/i.test(lines[i].trim())) {
        presentStart = i;
        break;
      }
    }
    if (presentStart !== -1) {
      const presentEnd = findSectionEndIndex(lines, presentStart);
      lines.splice(presentEnd, 0, '', ...newSectionLines);
      return lines.join(eol);
    }

    // 3. [Constants] 섹션이 있는 경우: [Constants] 섹션 바로 뒤에 배치
    let constStart = -1;
    for (let i = 0; i < lines.length; i++) {
      if (/^\[Constants\]/i.test(lines[i].trim())) {
        constStart = i;
        break;
      }
    }
    if (constStart !== -1) {
      const constEnd = findSectionEndIndex(lines, constStart);
      lines.splice(constEnd, 0, '', ...newSectionLines);
      return lines.join(eol);
    }

    // 4. '; Constants -------------------------' 주석이 있는 경우: 해당 주석 바로 아래에 배치
    const commentIdx = findConstantsCommentLineIndex(lines);
    if (commentIdx !== -1) {
      let insertIdx = commentIdx + 1;
      while (insertIdx < lines.length && /^\s*;\s*[-=~#*]{3,}\s*$/.test(lines[insertIdx])) {
        insertIdx++;
      }
      if (insertIdx < lines.length && lines[insertIdx].trim() === '') {
        insertIdx++;
      } else {
        newSectionLines.unshift('');
      }
      newSectionLines.push('');
      lines.splice(insertIdx, 0, ...newSectionLines);
      return lines.join(eol);
    }

    // 5. 첫 번째 섹션(예: [TextureOverride...])이 있다면 그 앞에 배치
    let firstSecIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (matchSectionHeader(lines[i]) !== null) {
        firstSecIdx = i;
        break;
      }
    }
    if (firstSecIdx !== -1) {
      lines.splice(firstSecIdx, 0, ...newSectionLines, '');
      return lines.join(eol);
    }
  }

  // 6. 그 외 기본 fallback (파일 끝에 추가 — 예: 새 스킵 섹션)
  lines.push('', ...newSectionLines);
  return lines.join(eol);
}

/**
 * 문서에서 특정 섹션을 삭제합니다. (다음 섹션 헤더 앞의 주석은 보존합니다.)
 */
export function removeSectionFromText(fullText, sectionName) {
  const eol = detectLineEnding(fullText);
  const lines = fullText.split(/\r?\n/);
  let startIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const secName = matchSectionHeader(lines[i]);
    if (secName !== null && secName.toLowerCase() === sectionName.toLowerCase()) {
      startIdx = i;
      break;
    }
  }

  if (startIdx !== -1) {
    let deleteEndIdx = findSectionEndIndex(lines, startIdx);
    // 섹션 뒤에 붙은 빈 줄 1개만 함께 정리 (다음 섹션 주석은 보존)
    if (deleteEndIdx < lines.length && !lines[deleteEndIdx].trim()) {
      deleteEndIdx++;
    }
    lines.splice(startIdx, deleteEndIdx - startIdx);
  }
  return lines.join(eol);
}
