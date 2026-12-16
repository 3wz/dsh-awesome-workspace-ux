window.__ModuleLoader__.load({
  id: 'dsh-awesome-workspace-ux',
  factory(require) {
    /*
     * One bundle, three feature plugins over the shipped sidebar, driven by five
     * independent switches:
     *
     *   ordering  workspace groups follow recent activity
     *   pins      right-click a workspace to pin it; pinned gaps float to the top
     *   shelf     the pinned sessions collected in a 「置顶区」 above the list
     *   colors    one wash per workspace so a group reads as a block
     *   marks     a wireless badge on remote workspaces
     *   composer  the current workspace's name under the composer input
     *
     * `pins` is deliberately separate from `ordering`: pinning works with the
     * host's own order too. Everything is off-switchable from this bundle's own
     * settings page. These are plain patches over documented-but-internal
     * contracts (\`data-row-key\`, \`data-sidebar-list-area\`, the workspace
     * snapshot store), so \`apply\` ends with a self-check that reports rather
     * than throws.
     */
    const h = (type, props, children) => require('react').createElement(type, props, children)
    
    // ── ordering: src/recency.js ─────────────────────────────────────────────────────
    function orderingFeature() {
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
      return value.replace(/["\\]/g, '\\/*__FEATURES__*/')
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


    const plugin = {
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
      return plugin
    }

    // ── colors: src/identity.js ─────────────────────────────────────────────────────
    function colorsFeature() {
    /*
     * Which workspace a session belongs to is genuinely hard to read in the
     * shipped sidebar: every row looks the same, and a remote workspace only
     * shows up as the small server dot dsh-remote adds to its session rows.
     * This plugin paints one colour per workspace (the whole group, header and
     * rows together) and badges a remote workspace with a link on its folder.
     *
     * It is a stylesheet, not a component: the sidebar's DOM already carries
     * `data-row-key="workspace:<id>"` on the group header, and each group's
     * container is that header's parent, so a generated stylesheet can address a
     * whole group without touching the shipped tree.
     */

    /* ── constants ──────────────────────────────────────────────────────────── */

    /**
     * Washes for large areas, spaced around the hue wheel: at 12% over the
     * sidebar background they stay light but tell neighbouring groups apart.
     */
    const WASH_PALETTE = [
      '#4a7fd4', // blue
      '#3aa6a0', // teal
      '#57a862', // green
      '#a3b13b', // lime
      '#d99a2e', // amber
      '#d4705e', // coral
      '#c9679c', // pink
      '#8a6fd0', // violet
    ]

    /**
     * How much palette colour is blended onto the sidebar background. Remote
     * workspaces go a little stronger so a mirror reads as its own block even
     * when its neighbours are local.
     */
    const LOCAL_ALPHA = 0.09
    // A remote workspace is told apart by its badge, not by a heavier wash: the
    // same tint keeps one palette reading evenly across the list.
    const REMOTE_ALPHA = LOCAL_ALPHA
    const REFRESH_MS = 60000

    /* ── pure helpers (tested by test/identity.test.mjs) ────────────────────── */

    /** Separator-aware path key: Windows folds case and separators, POSIX keeps case. */
    function pathKey(value) {
      const raw = String(value == null ? '' : value)
      if (!raw) return { windows: false, key: '' }
      const windows = /^(?:[a-z]:[\\/]|[a-z]:$|[\\/]{2})/i.test(raw)
      const trimmed = raw.replace(/[\\/]+$/, '')
      return { windows, key: windows ? trimmed.replace(/\\/g, '/').toLowerCase() : (trimmed || '/') }
    }

    /** The mirror whose directory contains `cwd`, deepest match first; null for local paths. */
    function mirrorForCwd(cwd, mirrors) {
      const base = pathKey(cwd)
      if (!base.key) return null
      const list = Array.isArray(mirrors) ? mirrors : []
      let best = null
      let bestKey = ''
      for (const mirror of list) {
        const dir = pathKey(mirror && mirror.dir)
        if (!dir.key || dir.windows !== base.windows) continue
        if (base.key !== dir.key) {
          if (dir.key === '/') {
            if (!base.key.startsWith('/')) continue
          } else if (!base.key.startsWith(dir.key) || base.key.charAt(dir.key.length) !== '/') {
            continue
          }
        }
        if (dir.key.length > bestKey.length) {
          best = mirror
          bestKey = dir.key
        }
      }
      return best
    }

    /**
     * dsh-remote mirrors live under $DSH_HOME/remote-workspaces/<host-dir>/…, so
     * the path alone identifies a remote workspace even when the bindings
     * request is unavailable.
     */
    function remoteSegment(path) {
      if (typeof path !== 'string' || path === '') return ''
      const match = /(?:^|[\\/])remote-workspaces[\\/]([^\\/]+)(?:[\\/]|$)/.exec(path)
      return match ? match[1] : ''
    }

    function hashOf(value) {
      let hash = 2166136261
      const text = String(value == null ? '' : value)
      for (let index = 0; index < text.length; index += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(index), 16777619) >>> 0
      }
      return hash
    }

    /**
     * One colour per workspace, with neighbours never alike.
     *
     * A hash alone would be stable but collide, and with only eight slots two
     * adjacent groups sharing a hue makes the sidebar look like one big block.
     * So the walk keeps the hash as the resting slot and only steps aside when
     * the previous group in *display order* already took it — which is all that
     * matters visually, and it keeps every other group free to reuse a hue.
     */
    function assignColors(workspaces, palette) {
      const colors = new Map()
      const slots = Array.isArray(palette) ? palette : WASH_PALETTE
      if (slots.length === 0) return colors
      let previous = -1
      for (const workspace of Array.isArray(workspaces) ? workspaces : []) {
        const id = workspace && workspace.workspaceId
        if (typeof id !== 'string' || id === '' || colors.has(id)) continue
        let slot = hashOf(id) % slots.length
        if (slots.length > 1 && slot === previous) slot = (slot + 1) % slots.length
        colors.set(id, slots[slot])
        previous = slot
      }
      return colors
    }

    function hexToRgba(hex, alpha) {
      const match = /^#([0-9a-f]{6})$/i.exec(String(hex || ''))
      if (!match) return 'transparent'
      const value = parseInt(match[1], 16)
      return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`
    }

    /**
     * Blend a palette colour onto the sidebar's own background so the result is
     * opaque: a nested workspace then paints over its parent instead of letting
     * the parent hue bleed through.
     */
    function opaqueTint(hex, base, alpha) {
      const match = /^#([0-9a-f]{6})$/i.exec(String(hex || ''))
      if (!match || !Array.isArray(base) || base.length !== 3) return ''
      const value = parseInt(match[1], 16)
      const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255]
      const mixed = channels.map((channel, index) => Math.round(channel * alpha + base[index] * (1 - alpha)))
      return `rgb(${mixed[0]}, ${mixed[1]}, ${mixed[2]})`
    }

    function attr(value) {
      return String(value).replace(/["\\]/g, '\\/*__FEATURES__*/')
    }

    /**
     * The whole stylesheet for one snapshot.
     * @returns {{css: string, workspaces: number, remote: number}}
     */
    function buildCss(input) {
      const workspaces = (Array.isArray(input && input.workspaces) ? input.workspaces : [])
        .filter(workspace => workspace && typeof workspace.workspaceId === 'string' && workspace.workspaceId !== '')
        // The pinned shelf is a view-only section raised by dsh-sidebar-recency, not
        // a real workspace: it stays neutral so it reads as a section header.
        .filter(workspace => workspace.workspaceId !== 'dsh-pinned-shelf')
      const mirrors = Array.isArray(input && input.mirrors) ? input.mirrors : []
      const palette = (input && input.palette) || WASH_PALETTE
      const base = Array.isArray(input && input.base) && input.base.length === 3 ? input.base : undefined
      const colors = assignColors(workspaces, palette)
      // Two independent switches paint here: the group wash and the remote
      // badge. When only one is on the stylesheet simply carries fewer rules.
      const wash = input?.wash !== false
      const marks = input?.marks !== false
      const rules = []
      let remote = 0
      for (const workspace of workspaces) {
        const id = attr(workspace.workspaceId)
        const color = colors.get(workspace.workspaceId)
        const isRemote = Boolean(mirrorForCwd(workspace.path, mirrors) || remoteSegment(workspace.path))
        if (isRemote) remote += 1
        // One workspace is one block: the group's own container is washed, so the
        // gaps between its rows carry the colour too. `:where()` keeps these
        // rules at specificity 0 so shipped hover/selection/drag still win.
        //
        // The header row is wrapped — the hover card renders its anchor inside a
        // span — so the container is the row's grandparent. That second form is
        // pinned to the group container's own class (its local name survives the
        // CSS-module hash) so it can never reach the scrolling list by mistake,
        // and both forms stop two levels down on purpose: a nested workspace sits
        // deeper than that, which keeps the parent's rule off the child's block.
        const group = [
          `:where(div:has(> [data-row-key="workspace:${id}"]))`,
          `:where(div[class*="groupSection"]:has(> * > [data-row-key="workspace:${id}"]))`,
        ].join(',')
        const alpha = isRemote ? REMOTE_ALPHA : LOCAL_ALPHA
        const fill = opaqueTint(color, base, alpha) || hexToRgba(color, alpha)
        // The wash and everything inside it are cut to one rounded rectangle.
        // Its left edge follows the tree indent only, so a depth-0 workspace
        // still spans the full sidebar width while a nested one is inset by
        // exactly one level per depth. Clipping the subtree also means a hovered
        // row can never paint past the colour. The box itself never moves, so no
        // row loses its alignment.
        const left = 'var(--dsh-workspace-indent, 0px)'
        if (wash) {
          // A slimmer radius than the window's own 16px: a sidebar block that
          // rounds as hard as the app frame reads like a card, not a group.
          // The 3px vertical inset is what separates two groups that sit next to
          // each other — the list has no gap of its own, so adjacent washes
          // would otherwise look like one continuous field.
          const edge = opaqueTint(color, base, 0.55) || hexToRgba(color, 0.55)
          rules.push(
            `${group}{background-color:${fill};` +
            `box-shadow:inset 2px 0 0 0 ${edge};` +
            `clip-path:inset(3px 0 3px ${left} round var(--dsh-workspace-wash-radius, 10px))}`,
          )
          // Let the maid-atelier skin own every workspace-row background: its
          // selected ribbon/hover states must not sit on top of our colour wash
          // (the wash made non-selected workspaces look selected).
          rules.push(
            `body[data-dsh-maid-atelier] ${group}{background-color:transparent!important;` +
            `box-shadow:none!important;clip-path:none!important}`,
          )
        }
        if (isRemote && marks) {
          // A remote workspace is a folder with a link badge on its top-right
          // corner; the folder slot is the header's first child.
          const folder = `[data-row-key="workspace:${id}"]>span:nth-child(1)`
          rules.push(`${folder}{position:relative}`)
          rules.push(`${folder}::after{content:"\u{1F6DC}";position:absolute;top:-2px;right:-2px;font-size:7.5px;line-height:1;pointer-events:none;text-shadow:0 0 2px var(--dsw-alias-bg-base, #fff)}`)
        }
      }
      return { css: rules.join('\n'), workspaces: workspaces.length, remote }
    }

    /** Same mount resolution dsh-remote uses, so the API and the bundle agree. */
    function apiPath(path) {
      try {
        if (window.location && window.location.protocol === 'dsh-app:') return '/api' + path
        const base = typeof document !== 'undefined' ? document.baseURI : ''
        if (!base) return path
        const baseUrl = new URL(base)
        if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') return path
        return new URL('.', baseUrl).pathname + path.replace(/^\/+/, '')
      } catch {
        return path
      }
    }

    /* ── install ────────────────────────────────────────────────────────────── */

    function install(ctx, options) {
      if (typeof document === 'undefined' || !document.head) return undefined
      const wash = options?.colors !== false
      const marks = options?.marks !== false
      if (!wash && !marks) return undefined
      const style = document.createElement('style')
      style.setAttribute('data-dsh-sidebar-identity', '')
      document.head.appendChild(style)

      const model = ctx.get('workspaces') && ctx.get('workspaces').list
      if (!model || typeof model.getSnapshot !== 'function') {
        style.remove()
        return undefined
      }

      const stats = { workspaces: 0, remote: 0, mirrors: 0, paints: 0, error: '' }
      let mirrors = []
      let lastCss = ''
      let retryPending = false
      let themeTimer = 0
      let themeFollow = 0

      /**
       * The opaque fill is the palette colour blended onto whatever the sidebar
       * background happens to be, so the whole stylesheet is only valid for one
       * theme. Switching to dark therefore needs a repaint, and the repaint has
       * to read the new background *after* the shell has painted it — hence the
       * short delay and the second pass.
       */
      function scheduleRepaint() {
        if (themeTimer) window.clearTimeout(themeTimer)
        themeTimer = window.setTimeout(() => {
          themeTimer = 0
          paint()
          if (themeFollow) window.clearTimeout(themeFollow)
          themeFollow = window.setTimeout(() => {
            themeFollow = 0
            paint()
          }, 300)
        }, 120)
      }

      function readBackground(element) {
        const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/.exec(
          window.getComputedStyle(element).backgroundColor,
        )
        if (!match) return undefined
        const alpha = match[4] === undefined ? 1 : Number(match[4])
        return alpha > 0.5 ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined
      }

      /**
       * The surface the washes are blended onto. It must be read *outside* any
       * painted group, otherwise a repaint (after a theme switch) would blend the
       * new fill over the old one and every group would drift darker each time.
       * The scroll container's ancestors are never washed; its rows are.
       */
      function sidebarBase() {
        try {
          const starts = []
          const list = document.querySelector('[data-sidebar-list-area]')
          if (list && list.parentElement) starts.push(list.parentElement)
          if (document.body) starts.push(document.body)
          if (document.documentElement) starts.push(document.documentElement)
          for (const start of starts) {
            let element = start
            let depth = 0
            while (element && depth < 10) {
              const base = readBackground(element)
              if (base) return base
              element = element.parentElement
              depth += 1
            }
          }
        } catch {
          // No layout yet: fall back to a translucent wash for this paint.
        }
        return undefined
      }

      function paint() {
        const snapshot = model.getSnapshot()
        const base = sidebarBase()
        // Before the first render there is no row to read a background from, so
        // the wash starts translucent; one delayed repaint upgrades it to the
        // opaque fill that keeps nested workspaces from bleeding through.
        if (!base && !retryPending) {
          retryPending = true
          window.setTimeout(() => {
            retryPending = false
            paint()
          }, 300)
        }
        const built = buildCss({
          workspaces: (snapshot && snapshot.items) || [],
          mirrors,
          palette: WASH_PALETTE,
          base,
          wash,
          marks,
        })
        stats.workspaces = built.workspaces
        stats.remote = built.remote
        stats.mirrors = mirrors.length
        stats.paints += 1
        if (built.css !== lastCss) {
          lastCss = built.css
          style.textContent = built.css
        }
        window.__dshSidebarIdentity = stats
      }

      function loadMirrors() {
        return Promise.resolve()
          .then(() => fetch(apiPath('dsh-remote/bindings'), { credentials: 'include' }))
          .then(response => (response && response.ok ? response.json() : undefined))
          .then(body => {
            if (!body || !Array.isArray(body.mirrors)) return
            mirrors = body.mirrors
            paint()
          })
          .catch(error => {
            // No dsh-remote (or no mirrors yet) simply means path-only detection.
            stats.error = String((error && error.message) || error)
          })
      }

      let pending = 0
      const unsubscribe = typeof model.subscribe === 'function'
        ? model.subscribe(() => {
          // Coalesce bursts: one repaint per frame-ish is plenty.
          if (pending) return
          pending = window.setTimeout(() => {
            pending = 0
            paint()
          }, 60)
        })
        : undefined

      // Every opaque fill is the palette colour blended onto the sidebar's own
      // background, so a theme switch invalidates the whole stylesheet. Follow
      // both the document's theme attributes and the OS colour scheme.
      let media
      const themeObserver = typeof MutationObserver === 'function' && typeof document.documentElement === 'object'
        ? new MutationObserver(scheduleRepaint)
        : undefined
      if (themeObserver) {
        try {
          themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class', 'style', 'data-theme', 'data-dsw-theme', 'data-color-scheme'],
          })
        } catch {
          // An unsupported filter just means no theme following on this build.
        }
      }
      try {
        media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : undefined
        if (media && typeof media.addEventListener === 'function') media.addEventListener('change', scheduleRepaint)
        else media = undefined
      } catch {
        media = undefined
      }

      paint()
      loadMirrors()
      const timer = window.setInterval(loadMirrors, REFRESH_MS)

      const dispose = () => {
        if (pending) window.clearTimeout(pending)
        if (themeTimer) window.clearTimeout(themeTimer)
        if (themeFollow) window.clearTimeout(themeFollow)
        if (themeObserver) themeObserver.disconnect()
        if (media) media.removeEventListener('change', scheduleRepaint)
        window.clearInterval(timer)
        if (typeof unsubscribe === 'function') unsubscribe()
        style.remove()
      }
      if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-sidebar-identity.stylesheet')
      else window.addEventListener('beforeunload', dispose)

      console.info(
        '[dsh-awesome-workspace-ux] colors:'
        + ` wash=${wash} marks=${marks}`,
      )
      return dispose
    }

    // Published at load time so the harness can test the stylesheet builder
    // without a live renderer.
    if (typeof window !== 'undefined') {
      window.__dshSidebarIdentityPure = {
        pathKey,
        mirrorForCwd,
        remoteSegment,
        hashOf,
        assignColors,
        opaqueTint,
        buildCss,
        palette: WASH_PALETTE,
      }
    }


    const plugin = {
      inject: ['workspaces'],
      apply(ctx, options) {
        try {
          return install(ctx, options)
        } catch (error) {
          console.error('[dsh-awesome-workspace-ux] colors install failed:', error)
          return undefined
        }
      },
    }
      return plugin
    }

    // ── composer: src/composer.js ─────────────────────────────────────────────────────
    function composerFeature() {
    const React = require('react')
    // Shared UI primitives are in the browser's module table; if a future build
    // drops them the chip simply renders without its folder glyph.
    let primitives
    try {
      primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch {
      primitives = {}
    }
    // Portals let the hover card escape the composer's clipping box; if the
    // module table ever drops react-dom the chip still renders, just untipped.
    let reactDom
    try {
      reactDom = require('react-dom')
    } catch {
      reactDom = null
    }
    const h = React.createElement

    /** Only the workspace is shown: the mode already sits in the session header. */
    const COPY = {
      zh: { workspace: '工作区', copied: '已复制路径', copyPath: '复制工作区路径' },
      en: { workspace: 'Workspace', copied: 'Path copied', copyPath: 'Copy workspace path' },
    }

    /**
     * Put text on the clipboard, falling back to the old selection trick when the
     * async clipboard API is unavailable (it needs a secure context, and the
     * desktop shell is not always one).
     */
    function copyText(text) {
      if (typeof text !== 'string' || text === '') return Promise.resolve(false)
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          return navigator.clipboard.writeText(text).then(() => true, () => legacyCopy(text))
        }
      } catch {
        // fall through to the legacy path
      }
      return Promise.resolve(legacyCopy(text))
    }

    function legacyCopy(text) {
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
        area.remove()
        return ok
      } catch {
        return false
      }
    }

    /** Last path segment of a workspace directory. */
    function baseName(path) {
      if (typeof path !== 'string') return ''
      const trimmed = path.replace(/[\\/]+$/, '')
      // A bare root keeps its separator; it is the only name the path has.
      if (!trimmed) return /^[\\/]+$/.test(path) ? (path.includes('\\') ? '\\' : '/') : ''
      const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
      return cut === -1 ? trimmed : trimmed.slice(cut + 1)
    }

    /** Two directory paths naming the same place, tolerating a trailing separator. */
    function samePath(left, right) {
      if (typeof left !== 'string' || typeof right !== 'string') return false
      if (left === right) return true
      return left.replace(/[\\/]+$/, '') === right.replace(/[\\/]+$/, '')
    }

    /** What the chip shows for one session, or null when there is nothing to show yet. */
    function pick(sessionsState, workspacesState, sessionId) {
      if (!sessionsState || !sessionId) return null
      const summary = sessionsState.byId && sessionsState.byId[sessionId]
      if (!summary || summary.blank === true) return null
      const items = (workspacesState && workspacesState.items) || []
      const workspaceId = summary.workspaceId
      let workspace = workspaceId === undefined ? undefined : items.find(w => w && w.workspaceId === workspaceId)
      if (!workspace) {
        const cwd = summary.cwd
        if (typeof cwd === 'string' && cwd !== '') {
          workspace = items.find(w => w && samePath(w.path, cwd))
          if (!workspace) {
            const name = baseName(cwd)
            if (name) workspace = { title: name, path: cwd }
          }
        }
      }
      if (!workspace) return null
      const title = (typeof workspace.title === 'string' && workspace.title.trim()) || baseName(workspace.path) || ''
      if (!title) return null
      return { title, path: typeof workspace.path === 'string' ? workspace.path : '' }
    }

    function readLanguage(locale) {
      if (!locale || typeof locale.getLocale !== 'function') return 'zh'
      try {
        const value = locale.getLocale()
        const tag = typeof value === 'string' ? value : value && value.locale
        return typeof tag === 'string' && /^en/i.test(tag) ? 'en' : 'zh'
      } catch {
        return 'zh'
      }
    }

    /**
     * Styled after the permission selector beside it (`.trigger` in
     * @deepseek-ai/dsh-client-ui-permission-presets): same 28px row height,
     * radius, 13/500 type and 14px icon, so the tool row reads as one family.
     */
    const CHIP = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 4,
      boxSizing: 'border-box',
      height: 28,
      minWidth: 0,
      maxWidth: 220,
      padding: '0 8px',
      borderRadius: 'var(--dsw-radius-sm)',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: 13,
      fontWeight: 500,
      lineHeight: '20px',
      cursor: 'pointer',
      userSelect: 'none',
    }

    const ICON = {
      flex: 'none',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 14,
      height: 14,
    }

    const LABEL = {
      minWidth: 0,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    }

    /** Hover card surface, matching the app's own hover cards. */
    const TIP = {
      position: 'fixed',
      zIndex: 2147483000,
      maxWidth: 360,
      padding: '6px 9px',
      borderRadius: 'var(--dsw-radius-sm, 8px)',
      background: 'var(--dsw-alias-hovercard-bg, #fff)',
      color: 'var(--dsw-alias-hovercard-label-primary, inherit)',
      boxShadow: '0 6px 20px rgba(0, 0, 0, .16)',
      fontSize: 12,
      lineHeight: '17px',
      pointerEvents: 'none',
      whiteSpace: 'normal',
      wordBreak: 'break-word',
    }

    /** Rough width the card wants when deciding which side of the chip it fits. */
    const TIP_WIDTH = 300

    const TIP_PATH = {
      display: 'block',
      marginTop: 2,
      fontSize: 11,
      color: 'var(--dsw-alias-hovercard-label-tertiary, inherit)',
      wordBreak: 'break-all',
    }

    function WorkspaceChip(props) {
      const useSessions = props.useSessions
      const useWorkspaces = props.useWorkspaces
      const sessionsState = useSessions(s => s)
      const workspacesState = useWorkspaces(s => s)
      const copy = COPY[readLanguage(props.locale)] || COPY.zh
      const anchor = React.useRef(null)
      const [tip, setTip] = React.useState(null)
      const [copied, setCopied] = React.useState(false)
      const copiedTimer = React.useRef(0)
      React.useEffect(() => () => {
        if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
      }, [])
      const info = React.useMemo(
        () => pick(sessionsState, workspacesState, props.sessionId),
        [sessionsState, workspacesState, props.sessionId],
      )

      // The label is ellipsised at 220px, so hovering hands back the full name
      // (the path sits underneath to tell same-named workspaces apart). The card
      // is fixed-positioned off the chip's box: the composer clips its children,
      // and a scrolled-away anchor must not leave the card behind.
      React.useEffect(() => {
        if (!tip) return undefined
        const dismiss = () => setTip(null)
        window.addEventListener('scroll', dismiss, true)
        window.addEventListener('resize', dismiss)
        return () => {
          window.removeEventListener('scroll', dismiss, true)
          window.removeEventListener('resize', dismiss)
        }
      }, [tip])

      if (!info) return null
      // The card sits to the right of the chip (it is short and the composer is
      // tall, so a card above covers the conversation text). When there is no
      // room on the right it flips to the left of the chip instead of clipping.
      const open = () => {
        const box = anchor.current?.getBoundingClientRect()
        if (!box) return
        const gap = 10
        const toRight = box.right + gap + TIP_WIDTH <= (window.innerWidth || 0)
        setTip({
          left: toRight ? box.right + gap : box.left,
          top: box.top + box.height / 2,
          transform: toRight ? 'translateY(-50%)' : 'translate(calc(-100% - 10px), -50%)',
        })
      }
      const copyPath = () => {
        if (!info.path) return
        copyText(info.path).then(ok => {
          if (!ok) return
          setCopied(true)
          if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
          copiedTimer.current = window.setTimeout(() => {
            copiedTimer.current = 0
            setCopied(false)
          }, 1200)
        })
      }
      const Folder = primitives.IconFolderCloseRegular
      const chip = h('span', {
        key: 'chip',
        ref: anchor,
        style: CHIP,
        role: 'button',
        tabIndex: 0,
        title: copy.copyPath,
        onMouseEnter: open,
        onMouseLeave: () => setTip(null),
        onClick: copyPath,
        onKeyDown: (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          copyPath()
        },
        'aria-label': `${copy.workspace}: ${info.title}`,
      }, [
        h('span', { key: 'icon', style: ICON }, Folder ? h(Folder, { size: 14 }) : null),
        h('span', { key: 'label', style: LABEL }, copied ? copy.copied : info.title),
      ])
      if (!tip || !reactDom?.createPortal) return chip
      return h(React.Fragment, null, [
        chip,
        reactDom.createPortal(
          h('span', {
            key: 'tip',
            role: 'tooltip',
            style: { ...TIP, left: tip.left, top: tip.top, transform: tip.transform },
          }, [
            h('span', { key: 'name', style: { display: 'block' } }, info.title),
            info.path ? h('span', { key: 'path', style: TIP_PATH }, info.path) : null,
          ]),
          document.body,
        ),
      ])
    }

    /* ── plugin ─────────────────────────────────────────────────────────────── */

    let localeService

    function install(ctx) {
      localeService = ctx.get('locale')
      let unregister = null
      const disposeInject = ctx.slots.inject('conversation.input.left', () => {
        unregister = ctx.slots.register({
          name: 'conversation.input.left',
          id: 'session-workspace',
          order: 10,
          inject: (sessionId, actions) => ({ sessionId, locale: localeService, actions }),
        }, WorkspaceChip)
        return unregister
      })
      console.info('[dsh-awesome-workspace-ux] composer: workspace chip installed in the tool row')
      return () => {
        try {
          if (typeof unregister === 'function') unregister()
        } catch {
          // Already gone.
        }
        try {
          if (typeof disposeInject === 'function') disposeInject()
        } catch {
          // Already gone.
        }
      }
    }

    const plugin = {
      name: 'dsh-composer-context',
      inject: ['slots', 'sessions', 'workspaces', 'locale'],
      apply(ctx) {
        try {
          return install(ctx)
        } catch (error) {
          console.error('[dsh-awesome-workspace-ux] composer install failed', error)
          return undefined
        }
      },
    }

    // Published at load time so the harness can test the chip logic without a
    // live renderer; harmless in the browser.
    if (typeof window !== 'undefined') {
      window.__dshComposerContext = { baseName, pick, copyText }
    }


    return plugin
      return plugin
    }

    // `switches` is what the settings page renders and what `active`/`options`
    // read; a feature with no switch of its own would always be on.
    const FEATURES = [
      {
        key: 'ordering',
        switches: ['ordering', 'pins', 'shelf'],
        plugin: orderingFeature(),
        active: (values) => values.ordering || values.pins || values.shelf,
        options: (values) => ({ recency: values.ordering, pins: values.pins, shelf: values.shelf }),
      },
      {
        key: 'colors',
        switches: ['colors', 'marks'],
        plugin: colorsFeature(),
        active: (values) => values.colors || values.marks,
        options: (values) => ({ colors: values.colors, marks: values.marks }),
      },
      {
        key: 'composer',
        switches: ['composer'],
        plugin: composerFeature(),
        active: (values) => values.composer,
      },
    ]

    // Display order on the settings page; independent of which plugin owns it.
    const SWITCHES = ['ordering', 'colors', 'marks', 'shelf', 'pins', 'composer']

    /* ── feature switches ───────────────────────────────────────────────────── */

    const FEATURE_KEY = 'dsh-awesome-workspace-ux.features'
    // The switch set used to live under the earlier package names; read it once
    // so a rename does not silently turn a disabled feature back on.
    const FEATURE_LEGACY_KEYS = ['dsh-workspace-lens.features', 'dsh-sidebar-plus.features']
    const DEFAULTS = { ordering: true, colors: true, marks: true, shelf: true, pins: true, composer: true }
    const NS = 'dsh-awesome-workspace-ux'

    const DICT = {
      zh: {
        'section.nav': '工作区优化',
        'section.title': '工作区优化',
        'ordering.title': '按最近活动排序工作区',
        'ordering.description':
          '工作区之间按最近更新排序。要让顺序真正体现出来，请在侧栏「视图选项」里把分组方式设为「按工作区」或「按工作区树」、排序方式设为「最近更新」；这里不改动你的视图设置。',
        'pins.title': '工作区置顶',
        'pins.description':
          '右键工作区可置顶，或悬停时点行尾的图钉；置顶的始终排在列表最前，不受排序方式影响，可拖动调整顺序。',
        'shelf.title': '置顶区',
        'shelf.description': '把置顶的对话汇总到「工作区」上方的一个区块里，可拖动调整顺序。',
        'colors.title': '工作区配色',
        'colors.description': '每个工作区整块上色，相邻工作区颜色错开。',
        'marks.title': '远程工作区标记',
        'marks.description': '远程工作区的文件夹右上角显示无线角标。',
        'composer.title': '输入框下方显示工作区',
        'composer.description': '在权限选项右侧显示当前工作区名称，点击可复制路径。',
        'restart.hint': '切换如不生效，可手动刷新。',
        'restart.action': '刷新',
      },
      en: {
        'section.nav': 'Workspace',
        'section.title': 'Workspace extras',
        'ordering.title': 'Order workspaces by recent activity',
        'ordering.description':
          'Workspaces sort by their latest activity. For that order to show, pick "Last updated" under View options in the sidebar; your view settings are never changed for you.',
        'pins.title': 'Pin workspaces',
        'pins.description':
          'Right-click a workspace to pin it, or hover the pin at the end of its row. Pinned workspaces always sit at the top, whatever the sort order, and can be dragged into place.',
        'shelf.title': 'Pinned section',
        'shelf.description': 'Collect pinned conversations into one block above the workspace list.',
        'colors.title': 'Workspace colours',
        'colors.description': 'One wash per workspace, with neighbouring colours kept apart.',
        'marks.title': 'Remote workspace marks',
        'marks.description': 'Remote folders carry a wireless badge in the corner.',
        'composer.title': 'Show the workspace under the composer',
        'composer.description': 'The current workspace sits beside the permission selector; click to copy its path.',
        'restart.hint': 'If a switch does not take effect, refresh the window.',
        'restart.action': 'Refresh',
      },
    }

    let features = null
    const listeners = new Set()

    function readFeatures() {
      let stored = {}
      try {
        const raw = window.localStorage ? readRawSwitch() : null
        const parsed = raw ? JSON.parse(raw) : null
        if (parsed && typeof parsed === 'object') stored = parsed
      } catch {
        stored = {}
      }
      const next = { ...DEFAULTS }
      for (const key of Object.keys(DEFAULTS)) {
        if (typeof stored[key] === 'boolean') next[key] = stored[key]
      }
      return next
    }

    /** This package's switch set, falling back to the pre-rename key. */
    function readRawSwitch() {
      const own = window.localStorage.getItem(FEATURE_KEY)
      if (own !== null) return own
      for (const key of FEATURE_LEGACY_KEYS) {
        const legacy = window.localStorage.getItem(key)
        if (legacy === null) continue
        try {
          window.localStorage.setItem(FEATURE_KEY, legacy)
        } catch {
          // Readable but not writable: still honour the stored switches.
        }
        return legacy
      }
      return null
    }

    function featureStore() {
      if (features) return features
      features = { value: readFeatures(), listeners }
      return features
    }

    function setFeature(key, enabled) {
      if (!(key in DEFAULTS)) return
      const store = featureStore()
      const next = { ...store.value, [key]: Boolean(enabled) }
      store.value = next
      try {
        if (window.localStorage) window.localStorage.setItem(FEATURE_KEY, JSON.stringify(next))
      } catch {
        // A disabled storage still switches for this session.
      }
      for (const listener of Array.from(store.listeners)) {
        try {
          listener()
        } catch (error) {
          console.error('[dsh-awesome-workspace-ux] switch listener failed:', error)
        }
      }
      status.features = next
    }

    const featureHook = {
      getSnapshot: () => featureStore().value,
      subscribe(listener) {
        store().listeners.add(listener)
        return () => store().listeners.delete(listener)
      },
    }
    const store = () => featureStore()

    /* ── settings page ──────────────────────────────────────────────────────── */

    const PAGE = { display: 'flex', flexDirection: 'column', width: '100%' }
    const PAGE_HEAD = { paddingBottom: 4 }
    const PAGE_TITLE = { fontSize: 14, lineHeight: '20px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' }
    const PAGE_HINT = { marginTop: 4, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' }
    const PAGE_HINT_TEXT = { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' }
    const HINT_ROW = { marginTop: 4, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }
    const REFRESH = { flex: 'none', height: 24, padding: '0 10px', cursor: 'pointer', fontSize: 12,
      lineHeight: '18px', color: 'var(--dsw-alias-label-primary)',
      background: 'var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.04))',
      border: '1px solid var(--dsw-alias-border-subtle, rgba(0, 0, 0, 0.08))',
      borderRadius: 'var(--dsw-radius-sm, 8px)' }
    const ROW = { display: 'flex', alignItems: 'center', gap: 24, padding: '16px 0', borderTop: '1px solid var(--dsw-alias-border-subtle, rgba(0, 0, 0, 0.08))' }
    const ROW_TEXT = { flex: 1, minWidth: 0 }
    const ROW_TITLE = { fontSize: 14, lineHeight: '20px', color: 'var(--dsw-alias-label-primary)' }
    const ROW_DESC = { marginTop: 4, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' }
    const ICON_BOX = { display: 'inline-flex' }

    function FeatureRow(props) {
      let primitives = {}
      try {
        primitives = require('@deepseek-ai/dsh-client-ui-primitives')
      } catch {
        primitives = {}
      }
      const Switch = primitives.Switch
      return h('div', { style: ROW }, [
        h('div', { key: 'text', style: ROW_TEXT }, [
          h('div', { key: 'title', style: ROW_TITLE }, props.title),
          h('div', { key: 'desc', style: ROW_DESC }, props.description),
        ]),
        Switch
          ? h(Switch, { key: 'switch', checked: props.enabled, label: props.title, onChange: props.onChange })
          : null,
      ])
    }

    /*
     * The switches get their own settings page rather than rows inside General:
     * the bundle touches the sidebar, the composer and the palette, so it does
     * not belong to any one shipped page.
     */
    function WorkspaceSection(props) {
      const React = require('react')
      const t = props.t
      const values = React.useSyncExternalStore(
        featureHook.subscribe,
        featureHook.getSnapshot,
        featureHook.getSnapshot,
      )
      const rows = SWITCHES.map(key => h(FeatureRow, {
        key,
        title: t(`${key}.title`),
        description: t(`${key}.description`),
        enabled: values[key] !== false,
        onChange: (next) => {
          setFeature(key, next)
          reboot()
        },
      }))
      return h('div', { style: PAGE }, [
        h('div', { key: 'head', style: PAGE_HEAD }, [
          h('div', { key: 'title', style: PAGE_TITLE }, t('section.title')),
          h('div', { key: 'hint', style: HINT_ROW }, [
            h('span', { key: 'text', style: PAGE_HINT_TEXT }, t('restart.hint')),
            // Escape hatch: a switch that lands mid-render can leave the page
            // half rebuilt, and reloading is the one thing that always fixes it.
            h('button', {
              key: 'refresh',
              type: 'button',
              style: REFRESH,
              onClick: () => window.location.reload(),
            }, t('restart.action')),
          ]),
        ]),
        ...rows,
      ])
    }

    const SECTION_ID = 'workspace-lens'

    function installSettingsSection(ctx) {
      if (!ctx.slots || typeof ctx.slots.inject !== 'function') return
      try {
        ctx.locale.register(NS, DICT)
      } catch (error) {
        console.warn('[dsh-awesome-workspace-ux] could not register dictionaries:', error)
      }
      const t = ctx.locale.bind(NS)
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: SECTION_ID,
        order: 25,
        label: () => t('section.nav'),
        inject: () => ({ t }),
      }, WorkspaceSection))
      // A nav icon of our own; the shell falls back to a generic one otherwise.
      try {
        const primitives = require('@deepseek-ai/dsh-client-ui-primitives')
        const Icon = primitives.IconWorkspaceTreeOutlineRegular
        if (Icon) {
          ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
            name: 'settings.section.icon',
            id: SECTION_ID,
          }, iconProps => h('span', { style: ICON_BOX }, h(Icon, { size: iconProps?.size || 16 }))))
        }
      } catch {
        // No icon: the shell's fallback is fine.
      }
    }

    /* ── contract self-check ────────────────────────────────────────────────── */

    const status = {
      bundle: 'dsh-awesome-workspace-ux',
      features: null,
      checks: {},
      failures: [],
      checkedAt: '',
    }

    const CONTRACTS = [
      { id: 'sidebarList', selector: '[data-sidebar-list-area]' },
      { id: 'workspaceRows', selector: '[data-row-key^="workspace:"]' },
      { id: 'groupContainers', selector: '[class*="groupSection"]' },
      { id: 'sessionRows', selector: '[data-row-key^="session:"]' },
    ]

    function runCheck(attempt) {
      const checks = {}
      for (const contract of CONTRACTS) {
        let found = false
        try {
          found = document.querySelector(contract.selector) !== null
        } catch {
          found = false
        }
        checks[contract.id] = found
      }
      const failures = CONTRACTS.filter(contract => !checks[contract.id]).map(contract => contract.id)
      // The sidebar may simply not be mounted yet (settings opened first, or a
      // narrow rail); retry a few times before calling the contract broken.
      if (failures.length > 0 && attempt < 5) {
        window.setTimeout(() => runCheck(attempt + 1), 1200)
        return
      }
      status.checks = checks
      status.failures = failures
      status.features = featureStore().value
      status.checkedAt = new Date().toISOString()
      publishStatus()
      if (failures.length > 0) {
        console.warn(
          `[dsh-awesome-workspace-ux] contract check failed: ${failures.join(', ')} — `
          + 'this DSH build renders the sidebar differently; features may be partially active.',
        )
      } else {
        console.info('[dsh-awesome-workspace-ux] contract check passed:', checks)
      }
    }

    /* ── feature lifecycle ──────────────────────────────────────────────────── */

    /*
     * Every feature's `apply` returns a disposer, so flipping a switch tears the
     * patches down and rebuilds only the ones that are on. That is why the
     * settings page never reloads the window: the document, the open session and
     * the scroll position all survive.
     */
    let live = null
    let pendingReboot = 0

    function boot(ctx) {
      const values = featureStore().value
      const disposers = []
      for (const feature of FEATURES) {
        if (!feature.active(values)) continue
        try {
          const dispose = feature.plugin.apply(ctx, feature.options ? feature.options(values) : undefined)
          if (typeof dispose === 'function') disposers.push(dispose)
        } catch (error) {
          console.error(`[dsh-awesome-workspace-ux] ${feature.key} failed to install:`, error)
        }
      }
      live = { ctx, disposers }
      status.features = values
      publishStatus()
    }

    function shutdown() {
      if (live === null) return
      const { disposers } = live
      live = null
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch (error) {
          console.error('[dsh-awesome-workspace-ux] feature teardown failed:', error)
        }
      }
    }

    /** Re-apply every feature against the switch set that is now stored. */
    function reboot() {
      const ctx = live ? live.ctx : null
      if (ctx === null) return
      // Coalesce: a settings page can flip several switches in a burst.
      if (pendingReboot) window.clearTimeout(pendingReboot)
      pendingReboot = window.setTimeout(() => {
        pendingReboot = 0
        const target = live ? live.ctx : null
        if (target === null) return
        shutdown()
        boot(target)
      }, 30)
    }

    /* ── plugin ─────────────────────────────────────────────────────────────── */

    const plugin = {
      name: 'dsh-awesome-workspace-ux',
      inject: ['slots', 'sessions', 'workspaces', 'locale'],
      apply(ctx) {
        boot(ctx)
        try {
          installSettingsSection(ctx)
        } catch (error) {
          console.error('[dsh-awesome-workspace-ux] settings page failed:', error)
        }
        try {
          window.setTimeout(() => runCheck(0), 900)
        } catch {
          // No timers (tests): the check is simply skipped.
        }
      },
    }

    /*
     * One publication point: the bundle was shipped under three names, and a
     * console opened before a rename should keep working.
     */
    function publishStatus() {
      if (typeof window === 'undefined') return
      window.__dshAwesomeWorkspaceUx = status
      window.__dshAwesomeWorkspaceUxApi = { readFeatures, setFeature, FEATURES, DEFAULTS, SWITCHES }
      window.__dshWorkspaceLens = status
      window.__dshWorkspaceLensApi = window.__dshAwesomeWorkspaceUxApi
      window.__dshSidebarPlus = status
      window.__dshSidebarPlusApi = window.__dshAwesomeWorkspaceUxApi
    }

    publishStatus()

    return plugin
  },
})

