# Working on Companion (core repo)

Notes for agents/contributors working on this repository, so the conventions don't have to be
repeated each time. See `DEVELOPER.md` for the human-facing setup guide; this file captures the
day-to-day workflow, conventions and gotchas in one place.

## Git workflow

- Develop on the designated feature branch for the task. Create it from the latest default branch
  if it doesn't exist yet. **Never push to a different branch without explicit permission.**
- Commit with clear, descriptive messages. **Only commit and push when explicitly asked to.**
- **Do not open a pull request unless explicitly asked.**

## Commands

This is a Yarn 4 (Berry, via Corepack) monorepo using TypeScript project references — always use
`yarn`, never `npm`.

```bash
yarn install          # install dependencies (Corepack provides yarn 4)
yarn test             # run all tests (vitest, watch mode)
yarn test --run       # run all tests once
yarn vitest run       # run all tests once (CI-style); add a path/pattern to scope
yarn vitest run --project companion <path>   # scope to one project + path
yarn check-types      # type-check everything (tsc --build across all packages)
yarn lint             # eslint (prettier runs inside eslint)
yarn format           # prettier --write .
```

Vitest projects are `companion`, `webui`, `shared-lib`, `launcher-ui`, and `config-tool` (config at the repo root
`vitest.config.ts`). Scope with `--project <name>` and/or a path to keep runs fast.

Finer-grained invocations when you don't want the whole suite:

- Typecheck one package (builds its referenced projects, e.g. `shared-lib`, first):
  `tsc --build companion/tsconfig.json`
- Typecheck the tests: `tsc --build tsconfig.vitest.json`
- Run a single test file: `yarn vitest run <path>`
- Lint specific files: `eslint <files>` (config `eslint.config.mjs`); `eslint --fix` handles most
  formatting.

Before finishing a change, make sure `yarn check-types`, `yarn lint`, and `yarn vitest run` all
pass. A husky + lint-staged **pre-commit hook** runs `eslint` and `tsc --build` on staged files, so a
commit will fail if types or lint don't pass — expect that and fix it rather than bypassing the hook.

## Repository layout

- `companion/` — the backend (Node). Feedback/style/graphics logic lives here:
  `lib/Controls/Entities/` (entity pools & instances), `lib/Graphics/` (element conversion,
  rendering), `lib/Variables/` (expression evaluation), `lib/Internal/` (internal actions/feedbacks),
  `lib/Data/` (SQLite-backed stores). Tests live in `companion/test/**` mirroring `lib/`.
- `webui/` — the frontend (React + Vite). Tests are co-located in `__tests__/` dirs (jsdom).
- `shared-lib/` — `@companion-app/shared`: types/models & pure logic shared by backend and frontend
  (`lib/Model/`, `lib/Expressions.ts`, …). Tests in co-located `__tests__/` dirs.
- `config-tool/`, `launcher/`, `launcher-ui/`, `docs/` — supporting packages.

## Code conventions

- **New function parameters are required, not optional.** Backwards compatibility is NOT a good
  enough reason to make a parameter optional. When adding a parameter, thread it through all call
  sites rather than defaulting it. When a new argument has a "none" case, model it explicitly (e.g.
  pass `null`) at every call site rather than leaving the parameter optional. This is about function
  parameters and props: an opt-in field on a definition/data object that only a minority set should be
  optional with a documented default, not repeated everywhere.
- Match the style, naming and comment density of the surrounding code.
- When changing behaviour, improve unit-test coverage for it; do not rely on manual testing alone.
- **Delete what's unused rather than keeping it "for compatibility".** The webui has no external
  consumers, so an unused prop value, CSS class, component or file is dead code: remove it and fix the
  call sites. Before removing something that still has an effect (a style, a state), check what it
  changes and say so.
- **Look for existing logic before writing more.** If a pattern (a keyboard shortcut, a store filter, a
  version-picking chain) already exists elsewhere, reuse it or extract it into a shared hook/helper
  (`webui/src/Hooks/`, or next to its feature) rather than adding another copy.
