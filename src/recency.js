/**
 * Ordering — the sidebar's list-shape fixes (shipped as part of dsh-awesome-workspace-ux).
 *
 * 1. Workspace GROUPS follow recent activity.
 *    The shipped sidebar already orders the sessions *inside* each workspace by
 *    "最近更新" (see `orderByRecency` in `@deepseek-ai/dsh-client-ui-workspace`),
 *    but the workspace groups themselves keep the host's committed workspace
 *    order, which is creation/drag order and unrelated to activity. This plugin
 *    changes exactly that: `按工作区` and `按工作区树` now list the workspace
 *    whose newest session is newest at the top.
 *    No UI is replaced, no slot is taken: the sidebar reads its groups through
 *    `useWorkspaces(state => state.items)`, produced by
 *    `ClientWorkspaceModel#getSnapshot`. The renderer's selector calls
 *    `getSnapshot()` through a property access at call time, so shadowing that
 *    method on the live model instance reorders `items` for every grouped view.
 *    It is a pure view transform and never writes order back to the host.
 *
 * 2. Workspace pins. Pinned workspaces float above the rest of the list, in
 *    both `最近更新` and `手动排序`, in the order they were pinned. Dragging one
 *    pinned row's pin handle reorders the pinned half. The host has no API for
 *    workspace pins, so the set is a view-level preference (localStorage)
 *    toggled from the workspace row's context menu.
 *
 * 3. A 「置顶区」 section above the workspaces region.
 *    The sidebar has no slot above its `工作区` header, so this part renders its
 *    own section: one container is inserted before the region header and filled
 *    by a small React root (the pinned sessions, newest first). Pinned sessions
 *    keep their home workspace as well.
 *
 * Behavior:
 * - group order = pinned first (stored pin order), then
 *   max(workspace.updatedAt, newest session.updatedAt of that workspace)
 *   descending; ties keep the previous relative order (no flicker).
 * - `手动排序` mode keeps the host's manual drag order inside the unpinned half.
 * - the snapshot wrapper memoizes on (source snapshot identity, orderBy, pinned
 *   set, and a grouped-activity signature) because
 *   `useSyncExternalStoreWithSelector` throws on a snapshot that changes
 *   identity on every call.
 * - every localStorage read and every signature is memoized on the raw value /
 *   source object, because the sidebar asks for a snapshot several times per
 *   render and the section re-renders on every streamed token.
 */
