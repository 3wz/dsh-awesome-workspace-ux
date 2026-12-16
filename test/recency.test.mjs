// Harness for client.js, the bundle assembled by build.mjs
// Loads the client half the way the browser does (__ModuleLoader__.load), applies
// it to a fake context, then checks the reordering behaviour.
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../src/recency.js', import.meta.url), 'utf8')

let factory
const storage = new Map()
const localStorage = {
  get length() { return storage.size },
  key: (i) => [...storage.keys()][i] ?? null,
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, v),
  removeItem: (k) => storage.delete(k),
}
globalThis.window = {
  __ModuleLoader__: { load: ({ id, factory: f }) => { globalThis.__loadedId = id; factory = f } },
  localStorage,
}
globalThis.console.info = () => {}
try {
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true })
} catch {
  // Node already exposes a read-only navigator; the title check below adapts.
}

new Function(source)()
if (typeof factory !== 'function') throw new Error('factory was not registered')

const now = Date.now()
const workspaces = [
  // "old-chat" was created first but has no recent activity
  { workspaceId: 'w-old', title: 'old', path: '/old', sessionIds: ['s-old-1'], createdAt: '', updatedAt: new Date(now - 9e6).toISOString() },
  // "quiet" has an ancient workspace stamp and ancient sessions
  { workspaceId: 'w-quiet', title: 'quiet', path: '/quiet', sessionIds: ['s-quiet-1'], createdAt: '', updatedAt: new Date(now - 8e6).toISOString() },
  // "hot" has the newest session
  { workspaceId: 'w-hot', title: 'hot', path: '/hot', sessionIds: ['s-hot-1', 's-hot-2'], createdAt: '', updatedAt: new Date(now - 7e6).toISOString() },
  // "mid" has a fresh workspace stamp but old sessions
  { workspaceId: 'w-mid', title: 'mid', path: '/mid', sessionIds: ['s-mid-1'], createdAt: '', updatedAt: new Date(now - 1e6).toISOString() },
]
const byId = {
  's-old-1': { id: 's-old-1', updatedAt: now - 9e6 },
  's-quiet-1': { id: 's-quiet-1', updatedAt: now - 5e6 },
  's-hot-1': { id: 's-hot-1', updatedAt: now - 3e6 },
  's-hot-2': { id: 's-hot-2', updatedAt: now - 2e3 }, // newest activity anywhere
  's-mid-1': { id: 's-mid-1', updatedAt: now - 4e6 },
}