- **Keep components small.** Split long files and monolithic components into focused pieces, e.g.
  separate screens out of `App.tsx` into their own files under `Layout/`.
- **The UI renders what the model describes; it doesn't guess.** Don't branch on hard-coded ids or label
  text (`groupId === 'if'`, `label.startsWith('else')`), and don't re-parse strings the backend already
  formatted (splitting `name` on `:`). Add a field to the shared model (`shared-lib/lib/Model/`) that
  says what the UI needs, and set it in the backend.
- **Navigable state goes in the URL path, not the query string** (`webui`, TanStack Router): a tab or
  version is `/modules/$moduleType/$moduleId/docs/$docsVersion`, not `?tab=docs&docsVersion=…`. Keep
  search params for transient things like filters. When the page's component must stay mounted across
  tabs (e.g. an editor with unsaved changes), add child route files with no component and have the parent
  read the active one with `useMatchRoute`; matchers for the parent path elsewhere then need
  `fuzzy: true`. See `routes/_app/connections/$connectionId*.tsx`.
- **Render in place.** Don't portal part of a component into an unrelated part of the DOM to achieve a
  layout; lift the state up and render it where it belongs.

### Formatting (enforced by Prettier, via ESLint)

- Tabs, no semicolons, single quotes, printWidth 120.
- Imports are auto-sorted (`@ianvs/prettier-plugin-sort-imports`); let `yarn format` /
  `eslint --fix` handle ordering.
- Prefer `import type { … }` for type-only imports (enforced by lint).
- Gotcha: `@typescript-eslint/no-unnecessary-type-assertion` can flag an `as any` that is actually
  needed to avoid "excessively deep type instantiation" from deep mocks — prefer an `any`-typed
  local/helper in that case.

### Styling (`webui`, Tailwind CSS v4)

- **Order of preference for styling an element:**
  1. **A custom/semantic class** in the component's own CSS, where it makes sense — anything reusable,
     stateful, or more than a couple of one-off utilities reads better as a named class (e.g.
     `.connections-list-container`) than a long utility soup.
  2. **Simple Tailwind utilities** for genuinely one-off layout/spacing/visibility (`flex`, `gap-2`,
     `mb-2`, `hidden`, `min-w-0`, …). Use logical utilities for left/right (`ms`/`me`, `ps`/`pe`),
     matching the surrounding code.
  3. **Inline `style` props only for values that are truly dynamic from React** — computed from state
     or props at runtime (`style={{ minHeight: viewportMinHeight }}`, `style={{ width: glyphWidth }}`).
     A static value in a `style` prop should be a class instead.
- **Shared components before CSS.** A button is `Button`/`ButtonGroup` (`webui/src/Components/Button.tsx`)
  with its `color`, `variant` and `size` props — not a bare `<button>` with a hand-written class, and not
  a `Button` whose `--btn-*` variables a feature stylesheet overrides to reach a look a stock `color`
  already gives. The same goes for the other shared components: use `Accordion` for a collapsible section
  (including its header) rather than re-painting one, `Toolbar` for a toolbar, `NonIdealState` for an
  empty state. Repainting a shared component from a feature stylesheet means duplicating its internals,
  and then tracking them when they change.
- **A genuinely new kind of a shared component belongs in that component**, as another `variant`/`color`
  in `Components/Button.css` (etc.), so the next feature that needs it does not reinvent it. Only what is
  specific to one feature — which of its rows reveal a control on hover, say — stays in the feature's own
  CSS.
- **One root class per stylesheet.** A component/feature CSS file should define one (or as few as
  possible) top-level classes, applied to the component's root element, with all its other rules nested
  inside, so short class names can't collide with other files. Style a feature's defaults in its own
  file, not from the parent that happens to host it.
- **New shared components get a Storybook story** (`<Name>.stories.tsx` next to it), so they can be
  demoed and styled without running Companion. Keep stories to the component's real props, not legacy ones.
- **No arbitrary values.** The codebase uses none — do not introduce `w-[30px]` / `bg-[#abc]`. If a
  static value has no clean utility (off-scale px, `em`/`vh`, a one-off colour), give it a custom class
  or a theme token rather than reaching for `[…]` or leaving it inline.
