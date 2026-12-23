# Supermemory for Amp

An unofficial plugin: it is not made or endorsed by Supermemory or Amp.

Gives Amp the automatic memory that Supermemory's Claude Code plugin gives Claude Code, using the v5 API. Both use the same namespace for a repository, so they share its memories.

- **Recall:** each prompt is searched, and new matches are added to it for the agent. The first prompt of a thread also gets the profile. Recall takes about four seconds at most and never blocks a prompt.
- **Save:** each finished turn is uploaded: user and assistant text only, without tool output or thinking. Turns that could not be sent are kept in an owner-only file and sent later.
- **Tools:** `supermemory_search`, `supermemory_save`, `supermemory_forget`.
- **Command:** `Supermemory: Status` checks the connection and shows the namespace.

## Install

Copy the `supermemory/` directory into one of these:

- Your personal plugins, to use it everywhere: `amp clone user-plugins`, add the directory, commit and push. If that repository does not exist yet, create it with `git init`, add `https://ampcode.com/git/@<your-user-id>/-/plugins` as the remote (`amp plugins repositories` prints it), run `amp git-setup`, and push.
- `~/.config/amp/plugins/`, to use it on this machine only.

Then give it your Supermemory API key. The plugin looks in the machine's environment first, then in your Amp account.

- **Once, for every machine and orb:** store the key in your Amp account as an environment variable, not as a secret:

  ```sh
  amp secrets set SUPERMEMORY_API_KEY --user --env --data-file -   # paste the key, then Ctrl-D
  ```

  Orbs receive it as a variable. On your own machines the plugin fetches it with `amp secrets get` when it starts. Amp never gives back a secret, which is why it must be an environment variable: its value is then readable in Amp's settings and by any Amp CLI logged in as you.
- **Or per machine, keeping it a secret:** store it as a secret in Amp's Secrets & Env Vars for orbs, and set `SUPERMEMORY_API_KEY` in the environment of each machine. On Windows, in PowerShell, then restart Amp:

  ```powershell
  $k = Read-Host "Supermemory API key" -AsSecureString
  [Environment]::SetEnvironmentVariable("SUPERMEMORY_API_KEY", [Net.NetworkCredential]::new("", $k).Password, "User")
  ```

## Settings

All settings are environment variables.

| Variable | Default | Effect |
| --- | --- | --- |
| `SUPERMEMORY_API_KEY` | none | The key. `SUPERMEMORY_CC_API_KEY` also works. Without either, the plugin asks your Amp account. |
| `SUPERMEMORY_AMP_ACCOUNT` | `true` | Set to `false` to never ask the Amp account for the key. |
| `SUPERMEMORY_REPO_TAG` | none | Uses this namespace for every project. |
| `SUPERMEMORY_RECALL` | `true` | Automatic recall. |
| `SUPERMEMORY_CAPTURE` | `true` | Automatic saving. |
| `SUPERMEMORY_SHOW_RECALL` | `false` | Shows recalled memories in the thread. |
| `SUPERMEMORY_TRUST_REPO_CONFIG` | `false` | Lets `.claude/.supermemory-claude/config.json` choose the namespace, as the Claude Code plugin does. Leave it off if you open repositories you do not trust. |
| `SUPERMEMORY_ISOLATE_WORKTREES` | `false` | Gives each git worktree its own namespace. |

## Privacy

Conversation text goes to Supermemory. Common credential formats are masked first, but no filter catches every secret. Wrap text in `<private>…</private>` to keep it out; the replies to that prompt are then not saved either.

A directory without a git remote gets a namespace based on its path, so the same folder has different memories on another machine unless `SUPERMEMORY_REPO_TAG` is set. A thread without a workspace uses the home directory.

In a shared thread, other people's prompts are saved to your memory, and your memories can reach the agent's replies to them. Set `SUPERMEMORY_CAPTURE=false` and `SUPERMEMORY_RECALL=false` where that matters.

## Develop

`bun install`, then `bun test` and `bunx tsc --noEmit`. Plugin types come from the `@ampcode/plugin` package. The namespace tests compare against the installed Claude Code plugin and are skipped without it.

## License

MIT. See `LICENSE`.