window.__ModuleLoader__.load({
  id: 'dsh-awesome-workspace-ux',
  factory(require) {
    // The sidebar's view store persists the sort/filter settings under this key
    // (optionally suffixed with an account scope), so read it from localStorage
    // rather than reaching into another plugin's store.
    const VIEW_STORE_PREFIX = 'dsh.workspace.view.v5'

    const SECTION_STYLE_ID = 'dsh-awesome-workspace-ux:section'
    const SECTION_ATTR = 'data-dsh-pinned-section'
    const PINNED_ROW_STYLE_ID = 'dsh-awesome-workspace-ux:pinned-row'

    // --- view settings -------------------------------------------------------

    // One `getItem` per call in the steady state: the key is found once and the
    // parse only happens when the raw string actually changed.
    let viewKey = null
    let viewRaw = null
    let viewValue = {}

    function findViewKey() {
      try {
        const store = window.localStorage
        if (viewKey !== null && store.getItem(viewKey) !== null) return viewKey
        for (let index = 0; index < store.length; index += 1) {
          const key = store.key(index)
          if (key !== null && key.startsWith(VIEW_STORE_PREFIX)) {
            viewKey = key
            return key
          }
        }
      } catch {
        // Storage can be unavailable (privacy modes); fall through to the default.
      }
      return null
    }

    function readView() {
      try {
        const key = findViewKey()
        if (key === null) return {}
        const raw = window.localStorage.getItem(key)
        if (raw === viewRaw) return viewValue
        viewRaw = raw
        const parsed = raw === null ? null : JSON.parse(raw)
        viewValue = parsed !== null && typeof parsed === 'object' ? parsed : {}
      } catch {
        viewRaw = null
        viewValue = {}
      }
      return viewValue
    }

    function orderByFrom(view) {
      const orderBy = view?.orderBy
      return orderBy === 'manual' || orderBy === 'updated' ? orderBy : 'updated'
    }

    function readOrderBy() {
      return orderByFrom(readView())
    }

    // One line of self-diagnosis, persisted so it survives a refresh and can be
    // inspected without a console: what the plugin saw and what it produced.
    const DIAG_KEY = 'dsh-awesome-workspace-ux.diag'
    let diag = {}
    // Set when a workspace pin is toggled, cleared by the next recompute, so the
    // diagnostics can report how long the list took to react.
    let pendingToggleAt = 0
    function flushDiag() {
      try {
        const text = JSON.stringify(diag)
        if (window.localStorage?.getItem(DIAG_KEY) !== text) window.localStorage?.setItem(DIAG_KEY, text)
      } catch {
        // Diagnostics are best effort only.
      }
    }

    // --- workspace pins ------------------------------------------------------

    // Workspace pins are a view-level preference: the host has no API for them
    // (its `workspaces` service only pins *sessions*), so the set lives here.
    // The array order IS the display order of the pinned half.
    const PINNED_WORKSPACES_KEY = 'dsh-awesome-workspace-ux.pinned-workspaces'
    // Keys written by earlier single-purpose packages, read once so a rename
    // never loses what the user already pinned.
    const PINNED_WORKSPACES_LEGACY_KEYS = [
      'dsh-workspace-lens.pinned-workspaces',
      'dsh-sidebar-recency.pinned-workspaces',
    ]
    let pinnedRaw = null
    let pinnedList = []

    function normalizePinned(parsed) {
      const list = []
      if (!Array.isArray(parsed)) return list
      const seen = new Set()
      for (const id of parsed) {
        if (typeof id !== 'string' || id === '' || seen.has(id)) continue
        seen.add(id)
        list.push(id)
      }
      return list
    }

    function readPinnedWorkspaces() {
      try {
        const raw = readPinnedRaw()
        if (raw === pinnedRaw) return pinnedList
        pinnedRaw = raw
        pinnedList = normalizePinned(raw === null ? null : JSON.parse(raw))
      } catch {
        pinnedRaw = null
        pinnedList = []
      }
      return pinnedList
    }

    function writePinnedWorkspaces(list) {
      const normalized = normalizePinned(list)
      // Keep the memo coherent with what was just written: the next read must
      // not have to go back to storage at all.
      pinnedRaw = JSON.stringify(normalized)
      pinnedList = normalized
      try {
        window.localStorage?.setItem(PINNED_WORKSPACES_KEY, pinnedRaw)
      } catch {
        // The in-memory list still applies for this session.
      }
    }

    /** The pinned list, preferring this package's key over a legacy one. */
    function readPinnedRaw() {
      const own = window.localStorage?.getItem(PINNED_WORKSPACES_KEY) ?? null
      if (own !== null) return own
      for (const key of PINNED_WORKSPACES_LEGACY_KEYS) {
        const legacy = window.localStorage?.getItem(key) ?? null
        if (legacy === null) continue
        try {
          window.localStorage?.setItem(PINNED_WORKSPACES_KEY, legacy)
        } catch {
          // Readable but not writable: still show the pins.
        }
        return legacy
      }
      return null
    }

    /** Move `id` to `index` inside a flat list of ids (drag-to-reorder). */
    /** Splice `id` into `list` at `index`, dropping the copy already in it. */
    function insertPinned(list, id, index) {
      const next = normalizePinned(list).filter((entry) => entry !== id)
      const target = Math.max(0, Math.min(index, next.length))
      next.splice(target, 0, id)
      return next
    }

    function movePinned(list, id, index) {
      const next = normalizePinned(list)
      const at = next.indexOf(id)
      if (at < 0) return next
      next.splice(at, 1)
      const target = Math.max(0, Math.min(index, next.length))
      next.splice(target, 0, id)
      return next
    }

    // --- pinned sessions -----------------------------------------------------

    // The 置顶区 keeps the order the user dragged it into. The host only knows
    // *which* sessions are pinned, not in which order the section should show
    // them, so a view-level list holds that order and falls back to recency for
    // anything the user has not moved yet.
    const PINNED_SESSIONS_KEY = 'dsh-awesome-workspace-ux.pinned-sessions'
    const PINNED_SESSIONS_LEGACY_KEYS = ['dsh-workspace-lens.pinned-sessions']
    let sessionsRaw = null
    let sessionsList = []

    function readPinnedSessionOrder() {
      try {
        const raw = window.localStorage?.getItem(PINNED_SESSIONS_KEY) ?? null
        const legacy = raw === null
          ? PINNED_SESSIONS_LEGACY_KEYS.map((key) => window.localStorage?.getItem(key) ?? null)
              .find((value) => value !== null) ?? null
          : null
        const value = raw ?? legacy
        if (value === sessionsRaw) return sessionsList
        sessionsRaw = value
        sessionsList = normalizePinned(value === null ? null : JSON.parse(value))
        if (raw === null && value !== null) {
          try {
            window.localStorage?.setItem(PINNED_SESSIONS_KEY, value)
          } catch {
            // Readable but not writable: the order still applies this session.
          }
        }
      } catch {
        sessionsRaw = null
        sessionsList = []
      }
      return sessionsList
    }

    function writePinnedSessionOrder(list) {
      const normalized = normalizePinned(list)
      sessionsRaw = JSON.stringify(normalized)
      sessionsList = normalized
      try {
        window.localStorage?.setItem(PINNED_SESSIONS_KEY, sessionsRaw)
      } catch {
        // The in-memory order still applies for this session.
      }
    }

    function movePinnedSession(id, index) {
      return movePinned(readPinnedSessionOrder(), id, index)
    }

    // --- ordering ------------------------------------------------------------

    function recencyOf(workspace, byId) {
      let time = Date.parse(workspace.updatedAt ?? '') || 0
      const sessionIds = workspace.sessionIds ?? []
      for (const id of sessionIds) {
        const stamp = byId[id]?.updatedAt ?? 0
        if (stamp > time) time = stamp
      }
      return time
    }


    /** Rows shown before the shelf folds the rest behind a toggle. */
    const SHELF_LIMIT = 5

    function pickShelfLabels() {
      return usesChinese()
        ? {
            expand: '展开',
            collapse: '收起',
            more: (n) => `展开 +${n}`,
            expandShelf: '展开置顶区',
            collapseShelf: '收起置顶区',
          }
        : {
            expand: 'Show all',
            collapse: 'Show less',
            more: (n) => `Show +${n}`,
            expandShelf: 'Expand pinned',
            collapseShelf: 'Collapse pinned',
          }
    }

    /**
     * Whether the shelf is folded away, remembered across reloads: a shelf that
     * unfolds itself on every start would be worse than one that never folds.
     * The default is open, so nothing changes for people who never touch it.
     */
    const SHELF_COLLAPSED_KEY = 'dsh-awesome-workspace-ux.shelf-collapsed'

    function readShelfCollapsed() {
      try {
        if (typeof localStorage === 'undefined') return false
        return localStorage.getItem(SHELF_COLLAPSED_KEY) === '1'
      } catch {
        return false
      }
    }

    function writeShelfCollapsed(collapsed) {
      try {
        if (typeof localStorage === 'undefined') return
        localStorage.setItem(SHELF_COLLAPSED_KEY, collapsed ? '1' : '0')
      } catch {
        // Remembering the fold is a nicety; the section still folds this run.
      }
    }

    /**
     * Signature over exactly the sessions that can move a group — not over every
     * session in the store, which is what the first version scanned. It walks
     * the workspace list it already has and reads each member's stamp, so a
     * `getSnapshot` call costs one pass over ~(workspaces × sessions per
     * workspace) and never touches `Object.keys(byId)`.
     *
     * Deliberately not memoized on object identity: the session store may update
     * a summary in place, and a stale order is worse than a few property reads.
     */
    function groupSignature(byId, items, orderBy, pinned) {
      // Order matters here: dragging a pinned row changes it without changing
      // the set, and the memoized snapshot must not survive that.
      const order = Array.isArray(pinned) ? pinned : [...(pinned ?? [])]
      const key = `${orderBy}|${order.join(',')}`
      const parts = []
      const workspaces = Array.isArray(items) ? items : []
      for (const workspace of workspaces) {
        let newest = Date.parse(workspace.updatedAt ?? '') || 0
        const sessionIds = workspace.sessionIds ?? []
        for (const id of sessionIds) {
          const stamp = byId[id]?.updatedAt ?? 0
          if (stamp > newest) newest = stamp
        }
        parts.push(newest)
      }
      return `${key}|${parts.join(',')}`
    }

    function reorder(snapshot, byId, orderBy, pinnedWorkspaces, recencyEnabled) {
      const items = snapshot.items
      if (!Array.isArray(items) || items.length < 2) return snapshot
      // The pinned list is ordered: dragging a pinned row rewrites it, so the
      // pinned half appears in exactly that order. Anything the user has not
      // dragged keeps the host's own relative order.
      const pinnedList = Array.isArray(pinnedWorkspaces) ? pinnedWorkspaces : []
      const pinnedIndex = new Map()
      for (let index = 0; index < pinnedList.length; index += 1) {
        if (!pinnedIndex.has(pinnedList[index])) pinnedIndex.set(pinnedList[index], index)
      }
      // `recencyEnabled === false` keeps the host's own group order and only
      // lifts the pinned half — that is the "pins without re-sorting" mode.
      const byRecency = recencyEnabled !== false && orderBy !== 'manual'

      const scored = items.map((workspace, index) => {
        const order = pinnedIndex.get(workspace.workspaceId)
        return {
          workspace,
          index,
          rank: order === undefined ? 1 : 0,
          order: order === undefined ? Number.MAX_SAFE_INTEGER : order,
          time: byRecency ? recencyOf(workspace, byId) : 0,
        }
      })
      scored.sort(
        (left, right) =>
          left.rank - right.rank ||
          left.order - right.order ||
          right.time - left.time ||
          left.index - right.index,
      )

      let changed = false
      for (let index = 0; index < scored.length; index += 1) {
        if (scored[index].workspace !== items[index]) {
          changed = true
          break
        }
      }
      if (!changed) return snapshot
      return { ...snapshot, items: scored.map((entry) => entry.workspace) }
    }

    // --- 置顶区 ---------------------------------------------------------------
    function usesChinese() {
      const language = typeof navigator === 'undefined' ? '' : navigator.language ?? ''
      return language.toLowerCase().startsWith('zh')
    }

    function sectionLabel() {
      return usesChinese() ? '置顶区' : 'Pinned'
    }

    /**
     * Presentation of one session's live status, in the shipped row's priority
     * order: pending interaction, then running, then failed/unread completion.
     * @param status - entry from the client session status table, when known.
     * @param fallbackRunning - summary running flag for hosts without a status table.
     * @returns dot state, accessible label and optional compact trailing label.
     */
    function pinnedStatus(status, fallbackRunning) {
      const chinese = usesChinese()
      const pending = status?.pendingInteraction
      if (pending === 'approval') {
        return { state: 'warning', label: chinese ? '等待审批' : 'Waiting for approval', compact: chinese ? '待审批' : 'Approval' }
      }
      if (pending === 'plan-review') {
        return { state: 'warning', label: chinese ? '等待确认计划' : 'Waiting for plan review', compact: chinese ? '待确认' : 'Plan review' }
      }
      if (pending === 'question') {
        return { state: 'warning', label: chinese ? '等待回答' : 'Waiting for an answer', compact: chinese ? '待回答' : 'Answer' }
      }
      const running = status?.running === undefined ? fallbackRunning === true : status.running === true
      if (running) return { state: 'ongoing', label: chinese ? '运行中' : 'Running' }
      if (status?.completionUnread && status?.completionFailed) {
        return { state: 'error', label: chinese ? '上次运行失败' : 'Last run failed' }
      }
      if (status?.completionUnread) return { state: 'done', label: chinese ? '已完成，有未读更新' : 'Done, unread update' }
      return { state: 'idle', label: chinese ? '空闲' : 'Idle' }
    }

    /**
     * Primary session retained by the main view, walking out of side/subagent
     * origins the same way the shipped workspace browser does.
     * @param list - session list snapshot.
     * @returns the current session id, or undefined before any selection.
     */
    function currentPinnedSessionId(list) {
      let session = Object.values(list?.byId ?? {}).find(row => (row?.retainedBy?.mainView ?? 0) > 0)
      const seen = new Set()
      while (session && (session.origin === 'subagent' || session.origin === 'side')
        && session.parentId && list.byId[session.parentId] && !seen.has(session.id)) {
        seen.add(session.id)
        session = list.byId[session.parentId]
      }
      return session ? session.id : undefined
    }

    /**
     * Pinned sessions, newest activity first. Ids the session list has not seen
     * yet are kept — the host already knows about the pin, so the section must
     * not flicker while that session's summary streams in.
     */
    function pinnedRows(snapshot, byId, order, statusById, currentId) {
      const pinned = snapshot?.pinnedSessionIds
      if (pinned === undefined || pinned === null) return []
      const ids = []
      for (const id of pinned) ids.push(id)
      // Dragged order first, then whatever the user has not moved yet, newest
      // activity first. Ids the session list has not seen stay in the list: the
      // host already knows about the pin, so the section must not flicker while
      // that session's summary streams in.
      const rank = new Map()
      const stored = Array.isArray(order) ? order : []
      for (let index = 0; index < stored.length; index += 1) {
        if (!rank.has(stored[index])) rank.set(stored[index], index)
      }
      ids.sort((left, right) => {
        const leftRank = rank.get(left)
        const rightRank = rank.get(right)
        if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank
        if (leftRank !== undefined) return -1
        if (rightRank !== undefined) return 1
        return (byId?.[right]?.updatedAt ?? 0) - (byId?.[left]?.updatedAt ?? 0)
      })
      return ids.map((id) => {
        const summary = byId?.[id]
        const status = statusById !== null && statusById !== undefined && typeof statusById.get === 'function'
          ? statusById.get(id)
          : undefined
        return {
          id,
          title: summary?.displayTitle ?? summary?.title ?? id,
          updatedAt: summary?.updatedAt ?? 0,
          status: pinnedStatus(status, summary?.running),
          current: currentId !== undefined && id === currentId,
        }
      })
    }

    /** `3 分钟` / `2 小时` / `11 天`, matching the shipped row labels. */
    function relativeTime(stamp, now = Date.now(), chinese = usesChinese()) {
      if (!Number.isFinite(stamp) || stamp <= 0) return ''
      const minutes = Math.floor(Math.max(0, now - stamp) / 60000)
      if (minutes < 1) return chinese ? '刚刚' : 'just now'
      if (minutes < 60) return chinese ? `${minutes} 分钟` : `${minutes}m`
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return chinese ? `${hours} 小时` : `${hours}h`
      const days = Math.floor(hours / 24)
      if (days < 30) return chinese ? `${days} 天` : `${days}d`
      const months = Math.floor(days / 30)
      return chinese ? `${months} 个月` : `${months}mo`
    }

    /**
     * The section sits above the region header, so it borrows the sidebar's own
     * metrics (32px rows, 12px inline padding, the row radius token) instead of
     * inventing a new scale. The head's left edge is measured at runtime and
     * published as `--dsh-pinned-head-pad`, so the 「置顶区」 title lines up with
     * the host's 「工作区」 label whatever padding the shell happens to use.
     */
    function sectionCss() {
      const inline = 'var(--dsh-sidebar-inline-padding, 8px)'
      return [
        // Padding lives on the block, not the container: with no pinned
        // sessions the section renders nothing and must take up no space.
        `[${SECTION_ATTR}]{display:block}`,
        `[${SECTION_ATTR}] .dsh-pinned-block{display:flex;flex-direction:column;` +
          `gap:1px;padding:2px ${inline} 6px}`,
        `[${SECTION_ATTR}] .dsh-pinned-head{display:flex;align-items:center;gap:6px;` +
          `height:24px;margin-left:calc(-1 * ${inline});` +
          `padding:0 var(--dsh-pinned-head-pad, 9px);font-size:12px;font-weight:600;` +
          `color:var(--dsw-alias-label-tertiary);letter-spacing:.02em}`,
        `[${SECTION_ATTR}] .dsh-pinned-title{flex:1 1 auto;min-width:0;overflow:hidden;` +
          `text-overflow:ellipsis;white-space:nowrap}`,
        `[${SECTION_ATTR}] .dsh-pinned-head{cursor:pointer;outline:none;` +
          `border-radius:var(--dsw-radius-xs, 4px)}`,
        `[${SECTION_ATTR}] .dsh-pinned-head:hover{color:var(--dsw-alias-label-secondary)}`,
        `[${SECTION_ATTR}] .dsh-pinned-head:focus-visible{` +
          `background:var(--dsw-alias-interactive-bg-hover)}`,
        // The chevron reports the fold: down when the rows show, turned to the
        // right when they are put away.
        `[${SECTION_ATTR}] .dsh-pinned-chevron{flex:none;display:inline-flex;` +
          `align-items:center;justify-content:center;width:14px;height:14px;` +
          `color:currentColor;transition:transform .16s ease}`,
        `[${SECTION_ATTR}] .dsh-pinned-chevron svg{display:block}`,
        `[${SECTION_ATTR}] .dsh-pinned-head[data-collapsed="true"] .dsh-pinned-chevron{` +
          `transform:rotate(-90deg)}`,
        `[${SECTION_ATTR}] .dsh-pinned-more{flex:none;height:20px;margin-inline-start:auto;` +
          `padding:0 6px;border:none;outline:none;background:0 0;cursor:pointer;` +
          `border-radius:var(--dsw-radius-xs, 4px);font-size:11px;font-weight:600;` +
          `color:var(--dsw-alias-label-tertiary);display:inline-flex;align-items:center}`,
        `[${SECTION_ATTR}] .dsh-pinned-more:hover{` +
          `color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}`,
        `[${SECTION_ATTR}] .dsh-pinned-row{display:flex;align-items:center;gap:8px;` +
          `height:32px;padding:0 9px;border-radius:var(--dsw-radius-md,12px);` +
          `color:var(--dsw-alias-label-primary);font-size:13px;cursor:pointer;outline:none}`,
        `[${SECTION_ATTR}] .dsh-pinned-row:hover,` +
          `[${SECTION_ATTR}] .dsh-pinned-row:focus-visible{` +
          `background:var(--dsw-alias-interactive-bg-hover)}`,
        `[${SECTION_ATTR}] .dsh-pinned-row-title{flex:1;min-width:0;overflow:hidden;` +
          `text-overflow:ellipsis;white-space:nowrap}`,
        `[${SECTION_ATTR}] .dsh-pinned-row-time{flex:none;font-size:12px;` +
          `color:var(--dsw-alias-label-tertiary)}`,
        `[${SECTION_ATTR}] .dsh-pinned-row-actions{flex:none;display:flex;` +
          `align-items:center;gap:2px;margin-right:-2px}`,
        `[${SECTION_ATTR}] .dsh-pinned-row-action{flex:none;width:22px;height:22px;` +
          `display:flex;align-items:center;justify-content:center;padding:0;` +
          `border:none;border-radius:var(--dsw-radius-xs,4px);background:transparent;` +
          `color:var(--dsw-alias-label-tertiary);font-size:11px;cursor:pointer}`,
        `[${SECTION_ATTR}] .dsh-pinned-row-action:hover{` +
          `color:var(--dsw-alias-label-primary)}`,
        // Both rules around the section use the same hairline; the top one sits
        // flush above the label so the section reads as its own block.
        `[${SECTION_ATTR}] .dsh-pinned-divider{height:1px;margin:2px 9px;` +
          `background:var(--dsw-alias-border-subtle, rgba(0, 0, 0, 0.08))}`,
        // Folded, the head already sits under the separator above it; a second
        // rule below an empty block would just double the line.
        `[${SECTION_ATTR}] .dsh-pinned-block-folded > .dsh-pinned-divider:last-child{display:none}`,
        // Dragging a row: the source fades so the drop line reads as the only
        // place the row can land, the same affordance a dragged session gives.
        `[data-dsh-drag-source]{opacity:.55;transition:opacity .12s}`,
        // Flash the workspace row a pinned row jumped to, so the jump has
        // somewhere to land visually.
        `[data-dsh-pin-reveal]{background:var(--dsw-alias-interactive-bg-hover);` +
          `transition:background .3s ease}`,
        // Maid-atelier skin: give the shelf the same serif/gold language as the
        // skin's own workspace header and the same navy/cream row palette as its
        // session rows. Inert unless the skin marks the body.
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-head{color:#d9bd83;` +
          `font-family:var(--maid-workspace-font, Georgia, 'Times New Roman', serif);` +
          `letter-spacing:.025em;text-shadow:0 1px 2px rgba(2, 7, 24, .62)}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-head:hover{color:#f1dfb8}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-title{font-size:15px;font-weight:500}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-divider{` +
          `background:linear-gradient(90deg, transparent, rgba(225, 191, 124, .42) 12%, rgba(225, 191, 124, .42) 88%, transparent)}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row{` +
          `color:#eef2fb;text-shadow:0 1px 2px rgba(2, 8, 28, .5)}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row:hover,` +
          `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row:focus-visible{` +
          `background:rgba(97, 122, 183, .14)}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row-title{font-size:13px;font-weight:400}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row-time{color:#c8b891}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row-action{color:#d9bd83}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row-action:hover{color:#fff1ce}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-more{color:#d9bd83}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-more:hover{` +
          `color:#fff1ce;background:rgba(97, 122, 183, .14)}`,
        // Session status indicator on shelf rows, mirroring the shipped session
        // rows: ongoing (running), warning (waiting for you), done (unread
        // completion) and error (failed unread completion).
        `[${SECTION_ATTR}] .dsh-pinned-status{flex:none;display:inline-flex;align-items:center;` +
          `justify-content:center;width:14px;height:14px}`,
        `[${SECTION_ATTR}] .dsh-pinned-status-fallback{display:inline-block;width:8px;height:8px;` +
          `border-radius:50%;background:var(--dsw-alias-label-tertiary, rgba(0,0,0,.45))}`,
        `[${SECTION_ATTR}] .dsh-pinned-status-fallback[data-state='ongoing']{background:var(--dsw-alias-brand-primary, #4d6bfe)}`,
        `[${SECTION_ATTR}] .dsh-pinned-status-fallback[data-state='warning']{background:#f0a020}`,
        `[${SECTION_ATTR}] .dsh-pinned-status-fallback[data-state='done']{background:#22c55e}`,
        `[${SECTION_ATTR}] .dsh-pinned-status-fallback[data-state='error']{background:#ef4444}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-status{justify-content:flex-start}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-status [data-state='ongoing'],` +
          `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-status-fallback[data-state='ongoing']{` +
          `width:12px !important;height:12px !important;color:#e2bd6e;border-radius:50%;corner-shape:round;` +
          `background:radial-gradient(circle at 44% 40%, rgba(255, 255, 255, 0.96) 0 0.55px, transparent 0.7px),` +
          `radial-gradient(circle, #a9bce8 0 1.15px, #5e79b9 1.3px 2px, #1a356f 2.15px 3px, transparent 3.15px);` +
          `filter:drop-shadow(0 0 2px rgba(231, 199, 128, 0.62))}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-status-fallback[data-state='done']{background:#8fdcb0;box-shadow:0 0 3px rgba(143, 220, 176, .55)}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-status-fallback[data-state='warning']{background:#f2c14e;box-shadow:0 0 3px rgba(242, 193, 78, .6)}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-status-fallback[data-state='error']{background:#ff8e98;box-shadow:0 0 3px rgba(255, 142, 152, .6)}`,
        // Selected shelf row: same state as the current conversation in its
        // workspace group (token highlight normally, blue/gold plaque on the skin).
        `[${SECTION_ATTR}] .dsh-pinned-row-selected{background:var(--dsw-alias-interactive-bg-hover);box-sizing:border-box}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row-selected{` +
          `background:linear-gradient(90deg, rgba(82, 111, 184, 0.74), rgba(43, 70, 139, 0.62) 72%, rgba(20, 42, 94, 0.5));` +
          `border:1px solid rgba(226, 190, 112, 0.72);border-radius:8px;color:#fff8e8;` +
          `box-shadow:inset 0 1px rgba(255, 244, 215, 0.18), inset 0 -1px rgba(7, 19, 55, 0.24)}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row-selected .dsh-pinned-row-title{` +
          `color:#fffaf0;text-shadow:0 1px 3px rgba(2, 8, 28, 0.72)}`,
        `body[data-dsh-maid-atelier] [${SECTION_ATTR}] .dsh-pinned-row-selected .dsh-pinned-row-time{color:#ead29c}`,
      ].join('')
    }

    function removeStyleTag(id) {
      if (typeof document === 'undefined') return
      try {
        document.getElementById(id)?.remove()
      } catch {
        // Nothing to clean up.
      }
    }

    function installSectionStyle() {
      if (typeof document === 'undefined') return
      try {
        const existing = document.getElementById(SECTION_STYLE_ID)
        if (existing !== null) {
          if (existing.textContent !== sectionCss()) existing.textContent = sectionCss()
          return
        }
        const style = document.createElement('style')
        style.id = SECTION_STYLE_ID
        style.textContent = sectionCss()
        document.head.appendChild(style)
      } catch (error) {
        console.warn('[dsh-awesome-workspace-ux] section styles unavailable:', error)
      }
    }

    // The sidebar marks a pinned *session* with a filled pin on the right of its
    // row; a pinned workspace deserves the same cue. The row itself belongs to
    // the host, so the marker is a pseudo-element masked with the very same
    // `pin-fill` glyph the primitives use.
    // Both glyphs the shipped sidebar draws for a pin: the hollow one is what a
    // session row shows before it is pinned, the filled one after. They are the
    // same paths as `pin-outline` / `pin-fill` in the primitives icon set.
    const PIN_BODY = 'M9.96976 1.70572L13.1554 3.93629L10.9019 8.12317L11.5158 11.605' +
      'L10.7192 12.7427L2.52767 7.00693L3.3243 5.86922L6.80612 5.25528L9.96976 1.70572Z'
    const PIN_NEEDLE = 'M6.05285 9.47511C6.27284 9.16094 6.70586 9.08458 7.02003 9.30457' +
      'C7.3342 9.52455 7.41055 9.95757 7.19057 10.2717L3.98587 14.4708L3.21223 13.9291' +
      'L6.05285 9.47511Z'

    function escapeSelector(value) {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
      return value.replace(/["\\]/g, '\\$&')
    }

    // A real button, not a row pseudo-element: the maid-atelier skin owns both
    // `::before` (active-workspace ribbon) and `::after` (session-thread
    // connector) on workspace rows, so a `::after` pin was overwritten whenever
    // the skin was active. The button is a flex item like any other child and
    // keeps the same glyphs the primitives use.
    const PIN_BUTTON_CLASS = 'dsh-workspace-pin-button'
    const PIN_BUTTON_GLYPH = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" aria-hidden="true">'
      + `<path class="dsh-workspace-pin-body" d="${PIN_BODY}"/>`
      + `<path class="dsh-workspace-pin-needle" d="${PIN_NEEDLE}"/>`
      + '</svg>'

    /** Pin button styling for workspace rows (markup comes from the sync pass). */
    function pinnedRowCss() {
      return [
        // Every workspace row owns a trailing pin button, revealed on hover
        // exactly like the pin on a session row; a pinned row keeps it visible.
        // The button is the last flex item, ordered after the hover actions.
        `[data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS}{flex:none;order:2;display:inline-flex;` +
          `align-items:center;justify-content:center;width:23px;height:20px;margin:0;padding:0;` +
          `border:0;background:transparent;cursor:pointer;` +
          `color:var(--dsw-alias-label-tertiary, rgba(0, 0, 0, 0.55));opacity:0;transition:opacity .12s}`,
        `[data-row-key^="workspace:"]:hover>.${PIN_BUTTON_CLASS},` +
          `[data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS}:focus-visible,` +
          `[data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS}[data-pinned="true"]{opacity:1}`,
        `[data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS}:hover{` +
          `color:var(--dsw-alias-label-primary, rgba(0, 0, 0, 0.9))}`,
        `[data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS} svg{display:block;width:14px;height:14px;pointer-events:none}`,
        `[data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS} .dsh-workspace-pin-body{` +
          `fill:none;stroke:currentColor;stroke-width:1;stroke-linejoin:round}`,
        `[data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS} .dsh-workspace-pin-needle{fill:currentColor}`,
        `[data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS}[data-pinned="true"] .dsh-workspace-pin-body{` +
          `fill:currentColor;stroke-width:.9}`,
        `[data-row-key^="workspace:"]>[class*="_rowActions"]{order:1}`,
        // Skin adaptation: the gold sidebar glyph and hover. The skin gives row
        // children z-index 2, which lifts the button above its ribbon layer.
        `body[data-dsh-maid-atelier] [data-slot='sidebar.workspaces'] [data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS}{` +
          `color:#d9bd83;filter:drop-shadow(0 1px 2px rgba(2, 8, 28, .6))}`,
        `body[data-dsh-maid-atelier] [data-slot='sidebar.workspaces'] [data-row-key^="workspace:"]>.${PIN_BUTTON_CLASS}:hover{` +
          `color:#fff1ce}`,
      ].join('')
    }

    function installPinnedRowStyle() {
      if (typeof document === 'undefined' || typeof document.body === 'undefined') return
      try {
        const text = pinnedRowCss()
        const existing = document.getElementById(PINNED_ROW_STYLE_ID)
        if (text === '') {
          if (existing !== null) existing.remove()
          return
        }
        if (existing !== null) {
          if (existing.textContent !== text) existing.textContent = text
          return
        }
        const style = document.createElement('style')
        style.id = PINNED_ROW_STYLE_ID
        style.textContent = text
        document.head.appendChild(style)
      } catch (error) {
        console.warn('[dsh-awesome-workspace-ux] workspace pin marker unavailable:', error)
      }
    }

    /**
     * Keeps one real pin button in every workspace row.
     * @param toggle - pin toggle callback.
     * @returns refresh and disposal callbacks.
     */
    function installWorkspacePinButtons(toggle) {
      if (typeof document === 'undefined' || typeof document.body === 'undefined') {
        return { refresh: () => {}, dispose: () => {} }
      }
      let disposed = false
      let scheduled = false
      let observer = null
      const labelOf = (pinned) => {
        if (usesChinese()) return pinned ? '取消置顶工作区' : '置顶工作区'
        return pinned ? 'Unpin workspace' : 'Pin workspace'
      }
      const sync = () => {
        if (disposed) return
        let pinnedSet
        try {
          pinnedSet = new Set(readPinnedWorkspaces())
        } catch {
          pinnedSet = new Set()
        }
        for (const row of document.querySelectorAll('[data-row-key^="workspace:"]')) {
          const workspaceId = workspaceIdOf(row)
          if (workspaceId === '') continue
          let button = row.querySelector(`:scope > .${PIN_BUTTON_CLASS}`)
          if (button === null) {
            if (row.closest("[role='dialog'], [role='menu']") !== null) continue
            button = document.createElement('button')
            button.type = 'button'
            button.className = PIN_BUTTON_CLASS
            button.innerHTML = PIN_BUTTON_GLYPH
            button.addEventListener('click', (event) => {
              event.preventDefault()
              event.stopPropagation()
              const owner = button.closest('[data-row-key^="workspace:"]')
              const id = owner === null ? '' : workspaceIdOf(owner)
              if (id !== '') toggle(id)
            })
            row.appendChild(button)
          }
          const pinned = pinnedSet.has(workspaceId)
          const state = pinned ? 'true' : 'false'
          if (button.getAttribute('data-pinned') !== state) {
            button.setAttribute('data-pinned', state)
            const label = labelOf(pinned)
            button.setAttribute('aria-label', label)
            button.setAttribute('title', label)
            button.setAttribute('aria-pressed', state)
          }
        }
      }
      const schedule = () => {
        if (disposed || scheduled) return
        scheduled = true
        const run = () => {
          scheduled = false
          sync()
        }
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
        else setTimeout(run, 16)
      }
      sync()
      const touchesWorkspaceRow = (node) => node && node.nodeType === 1
        && (node.matches?.('[data-row-key^="workspace:"]') === true
          || node.matches?.('.dsh-workspace-pin-button') === true
          || node.querySelector?.('[data-row-key^="workspace:"]') !== null)
      try {
        // Watch only workspace-row additions, replacements and pin buttons, so
        // streaming chat output does not rescan the sidebar on every frame.
        observer = new MutationObserver((mutations) => {
          for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
              if (touchesWorkspaceRow(node)) { schedule(); return }
            }
            for (const node of mutation.removedNodes) {
              if (touchesWorkspaceRow(node)) { schedule(); return }
            }
          }
        })
        observer.observe(document.body, { childList: true, subtree: true })
      } catch {
        // A missing observer still leaves the initial rows wired.
      }
      return {
        refresh: () => sync(),
        dispose: () => {
          if (disposed) return
          disposed = true
          try {
            observer?.disconnect()
          } catch {
            // Already disconnected.
          }
          for (const button of document.querySelectorAll(`.${PIN_BUTTON_CLASS}`)) button.remove()
        },
      }
    }

    // --- drag to reorder ------------------------------------------------------

    // Dropping needs the same affordance the shipped list gives a dragged
    // session: a line where the row will land. The list is a plain block
    // container, so the line is a fixed overlay positioned from the row rects.
    const DROP_LINE_ID = 'dsh-awesome-workspace-ux:drop'
    const DRAG_SOURCE_ATTR = 'data-dsh-drag-source'
    const DRAG_THRESHOLD_PX = 4
    let sectionWake = () => {}

    // The shipped list marks a session drop with a 2px bar plus two angled ticks
    // at its left end. Reusing that exact recipe keeps a workspace drop and a
    // session drop looking like the same gesture.
    const DROP_COLOR = 'var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary, #4d6bfe))'

    function dropLineBackground() {
      const tick = (angle, position) => `linear-gradient(${angle}, transparent calc(50% - 1px), `
        + `${DROP_COLOR} calc(50% - 1px) calc(50% + 1px), transparent calc(50% + 1px)) `
        + `${position} / 5px 7px no-repeat`
      return [
        tick('55deg', '0 0'),
        tick('125deg', '0 5px'),
        `linear-gradient(${DROP_COLOR} 0 0) 4px 5px / calc(100% - 4px) 2px no-repeat`,
      ].join(',')
    }

    function dropLine() {
      if (typeof document === 'undefined' || document.body === null) return null
      let line = document.getElementById(DROP_LINE_ID)
      if (line === null) {
        line = document.createElement('div')
        line.id = DROP_LINE_ID
        line.setAttribute('aria-hidden', 'true')
        line.style.cssText =
          'position:fixed;z-index:2147483200;pointer-events:none;height:12px;'
          + 'opacity:0;transition:opacity .1s'
        line.style.background = dropLineBackground()
        document.body.appendChild(line)
      }
      return line
    }

    function hideDropLine() {
      const line = typeof document === 'undefined' ? null : document.getElementById(DROP_LINE_ID)
      if (line !== null) line.style.opacity = '0'
    }

    function placeDropLine(bounds, y) {
      const line = dropLine()
      if (line === null || bounds === null) return
      // `bounds` are the rects of the rows that stay put; `y` is the boundary.
      // The 12px band carries the ticks above and below the 2px bar, so it is
      // pulled up by half its height plus a pixel to centre the bar on `y`.
      line.style.left = `${Math.round(bounds.left - 3)}px`
      line.style.width = `${Math.max(0, Math.round(bounds.width - 1))}px`
      line.style.top = `${Math.round(y - 7)}px`
      line.style.opacity = '1'
    }

    /** Index a dragged row should land on, given the remaining rows and a Y. */
    function dropIndex(rows, y) {
      for (let index = 0; index < rows.length; index += 1) {
        const rect = rows[index].row.getBoundingClientRect()
        // A collapsed or synthetic rect may report no height; deriving it from
        // the edges keeps the midpoint meaningful either way.
        const height = rect.height || (rect.bottom - rect.top)
        if (y < rect.top + height / 2) return index
      }
      return rows.length
    }

    function lineY(rows, index, y) {
      if (rows.length === 0) return y
      const anchor = rows[Math.min(index, rows.length - 1)].row.getBoundingClientRect()
      return index < rows.length ? anchor.top : anchor.bottom
    }

    function pinnedWorkspaceRows(exclude) {
      const pinned = new Set(readPinnedWorkspaces())
      const rows = []
      if (typeof document === 'undefined') return rows
      for (const row of document.querySelectorAll('[data-row-key^="workspace:"]')) {
        const id = workspaceIdOf(row)
        if (id === '' || id === exclude || !pinned.has(id)) continue
        rows.push({ id, row })
      }
      rows.sort((left, right) => left.row.getBoundingClientRect().top - right.row.getBoundingClientRect().top)
      return rows
    }

    /**
     * Reordering a pinned workspace. The shipped row is `draggable`, but its drop
     * only rewrites the host's committed order, which the pinned half ignores —
     * so the gesture is intercepted here and applied to the pin order instead.
     */
    function installWorkspaceDragReorder(onReorder) {
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return () => {}
      if (document.__dshWorkspaceDrag === true) return () => {}
      document.__dshWorkspaceDrag = true
      let source = ''
      let target = null

      const clear = () => {
        source = ''
        target = null
        hideDropLine()
        for (const row of document.querySelectorAll(`[${DRAG_SOURCE_ATTR}]`)) row.removeAttribute(DRAG_SOURCE_ATTR)
      }

      const onDragStart = (event) => {
        try {
          const row = event.target?.closest?.('[data-row-key^="workspace:"]') ?? null
          const id = row === null ? '' : workspaceIdOf(row)
          if (id === '' || !readPinnedWorkspaces().includes(id)) return
          source = id
          row.setAttribute(DRAG_SOURCE_ATTR, '')
        } catch {
          clear()
        }
      }

      const onDragOver = (event) => {
        if (source === '') return
        try {
          const rows = pinnedWorkspaceRows(source)
          if (rows.length === 0) return
          const index = dropIndex(rows, event.clientY)
          target = index
          const first = rows[0].row.getBoundingClientRect()
          placeDropLine(first, lineY(rows, index, event.clientY))
          event.preventDefault()
        } catch {
          clear()
        }
      }

      const onDrop = (event) => {
        if (source === '' || target === null) return
        try {
          // Stop the shipped handler: it would move the workspace in the host
          // order, which the pinned half does not use.
          event.preventDefault()
          event.stopPropagation()
          const id = source
          const index = target
          clear()
          onReorder(id, index)
        } catch {
          clear()
        }
      }

      const onDragEnd = () => clear()

      document.addEventListener('dragstart', onDragStart, true)
      document.addEventListener('dragover', onDragOver, true)
      document.addEventListener('drop', onDrop, true)
      document.addEventListener('dragend', onDragEnd, true)
      return () => {
        document.removeEventListener('dragstart', onDragStart, true)
        document.removeEventListener('dragover', onDragOver, true)
        document.removeEventListener('drop', onDrop, true)
        document.removeEventListener('dragend', onDragEnd, true)
        document.__dshWorkspaceDrag = false
        clear()
      }
    }

    /**
     * Reordering inside 置顶区. The section is plain React rows with no drag
     * support from the host, so a pointer drag is tracked here; a drag that never
     * passes the threshold stays a plain click (`openSession`).
     */
    /**
     * Drag-to-reorder for the pinned section.
     *
     * Uses the same native HTML5 drag the sidebar gives its own session rows:
     * the browser draws the drag image, the marquee under the drop target is
     * the shared indicator, and a button inside the row never starts a drag.
     * The earlier pointer-based version lost every drag to the row's own click
     * handling, which is what "拖动排序失效" looked like.
     */
    function installShelfDragReorder(onReorder) {
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return () => {}
      if (document.__dshShelfDrag === true) return () => {}
      document.__dshShelfDrag = true
      let drag = null

      const shelfRows = (exclude) => {
        const rows = []
        for (const row of document.querySelectorAll('[data-dsh-pinned-row]')) {
          if (row.getAttribute('data-dsh-pinned-row') === exclude) continue
          rows.push({ id: row.getAttribute('data-dsh-pinned-row') ?? '', row })
        }
        rows.sort((left, right) => left.row.getBoundingClientRect().top - right.row.getBoundingClientRect().top)
        return rows
      }

      const onStart = (event) => {
        const row = event.target?.closest?.('[data-dsh-pinned-row]') ?? null
        if (row === null) return
        drag = { id: row.getAttribute('data-dsh-pinned-row') ?? '', row, index: null }
        try {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', drag.id)
        } catch {
          // A drag can open without a data store; the drop is still handled.
        }
        row.setAttribute(DRAG_SOURCE_ATTR, '')
      }

      const onOver = (event) => {
        if (drag === null) return
        if (event.target?.closest?.('[data-dsh-pinned-row]') == null) return
        const rows = shelfRows(drag.id)
        if (rows.length === 0) return
        event.preventDefault()
        try {
          event.dataTransfer.dropEffect = 'move'
        } catch {
          // Read-only transfer: the drop line still tracks the pointer.
        }
        drag.index = dropIndex(rows, event.clientY)
        placeDropLine(rows[0].row.getBoundingClientRect(), lineY(rows, drag.index, event.clientY))
      }

      const onDrop = (event) => {
        if (drag === null) return
        const finished = drag
        drag = null
        finished.row.removeAttribute(DRAG_SOURCE_ATTR)
        hideDropLine()
        if (finished.index === null) return
        // Take the drop: no other handler may reorder around it.
        event.preventDefault()
        event.stopPropagation()
        onReorder(finished.id, finished.index)
      }

      const onEnd = () => {
        if (drag === null) return
        drag.row.removeAttribute(DRAG_SOURCE_ATTR)
        drag = null
        hideDropLine()
      }

      document.addEventListener('dragstart', onStart, true)
      document.addEventListener('dragover', onOver, true)
      document.addEventListener('drop', onDrop, true)
      document.addEventListener('dragend', onEnd, true)
      return () => {
        document.removeEventListener('dragstart', onStart, true)
        document.removeEventListener('dragover', onOver, true)
        document.removeEventListener('drop', onDrop, true)
        document.removeEventListener('dragend', onEnd, true)
        document.__dshShelfDrag = false
        drag = null
        hideDropLine()
      }
    }

    // Pinning moves a workspace to the very top and unpinning drops it back into
    // the middle. Both happen off-screen from where the menu was, which reads as
    // "nothing happened": bring the row into view once React has re-rendered.
    function revealWorkspace(workspaceId) {
      try {
        const row = document.querySelector(`[data-row-key="workspace:${escapeSelector(workspaceId)}"]`)
        if (row === null) return
        const area = row.closest('[data-sidebar-list-area]')
        if (area === null) return
        const rowRect = row.getBoundingClientRect()
        const areaRect = area.getBoundingClientRect()
        if (rowRect.top >= areaRect.top && rowRect.bottom <= areaRect.bottom) return
        if (rowRect.top < areaRect.top) area.scrollTo({ top: 0, behavior: 'instant' })
        else if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      } catch {
        // Scrolling is a nicety: ignore when the list is not mounted yet.
      }
    }

    function scheduleReveal(workspaceId) {
      const run = () => revealWorkspace(workspaceId)
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
      else setTimeout(run, 16)
    }

    // A pseudo-element cannot receive clicks, so the marker is hit-tested: a
    // click that lands on the row itself inside the marker's box toggles the
    // pin, exactly like pressing the pin on a session row.
    // Wide enough to cover the glyph plus the dead space between it and the
    // hover buttons, so the marker is easy to hit without stealing clicks.
    const PIN_ZONE_PX = 28
    // Set for a moment on the session row a pinned row just jumped to.
    const REVEAL_ATTR = 'data-dsh-pin-reveal'
    // Set right before a drag ends, so the click that follows the drop does not
    // also unpin the workspace that was just moved.

    function inPinZone(rect, clientX) {
      const fromRight = rect.right - clientX
      return fromRight >= 0 && fromRight <= PIN_ZONE_PX
    }

    function workspaceIdOf(element) {
      const key = element?.getAttribute?.('data-row-key') ?? ''
      if (!key.startsWith('workspace:')) return ''
      return key.slice('workspace:'.length)
    }

    function installPinClickHandler(toggle) {
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return () => {}
      if (document.__dshSidebarRecencyPinClick === true) return () => {}
      document.__dshSidebarRecencyPinClick = true
      const onClick = (event) => {
        try {
          const target = event.target
          if (target === null || typeof target !== 'object') return
          if (typeof target.closest !== 'function') return
          const row = target.closest('[data-row-key^="workspace:"]')
          if (row === null) return
          // The marker is a pseudo-element, so a click over it lands on the row.
          // The empty part of the hover-actions container counts as marker space
          // too, but its buttons must keep their own behaviour.
          const closest = typeof target.closest === 'function' ? target.closest.bind(target) : null
          if (closest === null) return
          // Never swallow a click meant for one of the hover buttons.
          if (closest('button') !== null) return
          // Besides the row itself, only the actions container's own empty space
          // counts: the title area must keep collapsing the group.
          if (target !== row && closest('[class*="_rowActions"]') === null) return
          const workspaceId = workspaceIdOf(row)
          // Every workspace row carries the marker: hover reveals it, and a click
          // in that box pins an unpinned row or unpins a pinned one.
          if (workspaceId === '') return
          if (!inPinZone(row.getBoundingClientRect(), event.clientX)) return
          event.preventDefault()
          event.stopPropagation()
          toggle(workspaceId)
        } catch {
          // A stray click must never break the sidebar.
        }
      }
      document.addEventListener('click', onClick, true)
      return () => {
        document.removeEventListener('click', onClick, true)
        document.__dshSidebarRecencyPinClick = false
      }
    }

    /**
     * Mounts the pinned section above the workspaces region. The host renders a
     * header row and the scrolling `[data-sidebar-list-area]` as siblings, so the
     * section is inserted before the header and lives outside the list — it is
     * not a workspace, and nothing about it participates in grouping or sorting.
     */
    function mountSection(ctx) {
      if (typeof document === 'undefined' || typeof document.body === 'undefined') { diag('mount:nodoc'); return }
      let react
      let reactDomClient
      let primitives = null
      try {
        react = require('react')
        reactDomClient = require('react-dom/client')
      } catch (error) {
        console.warn('[dsh-awesome-workspace-ux] pinned section needs react-dom:', error)
        return
      }
      try {
        primitives = require('@deepseek-ai/dsh-client-ui-primitives')
      } catch {
        // Without the primitives the rows fall back to text glyphs.
        primitives = null
      }
      const services = () => ({
        workspaces: ctx.get('workspaces'),
        sessions: ctx.get('sessions'),
        sessionStatus: () => {
          try {
            // Cordis registers the dotted service name literally; ctx.get('uiSession')
            // is the parent service and does not carry the nested status table.
            return ctx.get('uiSession.sessionStatus') ?? ctx.get('uiSession')?.sessionStatus ?? null
          } catch {
            return null
          }
        },
      })

      // `useSyncExternalStore` calls the snapshot getter before every render and
      // the render then reads the rows again through `useMemo`. Compute the rows
      // once per render pass: the getter stores them, the component reuses them.
      // Combined with the rAF-coalesced subscription below, a streaming reply
      // costs at most one recompute per frame instead of one per token.
      let currentRows = []
      let currentText = ''

      function readPinned() {
        const { workspaces, sessions, sessionStatus } = services()
        let snapshot = null
        let byId = {}
        let statusById = null
        let currentId
        try {
          snapshot = workspaces?.list?.getSnapshot?.() ?? null
          const list = sessions?.list?.getSnapshot?.() ?? null
          byId = list?.byId ?? {}
          currentId = currentPinnedSessionId(list)
          statusById = sessionStatus()?.getSnapshot?.() ?? null
        } catch {
          currentRows = []
          currentText = ''
          return currentRows
        }
        const order = readPinnedSessionOrder()
        currentRows = pinnedRows(snapshot, byId, order, statusById, currentId)
        currentText = `${order.join(',')}|${currentId ?? ''}|`
          + currentRows.map((row) => `${row.id}@${row.updatedAt}@${row.title}@${row.status.state}@${row.status.compact ?? ''}`).join(',')
        return currentRows
      }

      function signature() {
        readPinned()
        return currentText
      }

      function readPinnedRows() {
        return currentRows
      }

      // Coalesce every store notification into at most one render per frame:
      // while a reply streams, the session store ticks far faster than the
      // screen, and each tick used to re-render the whole section.
      function subscribe(listener) {
        const { workspaces, sessions, sessionStatus } = services()
        let scheduled = false
        const wake = () => {
          if (scheduled) return
          scheduled = true
          const run = () => {
            scheduled = false
            listener()
          }
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
          else setTimeout(run, 16)
        }
        const offs = []
        // Reordering the section rewrites a view-level list, which no store
        // knows about; hand the component a way to repaint itself.
        sectionWake = wake
        try {
          offs.push(workspaces?.list?.subscribe?.(wake))
        } catch {
          // Not ready: the section simply does not re-render on workspace changes.
        }
        try {
          offs.push(sessions?.list?.subscribe?.(wake))
        } catch {
          // Same as above.
        }
        try {
          const status = sessionStatus()
          if (status !== null && status !== undefined && typeof status.subscribe === 'function') {
            offs.push(status.subscribe(wake))
          }
        } catch {
          // A missing status table leaves the rows without live indicators.
        }
        return () => {
          for (const off of offs) {
            try {
              if (typeof off === 'function') off()
            } catch {
              // Ignore teardown failures; the listeners belong to the host.
            }
          }
        }
      }

      function openSession(id) {
        try {
          const ui = ctx.get('uiWorkspace')
          if (ui !== undefined && ui !== null && typeof ui.openSession === 'function') {
            ui.openSession(id)
            return
          }
        } catch (error) {
          console.warn('[dsh-awesome-workspace-ux] openSession failed:', error)
        }
      }

      function unpinSession(id) {
        try {
          ctx.get('workspaces')?.unpinSession?.(id)
        } catch (error) {
          console.warn('[dsh-awesome-workspace-ux] unpin failed:', error)
        }
      }

      /**
       * Bring the session's row into view in the workspace list.
       *
       * The 置顶区 deliberately duplicates no per-row actions: a pinned row is
       * a shortcut into the workspace tree, so opening it also expands the
       * workspace that owns it and scrolls the row there into view.
       */
      function revealSession(id) {
        try {
          if (typeof document === 'undefined') return
          const row = document.querySelector(`[data-row-key="session:${escapeSelector(id)}"]`)
          if (row !== null) {
            row.scrollIntoView({ block: 'nearest', behavior: 'instant' })
            row.setAttribute(REVEAL_ATTR, '')
            window.setTimeout(() => row.removeAttribute(REVEAL_ATTR), 1200)
            return
          }
          // Collapsed group: expand the workspace that owns the session, then
          // look again once React has rendered its rows.
          const workspaces = ctx.get('workspaces')
          const items = workspaces?.list?.getSnapshot?.()?.items ?? []
          const owner = items.find((item) => Array.isArray(item.sessionIds) && item.sessionIds.includes(id))
          if (owner === undefined) return
          const group = document.querySelector(`[data-row-key="workspace:${escapeSelector(owner.workspaceId)}"]`)
          if (group !== null && group.getAttribute('aria-expanded') === 'false') group.click()
          window.setTimeout(() => {
            const late = document.querySelector(`[data-row-key="session:${escapeSelector(id)}"]`)
            if (late === null) return
            late.scrollIntoView({ block: 'nearest', behavior: 'instant' })
            late.setAttribute(REVEAL_ATTR, '')
            window.setTimeout(() => late.removeAttribute(REVEAL_ATTR), 1200)
          }, 80)
        } catch {
          // Revealing is a nicety: opening the session already happened.
        }
      }

      function rowIcon(name, fallback) {
        const Icon = primitives?.[name]
        if (typeof Icon !== 'function') return fallback
        return react.createElement(Icon, { size: 14 })
      }

      function rowAction(label, onClick, icon) {
        return react.createElement(
          'button',
          {
            type: 'button',
            className: 'dsh-pinned-row-action',
            title: label,
            'aria-label': label,
            onClick: (event) => {
              event.stopPropagation()
              onClick()
            },
          },
          icon,
        )
      }

      function PinnedRow(props) {
        const row = props.row
        const status = row.status ?? { state: 'idle', label: 'Idle' }
        const [hovered, setHovered] = react.useState(false)
        const statusDot = react.createElement(
          'span',
          {
            className: status.state === 'idle' ? 'dsh-pinned-status dsh-pinned-status-idle' : 'dsh-pinned-status',
            'data-state': status.state,
            ...(status.state === 'idle'
              ? { 'aria-hidden': 'true' }
              : { role: 'img', 'aria-label': status.label, title: status.label }),
          },
          status.state === 'idle'
            ? null
            : (typeof primitives?.StateDot === 'function'
                ? react.createElement(primitives.StateDot, { state: status.state })
                : react.createElement('span', { className: 'dsh-pinned-status-fallback', 'data-state': status.state })),
        )
        return react.createElement(
          'div',
          {
            className: row.current ? 'dsh-pinned-row dsh-pinned-row-selected' : 'dsh-pinned-row',
            role: 'treeitem',
            'aria-selected': row.current ? 'true' : 'false',
            tabIndex: 0,
            title: row.title,
            // Read back by the drag tracker: the section owns its own order.
            'data-dsh-pinned-row': row.id,
            // Native drag, like the sidebar's own rows: the browser paints the
            // drag image and a button inside the row still takes its own click.
            draggable: true,
            onClick: () => {
              openSession(row.id)
              revealSession(row.id)
            },
            onKeyDown: (event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              openSession(row.id)
              revealSession(row.id)
            },
            onMouseEnter: () => setHovered(true),
            onMouseLeave: () => setHovered(false),
          },
          statusDot,
          react.createElement('span', { className: 'dsh-pinned-row-title' }, row.title),
          hovered
            ? react.createElement(
                'span',
                { className: 'dsh-pinned-row-actions' },
                rowAction(
                  usesChinese() ? '取消置顶' : 'Unpin',
                  () => unpinSession(row.id),
                  rowIcon('IconCloseOutlineRegular', '\u2715'),
                ),
              )
            : react.createElement(
                'span',
                { className: 'dsh-pinned-row-time' },
                status.compact ?? relativeTime(row.updatedAt),
              ),
        )
      }

      function PinnedSection() {
        const current = react.useSyncExternalStore(subscribe, signature, signature)
        const rows = react.useMemo(() => readPinnedRows(), [current])
        const [expanded, setExpanded] = react.useState(false)
        const [collapsed, setCollapsed] = react.useState(() => readShelfCollapsed())
        if (rows.length === 0) return null
        // The workspace list below is its own scroll area, so the shelf has to
        // stay short: five rows, the rest folded behind one toggle — and the
        // whole block folds away when it would crowd that list.
        const collapsible = rows.length > SHELF_LIMIT
        const visible = collapsed
          ? []
          : collapsible && !expanded
            ? rows.slice(0, SHELF_LIMIT)
            : rows
        const labels = pickShelfLabels()
        const fold = collapsed ? labels.expandShelf : labels.collapseShelf
        const toggleCollapsed = () => {
          const next = !collapsed
          setCollapsed(next)
          writeShelfCollapsed(next)
        }
        const head = react.createElement(
          'div',
          {
            className: 'dsh-pinned-head',
            role: 'button',
            tabIndex: 0,
            'aria-expanded': collapsed ? 'false' : 'true',
            'aria-label': fold,
            title: fold,
            'data-collapsed': collapsed ? 'true' : 'false',
            onClick: (event) => {
              toggleCollapsed()
              // A mouse press leaves the head focused, which paints the focus
              // ring over a control nobody is keyboard-driving. Keyboards never
              // reach this path, so dropping focus here is safe.
              if (event.detail > 0) event.currentTarget.blur()
            },
            onKeyDown: (event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              toggleCollapsed()
            },
          },
          react.createElement('span', { className: 'dsh-pinned-title' }, sectionLabel()),
          collapsible && !collapsed
            ? react.createElement(
                'button',
                {
                  type: 'button',
                  className: 'dsh-pinned-more',
                  'aria-expanded': expanded ? 'true' : 'false',
                  title: expanded ? labels.collapse : labels.expand,
                  onClick: (event) => {
                    // The head folds the whole block; the count only opens rows.
                    event.stopPropagation()
                    setExpanded(!expanded)
                  },
                },
                expanded ? labels.collapse : labels.more(rows.length - SHELF_LIMIT),
              )
            : null,
          react.createElement(
            'span',
            { className: 'dsh-pinned-chevron', 'aria-hidden': 'true' },
            react.createElement(
              'svg',
              {
                viewBox: '0 0 16 16',
                width: 12,
                height: 12,
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.4,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
              },
              react.createElement('path', { d: 'M4 6.5l4 4 4-4' }),
            ),
          ),
        )
        return react.createElement(
          'div',
          { className: collapsed ? 'dsh-pinned-block dsh-pinned-block-folded' : 'dsh-pinned-block' },
          react.createElement('div', { className: 'dsh-pinned-divider', 'aria-hidden': 'true' }),
          head,
          visible.map((row) => react.createElement(PinnedRow, { key: row.id, row })),
          react.createElement('div', { className: 'dsh-pinned-divider', 'aria-hidden': 'true' }),
        )
      }

      let container = null
      let root = null

      /**
       * Line the 「置顶区」 title up with the host's 「工作区」 label by measuring
       * it: the shell's padding differs between wide and rail layouts and
       * between releases, so a hardcoded left offset drifts.
       */
      function alignHead() {
        try {
          if (container === null || !container.isConnected) return
          const label = document.querySelector('[class*="_sectionLabel"]')
          if (label === null) return
          const pad = Math.round(label.getBoundingClientRect().left - container.getBoundingClientRect().left)
          if (pad >= 0) container.style.setProperty('--dsh-pinned-head-pad', `${pad}px`)

          // The chevron sits on the same column as the 「工作区」 header's
          // actions: measure the last one (add workspace) and nudge the chevron
          // over. The margin accumulates from its previous value, so a repeat
          // measurement reads zero and nothing oscillates.
          const list = document.querySelector('[data-sidebar-list-area]')
          const header = list?.previousElementSibling ?? null
          const buttons = header === null ? [] : header.querySelectorAll('button')
          const anchor = buttons.length === 0 ? null : buttons[buttons.length - 1]
          const chevron = container.querySelector('.dsh-pinned-chevron')
          if (anchor !== null && chevron !== null) {
            const chevronBox = chevron.getBoundingClientRect()
            const anchorBox = anchor.getBoundingClientRect()
            const delta = chevronBox.left + chevronBox.width / 2 - (anchorBox.left + anchorBox.width / 2)
            if (Math.abs(delta) >= 1) {
              const previous = Number(container.dataset.chevronMargin || '0')
              // The head's own right padding sits outside the chevron, so
              // the correction is usually negative: pull it back over that pad.
              const next = Math.round(previous + delta)
              container.dataset.chevronMargin = String(next)
              chevron.style.marginRight = `${next}px`
            }
          }
        } catch {
          // Alignment is cosmetic: keep the CSS default when measuring fails.
        }
      }

      function place() {
        const list = document.querySelector('[data-sidebar-list-area]')
        if (list === null) return false
        const host = list.parentElement
        if (host === null) return false
        // Collapsed to the rail: rows would be clipped to an icon-wide column.
        const width = host.clientWidth
        if (width > 0 && width < 180) return false
        if (container !== null && container.isConnected) {
          alignHead()
          return true
        }
        if (container === null) {
          container = document.createElement('div')
          container.setAttribute(SECTION_ATTR, '')
          root = reactDomClient.createRoot(container)
          root.render(react.createElement(PinnedSection))
        }
        // `工作区` header first, then the list: the section belongs above both.
        host.insertBefore(container, host.firstElementChild)
        alignHead()
        return true
      }

      // The region may not exist yet when the plugin applies (or may be closed to
      // the rail), so keep trying for a few seconds before giving up.
      let attempts = 0
      const start = () => {
        if (place()) return
        attempts += 1
        if (attempts < 40) setTimeout(start, 250)
      }
      start()

      // The sidebar re-renders often but keeps the region element alive; if a
      // re-mount ever drops the container, put it back. The head is re-measured
      // here too because the shell width (wide ↔ rail) changes with it.
      let pending = false
      const observer = new MutationObserver(() => {
        if (pending) return
        pending = true
        setTimeout(() => {
          pending = false
          if (container === null) return
          if (!container.isConnected) place()
          else alignHead()
        }, 120)
      })
      try {
        observer.observe(document.body, { childList: true, subtree: true })
      } catch (error) {
        console.warn('[dsh-awesome-workspace-ux] section observer unavailable:', error)
      }

      const onResize = () => alignHead()
      if (typeof window.addEventListener === 'function') window.addEventListener('resize', onResize)

      let mounted = false
      const teardown = () => {
        if (mounted) return
        mounted = true
        sectionWake = () => {}
        observer.disconnect()
        if (typeof window.removeEventListener === 'function') window.removeEventListener('resize', onResize)
        try {
          root?.unmount()
        } catch {
          // Ignore: the page is going away anyway.
        }
        container?.remove()
      }
      try {
        ctx.effect(() => teardown, 'dsh-awesome-workspace-ux.section')
      } catch {
        // Older hosts may not expose ctx.effect; the section still works.
      }
      return teardown
    }

    /**
     * Workspace pins are toggled from the workspace row's context menu. The host
     * already ships the `workspace.pin` / `workspace.unpin` icons for its menu.
     */
    function installWorkspacePinMenu(ctx, onToggle) {
      if (typeof document === 'undefined') return () => {}
      let attempts = 0
      let retry = 0
      let unregister = null
      const register = () => {
        let menus = null
        try {
          menus = ctx.get('contextMenus')
        } catch {
          menus = null
        }
        if (menus === null || menus === undefined || typeof menus.register !== 'function') {
          attempts += 1
          if (attempts < 20) retry = setTimeout(register, 500)
          return
        }
        try {
          const dispose = menus.register({
            id: 'dsh-awesome-workspace-ux.pin-workspace',
            target: 'workspace',
            order: 200,
            resolve: (target) => {
              const workspaceId = target?.workspaceId
              if (typeof workspaceId !== 'string') return []
              const pinned = readPinnedWorkspaces().includes(workspaceId)
              return [
                {
                  id: 'pin-workspace',
                  label: usesChinese()
                    ? pinned
                      ? '取消置顶工作区'
                      : '置顶工作区'
                    : pinned
                      ? 'Unpin workspace'
                      : 'Pin workspace',
                  icon: { key: pinned ? 'workspace.unpin' : 'workspace.pin' },
                  run: () => onToggle(workspaceId),
                },
              ]
            },
          })
          unregister = typeof dispose === 'function' ? dispose : null
          try {
            ctx.effect(() => dispose, 'dsh-awesome-workspace-ux.pin-menu')
          } catch {
            // Nothing else to clean up when `ctx.effect` is unavailable.
          }
        } catch (error) {
          console.warn('[dsh-awesome-workspace-ux] workspace pin menu unavailable:', error)
        }
      }
      register()
      return () => {
        if (retry) clearTimeout(retry)
        retry = 0
        if (unregister !== null) {
          try {
            unregister()
          } catch {
            // A menu that already unregistered itself is fine.
          }
          unregister = null
        }
      }
    }

    /**
     * The sidebar only re-reads its store when the host notifies it, and a
     * view-level pin change never reaches the host. Capture the subscribers so a
     * toggle can wake them up.
     */
    /**
     * Wraps `model.subscribe` to keep a handle on every React listener, so a pin
     * toggle can push the list without waiting for the host's next change.
     * Returns both the notifier and a restore hook: the wrapper must come off
     * again when the feature is switched off, otherwise every reboot would nest
     * one more wrapper.
     */
    function captureWorkspaceSubscribers(model) {
      if (typeof model.subscribe !== 'function') return { notify: () => {}, restore: () => {} }
      const base = model.subscribe
      const listeners = new Set()
      const wrapper = function subscribeWithCapture(listener) {
        if (typeof listener !== 'function') return base.call(model, listener)
        listeners.add(listener)
        const unsubscribe = base.call(model, listener)
        return () => {
          listeners.delete(listener)
          if (typeof unsubscribe === 'function') unsubscribe()
        }
      }
      model.subscribe = wrapper
      return {
        notify: () => {
          for (const listener of [...listeners]) {
            try {
              listener()
            } catch {
              // A broken subscriber must not stop the others.
            }
          }
        },
        restore: () => {
          listeners.clear()
          if (model.subscribe === wrapper) model.subscribe = base
        },
      }
    }

    function install(ctx, options) {
      const pins = options?.pins !== false
      const recency = options?.recency !== false
      const shelf = options?.shelf !== false
      let disposeSection = () => {}
      let disposed = false

      // The section is a plain DOM mount and shares nothing with the model
      // patch below, so it happens first and in its own try: a patch that
      // bails out (or throws on a release that changed shape) must never take
      // the pinned block down with it.
      if (!pins && !recency && !shelf) return () => {}
      if (shelf) {
        try {
          installSectionStyle()
          disposeSection = mountSection(ctx) ?? (() => {})
        } catch (error) {
          console.warn('[dsh-awesome-workspace-ux] pinned section unavailable:', error)
        }
      }

      // Everything past here patches the workspace model; the early exits only
      // need to undo what was already mounted.
      const mountOnly = () => () => {
        if (disposed) return
        disposed = true
        try {
          disposeSection()
        } catch {
          // Nothing else to unwind.
        }
      }
      const model = ctx.get('workspaces')?.list
      if (model === undefined || model === null) return mountOnly()
      if (typeof model.getSnapshot !== 'function') return mountOnly()
      if (model.__sidebarRecencyInstalled === true) return mountOnly()

      // The view the sort needs is a reloading change, so it happens before any
      // patching: the next load re-enters here with the flag already consumed.

      const base = model.getSnapshot
      const captured = captureWorkspaceSubscribers(model)
      const notifyWorkspaceSubscribers = captured.notify
      let lastInput = null
      let lastSignature = null
      let lastOutput = null
      const stats = { calls: 0, reorders: 0, pins: 0 }

      const notifySoon = () => {
        notifyWorkspaceSubscribers()
        // The click lands inside the context menu's own event, where React may
        // still be busy tearing the popup down; a second pass on the microtask
        // queue makes the list re-read without waiting for the next host push.
        if (typeof queueMicrotask === 'function') queueMicrotask(notifyWorkspaceSubscribers)
        else setTimeout(notifyWorkspaceSubscribers, 0)
      }

      // `invalidate(true)` is the model's own synchronous publish: it rebuilds
      // the cached snapshot and notifies every listener in this same task. That
      // is faster and more reliable than waking captured listeners by hand, so
      // it runs first and the manual notify stays as a fallback.
      const publishWorkspaceChange = () => {
        try {
          if (typeof model.invalidate === 'function') model.invalidate(true)
        } catch {
          // Private method changed shape: the manual notify below still works.
        }
        notifySoon()
      }

      let pinButtons = { refresh: () => {}, dispose: () => {} }
      const toggleWorkspacePin = (workspaceId) => {
        const next = readPinnedWorkspaces().slice()
        const at = next.indexOf(workspaceId)
        if (at >= 0) next.splice(at, 1)
        // A freshly pinned workspace joins the top of the pinned block.
        else next.unshift(workspaceId)
        writePinnedWorkspaces(next)
        installPinnedRowStyle()
        pinButtons.refresh()
        stats.pins += 1
        pendingToggleAt = Date.now()
        publishWorkspaceChange()
        // Pinning moves the row to the very top, which is usually out of view.
        scheduleReveal(workspaceId)
      }

      /** Drag-and-drop inside the pinned half of the workspace list. */
      const reorderPinnedWorkspace = (workspaceId, index) => {
        const next = movePinned(readPinnedWorkspaces(), workspaceId, index)
        writePinnedWorkspaces(next)
        installPinnedRowStyle()
        pinButtons.refresh()
        stats.pins += 1
        pendingToggleAt = Date.now()
        publishWorkspaceChange()
      }

      /**
       * Drag-and-drop inside 置顶区. The visible order is the source of truth: on
       * the first drag nothing has been persisted yet, so the list is taken from
       * the rendered rows and the dragged id is spliced into it.
       */
      const reorderPinnedSession = (sessionId, index) => {
        const visible = []
        if (typeof document !== 'undefined') {
          for (const row of document.querySelectorAll('[data-dsh-pinned-row]')) {
            const id = row.getAttribute('data-dsh-pinned-row') ?? ''
            if (id !== '' && id !== sessionId) visible.push(id)
          }
        }
        if (visible.length === 0) {
          // Fall back to the stored order when the rows are not measurable.
          writePinnedSessionOrder(movePinnedSession(sessionId, index))
          sectionWake()
          return
        }
        writePinnedSessionOrder(insertPinned(visible, sessionId, index))
        sectionWake()
      }

      model.getSnapshot = function getSnapshotWithRecency() {
        const snapshot = base.call(model)
        let byId
        try {
          byId = ctx.get('sessions').list.getSnapshot().byId
        } catch {
          // Sessions not ready yet: hand back the untouched snapshot.
          return snapshot
        }
        const view = readView()
        const orderBy = orderByFrom(view)
        const pinnedWorkspaces = pins ? readPinnedWorkspaces() : []
        const signature = groupSignature(byId, snapshot.items, orderBy, pinnedWorkspaces)
        if (snapshot === lastInput && signature === lastSignature) return lastOutput

        lastInput = snapshot
        lastSignature = signature
        lastOutput = reorder(snapshot, byId, orderBy, pinnedWorkspaces, recency)
        stats.calls += 1
        if (lastOutput !== snapshot) stats.reorders += 1
        diag = {
          ...diag,
          orderBy,
          groupBy: typeof view?.groupBy === 'string' ? view.groupBy : null,
          sessions: Object.keys(byId).length,
          pinnedWorkspaces: pinnedWorkspaces.length,
          items: snapshot.items.length,
          phase: snapshot.phase,
          firstKeys: Array.isArray(snapshot.items) ? snapshot.items.slice(0, 3).map((w) => w.workspaceId) : [],
        }
        if (pendingToggleAt !== 0) {
          diag = { ...diag, toggleReactMs: Date.now() - pendingToggleAt }
          pendingToggleAt = 0
        }
        flushDiag()
        return lastOutput
      }
      model.__sidebarRecencyInstalled = true
      diag = { ...diag, installed: true }
      flushDiag()
      window.__dshSidebarRecency = stats
      window.__dshSidebarRecencyPure = {
        reorder,
        pinnedRows,
        pinnedStatus,
        currentPinnedSessionId,
        relativeTime,
        sectionCss,
        sectionLabel,
        pinnedRowCss,
        inPinZone,
        readPinnedWorkspaces,
        readPinnedSessionOrder,
        writePinnedSessionOrder,
        movePinned,
        movePinnedSession,
        dropIndex,
        insertPinned,
        dropLineBackground,
        SHELF_LIMIT,
        pickShelfLabels,
        readShelfCollapsed,
        writeShelfCollapsed,
        SHELF_COLLAPSED_KEY,
        groupSignature,
      }
      let disposeMenu = () => {}
      let disposeClick = () => {}
      let disposeWorkspaceDrag = () => {}
      let disposeShelfDrag = () => {}
      if (shelf) {
        disposeShelfDrag = installShelfDragReorder(reorderPinnedSession) ?? (() => {})
      }
      if (pins) {
        installPinnedRowStyle()
        pinButtons = installWorkspacePinButtons(toggleWorkspacePin)
        disposeMenu = installWorkspacePinMenu(ctx, toggleWorkspacePin) ?? (() => {})
        disposeClick = installPinClickHandler(toggleWorkspacePin) ?? (() => {})
        disposeWorkspaceDrag = installWorkspaceDragReorder(reorderPinnedWorkspace) ?? (() => {})
      }
      console.info(
        '[dsh-awesome-workspace-ux] ordering:'
        + ` recency=${recency} pins=${pins} shelf=${shelf}`,
      )

      return () => {
        if (disposed) return
        disposed = true
        try {
          disposeSection()
        } catch {
          // Keep tearing down the rest.
        }
        try {
          disposeMenu()
        } catch {
          // Keep tearing down the rest.
        }
        try {
          disposeClick()
        } catch {
          // Keep tearing down the rest.
        }
        try {
          pinButtons.dispose()
        } catch {
          // Keep tearing down the rest.
        }
        try {
          disposeWorkspaceDrag()
        } catch {
          // Keep tearing down the rest.
        }
        try {
          disposeShelfDrag()
        } catch {
          // Keep tearing down the rest.
        }
        try {
          disposeSection()
        } catch {
          // Keep tearing down the rest.
        }
        removeStyleTag(SECTION_STYLE_ID)
        removeStyleTag(PINNED_ROW_STYLE_ID)
        // Restore the host snapshot getter so the list falls back to the host
        // order the moment the switch is turned off.
        if (model.getSnapshot !== base) model.getSnapshot = base
        model.__sidebarRecencyInstalled = false
        try {
          notifyWorkspaceSubscribers()
        } finally {
          captured.restore()
        }
      }
    }

    return {
      inject: ['workspaces', 'sessions'],
      apply(ctx, options) {
        try {
          return install(ctx, options)
        } catch (error) {
          console.error('[dsh-awesome-workspace-ux] install failed:', error)
          return undefined
        }
      },
    }
  },
})