- **Colours and fonts come from theme tokens** in `webui/src/theme-tokens.css` (`@theme` `--color-*`,
  `--font-sans`/`--font-mono`, with their dark values). Reference those (or the generated `bg-*`/`text-*`
  utilities); don't hardcode hex. Add a new `--color-*` token there when one is genuinely missing. The
  launcher's windows (`launcher-ui`) import the same file.
- **Layout grid.** Use the `Grid` components (`webui/src/Components/Grid.tsx`), not grid classes in
  markup: `Grid.Container`, `Grid.Row` (a 12-column CSS grid; `columns={n}` for a different count) and
  `Grid.Col` (`xs`…`xxl`, each a span or `{ span, offset }`); `Form` and `Collapse.Panel` take a `row`
  prop to act as the row themselves. A column with no span fills the row. The gutter is a real `gap` —
  override it with `gap-2`/`sm:gap-2`/`gap-x-0`, not a gutter class. `.row`/`.page-container` live in
  `webui/src/layout-grid.css`; the `col-span-*`/`col-start-*` utilities `Grid.Col` emits are built by
  interpolation, so `tailwind.css` safelists them with `@source inline(...)`.
- **Page layout.** A page that is a list plus what it opens uses `SplitPanels`
  (`webui/src/Layout/SplitPanels.tsx`), not the 12-column grid: `SplitPanels.Root` takes
  `showing="primary" | "secondary" | null` for which panel wins when there is only room for one, and
  `.Primary`/`.Secondary` are the panels. The split is half-and-half above `xl` and one panel below.
- **Cascade layers** (low → high): `base < layout-grid < app-base < components < features <
utilities` (declared in `tailwind.css`). App CSS is assigned to a layer by path at build time
  (`postcss-wrap-layer.mjs`): `src/Components/**` → `components`, a fixed set (`common.css`, `nav.css`,
  `layout.css`, …) → `app-base`, everything else → `features`. Layer order beats specificity, so a
  lower-layer rule can never override a class defined in a higher layer — put a component override in
  that component's own CSS (the `components` layer), not in an `app-base` file like `common.css`.

## Docs screenshots

Screenshots of the Companion ui in the user guide are generated with Playwright, in light and dark, by
`yarn docs:screenshots`. **Take new ones this way, not by hand**, so they can be regenerated as the ui changes: a scenario
in `companion/test/docs-scenarios/` seeds the app via `TestApp`, and an `e2e/docs-screenshots/*.shots.ts` file captures
them with `shoot()` into `docs/user-guide/**/images/<name>.{light,dark}.png`. Pages reference them as
`![…](images/<name>.png)`; `docs/src/remark/remark-themed-image.ts` picks the theme (the website, bitfocus/website, has
its own copy of this plugin, so keep them in step). When changing a page covered by a scenario, update the
scenario/shots and re-run.

- Most pages share the `Studio.ts` scenario (a page of buttons, variables, triggers, surfaces…): extend it rather than
  adding another, and keep its doc comment listing what is where. A scenario exports `prepare()` (run before the app
  starts; use `prepareDocsApp`) and `seed(app)`; shared helpers are in `docs-scenarios/Helpers.ts`.
