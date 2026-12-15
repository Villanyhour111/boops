# Welcome wizard

Boops shows a setup flow when you open a new installation. Existing
workspaces skip this flow. Setup has three steps: sign in, set up an AI
provider, and create your first bot.

The hosted app at app.getboops.com does not open setup. With no computer connected,
it asks you to sign in to Boops Connect, then to run `npx boops-cli connect` on your
computer. From home, it adds compatible computers linked to your account and
opens the app.

Close setup to go straight to the app. Until you have a bot, home offers
**Create bot**, and shows shortcuts to set up a provider or sign in to Boops
Connect while those are missing. You can also open `/welcome` to run setup
again. Direct links, such as Settings, open normally before setup is done.

## Sign in

Select **Sign in with Boops Connect** to use one account across your devices.
Signing in lets your phone, watch and other computers reach the bots on this
computer. You can skip it and sign in later from the sidebar.

Below that, choose the computers to set bots up on. If you opened Boops
directly from a server or the desktop app, that computer is already selected.
It is identified by its name, which may differ from the device running your
browser.

You can add more computers before continuing:

- **Boops Connect** lists computers signed in to your account. To add one,
  install Boops there and sign in, or run `npx boops-cli connect` on it.
- **Pair another computer with a link** connects directly to a server on your
  network or tailnet. Start the server with `boops serve`, then run
  `boops pair --tailscale` and paste the pairing link. You can also run
  `boops serve --host <address>` and use `boops pair` when the server is
  already reachable on your network.

A computer marked **Client not supported** runs a Boops version that cannot
talk to this app. The message under its name says which side to update.

If Boops cannot confirm the workspace during startup, the setup flow shows
**Still connecting** instead of opening the app. Select **Reload** to try again.

If Boops cannot read your saved settings, it shows **Could not read settings**.
Select **Retry** after storage becomes available. Setup does not replace
unreadable settings with defaults.

## Set up an AI provider

Bots need Claude Code or Codex. Boops checks each selected computer for both.

- **Codex** can be downloaded and managed by Boops, then signed in with your
  ChatGPT account, without a terminal.
- **Install** opens a terminal and runs the vendor's own installer, which keeps
  **Update now** working in Settings. **Sign in** runs the provider's login
  command, which opens your browser.

Each card also shows the command, so you can run it in your own terminal.
Select **Done** or **Check again** afterwards to detect the change. Other
providers can be enabled in **Settings → Providers**.

The setup terminal uses the home directory and environment configured for the
selected provider instance. Sensitive values remain redacted in Settings and
terminal metadata while the terminal process can use them.

## Create your first bot

Select **Create bot** to finish setup and name your first bot. Pick a model
from a provider you set up; the bot introduces itself and asks a few questions.

You can continue without setting up a provider or creating a bot, or return to
an earlier step using the setup progress bar.