let workspaceSnapshot = { items: workspaces, archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
const model = {
  getSnapshot() { return workspaceSnapshot },
  subscribe() { return () => {} },
}
const ctx = {
  get(name) {
    if (name === 'workspaces') return { list: model }
    if (name === 'sessions') return { list: { getSnapshot: () => ({ byId }) } }
    return undefined
  },
}

const plugin = factory(() => { throw new Error('no require expected') })
if (!Array.isArray(plugin.inject) || !plugin.inject.includes('workspaces') || !plugin.inject.includes('sessions')) {
  throw new Error(`unexpected inject: ${JSON.stringify(plugin.inject)}`)
}
plugin.apply(ctx)

// 1) identity stability: repeated calls on an unchanged source must return the same object.
const first = model.getSnapshot()
const second = model.getSnapshot()
if (first !== second) throw new Error('getSnapshot is not identity-stable — React would loop')

// 2) groups ordered by newest activity: hot (2s) > mid (1e6) > quiet (5e6) > old (9e6)
const order = first.items.map((w) => w.workspaceId)
const expected = ['w-hot', 'w-mid', 'w-quiet', 'w-old']
if (JSON.stringify(order) !== JSON.stringify(expected)) {
  throw new Error(`wrong order: ${JSON.stringify(order)}`)
}

// 3) manual mode must be left alone.
storage.set('dsh.workspace.view.v5', JSON.stringify({ orderBy: 'manual' }))
const manual = model.getSnapshot()
if (JSON.stringify(manual.items.map((w) => w.workspaceId)) !== JSON.stringify(workspaces.map((w) => w.workspaceId))) {
  throw new Error('manual order was rewritten')
}

// 4) scoped persist key (account suffix) is honoured too.
storage.clear()
storage.set('dsh.workspace.view.v5.acc-42', JSON.stringify({ orderBy: 'updated' }))
const scoped = model.getSnapshot()
if (scoped.items[0].workspaceId !== 'w-hot') throw new Error('scoped key not read')

// 5) a fresh session in a quiet workspace must move it to the top (signature-driven recompute).
byId['s-quiet-1'] = { id: 's-quiet-1', updatedAt: now + 10_000 }
const afterActivity = model.getSnapshot()
if (afterActivity.items[0].workspaceId !== 'w-quiet') {
  throw new Error(`activity change did not reorder: ${JSON.stringify(afterActivity.items.map((w) => w.workspaceId))}`)
}

// 6) already-ordered input keeps its own identity (no needless re-render).
workspaceSnapshot = { ...workspaceSnapshot, items: [...afterActivity.items] }
const stable = model.getSnapshot()
if (stable !== workspaceSnapshot) throw new Error('unchanged order should return the source snapshot')

// 7) reordering never injects a synthetic workspace: the pinned section is
//    rendered outside the list, so `items` must stay exactly the host's set.
workspaceSnapshot = { ...workspaceSnapshot, pinnedSessionIds: ['s-hot-2', 's-mid-1'] }
const withPins = model.getSnapshot()
if (withPins.items.length !== workspaceSnapshot.items.length) {
  throw new Error(`reorder changed the workspace count: ${withPins.items.length}`)
}
if (withPins.items.some((w) => w.workspaceId === 'dsh-pinned-shelf' || w.path === '/.dsh-pinned-shelf')) {
  throw new Error('a synthetic shelf group leaked into items')
}

const pure = globalThis.window.__dshSidebarRecencyPure

// 8) pinned rows are newest-first, and a pin whose summary has not arrived yet
//    still gets a row (the host knows it, the section must not flicker).
byId['s-mid-1'] = { id: 's-mid-1', updatedAt: now + 60_000, displayTitle: 'mid chat' }
byId['s-hot-2'] = { id: 's-hot-2', updatedAt: now - 2_000, displayTitle: 'hot chat' }
const rows = pure.pinnedRows({ pinnedSessionIds: ['s-hot-2', 's-mid-1', 's-unknown'] }, byId)
if (JSON.stringify(rows.map((r) => r.id)) !== JSON.stringify(['s-mid-1', 's-hot-2', 's-unknown'])) {
  throw new Error(`pinned rows are not newest-first: ${JSON.stringify(rows.map((r) => r.id))}`)
}
if (rows[0].title !== 'mid chat') throw new Error(`displayTitle not used: ${rows[0].title}`)
if (rows[2].title !== 's-unknown') throw new Error(`unsynced pin lost its id fallback: ${rows[2].title}`)
if (pure.pinnedRows({ pinnedSessionIds: [] }, byId).length !== 0) throw new Error('empty pin set must yield no rows')
if (pure.pinnedRows({}, byId).length !== 0) throw new Error('missing pin field must yield no rows')

// 9) relative time labels match the shipped row wording.
const at = (ms) => pure.relativeTime(now - ms, now, true)
if (at(1_000) !== '刚刚') throw new Error(`fresh session label: ${at(1_000)}`)
if (at(3 * 60_000) !== '3 分钟') throw new Error(`minutes label: ${at(3 * 60_000)}`)
if (at(22 * 3_600_000) !== '22 小时') throw new Error(`hours label: ${at(22 * 3_600_000)}`)
if (at(11 * 86_400_000) !== '11 天') throw new Error(`days label: ${at(11 * 86_400_000)}`)
if (at(70 * 86_400_000) !== '2 个月') throw new Error(`months label: ${at(70 * 86_400_000)}`)
if (pure.relativeTime(0, now, true) !== '') throw new Error('a missing stamp must not print a label')
if (pure.relativeTime(now - 3 * 3_600_000, now, false) !== '3h') throw new Error('english label is wrong')

// 10) the section styles target the section container, never the sidebar list,
//     and reuse the sidebar's row metrics.
const css = pure.sectionCss()
for (const needle of [
  '[data-dsh-pinned-section]',
  '.dsh-pinned-head',
  'var(--dsw-alias-label-tertiary)',
  'height:32px',
  'border-radius:var(--dsw-radius-md,12px)',
  'var(--dsw-alias-interactive-bg-hover)',
  'text-overflow:ellipsis',
]) {
  if (!css.includes(needle)) throw new Error(`section css is missing ${needle}`)
}
if (css.includes('data-row-key')) throw new Error('the section must not restyle workspace rows')
if (css.includes('display:contents')) throw new Error('display:contents would break the virtualized list')

// 11) the section is named in the user's language.
if (pure.sectionLabel() !== '置顶区' && pure.sectionLabel() !== 'Pinned') {
  throw new Error(`unexpected section label: ${pure.sectionLabel()}`)
}

// 12) a pinned workspace floats above the rest, and the remainder keeps the
//     active sort (最近更新).
storage.clear()
storage.set('dsh.workspace.view.v5', JSON.stringify({ orderBy: 'updated' }))
storage.set('dsh-awesome-workspace-ux.pinned-workspaces', JSON.stringify(['w-old']))
const pinnedUp = model.getSnapshot()
if (pinnedUp.items[0].workspaceId !== 'w-old') {
  throw new Error(`pinned workspace did not float up: ${JSON.stringify(pinnedUp.items.map((w) => w.workspaceId))}`)
}
if (JSON.stringify(pinnedUp.items.slice(1).map((w) => w.workspaceId)) !== JSON.stringify(['w-mid', 'w-quiet', 'w-hot'])) {
  throw new Error(`unpinned workspaces lost their recency order: ${JSON.stringify(pinnedUp.items.map((w) => w.workspaceId))}`)
}

// 13) pins also hold in 手动排序, where only the pinned half is lifted and the
//     rest keeps the host's committed order untouched.
storage.set('dsh.workspace.view.v5', JSON.stringify({ orderBy: 'manual' }))
const committed = workspaceSnapshot.items.map((w) => w.workspaceId)
const manualPinned = model.getSnapshot()
const expectedManual = ['w-old', ...committed.filter((id) => id !== 'w-old')]
if (JSON.stringify(manualPinned.items.map((w) => w.workspaceId)) !== JSON.stringify(expectedManual)) {
  throw new Error(`manual order not preserved under a pin: ${JSON.stringify(manualPinned.items.map((w) => w.workspaceId))}`)
}

// 14) clearing the pin set restores the manual order exactly.
storage.set('dsh-awesome-workspace-ux.pinned-workspaces', '[]')
const cleared = model.getSnapshot()
if (JSON.stringify(cleared.items.map((w) => w.workspaceId)) !== JSON.stringify(committed)) {
  throw new Error(`manual order was disturbed after unpinning: ${JSON.stringify(cleared.items.map((w) => w.workspaceId))}`)
}

// 15) storage junk never turns into a pinned workspace.
storage.set('dsh-awesome-workspace-ux.pinned-workspaces', '{"not":"an array"}')
if (pure.readPinnedWorkspaces().length !== 0) throw new Error('object payload became a pin set')
storage.set('dsh-awesome-workspace-ux.pinned-workspaces', JSON.stringify(['w-hot', 42, '', 'w-hot']))
const mixed = pure.readPinnedWorkspaces()
if (mixed.length !== 1 || mixed[0] !== 'w-hot') throw new Error(`junk pins kept: ${JSON.stringify(mixed)}`)

// 16) the section is a plain label between two identical hairlines — the pin
//     glyph is gone, and the block provides its own padding so an empty section
//     takes no space.
const cssText = pure.sectionCss()
if (cssText.includes('.dsh-pinned-pin')) throw new Error('the pin glyph rule must be gone')
if (!cssText.includes('.dsh-pinned-divider')) throw new Error('the divider rule must exist')
if (cssText.includes('padding:2px var(--dsh-sidebar-inline-padding, 8px) 6px') === false) {
  throw new Error('the block must own its padding so an empty section collapses')
}

// 17) every workspace row carries a pin marker, not just pinned ones: hovering
//     reveals it exactly like the pin on a session row, and pinned rows keep it
//     visible as the state indicator.
const marker = pure.pinnedRowCss(new Set(['w-hot', 'w"odd']))
if (marker.includes('[data-row-key^="workspace:"]>.dsh-workspace-pin-button{') === false) {
  throw new Error(`the hover marker for every row is missing: ${marker.slice(0, 160)}`)
}
if (marker.includes('opacity:0;transition:opacity .12s') === false) {
  throw new Error('the hover marker must be hidden until the row is hovered')
}
if (marker.includes('[data-row-key^="workspace:"]:hover>.dsh-workspace-pin-button') === false) {
  throw new Error('hovering must reveal the marker at full strength')
}
if (marker.includes('var(--dsw-alias-label-tertiary') === false) {
  throw new Error('the marker must use the same label colour as a session pin button')
}
// The marker is a real button: the maid-atelier skin owns both ::before and
// ::after on workspace rows, so a pseudo-element pin would be overwritten.
if (marker.includes('::after') || marker.includes('::before')) {
  throw new Error('the pin marker must not use a row pseudo-element')
}
if (marker.includes(`[data-row-key^="workspace:"]>.dsh-workspace-pin-button:hover{`) === false) {
  throw new Error('hovering the pin button must darken it to label-primary')
}
if (marker.includes('width:23px') === false) throw new Error('the marker box must reserve the extra gap')
if (marker.includes('[data-pinned="true"]{opacity:1}') === false) {
  throw new Error('a pinned workspace must keep its button visible')
}
if (marker.includes('.dsh-workspace-pin-body') === false || marker.includes('.dsh-workspace-pin-needle') === false) {
  throw new Error('the pin button must draw the outline/filled body and needle')
}
if (marker.includes('[data-row-key^="workspace:"]>[class*="_rowActions"]{order:1}') === false) {
  throw new Error('hover actions must be ordered before the marker')
}
if (marker.includes('order:2;display:inline-flex') === false) {
  throw new Error('the marker must own the far right edge (order 2) so hover never shifts it')
}
if (marker.includes('cursor:pointer') === false) {
  throw new Error('the marker is a plain toggle and must be a pointer')
}
// Skin-scoped adaptation for the pin button and the shelf.
if (marker.includes('body[data-dsh-maid-atelier]') === false) {
  throw new Error('the pin button needs a maid-atelier skin adaptation')
}
if (marker.includes('color:#d9bd83') === false) {
  throw new Error('the pin button must use the skin gold palette')
}
const shelfSkinCss = pure.sectionCss()
if (shelfSkinCss.includes('body[data-dsh-maid-atelier] [data-dsh-pinned-section] .dsh-pinned-head') === false) {
  throw new Error('the shelf title needs a maid-atelier adaptation')
}
if (shelfSkinCss.includes('body[data-dsh-maid-atelier] [data-dsh-pinned-section] .dsh-pinned-row') === false) {
  throw new Error('the shelf rows need a maid-atelier adaptation')
}
if (source.includes('[data-row-key^="workspace:"]::after') === true) {
  throw new Error('the old pseudo-element pin must be gone')
}
if (source.includes('installWorkspacePinButtons') === false || source.includes('dsh-workspace-pin-button') === false) {
  throw new Error('the real pin button sync pass is missing')
}

// 18) the marker is clickable through hit-testing: only the row's own last
//     ~21px counts, so clicking the title or the hover buttons is untouched.
const rowRect = { right: 240, top: 0, bottom: 32 }
if (pure.inPinZone(rowRect, 226) !== true) throw new Error('a click on the marker was missed')
if (pure.inPinZone(rowRect, 240) !== true) throw new Error('the very right edge must count')
if (pure.inPinZone(rowRect, 200) !== false) throw new Error('a click on the title must not toggle the pin')
if (pure.inPinZone(rowRect, 260) !== false) throw new Error('a click outside the row must not toggle the pin')
// The zone is 28px wide so the marker is easy to hit: 28 in counts, 29 does not.
if (pure.inPinZone(rowRect, 212) !== true) throw new Error('the marker zone must reach 28px in')
if (pure.inPinZone(rowRect, 211) !== false) throw new Error('the marker zone must stop at 28px')
// A click on a hover button is never a marker click, even inside the zone.
if (source.includes("closest('button') !== null") === false) {
  throw new Error('hover buttons must keep their own clicks')
}
if (source.includes("closest('[class*=\"_rowActions\"]') === null") === false) {
  throw new Error('only the actions container counts as extra marker space')
}

// 19) the pinned half shows the stored order: pinning puts the workspace at the
//     top, and dragging a pinned row rewrites that order.
storage.set('dsh.workspace.view.v5', JSON.stringify({ orderBy: 'updated' }))
storage.set('dsh-awesome-workspace-ux.pinned-workspaces', JSON.stringify(['w-quiet', 'w-old']))
const twoPins = model.getSnapshot()
const storedOrder = twoPins.items.slice(0, 2).map((w) => w.workspaceId)
if (JSON.stringify(storedOrder) !== JSON.stringify(['w-quiet', 'w-old'])) {
  throw new Error(`the pinned block must follow the stored order: ${JSON.stringify(storedOrder)}`)
}

// 20) dropping one pin on the other rewrites the stored order without touching
//     the host: this is the whole drag-and-drop path.
const afterDrop = pure.movePinned(['w-quiet', 'w-old'], 'w-old', 0)
if (JSON.stringify(afterDrop) !== JSON.stringify(['w-old', 'w-quiet'])) {
  throw new Error(`movePinned did not reorder: ${JSON.stringify(afterDrop)}`)
}
if (JSON.stringify(pure.movePinned(['a', 'b', 'c'], 'a', 2)) !== JSON.stringify(['b', 'c', 'a'])) {
  throw new Error('movePinned must clamp to the end of the list')
}
if (JSON.stringify(pure.movePinned(['a', 'b'], 'zzz', 0)) !== JSON.stringify(['a', 'b'])) {
  throw new Error('movePinned must ignore ids it does not hold')
}
storage.set('dsh-awesome-workspace-ux.pinned-workspaces', JSON.stringify(afterDrop))
const dropped = model.getSnapshot().items.slice(0, 2).map((w) => w.workspaceId)
if (JSON.stringify(dropped) !== JSON.stringify(['w-old', 'w-quiet'])) {
  throw new Error(`the dropped order must reach the list: ${JSON.stringify(dropped)}`)
}
// A host-side reorder must not undo the user's drag: the pin order wins.
const hostReordered = { ...workspaceSnapshot, items: workspaceSnapshot.items.slice().reverse() }
const pinOrderAfterHost = pure
  .reorder(hostReordered, byId, 'updated', ['w-old', 'w-quiet'], false)
  .items.map((w) => w.workspaceId)
  .slice(0, 2)
if (JSON.stringify(pinOrderAfterHost) !== JSON.stringify(['w-old', 'w-quiet'])) {
  throw new Error(`a host reorder must not override the pin order: ${JSON.stringify(pinOrderAfterHost)}`)
}

// 20b) 置顶区 has its own order: dragging a row inside the section persists it,
//      and unpinned-but-newer sessions still sort by activity after the dragged
//      ones.
const pinnedSnapshot = { pinnedSessionIds: ['s-old-1', 's-hot-2', 's-quiet-1'] }
if (JSON.stringify(pure.readPinnedSessionOrder()) !== JSON.stringify([])) {
  throw new Error('a fresh install must start with no session order')
}
pure.writePinnedSessionOrder(['s-quiet-1', 's-old-1'])
const orderedRows = pure.pinnedRows(pinnedSnapshot, byId, pure.readPinnedSessionOrder())
if (JSON.stringify(orderedRows.map((r) => r.id)) !== JSON.stringify(['s-quiet-1', 's-old-1', 's-hot-2'])) {
  throw new Error(`the section must honour the dragged order: ${JSON.stringify(orderedRows.map((r) => r.id))}`)
}
if (JSON.stringify(pure.movePinnedSession('s-quiet-1', 2)) !== JSON.stringify(['s-old-1', 's-quiet-1'])) {
  throw new Error('movePinnedSession must move the row')
}
// Without a stored order the section falls back to newest activity first. Note
// that an earlier step rewrote s-quiet-1's timestamp, so it is now the newest.
const recencyRows = pure.pinnedRows(pinnedSnapshot, byId, [])
if (JSON.stringify(recencyRows.map((r) => r.id)) !== JSON.stringify(['s-quiet-1', 's-hot-2', 's-old-1'])) {
  throw new Error(`recency fallback broke: ${JSON.stringify(recencyRows.map((r) => r.id))}`)
}
// 20b-1) the very first drag has no stored order yet, so the list is built from
//        the rows that are on screen; the dragged id is spliced in, not moved.
if (JSON.stringify(pure.insertPinned([], 's-a', 0)) !== JSON.stringify(['s-a'])) {
  throw new Error('a first drag must create the order from scratch')
}
if (JSON.stringify(pure.insertPinned(['s-a', 's-b'], 's-c', 1)) !== JSON.stringify(['s-a', 's-c', 's-b'])) {
  throw new Error('a new row must be spliced in at the drop index')
}
if (JSON.stringify(pure.insertPinned(['s-a', 's-b'], 's-a', 1)) !== JSON.stringify(['s-b', 's-a'])) {
  throw new Error('moving a row must not duplicate it')
}
if (JSON.stringify(pure.insertPinned(['s-a'], 's-a', 99)) !== JSON.stringify(['s-a'])) {
  throw new Error('an out-of-range index must clamp')
}

// The drop index is the row the pointer is above.
const boxes = [0, 32, 64].map((top) => ({ row: { getBoundingClientRect: () => ({ top, bottom: top + 32 }) } }))
if (pure.dropIndex(boxes, 5) !== 0) throw new Error('a drop above the first row must land first')
if (pure.dropIndex(boxes, 40) !== 1) throw new Error('a drop in the middle must land in the middle')
if (pure.dropIndex(boxes, 999) !== 3) throw new Error('a drop below the last row must land last')

// 20c) the drop marker copies the shipped session-drop recipe: the business
//      primary colour, two angled ticks and a 2px bar.
const dropLine = pure.dropLineBackground()
if (dropLine.includes('--dsw-alias-state-business-primary') === false) {
  throw new Error(`the drop line must use the shipped blue: ${dropLine.slice(0, 120)}`)
}
if (dropLine.includes('55deg') === false || dropLine.includes('125deg') === false) {
  throw new Error('both tick angles are part of the marker')
}
if (dropLine.includes('calc(100% - 4px) 2px') === false) {
  throw new Error('the bar is 2px tall, starting after the ticks')
}

// 21) the 「置顶区」 head is aligned to the host's 「工作区」 label by measuring it:
//     the rule keeps a sane default and pulls the head back out of the block's
//     inline padding so the two texts share one left edge.
const headRule = pure.sectionCss().split('.dsh-pinned-head{')[1] ?? ''
if (!headRule.includes('var(--dsh-pinned-head-pad, 9px)')) {
  throw new Error('the section head must use the measured indent')
}
if (!headRule.includes('margin-left:calc(-1 * var(--dsh-sidebar-inline-padding, 8px))')) {
  throw new Error('the head must cancel the block padding to reach the label edge')
}

// 22) a pin set written by an earlier package name is still read, and is copied
//     under this package's key so the next write cannot resurrect the old one.
const legacyPinKeys = ['dsh-workspace-lens.pinned-workspaces', 'dsh-sidebar-recency.pinned-workspaces']
for (const legacyKey of legacyPinKeys) {
  storage.delete('dsh-awesome-workspace-ux.pinned-workspaces')
  storage.delete('dsh-workspace-lens.pinned-workspaces')
  storage.set(legacyKey, JSON.stringify(['w-quiet']))
  const migrated = pure.readPinnedWorkspaces()
  if (JSON.stringify(migrated) !== JSON.stringify(['w-quiet'])) {
    throw new Error(`a legacy pin set was lost (${legacyKey}): ${JSON.stringify(migrated)}`)
  }
  if (storage.get('dsh-awesome-workspace-ux.pinned-workspaces') !== JSON.stringify(['w-quiet'])) {
    throw new Error(`a legacy pin set must be copied to the current key (${legacyKey})`)
  }
}

// 23) work is switchable per concern: with recency ordering off but pins on,
//     only the pinned half is lifted and everything else keeps the host's order.
const committed2 = workspaceSnapshot.items.map((w) => w.workspaceId)
const pinsOnly = pure.reorder(workspaceSnapshot, byId, 'updated', ['w-old'], false)
const pinsOnlyOrder = pinsOnly.items.map((w) => w.workspaceId)
const expectedPinsOnly = ['w-old', ...committed2.filter((id) => id !== 'w-old')]
if (JSON.stringify(pinsOnlyOrder) !== JSON.stringify(expectedPinsOnly)) {
  throw new Error(`pins-without-recency lost the host order: ${JSON.stringify(pinsOnlyOrder)}`)
}

// 24) with pins off too, reorder is a no-op regardless of session activity.
const untouched = pure.reorder(workspaceSnapshot, byId, 'updated', [], false)
if (untouched !== workspaceSnapshot) throw new Error('no work enabled must hand back the same snapshot')

console.log('OK — all twenty-four checks passed')
console.log('stats:', JSON.stringify(globalThis.window.__dshSidebarRecency))

// 25) every patch is reversible: switching the switches off must hand the host
//     getter and subscriber back, so the list returns to the host's own order
//     without a reload (and a second teardown is harmless).
{
  const hostSnapshot = { items: workspaces, archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
  const hostSubscribe = function subscribe() { return () => {} }
  const teardownModel = {
    getSnapshot() { return hostSnapshot },
    subscribe: hostSubscribe,
    __sidebarRecencyInstalled: false,
  }
  const teardownCtx = {
    get(name) {
      if (name === 'workspaces') return { list: teardownModel }
      if (name === 'sessions') return { list: { getSnapshot: () => ({ byId }) } }
      return undefined
    },
  }
  const dispose = plugin.apply(teardownCtx)
  if (typeof dispose !== 'function') throw new Error('apply must return a disposer')
  if (teardownModel.__sidebarRecencyInstalled !== true) throw new Error('the patch was not installed')
  if (teardownModel.subscribe === hostSubscribe) throw new Error('the subscriber capture was not installed')
  const patched = teardownModel.getSnapshot
  if (patched() === hostSnapshot) {
    // Ordering is on by default in this test, so the patch must have run.
    throw new Error('the patched getter returned the host snapshot unchanged')
  }
  dispose()
  if (teardownModel.__sidebarRecencyInstalled !== false) throw new Error('teardown left the patch marked installed')
  if (teardownModel.subscribe !== hostSubscribe) throw new Error('teardown did not restore subscribe')
  if (teardownModel.getSnapshot() !== hostSnapshot) throw new Error('teardown did not restore the host order')
  dispose()
}

console.log('OK — teardown is reversible')

// 26) pins lift to the top whatever the sort order is, including manual order
//     with recent-activity sorting switched off.
{
  const byOrder = (ids) => ids.map((id) => workspaces.find((w) => w.workspaceId === id))
  const manual = { items: byOrder(['w-old', 'w-quiet', 'w-hot', 'w-mid']), archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
  const lifted = pure.reorder(manual, byId, 'manual', ['w-mid'], false)
  const got = lifted.items.map((w) => w.workspaceId)
  if (got.join(',') !== 'w-mid,w-old,w-quiet,w-hot') throw new Error('manual order with pins is wrong: ' + got.join(','))
  const liftedTwo = pure.reorder(manual, byId, 'manual', ['w-hot', 'w-old'], false)
  const gotTwo = liftedTwo.items.map((w) => w.workspaceId)
  if (gotTwo.join(',') !== 'w-hot,w-old,w-quiet,w-mid') throw new Error('stored pin order is ignored in manual mode: ' + gotTwo.join(','))
}

console.log('OK — pins lift out of every sort order')

// 27) the sort switch never rewrites the sidebar's view: it only reorders, and
//     the hint tells the user which view shows it.
{
  const descriptor = source.includes('align-view')
  if (descriptor) throw new Error('the ordering plugin must not request a view change')
  if (source.includes('location.reload')) throw new Error('nothing here may reload the window')
}

console.log('OK — the sort plugin never touches the sidebar view')

// 28) a pinned row carries exactly one hover action: unpin. Everything else
//     lives in the workspace tree, which the row jumps to.
{
  const css = pure.sectionCss()
  if (!css.includes('.dsh-pinned-row-action')) throw new Error('the row action button has no style')
  if (!css.includes('.dsh-pinned-row-actions')) throw new Error('the action cluster has no style')
  for (const gone of ['.dsh-pinned-check', '.dsh-pinned-batch', '.dsh-pinned-row-unpin']) {
    if (css.includes(gone)) throw new Error(`${gone} must not exist: the shelf duplicates nothing`)
  }
  if (source.includes("'归档'") || source.includes('Archive selected')) {
    throw new Error('the shelf must not reimplement archive')
  }
  const rowCss = pure.pinnedRowCss(new Set(['w-hot']))
  if (!rowCss.includes('dsh-workspace-pin-button[data-pinned="true"]')) throw new Error('the pinned button state is not styled')
}

console.log('OK — pinned rows keep only the unpin action')

// 29) clicking a pinned row opens the session and reveals it in the tree.
{
  for (const needle of ['revealSession', 'data-row-key="session:', 'data-dsh-pin-reveal']) {
    if (!source.includes(needle)) throw new Error(`the reveal path is missing ${needle}`)
  }
  if (!pure.sectionCss().includes('[data-dsh-pin-reveal]')) {
    throw new Error('the revealed row has no highlight')
  }
  if (!source.includes("aria-expanded") || !source.includes('group.click()')) {
    throw new Error('a collapsed owner workspace must be expanded')
  }
  // Native drag, not pointer emulation.
  for (const event of ["'dragstart'", "'dragover'", "'drop'", "'dragend'"]) {
    if (!source.includes(event)) throw new Error(`the shelf drag handler is missing ${event}`)
  }
  if (!source.includes('draggable: true')) throw new Error('pinned rows must be draggable')
}

console.log('OK — pinned rows reveal their session in the workspace tree')

// 32) the shelf folds after five rows so it cannot crowd the workspace list.
{
  if (pure.SHELF_LIMIT !== 5) throw new Error('the shelf must cap at five rows')
  const labels = pure.pickShelfLabels()
  if (labels.expand !== '展开') throw new Error('the toggle needs a Chinese expand label')
  if (labels.more(3) !== '展开 +3') throw new Error('the toggle should show the hidden count')
  if (labels.collapse !== '收起') throw new Error('the toggle needs a collapse label')
  const css = pure.sectionCss()
  for (const needle of ['.dsh-pinned-more{', '.dsh-pinned-more:hover{', '.dsh-pinned-title{']) {
    if (!css.includes(needle)) throw new Error(`the shelf toggle is unstyled: ${needle}`)
  }
  if (!source.includes("'aria-expanded': expanded")) {
    throw new Error('the toggle must expose its state to assistive tech')
  }
  if (!source.includes('rows.slice(0, SHELF_LIMIT)')) {
    throw new Error('collapsed rows must be sliced to the limit')
  }
}

console.log('OK — the shelf folds after five rows')

// 33) the whole shelf folds away on its header row; a chevron reports the state.
{
  const labels = pure.pickShelfLabels()
  if (labels.collapseShelf !== '收起置顶区') throw new Error('the fold needs a Chinese collapse label')
  if (labels.expandShelf !== '展开置顶区') throw new Error('the fold needs a Chinese expand label')
  if (pure.readShelfCollapsed() !== false) {
    throw new Error('the shelf must start open when nothing is stored')
  }
  if (pure.SHELF_COLLAPSED_KEY !== 'dsh-awesome-workspace-ux.shelf-collapsed') {
    throw new Error('the fold must persist under its own key')
  }
  const css = pure.sectionCss()
  for (const needle of ['.dsh-pinned-chevron{', '[data-collapsed="true"]']) {
    if (!css.includes(needle)) throw new Error(`the fold affordance is unstyled: ${needle}`)
  }
  if (!source.includes('writeShelfCollapsed(next)')) {
    throw new Error('toggling the head must persist the fold')
  }
  if (!source.includes("role: 'button'")) {
    throw new Error('the header row must be reachable as a button')
  }
}

console.log('OK — the shelf folds away on its header row')

// 34) shelf rows carry the same live session status signals as the shipped rows:
//     running, waiting for the user, unread completion and failed completion.
{
  const status = pure.pinnedStatus
  if (status({ running: true }, false).state !== 'ongoing') throw new Error('a running session must show the ongoing dot')
  if (status({ running: undefined }, true).state !== 'ongoing') throw new Error('the summary running flag is the fallback')
  const approval = status({ running: true, pendingInteraction: 'approval' }, true)
  if (approval.state !== 'warning' || approval.compact !== '待审批') {
    throw new Error('a pending approval must outrank running and show its compact label')
  }
  if (status({ pendingInteraction: 'question' }, false).state !== 'warning') throw new Error('a pending question needs a warning dot')
  if (status({ pendingInteraction: 'plan-review' }, false).state !== 'warning') throw new Error('a pending plan review needs a warning dot')
  if (status({ completionUnread: true, completionFailed: true }, false).state !== 'error') {
    throw new Error('an unread failed completion must show the error dot')
  }
  if (status({ completionUnread: true, completionFailed: false }, false).state !== 'done') {
    throw new Error('an unread completion must show the done dot')
  }
  if (status({ completionUnread: false }, false).state !== 'idle') throw new Error('read idle sessions stay quiet')
  if (status(undefined, false).state !== 'idle') throw new Error('a missing status entry must not crash or invent activity')

  const statusById = new Map([['s-live', { running: true, pendingInteraction: undefined, completionUnread: true }]])
  const rows = pure.pinnedRows(
    { pinnedSessionIds: ['s-live', 's-idle'] },
    { 's-live': { id: 's-live', displayTitle: 'live', updatedAt: 2, running: true }, 's-idle': { id: 's-idle', displayTitle: 'idle', updatedAt: 1 } },
    [],
    statusById,
  )
  if (rows.find(r => r.id === 's-live').status.state !== 'ongoing') throw new Error('pinned rows do not read the status table')
  if (rows.find(r => r.id === 's-idle').status.state !== 'idle') throw new Error('unread idle row has no status')

  const css = pure.sectionCss()
  for (const needle of ['.dsh-pinned-status{', '.dsh-pinned-status-fallback{', "body[data-dsh-maid-atelier] [data-dsh-pinned-section] .dsh-pinned-status [data-state='ongoing']"]) {
    if (!css.includes(needle)) throw new Error(`shelf status indicator is unstyled: ${needle}`)
  }
  if (!source.includes('sessionStatus()') || !source.includes('status.subscribe(wake)')) {
    throw new Error('the shelf must read and subscribe to the client session status table')
  }
  if (!source.includes('statusDot') || !source.includes('status.compact ?? relativeTime(row.updatedAt)')) {
    throw new Error('the shelf row must render the status dot and its compact pending label')
  }
}

console.log('OK — shelf rows show live session status')

// 35) the shelf row of the currently viewed session is marked and styled like
//     the selected row in its workspace group (skin keeps its blue/gold plaque).
{
  const list = {
    byId: {
      's-current': { id: 's-current', retainedBy: { mainView: 1 } },
      's-other': { id: 's-other', retainedBy: {} },
    },
  }
  if (pure.currentPinnedSessionId(list) !== 's-current') throw new Error('current session was not detected')
  const rows = pure.pinnedRows(
    { pinnedSessionIds: ['s-current', 's-other'] },
    list.byId,
    [],
    null,
    pure.currentPinnedSessionId(list),
  )
  if (rows.find(r => r.id === 's-current').current !== true) throw new Error('current pinned row is not marked current')
  if (rows.find(r => r.id === 's-other').current !== false) throw new Error('only the current row may be selected')
  const css = pure.sectionCss()
  for (const needle of ['.dsh-pinned-row-selected{', "body[data-dsh-maid-atelier] [data-dsh-pinned-section] .dsh-pinned-row-selected{", 'rgba(226, 190, 112, 0.72)']) {
    if (!css.includes(needle)) throw new Error(`selected shelf row is unstyled: ${needle}`)
  }
  if (!source.includes("'aria-selected': row.current ? 'true' : 'false'")) {
    throw new Error('selected shelf row must expose aria-selected')
  }
  if (!source.includes('dsh-pinned-row-selected')) throw new Error('selected shelf row class is missing')
}

console.log('OK — the current session is highlighted in the shelf')