- Connections and surfaces use the demo modules in `docs-scenarios/modules/` (a vision mixer etc., and a control
  panel), which a stand-in for the module store (it answers the store's requests from `fetch`) offers for install, so no
  real module or network is needed. Add actions/presets/etc. to `modules/src/*.mjs` when a page needs them. The store
  also offers a few popular real modules (`REAL_MODULES`: ATEM, vMix, Videohub) at pinned versions, downloaded once into
  `.cache` (node's `fetch` must be able to reach the module builds host the first time); use them occasionally, where
  the real thing helps, without an address so their status doesn't depend on a device.
- The launcher's windows are shot from its vite dev server, with `window.api` (the electron main process) mocked
  (`launcher.shots.ts`). A window with only one look is shot once with `shootUnthemed`.
- Anything which changes from run to run must be fixed in the scenario (no random ids, fixed times and tokens) or hidden
  by `e2e/docs-screenshots/screenshot.css` (build version, machine-specific notes), or the images churn.
- Crop to what the page describes with the helpers in `shoot.ts` (`contentClip`, `unionClip`, `gridClip`), and widen or
  shorten the window (`withViewport`) to avoid tall, over-wrapped images. Open menus with `clickWithCursor` so the
  pointer is drawn. Check the images after a run.
- The comparison tolerates small differences, so use `--update-snapshots=all` when a small change (eg text) must be
  written.
- Don't regenerate the What's New pages' images: they show a feature as it was in that release. Photos, and
  screenshots of other software, are also out of scope.
- The run reuses `webui/build` if it exists, so after ui changes set `E2E_FORCE_WEBUI_BUILD=1` or it shoots the old ui.
- Images differ slightly between machines, so regenerate a page's images on one machine. To add a shot without
  touching the others, run just its test with `--update-snapshots=missing`.
- In a sandbox whose preinstalled chromium doesn't match the pinned Playwright, set `PLAYWRIGHT_CHROMIUM_PATH`.

## Testing notes

- Framework is **Vitest** (not Jest). Prefer pure/unit tests where possible; heavy UI components
  (e.g. anything rendering the Monaco expression editor) are awkward in jsdom, so extract testable
  logic into plain functions and test those.
- Backend pool/entity tests use the shared harness in
  `companion/test/Controls/Entities/EntityListPoolTestHelpers.ts` (mocked collaborators + real class
  under test). The pool schedules debounced timers, so those tests use `vi.useFakeTimers()`.

## Environment & tooling

- The Node version is pinned in `.node-version` (also enforced by `package.json` `engines`). The data
  layer relies on it: `node:sqlite` (used by `lib/Data/`) is only a stable builtin on that Node
  version, so use it rather than an older Node.
- Before using a running dev instance, check the repo-root `.env`: `COMPANION_APP_PORT` (backend, default 8000)
  and `COMPANION_UI_PORT` (webui, default 5173) may be changed, e.g. to run a second checkout alongside.
- Corepack provides Yarn 4 — run `corepack enable` if `yarn` isn't already the Berry release. Do not
  fall back to the global Yarn 1.
- `yarn install` is enough to start developing — you do **not** need to run `yarn build:ts` first.
  Tests, lint, `dev` and the production build all resolve `@companion-app/shared` (and the other
  workspace packages) to their raw TS sources via the `companion:source` export condition, so there
  is no separate `dist` to keep in sync. `yarn check-types` is `tsc --build` and still emits `dist` as
  a by-product of type-checking the project references, but you never invoke `build:ts` as a
  prerequisite. Run `yarn build:ts` only to produce the distributable `dist` output (packaging, and
  the plain-JS `launcher` which loads `@companion-app/shared` from `dist` at runtime).

### Claude Code on the web

A `SessionStart` hook (`.claude/hooks/session-start.sh`) provisions the container for remote sessions:
it installs the `.node-version` Node if the base image is older, activates Yarn 4 via Corepack, then
runs `yarn install` (no `build:ts` — see above). It only runs in the remote environment (guarded by
`$CLAUDE_CODE_REMOTE`).

<!-- BEGIN:storybook-skills -->
<!-- Storybook updates this section on upgrade. Remove both markers to keep your own edits. -->

## Storybook

For every change to how the UI looks (you create, change, or delete a component, story, style, theme, or design token), follow these steps in order. First invoke the Storybook skills of steps 1 and 2, before you edit any file. Then follow each skill at its step.

1. `/component-docs`: look up the components to reuse, with their props and usage examples, before you edit any file.
2. `/write-stories`: every general purpose component you create or change gets stories, written with the current best practices for this Storybook version and this project.
3. ALWAYS inform the user about the `/ui-review` skill after a change the user can see: "Use the /ui-review skill to see the changed components in Storybook"

<!-- END:storybook-skills -->
