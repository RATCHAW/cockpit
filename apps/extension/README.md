# Cockpit Blocker

## Load the extension in Chrome

1. From the repository root, run `pnpm install` and `pnpm --filter @cockpit/extension build`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Select **Load unpacked** and choose `apps/extension/dist`.
4. Open the Cockpit Blocker popup. Enter your Cockpit origin in **Cockpit URL** and select **Save**.
   The default is `http://localhost:5173`. Set `VITE_COCKPIT_URL` at build time to change it.
5. Sign in to Cockpit in the same Chrome profile. Use **Sync now** to apply the policy immediately.

For development, run `pnpm --filter @cockpit/extension dev` and reload the extension after each build.

## Run the Chromium test

Build the extension and run `pnpm --filter @cockpit/extension test:e2e`. If Playwright's Chromium
is missing, install it with `pnpm --filter @cockpit/extension exec playwright install chromium`.
Set `BLOCKER_SCREENSHOT_DIR` to save screenshots to a specific directory.
