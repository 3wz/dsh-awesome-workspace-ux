window.__ModuleLoader__.load({
  id: 'dsh-sidebar-identity',
  factory(require) {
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
      return String(value).replace(/["\\]/g, '\\$&')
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

    return {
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
  },
})
